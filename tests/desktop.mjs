export const renamedStore = globalThis.testHost.pinia
let current = globalThis.testHost.api
export function unrelatedAction() { globalThis.testHost.unexpected = true }
export function renamedGetter() {
  if (current === null) throw new Error('[@moonshot-ai/app-client] client api not initialized')
  return current
}
export function setApi(value) { current = value }
export function renamedChat() {
  if (!globalThis.testHost.turns) globalThis.testHost.unexpected = true
  return { resolveImageUrl: globalThis.testHost.resolveImageUrl, turns: globalThis.testHost.turns }
}
