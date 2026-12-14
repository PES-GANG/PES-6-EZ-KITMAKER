/** Import dialog for a `.kitlab` file: the team, which kits of the file go to which kit slot, and whether to use the
 *  file's crest / brand / sponsors. The kits become a new version of the team (Versões), not written to the game. */
import { useEffect, useMemo, useState } from 'react'
import type { TeamInfo } from '@shared/types'
import { useApp } from '../state'
import { ALL_SLOTS, SLOT_LABEL, type KitDesign } from '../model/design'
import { exportKitlab, importKitlabTemplates, importKitlabVersion, kitlabShareOk, slotFamily, useKitlabUi, type KitlabPick, type KitlabSource, type ParsedKitlab } from '../kitlab'
import { composeKit } from '../compositor/compose'
import { GkBadge } from './GkBadge'
import { canvasToDataUrl } from '../compositor/images'
import { kitPreview3d, draftThumb3d } from '../previews'
import { KitPreviewShots, previewName, type Shot } from './KitPreviewShots'
import { libraryBrands } from '../model/brands'
import { Snapshots } from './Snapshots'

/** Every kit in its own slot when it is free among the picks, else the next free one of its kind. */
function defaultSlots(file: ParsedKitlab): string[] {
  const used = new Set<string>()
  return file.kits.map((k) => {
    const s = used.has(k.slot) ? ALL_SLOTS.find((x) => slotFamily(x) === slotFamily(k.slot) && !used.has(x)) ?? k.slot : k.slot
    used.add(s)
    return s
  })
}

export function KitlabImportModal({ file, teamId, onClose }: { file: ParsedKitlab; teamId?: number; onClose: () => void }): JSX.Element {
  const { teams, notify, refreshTeams, library } = useApp()
  const brands = useMemo(() => libraryBrands(library), [library])
  // where the kits go: a team (new version) or the kit templates (Templates in the Kits tab)
  const [dest, setDest] = useState<'team' | 'templates'>(file.kind === 'templates' && teamId === undefined ? 'templates' : 'team')
  const [tplBrand, setTplBrand] = useState<string | null>(null) // null = each kit's brand from the file
  const [team, setTeam] = useState<TeamInfo | undefined>(() =>
    teams.find((t) => t.id === teamId) ?? (file.team ? teams.find((t) => t.name.toLowerCase() === file.team.toLowerCase()) : undefined))
  const [q, setQ] = useState('')
  const found = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (s ? teams.filter((t) => t.name.toLowerCase().includes(s) || String(t.id) === s) : teams).slice(0, 300)
  }, [teams, q])
  const [on, setOn] = useState<boolean[]>(() => file.kits.map(() => true))
  const [slots, setSlots] = useState<string[]>(() => defaultSlots(file))
  const anyCrest = file.kits.some((k) => k.crestId), anyBrand = file.kits.some((k) => k.brandId)
  const sponsors = file.kits.reduce((n, k) => n + k.sponsors, 0)
  const fileCrest = file.kits.map((k) => k.crestId).find(Boolean), fileBrand = file.kits.map((k) => k.brandId).find(Boolean)
  // the team's crest is usually the right one (a club's own file brings its own: same team name)
  const sameTeam = !!team && !!file.team && team.name.toLowerCase() === file.team.toLowerCase()
  const [crest, setCrest] = useState(sameTeam)
  const [brand, setBrand] = useState(true)
  const [withSponsors, setWithSponsors] = useState(true)
  const [name, setName] = useState('Importado: ' + file.name)
  const [imgs, setImgs] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<TeamInfo | null>(null)
  useEffect(() => {
    let live = true
    const key = 'kitlab:' + Math.random().toString(36).slice(2)
    void (async () => {
      for (const [i, k] of file.kits.entries()) {
        const img = await kitPreview3d(k.kit, file.assets, 'torso', key + i).catch(() => '')
        if (!live) return
        setImgs((v) => { const n = [...v]; n[i] = img; return n })
      }
    })()
    return () => { live = false }
  }, [file])
  useEffect(() => {
    const k = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose, busy])
  if (done) return <Snapshots team={done} onClose={onClose} />
  const picks: KitlabPick[] = file.kits.flatMap((_, i) => (on[i] ? [{ kit: i, slot: slots[i] }] : []))
  const dup = picks.find((p, i) => picks.findIndex((x) => x.slot === p.slot) !== i)
  const taken = new Set(team?.slots.map((s) => s.slot) ?? [])
  const doImportTemplates = async (): Promise<void> => {
    setBusy(true)
    try {
      const n = await importKitlabTemplates(file, picks.map((p) => p.kit), tplBrand ?? undefined)
      notify('ok', `${n} template(s) importado(s)`)
      useApp.setState((st) => ({ view: 'teams', teamsFilter: { ...st.teamsFilter, recent: false, tpl: '' } }))
      onClose()
    } catch (e) { notify('err', String((e as Error).message ?? e)) } finally { setBusy(false) }
  }
  const doImport = async (): Promise<void> => {
    if (dest === 'templates') return doImportTemplates()
    if (!team || !picks.length || dup) return
    setBusy(true)
    try {
      await importKitlabVersion(team, file, picks, { crest, brand, sponsors: withSponsors }, name, (m) => useApp.setState({ progress: m }))
      await refreshTeams()
      notify('ok', `${picks.length} kit(s) importado(s) numa versão nova de ${team.name}`)
      setDone(team)
    } catch (e) { notify('err', String((e as Error).message ?? e)) } finally { useApp.setState({ progress: '' }); setBusy(false) }
  }
  const Thumb = ({ id }: { id?: string }): JSX.Element | null => (id && file.assets[id] ? <img className="logo-thumb big" src={file.assets[id].dataUrl} alt="" title={file.assets[id].name} /> : null)
  return (
    <div className="modal-bg" onPointerDown={() => { if (!busy) onClose() }}>
      <div className="modal kitlab-import" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-head"><b>Importar .kitlab</b><span className="muted small"> · {file.name}{file.team && file.team !== file.name ? ' · ' + file.team : ''}</span><div className="grow" /><button className="btn ghost" disabled={busy} onClick={onClose}>✕</button></div>
        <div className="kitlab-opts pad">
          <div className="seg">
            <button className={dest === 'team' ? 'active' : ''} onClick={() => setDest('team')}>Numa equipa</button>
            <button className={dest === 'templates' ? 'active' : ''} onClick={() => setDest('templates')}>Como templates</button>
          </div>
          {dest === 'templates' ? (
            <div className="set-grid">
              <label>Marca</label>
              <select value={tplBrand ?? '\u0000'} onChange={(e) => setTplBrand(e.target.value === '\u0000' ? null : e.target.value)}>
                <option value={'\u0000'}>A de cada kit no ficheiro</option>
                <option value="">Sem marca</option>
                {brands.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
              </select>
            </div>
          ) : <div className="set-grid">
            <label>Equipa</label>
            <div className="kitlab-team">
              <input placeholder="Procurar equipa" value={q} onChange={(e) => setQ(e.target.value)} />
              <select value={team?.id ?? ''} onChange={(e) => setTeam(teams.find((t) => t.id === Number(e.target.value)))}>
                {!team && <option value="">— escolhe a equipa —</option>}
                {team && !found.includes(team) && <option value={team.id}>{team.name}</option>}
                {found.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.league}</option>)}
              </select>
            </div>
          </div>}
          <div className="kitlab-kits">
            {file.kits.map((k, i) => (
              <div key={i} className={'kitlab-kit' + (on[i] ? '' : ' off')}>
                <label className="check"><input type="checkbox" checked={on[i]} onChange={(e) => setOn((v) => v.map((x, j) => (j === i ? e.target.checked : x)))} /> {k.name ?? SLOT_LABEL[k.slot] ?? k.slot}</label>
                <div className="kitlab-prev">{imgs[i] ? <img src={imgs[i]} alt="" /> : imgs[i] === '' ? <span className="muted small">—</span> : <span className="spinner" />}</div>
                {dest === 'team' && <select value={slots[i]} disabled={!on[i]} title="Equipamento de destino" onChange={(e) => setSlots((v) => v.map((x, j) => (j === i ? e.target.value : x)))}>
                  {ALL_SLOTS.filter((s) => slotFamily(s) === slotFamily(k.slot)).map((s) => <option key={s} value={s}>{SLOT_LABEL[s] ?? s}</option>)}
                </select>}
                {dest === 'team' && on[i] && taken.has(slots[i]) && <span className="muted small">Substitui o que a equipa já tem</span>}
              </div>
            ))}
          </div>
          {dest === 'team' && anyCrest && (
            <label className="check kitlab-row">
              <input type="checkbox" checked={crest} onChange={(e) => setCrest(e.target.checked)} />
              <span className="grow">Usar o emblema do ficheiro</span><Thumb id={fileCrest} />
            </label>
          )}
          {dest === 'team' && anyBrand && (
            <label className="check kitlab-row">
              <input type="checkbox" checked={brand} onChange={(e) => setBrand(e.target.checked)} />
              <span className="grow">Usar a marca do ficheiro</span><Thumb id={fileBrand} />
            </label>
          )}
          {dest === 'team' && sponsors > 0 && (
            <label className="check kitlab-row">
              <input type="checkbox" checked={withSponsors} onChange={(e) => setWithSponsors(e.target.checked)} />
              <span className="grow">Importar os patrocinadores ({sponsors})</span>
            </label>
          )}
          {dest === 'team' && <div className="set-grid">
            <label>Nome da versão</label>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </div>}
          {dest === 'templates' ? <div className="muted small">Cada kit escolhido fica guardado como template (Kits → Templates), com o nome e as imagens do ficheiro.</div> : <div className="muted small">Os kits entram numa versão nova da equipa (Versões), com os outros equipamentos dela. O jogo só muda quando ativares essa versão. Sem a opção do emblema ou da marca, a posição, o tamanho e as cores ficam as do ficheiro, mas a imagem passa a ser a da equipa.</div>}
          {dest === 'team' && dup && <div className="kitlab-warn">Há dois kits para o mesmo equipamento ({SLOT_LABEL[dup.slot] ?? dup.slot}).</div>}
          {file.missingFonts.length > 0 && <div className="kitlab-warn">Tipos de letra que não estão instalados neste PC: {file.missingFonts.join(', ')}. O kit usa outro no lugar deles.</div>}
          {file.missingAssets > 0 && <div className="kitlab-warn">{file.missingAssets} imagem(ns) em falta no ficheiro.</div>}
          <div className="set-row"><div className="grow" /><button className="btn" disabled={busy} onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !picks.length || (dest === 'team' && (!team || !!dup))} onClick={doImport}>{busy ? <span className="spinner" /> : null} Importar</button></div>
        </div>
      </div>
    </div>
  )
}

/** The open .kitlab dialogs, for the whole app (topbar button, drag and drop, team cards, editor). */
export function KitlabDialogs(): JSX.Element | null {
  const { exp, imp } = useKitlabUi()
  if (imp) return <KitlabImportModal file={imp.file} teamId={imp.teamId} onClose={() => useKitlabUi.setState({ imp: null })} />
  if (exp) return <KitlabExportModal source={exp.source} initial={exp.keys} onClose={() => useKitlabUi.setState({ exp: null })} />
  return null
}

/** Which kits (of a team, or templates) go into one `.kitlab`. */
function KitlabExportModal({ source, initial, onClose }: { source: KitlabSource; initial: string[]; onClose: () => void }): JSX.Element {
  const notify = useApp((s) => s.notify)
  const all = source.items.map((it) => it.key)
  const [sel, setSel] = useState<Set<string>>(() => new Set(initial.length ? initial : all))
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [template, setTemplate] = useState(false)
  const [previews, setPreviews] = useState(false)
  const [shooting, setShooting] = useState<{ kits: KitDesign[]; done: (shots: Shot[], error?: unknown) => void } | null>(null)
  const shoot = (kits: KitDesign[]): Promise<Shot[]> => new Promise((res, rej) => {
    if (!kits.length) return res([])
    setShooting({ kits, done: (shots, error) => { setShooting(null); if (error) rej(error); else res(shots) } })
  })
  useEffect(() => {
    let live = true
    void (async () => {
      for (const it of source.items) {
        const t = await composeKit(it.kit, source.assets, { scale: 0.5 }).then((c) => draftThumb3d(c, Number(it.kit.config.Collar) || 66)).catch(() => '')
        if (!live) return
        setThumbs((v) => ({ ...v, [it.key]: t }))
      }
    })()
    return () => { live = false }
  }, [source])
  useEffect(() => {
    const k = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  const toggle = (s: string): void => setSel((v) => { const n = new Set(v); if (n.has(s)) n.delete(s); else n.add(s); return n })
  const go = async (): Promise<void> => {
    if (!(await kitlabShareOk())) return
    setBusy(true)
    try {
      const keys = all.filter((k) => sel.has(k))
      const shots = previews && source.kind === 'team' ? await shoot(source.items.filter((it) => sel.has(it.key) && previewName(it.kit.slot)).map((it) => it.kit)) : []
      const r = await exportKitlab(source, keys, await window.kc.getVersion(), template, shots)
      if (r.path) { notify('ok', `${sel.size} kit(s) exportado(s): ${r.path}`); onClose() }
    } catch (e) { notify('err', String((e as Error).message ?? e)) } finally { setBusy(false) }
  }
  return (
    <div className="modal-bg" onPointerDown={onClose}>
      <div className="modal kitlab-import" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-head"><b>Exportar .kitlab</b><span className="muted small"> · {source.name}</span><div className="grow" /><button className="btn ghost" onClick={onClose}>✕</button></div>
        <div className="kitlab-opts pad">
          <div className="muted small">Escolhe os equipamentos: ficam todos num só ficheiro .kitlab, com o emblema, a marca e as imagens que usam.</div>
          <div className="kitlab-kits">
            {source.items.map((it) => (
              <label key={it.key} className={'kitlab-kit' + (sel.has(it.key) ? '' : ' off')}>
                <span className="check"><input type="checkbox" checked={sel.has(it.key)} onChange={() => toggle(it.key)} /> {it.label}</span>
                <div className="kitlab-prev">{thumbs[it.key] ? <img src={thumbs[it.key]} alt="" /> : thumbs[it.key] === '' ? <span className="muted small">—</span> : <span className="spinner" />}<GkBadge slot={it.kit.slot} /></div>
              </label>
            ))}
          </div>
          <label className="check" title="Leva só o desenho, a marca (peito, mangas, calções e meias) e os números / nome (incluindo o ficheiro .ftex): sem emblema, patrocinadores nem outros símbolos">
            <input type="checkbox" checked={template} onChange={(e) => setTemplate(e.target.checked)} /> Exportar como template (sem emblema nem patrocinadores)
          </label>
          {source.kind === 'team' && (
            <label className="check" title="Cria uma pasta com o nome da equipa com o .kitlab e 3 PNG por equipamento: camisola de frente (1_1), de trás (1_2) e equipamento completo (1_3), com nome, número e emblema da competição. As versões ficam de fora">
              <input type="checkbox" checked={previews} onChange={(e) => setPreviews(e.target.checked)} /> Guardar previews 3D em PNG
            </label>
          )}
          {shooting && <KitPreviewShots kits={shooting.kits} assets={source.assets} teamId={source.teamId ?? -1} done={shooting.done} />}
          <div className="set-row">
            <button className="btn small" onClick={() => setSel(new Set(all))}>Todos</button>
            <button className="btn small" onClick={() => setSel(new Set())}>Nenhum</button>
            <div className="grow" />
            <button className="btn" onClick={onClose}>Cancelar</button>
            <button className="btn primary" disabled={busy || !sel.size} onClick={go}>Exportar</button>
          </div>
        </div>
      </div>
    </div>
  )
}
