import { useState } from 'react'
import { useApp } from '../state'
import type { KitIssue } from '@shared/ipc'

/** Error code of `check_kits` (Rust) → label; the detail (key=value, file, group) follows it as is. */
const LABEL: Record<string, string> = {
  folder_missing: 'Pasta em falta',
  slot_missing: 'Slot sem config.txt',
  file_missing: 'Ficheiro em falta',
  out_of_range: 'Valor fora do intervalo',
  group_unmapped: 'Grupo sem linha em map_comp.txt',
}

/** Settings → Exportação: read-only health check of the kit-server folders (map.txt → folders → config.txt → textures). */
export function KitCheck(): JSX.Element {
  const { teams, openTeam, notify } = useApp()
  const [issues, setIssues] = useState<KitIssue[] | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (): Promise<void> => {
    setBusy(true)
    try { setIssues(await window.kc.checkKits()) } catch (e) { notify('err', String((e as Error).message ?? e)) } finally { setBusy(false) }
  }
  const name = (id: number): string => teams.find((t) => t.id === id)?.name ?? `#${id}`
  return (
    <>
      <div className="set-row">
        <button className="btn small" disabled={busy} onClick={() => void run()} title="Lê o map.txt e as pastas do kit-server e aponta erros (nada é escrito)">Verificar kits</button>
        {issues && <span className="muted small">{issues.length ? <>{issues.length} <span>problemas</span></> : 'Sem problemas'}</span>}
      </div>
      {issues && issues.length > 0 && (
        <div className="muted small" style={{ maxHeight: 220, overflow: 'auto' }}>
          {issues.map((i, n) => {
            const team = teams.find((t) => t.id === i.teamId)
            return (
              <div key={n}>
                <span style={{ color: i.severity === 'error' ? 'var(--err, #ff6b6b)' : 'inherit' }}>{i.severity === 'error' ? '●' : '○'}</span>{' '}
                {team ? <a href="#" onClick={(e) => { e.preventDefault(); void openTeam(team, { fromGame: true }) }}>{name(i.teamId)}</a> : name(i.teamId)}
                {i.slot ? ` · ${i.slot}` : ''} · {LABEL[i.code] ?? i.code}: <code>{i.detail}</code>
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}
