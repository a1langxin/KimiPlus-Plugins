import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { join } from 'node:path'

const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')

function selectionProof({ z, defineState, ContextAppendLoopEvent, ContextApplyCompaction, ContextClear, ToolSelectToolsChanged }) {
  const initial = () => ({ pending: [], confirmed: [], revision: 0 })
  const calls = z.array(z.object({ uuid: z.string(), names: z.array(z.string()), turn: z.string(), step: z.number() }))
  const schema = z.object({ pending: calls, confirmed: calls, revision: z.number() })
  return defineState('kimippSelectionProof', initial).replayable({ schema }).undoable()
    .on(ContextAppendLoopEvent, (s, { event }) => {
      if (event.type === 'tool.call' && event.name === 'select_tools' && event.uuid && !event.argumentsError) {
        const requested = event.args?.names
        if (Array.isArray(requested) && requested.every(name => typeof name === 'string')) {
          s.pending.push({ uuid: event.uuid, names: requested, turn: event.turnId, step: event.step })
        }
      }
      if (event.type !== 'tool.result' || !event.parentUuid) return
      const index = s.pending.findIndex(call => call.uuid === event.parentUuid)
      if (index < 0) return
      const [call] = s.pending.splice(index, 1)
      if (!event.result.isError) {
        s.confirmed.push(call)
        s.revision++
      }
    })
    .on(ToolSelectToolsChanged, (s, { removed }) => {
      if (!removed.length) return
      const revoked = new Set(removed.map(tool => tool.name))
      for (const call of [...s.pending, ...s.confirmed]) call.names = call.names.filter(name => !revoked.has(name))
      s.confirmed = s.confirmed.filter(call => call.names.length)
      s.revision++
    })
    .on(ContextApplyCompaction, initial)
    .on(ContextClear, initial)
}

function routeSelections(home, sessionId, agentId) {
  const dir = join(home, 'kimipp-dynamic-tools')
  const file = join(dir, digest([sessionId, agentId]) + '.json')
  let owners, previous
  return (proof, route, turnId, step) => {
    const last = previous
    previous = { turn: String(turnId), step, route }
    if (!proof.confirmed.length) return new Set()
    if (!owners) {
      try { owners = new Map(JSON.parse(fs.readFileSync(file, 'utf8'))) }
      catch (error) {
        if (error.code !== 'ENOENT') throw Error('读取工具选择记录失败，请检查兼容目录或新建会话。')
        owners = new Map()
      }
    }
    const names = new Set()
    let changed = false
    for (const call of proof.confirmed) {
      const id = digest(call.uuid)
      if (!owners.has(id) && last?.route && last.turn === call.turn && last.step === call.step) {
        owners.set(id, last.route)
        changed = true
      }
      if (owners.get(id) === route) for (const name of call.names) names.add(name)
    }
    if (changed) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      const temp = file + '.' + randomUUID()
      try {
        fs.writeFileSync(temp, JSON.stringify([...owners]), { flag: 'wx', mode: 0o600 })
        fs.renameSync(temp, file)
      } catch {
        owners = undefined
        throw Error('无法保存当前模型的工具选择，请检查兼容目录写入权限。')
      } finally { fs.rmSync(temp, { force: true }) }
    }
    return names
  }
}

export function dynamicToolsFeature(engine, { homeDir, enabled, observe }) {
  const proofKey = selectionProof(engine)
  const { Feature, Service, createDecorator, IAgentLoopService, IAgentScopeContext,
    ISessionContext, IAgentStateService, IAgentToolSelectService, IAgentToolRegistryService,
    IAgentToolPolicyService, IAgentMcpService, IProviderCatalogService, toolSelectKey,
    scanToolDeclarations, qualifyMcpToolName, toolSelectSchemaSignature } = engine

  class AgentTools extends Service {
    constructor(loop, agent, session, state, selector, registry, policy, mcp, catalog) {
      super()
      state.contributeState(proofKey)
      const selections = routeSelections(homeDir, session.sessionId, agent.agentId)
      const remove = loop.loop.policy.addResolver({
        id: 'kimipp-dynamic-mcp',
        async resolve(request, control) {
          control.signal.throwIfAborted()
          const { modelAlias, providerType, kind, turnId, step } = request.attributes ?? {}
          const protocol = request.protocol.name
          if (kind !== 'loop' || !modelAlias || !['openai', 'openai_responses'].includes(protocol) ||
              providerType !== protocol || request.protocol.base !== engine[protocol] ||
              !selector.enabled(request.model.spec.capability)) return request
          const model = catalog.get(modelAlias)
          const record = catalog.getModelRecord(modelAlias)
          const declared = record?.overrides?.capabilities ?? record?.capabilities
          if (!model.providerName || model.providerName.startsWith('managed:') || !selector.enabled(model.spec.capability) ||
              !declared?.includes('tool_use') || !declared.includes('dynamically_loaded_tools')) return request
          const route = { provider: model.providerName, alias: modelAlias, protocol, model: model.spec.name }
          if (enabled && !enabled(route)) return request
          if (model.providerType !== providerType || model.protocol !== protocol ||
              model.spec.name !== request.model.spec.name || model.endpoint.baseUrl !== request.endpoint?.baseUrl) {
            throw new Error('模型绑定已经变更，请重新发起请求。')
          }
          const { turn } = loop.snapshot()
          if (!session.sessionId || !agent.agentId || !Number.isInteger(turnId) || !Number.isInteger(step) ||
              turn?.turnId !== turnId || turn.step !== step || turn.ending) {
            throw new Error('无法确认动态工具所属的代理回合。')
          }
          const baseline = request.profile?.tools ?? []
          const history = request.content.messages
          const selected = []
          const rejected = []
          const version = state.get(toolSelectKey)
          const proof = state.get(proofKey)
          const confirmed = selections(proof, digest([route, model.endpoint.baseUrl]), turnId, step)
          const visible = scanToolDeclarations([], history).visible
          if (visible.size && confirmed.size) {
            const names = new Set(baseline.map(tool => tool.name))
            const candidates = version.current.filter(tool => tool.source === 'mcp' &&
              visible.has(tool.name) && confirmed.has(tool.name) && !names.has(tool.name))
            const allowed = selector.shapeTools(candidates, true).filter(tool => tool.deferred)
            const live = new Map()
            for (const server of mcp.list()) {
              if (server.status !== 'connected') continue
              const connection = mcp.resolved(server.name)
              if (!connection) continue
              for (const original of connection.tools) {
                if (!connection.enabledNames.has(original.name)) continue
                const name = qualifyMcpToolName(server.name, original.name)
                if (!visible.has(name)) continue
                live.set(name, live.has(name) ? null : { ...original, name })
              }
            }
            for (const { name } of allowed) {
              const tool = visible.get(name)
              const entry = registry.resolve(name)
              const server = live.get(name)
              if (!entry || !server || !policy.isToolActive(name, 'mcp') || policy.isToolDenied(name, 'mcp')) {
                rejected.push('UNAVAILABLE')
                continue
              }
              const signature = toolSelectSchemaSignature(tool)
              if (signature !== toolSelectSchemaSignature(entry) || signature !== toolSelectSchemaSignature(server)) {
                rejected.push('SCHEMA_CHANGED')
                continue
              }
              selected.push({ name, description: tool.description, parameters: tool.parameters })
            }
          }
          observe?.({ ...route, session: session.sessionId, agent: agent.agentId,
            generation: agent.agentContext.generation, turnId, step, historyRevision: loop.historyRevision(),
            revision: version.changes.length, selectionRevision: proof.revision, declarations: visible.size,
            count: baseline.length, added: selected.map(tool => tool.name), rejected })
          control.signal.throwIfAborted()
          if (selected.length === 0) return request
          if (request.protocol.options?.extras?.tools !== undefined) throw new Error('供应商自定义工具列表与动态工具冲突。')
          return { ...request, profile: { ...request.profile, tools: [...baseline, ...selected] } }
        },
      })
      this._register({ dispose: remove })
    }
  }

  const services = [IAgentLoopService, IAgentScopeContext, ISessionContext, IAgentStateService,
    IAgentToolSelectService, IAgentToolRegistryService, IAgentToolPolicyService, IAgentMcpService, IProviderCatalogService]
  services.forEach((service, index) => service(AgentTools, undefined, index))
  const id = createDecorator('kimippDynamicMcp')
  return class DynamicMcpFeature extends Feature {
    constructor() {
      super()
      this.contributeAgentService(id, AgentTools)
    }
  }
}
