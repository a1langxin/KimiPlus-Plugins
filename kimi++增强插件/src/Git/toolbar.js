function placeToolbarSlot(slot) {
  const bar = slot.closest('.toolbar, .composer-toolbar, .composer-actions, .composer-footer')
  if (!bar) return () => {}
  function align() {
    if (!bar.isConnected) return
    const left = bar.querySelector(':scope > .toolbar-left') || bar
    const topOf = el => {
      let node = el
      while (node && node.parentElement !== left) node = node.parentElement
      return node
    }
    const anchor = left.querySelector('.perm-pill') || left.querySelector('.composer-attach')
    const reference = anchor && topOf(anchor)
    const before = reference ? reference.nextSibling : (left === bar ? null : left.firstChild)
    if (slot.parentElement === left && (reference ? slot.previousElementSibling === reference : slot.nextSibling === before)) return
    if (typeof left.moveBefore === 'function' && left.isConnected === slot.isConnected) left.moveBefore(slot, before)
    else left.insertBefore(slot, before)
  }
  align()
  const order = new MutationObserver(() => align())
  order.observe(bar, { childList:true, subtree:true })
  return () => order.disconnect()
}
