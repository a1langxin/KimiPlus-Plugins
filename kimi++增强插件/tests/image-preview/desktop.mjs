export {renamedStore, renamedGetter, unrelatedAction} from '/assets/renamed-desktop.js'
export function conversations() {
  const mainConversationOf = sessionId => ({sessionId, view: {turns: globalThis.testHost.turns.value}})
  return {mainConversationOf, mainTurnsOf: id => mainConversationOf(id).view.turns,
    activeMainConversation: () => mainConversationOf(globalThis.testHost.active())}
}
export function projector() {
  const project = (turns, options) => turns.filter(row => row.sessionId === options.sessionId && row.turn_id !== 'reasoning')
  project.forget = () => {}
  return project
}
