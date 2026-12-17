function placeToolbarSlot(slot) {
  const bar = slot.parentElement
  if (!bar?.matches('.toolbar, .composer-toolbar, .composer-actions, .composer-footer, .toolbar-left')) return () => {}
  function align() {
    if (!bar.contains(slot)) {
      if (!bar.isConnected || slot.isConnected || !slot.parentElement?.matches('.toolbar-left')) return
      bar.append(slot)
    }
    const [left = bar, extraGroup] = bar.querySelectorAll(':scope > .toolbar-left')
    if (extraGroup) return
    const [prompt, extraPrompt] = left.querySelectorAll(':scope > .xtools-prompt-trigger')
    const [pill, extraPill] = left.querySelectorAll(':scope > .perm-pill')
    if (extraPrompt || extraPill || (!prompt && !pill)) return
    const neighbor = prompt ? prompt.nextElementSibling : pill.previousElementSibling
    if (neighbor === slot) return
    const before = prompt ? prompt.nextSibling : pill
    if (typeof left.moveBefore === 'function' && left.isConnected === slot.isConnected) left.moveBefore(slot, before)
    else left.insertBefore(slot, before)
  }
  align()
  const order = new MutationObserver(records => {
    if (records.some(({ target }) => target === bar || (target.parentElement === bar && target.matches('.toolbar-left')))) align()
  })
  order.observe(bar, { childList:true, subtree:true })
  return () => order.disconnect()
}

