import { Fragment, useEffect, useMemo, useRef, useState } from 'react'

const cache = new Map<string, Promise<string | null>>()
/** After an edit: a tab that is opened again starts at version 0 and would show the picture from before. */
export const forgetPreviews = (): void => cache.clear()
/** What the tab had open: the kit colours dialog loads the team in the editor, which unmounts the tab, so it comes back to this. */
export const mem: { sel: number | null; team: number | null; colors: boolean } = { sel: null, team: null, colors: false }
export type PrevKind = 'stadium' | 'ball' | 'logo' | 'badge' | 'coach' | 'emblem' | 'scoreboard'

/** Preview (PNG data URL) of a stadium, ball, competition logo, badge, coach photo or crest; `ver` forces a reload after an edit. */
export function Prev({ kind, id, ver = 0, size = 96, fill }: { kind: PrevKind; id: string; ver?: number; size?: number; fill?: boolean }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [vis, setVis] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setVis(true); o.disconnect() } })
    o.observe(el)
    return () => o.disconnect()
  }, [])
  useEffect(() => {
    if (!vis) return
    const k = `${kind}:${id}:${ver}`
    let p = cache.get(k)
    if (!p) { p = window.kc.compPreview(kind, id).catch(() => null); cache.set(k, p) }
    let alive = true
    setSrc(null)
    p.then((u) => { if (alive) setSrc(u) })
    return () => { alive = false }
  }, [vis, kind, id, ver])
  const wide = kind === 'stadium'
  return <div ref={ref} className="comp-prev" style={fill ? { width: '100%', aspectRatio: '3 / 1' } : { width: wide ? size * 1.5 : size, height: size }}>{src ? <img src={src} alt="" /> : <span className="muted small">{vis ? 'sem imagem' : ''}</span>}</div>
}

export interface Item { key: string; label: string; sub?: string; node?: JSX.Element; group?: string }
/** Groups that go last in a grouped picker. */
const LAST = ['Estádios comuns', 'Seleções', 'Sem país', 'Outros']
const INTL: Record<string, string> = { 'Competições internacionais (seleções)': 'Internacionais Seleções', 'Competições internacionais (clubes)': 'Internacionais Clubes' }
export function PickModal({ title, items, onPick, onClose, wide }: { title: string; items: Item[]; onPick: (key: string) => void; onClose: () => void; wide?: boolean }): JSX.Element {
  const [q, setQ] = useState('')
  const list = useMemo(() => { const n = q.trim().toLowerCase(); return n ? items.filter((i) => (i.label + ' ' + (i.sub ?? '')).toLowerCase().includes(n)) : items }, [q, items])
  const groups = useMemo(() => {
    const m = new Map<string, Item[]>()
    for (const i of list) m.set(i.group ?? '', [...(m.get(i.group ?? '') ?? []), i])
    const rank = (g: string): number => (g in INTL ? -2 + Object.keys(INTL).indexOf(g) : LAST.includes(g) ? 1 + LAST.indexOf(g) : 0)
    return [...m.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0], 'pt'))
  }, [list])
  return (
    <div className="modal-bg" onPointerDown={onClose}>
      <div className="modal" onPointerDown={(e) => e.stopPropagation()} style={{ width: 760, maxWidth: '92vw' }}>
        <div className="modal-head"><b>{title}</b><input className="search comp-pick-search" placeholder="Pesquisar…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /><button className="btn ghost" onClick={onClose}>✕</button></div>
        <div className={'comp-pick-grid' + (wide ? ' comp-pick-wide' : '')}>
          {groups.map(([g, l]) => (
            <Fragment key={g}>
              {g && <div className="comp-pick-group">{INTL[g] ?? g}</div>}
              {l.map((i) => (
                <button key={i.key} className="comp-pick" onClick={() => onPick(i.key)} title={i.sub}>
                  {i.node}
                  <span>{i.label}</span>
                </button>
              ))}
            </Fragment>
          ))}
          {!list.length && <div className="muted" style={{ padding: 16 }}>Sem resultados.</div>}
        </div>
      </div>
    </div>
  )
}

/** Preview + "choose image" / "restore original" buttons of a logo, badge or crest. */
export function ImagePick({ kind, id, ver, has, label, onPick, onClear }: { kind: PrevKind; id: string; ver: number; has: boolean; label: string; onPick: (path: string) => void; onClear: () => void }): JSX.Element {
  return (
    <div className="comp-img-row">
      <Prev kind={kind} id={id} ver={ver} size={88} />
      <div className="comp-img-btns">
        <button className="btn small" onClick={async () => { const f = await window.kc.pickFiles([{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }]); if (f[0]) onPick(f[0]) }}>{label}</button>
        {has && <button className="btn small ghost" onClick={onClear}>Repor original</button>}
        <span className="muted small">{has ? 'Personalizado' : 'Original do jogo'}</span>
      </div>
    </div>
  )
}
