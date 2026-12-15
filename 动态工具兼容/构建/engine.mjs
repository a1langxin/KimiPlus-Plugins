export { startServer } from './packages/kap-server/src/index.ts'
export {
  Feature, Service, createDecorator, defineState, IAgentLoopService, IAgentScopeContext,
  ISessionContext, IAgentStateService, IAgentToolSelectService, IAgentToolRegistryService,
  IAgentToolPolicyService, IAgentMcpService, IProviderCatalogService, IAgentToolExecutorService,
  toolSelectKey, toolSelectSchemaSignature, ToolSelectToolsChanged,
} from './packages/agent-core-v2/src/index.ts'
export { IEnvironmentService } from './packages/agent-core-v2/src/app/environment/environment.ts'
export { resolveKimiHome } from './packages/agent-core-v2/src/app/bootstrap/bootstrap.ts'
export { installGlobalProxyDispatcher } from './packages/agent-core-v2/src/_base/utils/proxy.ts'
export { ContextAppendLoopEvent, ContextApplyCompaction, ContextClear } from './packages/agent-core-v2/src/agent/contextMemory/contextEvents.ts'
export { qualifyMcpToolName } from './packages/agent-core-v2/src/mcpCore/tool-naming.ts'
export { z } from './packages/agent-core-v2/node_modules/zod/index.js'
export { scanToolDeclarations } from './packages/core/src/llm/message.ts'
export { openAIProtocol as openai } from './packages/core/src/llm/builtin/protocol/openai/index.ts'
export { openAIResponsesProtocol as openai_responses } from './packages/core/src/llm/builtin/protocol/openai-responses/index.ts'
export { DESKTOP_REPLY_STYLE_GUIDE, DESKTOP_PRODUCT_NAME, DESKTOP_MSH_PLATFORM, DESKTOP_DISPLAY_NAME } from './apps/desktop/src/shared/identity.ts'
