/** Right-click on a guide: its tag and the textures it shows on. */
import { useEffect, useState } from 'react'
import { GUIDE_PARTS, useGuides, type Guide, type GuidePart } from './guides'

export function GuidePopup({ id, x, y, onClose }: { id: string; x: number; y: number; onClose: () => void }): JSX.Element | null {
  const guide = useGuides((s) => s.list.find((g) => g.id === id))
  const [label, setLabel] = useState(guide?.label ?? '')
  useEffect(() => setLabel(guide?.label ?? ''), [id, guide?.label])
  if (!guide) return null
  const change = (patch: Partial<Guide>): void => { const s = useGuides.getState(); s.setList(s.list.map((g) => (g.id === id ? { ...g, ...patch } : g))) }
  const commit = (): void => { if (label.trim() !== guide.label) change({ label: label.trim() }) }
  const parts = guide.parts ?? GUIDE_PARTS.map(([p]) => p)
  const toggle = (p: GuidePart, on: boolean): void => {
    const next = GUIDE_PARTS.map(([q]) => q).filter((q) => (q === p ? on : parts.includes(q)))
    change({ parts: next.length === GUIDE_PARTS.length ? undefined : next })
  }
  return (
    <div className="guide-pop pop-body" style={{ left: x, top: y }} onContextMenu={(e) => e.preventDefault()}>
      <input autoFocus value={label} placeholder="Etiqueta" aria-label="Etiqueta" maxLength={30} onChange={(e) => setLabel(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { commit(); onClose() } else if (e.key === 'Escape') onClose() }} />
      <div className="muted small">Aparece em</div>
      {GUIDE_PARTS.map(([p, name]) => <label key={p} className="check"><input type="checkbox" checked={parts.includes(p)} onChange={(e) => toggle(p, e.target.checked)} /> {name}</label>)}
      <div className="btn-row">
        <button className="btn small" onClick={() => { commit(); onClose() }}>Fechar</button>
        <button className="btn small ghost" onClick={() => { const s = useGuides.getState(); s.setList(s.list.filter((g) => g.id !== id)); onClose() }}>Apagar guia</button>
      </div>
    </div>
  )
}
