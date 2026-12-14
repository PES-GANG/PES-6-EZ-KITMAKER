import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'

/** In-app replacements for window.confirm / window.prompt (same look as the rest of the UI, translated by the i18n layer). */
type Req = { kind: 'confirm'; text: string; ok: string; danger: boolean; done: (v: boolean) => void }
  | { kind: 'prompt'; text: string; def: string; done: (v: string | null) => void }

let push: ((r: Req) => void) | null = null

export function askConfirm(text: string, opts: { ok?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((done) => { if (push) push({ kind: 'confirm', text, ok: opts.ok ?? 'Continuar', danger: !!opts.danger, done }); else done(window.confirm(text)) })
}

export function askPrompt(text: string, def = ''): Promise<string | null> {
  return new Promise((done) => { if (push) push({ kind: 'prompt', text, def, done }); else done(window.prompt(text, def)) })
}

/** Mounted once in App. Requests queue up; one dialog shows at a time. */
export function DialogHost(): JSX.Element | null {
  const [queue, setQueue] = useState<Req[]>([])
  const [val, setVal] = useState('')
  useEffect(() => { push = (r) => setQueue((q) => [...q, r]); return () => { push = null } }, [])
  const cur = queue[0]
  useEffect(() => { if (cur?.kind === 'prompt') setVal(cur.def) }, [cur])
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (cur?.kind === 'prompt') setTimeout(() => inputRef.current?.select(), 0) }, [cur])
  const finish = (ok: boolean): void => {
    if (!cur) return
    if (cur.kind === 'confirm') cur.done(ok); else cur.done(ok ? val : null)
    setQueue((q) => q.slice(1))
  }
  // Esc cancels; captured so the modal underneath does not also close
  useEffect(() => {
    if (!cur) return
    const h = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish(false) } }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  })
  if (!cur) return null
  return (
    <div className="modal-bg dialog-bg" onPointerDown={() => finish(false)}>
      <div className="modal dialog" role="dialog" aria-modal="true" onPointerDown={(e) => e.stopPropagation()}>
        <div className="dialog-text">{t(cur.text)}</div>
        {cur.kind === 'prompt' && (
          <input ref={inputRef} className="dialog-input" value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') finish(true) }} />
        )}
        <div className="modal-foot">
          <div className="grow" />
          <button className="btn" onClick={() => finish(false)}>Cancelar</button>
          <button className={'btn ' + (cur.kind === 'confirm' && cur.danger ? 'danger-fill' : 'primary')} autoFocus={cur.kind === 'confirm'} onClick={() => finish(true)}>{cur.kind === 'confirm' ? cur.ok : 'OK'}</button>
        </div>
      </div>
    </div>
  )
}
