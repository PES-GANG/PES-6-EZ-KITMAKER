/** Sliding indicator for the top nav and every `.seg`: measures the active button and publishes --ind-x / --ind-w on the container (CSS does the animation). */
function place(c: HTMLElement, sel: string): void {
  const b = c.querySelector<HTMLElement>(sel)
  if (!b || !b.offsetWidth) { c.removeAttribute('data-ind'); return }
  c.style.setProperty('--ind-x', b.offsetLeft + 'px')
  c.style.setProperty('--ind-w', b.offsetWidth + 'px')
  if (!c.hasAttribute('data-ind')) { void c.offsetWidth; c.setAttribute('data-ind', '1') }
}

export function installSliders(): void {
  let raf = 0
  const run = (): void => {
    raf = 0
    document.querySelectorAll<HTMLElement>('nav').forEach((c) => place(c, '.nav.active'))
    document.querySelectorAll<HTMLElement>('.seg').forEach((c) => place(c, 'button.active'))
  }
  const queue = (): void => { if (!raf) raf = requestAnimationFrame(run) }
  new MutationObserver(queue).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'disabled'] })
  window.addEventListener('resize', queue)
  queue()
}
