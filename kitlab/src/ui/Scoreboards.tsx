/**
 * "Scoreboards" tab: opens a scoreboard pack of the game (the AFP files behind the scoreboard, pause menu, lineups...), shows its
 * textures with the named plates (UV rectangles) over them, and lets the user make an editable copy (KitCreator_*), replace a
 * texture with a PNG of the same size, and edit the plates (rectangle, colours) and the shapes (vertices) of the copy.
 * The game's own packs are never written.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CompCatalog, SbFile, SbInspect, SbTeamColor, SbVariant } from '@shared/ipc'
import { useApp } from '../state'
import { askPrompt } from './dialogs'
import { Section } from './common'
import { PlateDrag, PlateEditor, ShapeEditor } from './ScoreboardEdit'
import { SceneView } from './ScoreboardScene'
import { ScenarioView } from './ScoreboardScenarios'
import { fileName } from './sbNames'

const OWN = 'KitCreator_'
const KINDS: Record<string, string> = { teams_color: 'Cores das duas equipas', lineup_color: 'Cor da equipa da casa (formação)', contrast_names: 'Contraste do nome', contrast_color: 'Cores e contraste', contrast_names_teams: 'Contraste por equipas', flag_teams: 'Duas equipas em concreto' }
/** `teams_color/red/blue` → "Cores das duas equipas: red × blue". */
function variantName(v: SbVariant): string {
  const p = v.path.split('/').slice(1)
  return `${KINDS[v.kind] ?? v.kind}: ${v.kind === 'teams_color' || v.kind === 'flag_teams' ? p.join(' × ') : p.join(' · ')} (${v.files})`
}
type NewVariant = { kind: 'teams_color' | 'lineup_color' | 'contrast_names'; a: string; b: string; fgh: string; fga: string }
const nvPath = (n: NewVariant): string => (n.kind === 'teams_color' ? `teams_color/${n.a}/${n.b}` : n.kind === 'lineup_color' ? `lineup_color/${n.a}` : `contrast_names/${n.fgh}_${n.fga}`)

export function Scoreboards(): JSX.Element {
  const { notify } = useApp()
  const [cat, setCat] = useState<CompCatalog | null>(null)
  const [q, setQ] = useState('')
  const [folder, setFolder] = useState<string | null>(null)
  const [files, setFiles] = useState<SbFile[]>([])
  const [rel, setRel] = useState<string | null>(null)
  const [insp, setInsp] = useState<SbInspect | null>(null)
  const [tex, setTex] = useState(0)
  const [img, setImg] = useState<string | null>(null)
  const [selUv, setSelUv] = useState<number | null>(null)
  const [showUvs, setShowUvs] = useState(true)
  const [mode, setMode] = useState<'cena' | 'cenario' | 'textura'>('cena')
  const [shapeSel, setShapeSel] = useState<number | null>(null)
  const [draft, setDraft] = useState<[number, number, number, number] | null>(null) // rectangle being typed for the selected plate
  const [busy, setBusy] = useState(false)
  const [variants, setVariants] = useState<SbVariant[]>([])
  const [baseFiles, setBaseFiles] = useState<SbFile[]>([])
  const [colors, setColors] = useState<SbTeamColor[]>([])
  const [nv, setNv] = useState<NewVariant | null>(null)
  const [addRel, setAddRel] = useState('')
  const seq = useRef(0)
  const base = folder ? folder.split('/')[0] : null // `folder` may name a variant of the pack: <pack>/teams_color/red/blue
  const variant = folder && base && folder.length > base.length ? folder.slice(base.length + 1) : ''

  const err = useCallback((e: unknown) => notify('err', String((e as Error)?.message ?? e)), [notify])
  const reloadList = useCallback(async () => { try { setCat(await window.kc.compList()) } catch (e) { err(e) } }, [err])
  useEffect(() => { void reloadList() }, [reloadList])
  useEffect(() => { window.kc.sbTeamColors().then(setColors).catch(() => setColors([])) }, [])

  const openPack = useCallback(async (f: string, keepRel?: string | null) => {
    setFolder(f); setRel(null); setInsp(null); setImg(null); setSelUv(null) // rel null: no inspection with the previous pack's file name
    try {
      const list = await window.kc.sbFiles(f)
      setFiles(list)
      const b = f.split('/')[0]
      if (b === f) setBaseFiles(list)
      setVariants(await window.kc.sbVariants(b).catch(() => []))
      const pick = (keepRel && list.find((x) => x.rel === keepRel)?.rel) || list.find((x) => x.rel === 'licence/game2dPes.bin')?.rel || list[0]?.rel || null
      setRel(pick)
    } catch (e) { err(e); setFiles([]); setRel(null) }
  }, [err])

  // inspect the chosen file
  useEffect(() => {
    if (!folder || !rel) return
    let live = true
    setInsp(null); setSelUv(null); setShapeSel(null)
    window.kc.sbInspect(folder, rel).then((i) => {
      if (!live) return
      setInsp(i)
      setMode(i.scenes.length ? 'cena' : 'textura')
      // open the biggest texture first: it is the one with the plates
      setTex(i.textures.reduce((b, x, k) => (x.width * x.height > i.textures[b].width * i.textures[b].height ? k : b), 0))
    }).catch((e) => { if (live) err(e) })
    return () => { live = false }
  }, [folder, rel, err])

  // texture image
  useEffect(() => {
    if (!folder || !rel || !insp || !insp.textures[tex]) return
    const my = ++seq.current
    setImg(null)
    window.kc.sbTexture(folder, rel, tex).then((u) => { if (seq.current === my) setImg(u) }).catch((e) => { if (seq.current === my) err(e) })
  }, [folder, rel, insp, tex, err])

  const groups = useMemo(() => {
    const n = q.trim().toLowerCase()
    const m = new Map<string, NonNullable<typeof cat>['scoreboards']>()
    for (const s of cat?.scoreboards ?? []) {
      if (n && !(s.name + ' ' + s.folder + ' ' + s.group).toLowerCase().includes(n)) continue
      const g = s.folder.startsWith(OWN) ? 'Os meus packs' : s.group || 'Outros'
      m.set(g, [...(m.get(g) ?? []), s])
    }
    return [...m.entries()].sort((a, b) => (a[0] === 'Os meus packs' ? -1 : b[0] === 'Os meus packs' ? 1 : a[0].localeCompare(b[0])))
  }, [cat, q])

  const own = !!folder && folder.startsWith(OWN)
  const t = insp?.textures[tex]
  const uvs = useMemo(() => (insp?.uvs ?? []).filter((u) => u.tex === tex), [insp, tex])
  const sel = uvs.find((u) => u.index === selUv) ?? null
  const shape = insp?.shapes.find((x) => x.index === shapeSel) ?? null
  useEffect(() => { setDraft(null) }, [selUv, tex])
  /** After an edit: read the file again (the image follows, because it depends on the inspection). */
  const reloadInsp = useCallback(async () => {
    if (!folder || !rel) return
    setInsp(await window.kc.sbInspect(folder, rel))
  }, [folder, rel])

  const run = async (f: () => Promise<void>): Promise<void> => { setBusy(true); try { await f() } catch (e) { err(e) } finally { setBusy(false) } }
  const makeCopy = (): Promise<void> => run(async () => {
    if (!base) return
    const name = await askPrompt('Nome do novo pack (fica em content\\scoreboards\\KitCreator_…):', base + ' editado')
    if (!name) return
    const nf = await window.kc.sbMakeCopy(base, name)
    await reloadList(); await openPack(nf, rel)
    notify('ok', 'Cópia criada: já podes escolhê-la em Competições › Scoreboard')
  })
  /** New pack: a copy of the open pack (or the game pack with most files) that can be edited. */
  const newPack = (): Promise<void> => run(async () => {
    const from = base ?? cat?.scoreboards.find((s) => !s.folder.startsWith(OWN))?.folder
    if (!from) return
    const name = await askPrompt('Nome do novo scoreboard (parte de uma cópia de ' + from + '):', 'O meu scoreboard')
    if (!name) return
    const nf = await window.kc.sbMakeCopy(from, name)
    await reloadList(); await openPack(nf, rel)
    notify('ok', 'Scoreboard criado: já podes escolhê-lo em Competições › Scoreboard')
  })
  const importPack = (zip: boolean): Promise<void> => run(async () => {
    const p = zip ? (await window.kc.pickFiles([{ name: 'Scoreboard (.zip)', extensions: ['zip'] }]))[0] : await window.kc.pickFolder('Pasta do scoreboard')
    if (!p) return
    const base = (p.split(/[\\/]/).filter(Boolean).pop() ?? 'importado').replace(/\.zip$/i, '')
    const name = await askPrompt('Nome do scoreboard importado (fica em content\\scoreboards\\KitCreator_…):', base)
    if (!name) return
    const nf = await window.kc.sbImport(p, name)
    await reloadList(); await openPack(nf)
    notify('ok', 'Scoreboard importado: já podes escolhê-lo em Competições › Scoreboard')
  })
  const createVariant = (): Promise<void> => run(async () => {
    if (!base || !nv || !rel) return
    const path = nvPath(nv)
    await window.kc.sbAddVariantFile(base, path, rel)
    setNv(null)
    await openPack(`${base}/${path}`, rel)
    notify('ok', 'Variante criada: edita os ficheiros dela como no pack normal')
  })
  const addToVariant = (): Promise<void> => run(async () => {
    if (!base || !variant || !addRel) return
    await window.kc.sbAddVariantFile(base, variant, addRel)
    await openPack(folder ?? base, addRel)
    setAddRel('')
  })
  const replace = (): Promise<void> => run(async () => {
    if (!folder || !rel || !t) return
    const [p] = await window.kc.pickFiles([{ name: 'Imagem PNG', extensions: ['png'] }])
    if (!p) return
    await window.kc.sbReplaceTexture(folder, rel, tex, p)
    notify('ok', 'Textura substituída')
    const u = await window.kc.sbTexture(folder, rel, tex); setImg(u)
  })
  const exportPng = (): Promise<void> => run(async () => {
    if (!folder || !rel || !t) return
    const p = await window.kc.sbExportTexture(folder, rel, tex)
    if (p) notify('ok', 'Textura guardada')
  })

  return (
    <div className="teams">
      <aside className="leagues comp-leagues">
        <input className="search comp-search" placeholder="Pesquisar pack…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="sb-pack-actions">
          <button className="btn small primary" disabled={busy} title="Cria um scoreboard teu a partir do pack aberto" onClick={() => void newPack()}>Novo…</button>
          <button className="btn small" disabled={busy} title="Importa uma pasta de scoreboard" onClick={() => void importPack(false)}>Importar pasta…</button>
          <button className="btn small" disabled={busy} title="Importa um scoreboard em .zip" onClick={() => void importPack(true)}>Importar .zip…</button>
        </div>
        {groups.map(([g, l]) => (
          <div key={g} className="country">
            <div className="muted small" style={{ padding: '6px 10px 2px' }}>{g}</div>
            {l.map((s) => (
              <button key={s.folder} className={'league sub' + (base === s.folder ? ' active' : '')} title={s.folder} onClick={() => void openPack(s.folder)}>
                <span className="grow">{s.name}</span>
              </button>
            ))}
          </div>
        ))}
      </aside>
      <section className="team-list">
        <div className="toolbar">
          <b>{base ?? 'Scoreboards'}</b>
          {own && <span className="muted small">pack editável</span>}
          <div className="grow" />
          {base && !own && <button className="btn small" disabled={busy} title="Copia o pack para content\scoreboards\KitCreator_… para o poderes alterar" onClick={() => void makeCopy()}>Criar cópia editável…</button>}
          {t && <button className="btn small" disabled={busy} onClick={() => void exportPng()}>Exportar textura…</button>}
          {t && own && <button className="btn small primary" disabled={busy || !t.editable} title={t.format === 'A8' ? 'Máscara de 8 bits: usa a transparência do PNG (ou o brilho, se for opaco)' : `PNG de ${t.width}×${t.height} px`} onClick={() => void replace()}>Substituir textura…</button>}
        </div>
        {!folder && <div className="comp-body"><div className="muted">Escolhe um pack à esquerda para ver as texturas e as placas do scoreboard, do menu de pausa e das formações.</div></div>}
        {folder && (
          <div className="comp-body">
            <div className="sb-variantbar">
              <span className="muted small" title="O jogo escolhe a variante pelas cores das equipas (team_colors.ini) e pelo contraste dos equipamentos">Variante</span>
              <select value={variant} onChange={(e) => void openPack(e.target.value ? `${base}/${e.target.value}` : base ?? '', rel)}>
                <option value="">Padrão (todas as equipas)</option>
                {variants.map((v) => <option key={v.path} value={v.path}>{variantName(v)}</option>)}
              </select>
              {own && <button className="btn small" disabled={busy || !rel} onClick={() => setNv(nv ? null : { kind: 'teams_color', a: colors[0]?.color ?? '', b: colors[0]?.color ?? '', fgh: 'LightHome', fga: 'LightAway' })}>Nova variante…</button>}
              {own && variant && baseFiles.some((f) => !files.some((x) => x.rel === f.rel)) && (
                <>
                  <select value={addRel} onChange={(e) => setAddRel(e.target.value)}>
                    <option value="">Ficheiro do pack…</option>
                    {baseFiles.filter((f) => !files.some((x) => x.rel === f.rel)).map((f) => <option key={f.rel} value={f.rel}>{fileName(f.rel)}</option>)}
                  </select>
                  <button className="btn small" disabled={busy || !addRel} onClick={() => void addToVariant()}>Adicionar à variante</button>
                </>
              )}
            </div>
            {nv && own && (
              <div className="sb-variantform">
                <select value={nv.kind} onChange={(e) => setNv({ ...nv, kind: e.target.value as NewVariant['kind'] })}>
                  <option value="teams_color">Cores das duas equipas (casa × fora)</option>
                  <option value="lineup_color">Cor da equipa da casa (formação)</option>
                  <option value="contrast_names">Contraste do nome (claro / escuro)</option>
                </select>
                {nv.kind !== 'contrast_names' && (
                  <select value={nv.a} onChange={(e) => setNv({ ...nv, a: e.target.value })} title="Cor da equipa da casa">
                    {colors.map((c) => <option key={c.color} value={c.color}>{c.color} · casa</option>)}
                  </select>
                )}
                {nv.kind === 'teams_color' && (
                  <select value={nv.b} onChange={(e) => setNv({ ...nv, b: e.target.value })} title="Cor da equipa de fora">
                    {colors.map((c) => <option key={c.color} value={c.color}>{c.color} · fora</option>)}
                  </select>
                )}
                {nv.kind === 'contrast_names' && (
                  <>
                    <select value={nv.fgh} onChange={(e) => setNv({ ...nv, fgh: e.target.value })}><option value="LightHome">Casa: texto claro (fundo escuro)</option><option value="DarkHome">Casa: texto escuro (fundo claro)</option></select>
                    <select value={nv.fga} onChange={(e) => setNv({ ...nv, fga: e.target.value })}><option value="LightAway">Fora: texto claro (fundo escuro)</option><option value="DarkAway">Fora: texto escuro (fundo claro)</option></select>
                  </>
                )}
                <button className="btn small primary" disabled={busy || !rel} onClick={() => void createVariant()}>Criar a partir do ficheiro aberto</button>
                <div className="muted small">As cores vêm do team_colors.ini do jogo ({colors.length} cores; ex.: {colors.slice(0, 5).map((c) => c.color).join(', ')}). Equipas sem cor ficam «Unknown». O jogo só usa a variante se o ficheiro existir nela.</div>
              </div>
            )}
            <div className="sb-files">
              {files.map((f) => (
                <button key={f.rel} className={'btn small' + (rel === f.rel ? ' primary' : ' ghost')} title={`${f.rel} · ${(f.size / 1048576).toFixed(1)} MB`} onClick={() => setRel(f.rel)}>
                  {fileName(f.rel)}
                </button>
              ))}
            </div>
            {insp && insp.scenes.length > 0 && insp.textures.length > 0 && (
              <div className="sb-files">
                <button className={'btn small' + (mode === 'cena' ? ' primary' : ' ghost')} onClick={() => setMode('cena')}>Ecrãs</button>
                <button className={'btn small' + (mode === 'cenario' ? ' primary' : ' ghost')} onClick={() => setMode('cenario')}>Cenários do jogo</button>
                <button className={'btn small' + (mode === 'textura' ? ' primary' : ' ghost')} onClick={() => setMode('textura')}>Texturas e placas</button>
              </div>
            )}
            {insp && mode === 'cena' && insp.scenes.length > 0 && folder && rel && <SceneView folder={folder} rel={rel} scenes={insp.scenes} />}
            {mode === 'cenario' && folder && <ScenarioView folder={folder} />}
            {insp && mode !== 'cenario' && (mode === 'textura' || !insp.scenes.length) && insp.textures.length > 0 && (
              <div className="sb-files">
                {insp.textures.map((x) => (
                  <button key={x.index} className={'btn small' + (tex === x.index ? ' primary' : ' ghost')} onClick={() => { setTex(x.index); setSelUv(null) }}>
                    {x.name} · {x.width}×{x.height} · {x.format}
                  </button>
                ))}
                <label className="small muted" style={{ marginLeft: 'auto' }}><input type="checkbox" checked={showUvs} onChange={(e) => setShowUvs(e.target.checked)} /> Mostrar placas</label>
              </div>
            )}
            {(mode === 'textura' || (mode !== 'cenario' && !insp?.scenes.length)) && <div className="sb-stage">
              <div className="sb-view checker-bg">
                {t && (
                  <div className="sb-frame" style={{ aspectRatio: `${t.width} / ${t.height}` }}>
                    {img ? <img src={img} alt="" draggable={false} /> : <div className="muted sb-wait">A carregar…</div>}
                    {showUvs && t && uvs.map((u) => {
                      const [x1, y1, x2, y2] = u.index === selUv && draft ? draft : [u.x1, u.y1, u.x2, u.y2]
                      return (
                        <button key={u.index} className={'sb-uv' + (u.index === selUv ? ' on' : '')} title={u.name ?? `UV ${u.index}`}
                          style={{ left: `${(x1 / t.width) * 100}%`, top: `${(y1 / t.height) * 100}%`, width: `${((x2 - x1) / t.width) * 100}%`, height: `${((y2 - y1) / t.height) * 100}%` }}
                          onClick={() => { setSelUv(u.index === selUv ? null : u.index); setShapeSel(null) }} />
                      )
                    })}
                    {showUvs && own && t.format === 'ARGB' && sel && folder && (
                      <PlateDrag rect={draft ?? [sel.x1, sel.y1, sel.x2, sel.y2]} w={t.width} h={t.height} onDraft={setDraft} />
                    )}
                  </div>
                )}
              </div>
              <div className="sb-side">
                <Section title={`Placas (${uvs.length})`}>
                  <div className="sb-uvlist">
                    {uvs.map((u) => (
                      <button key={u.index} className={'sb-uvrow' + (u.index === selUv ? ' on' : '')} onClick={() => { setSelUv(u.index === selUv ? null : u.index); setShapeSel(null) }}>
                        <span className="grow">{u.name ?? `UV ${u.index}`}</span><span className="muted small">{Math.round(u.x2 - u.x1)}×{Math.round(u.y2 - u.y1)}</span>
                      </button>
                    ))}
                    {!uvs.length && <span className="muted small">Esta textura não tem placas nomeadas.</span>}
                  </div>
                </Section>
                {sel && folder && rel && t && <PlateEditor folder={folder} rel={rel} own={own} editable={t.format === 'ARGB'} uv={sel} draft={draft} onDraft={setDraft} onChanged={reloadInsp} />}
                {insp && insp.shapes.length > 0 && (
                  <Section title={`Shapes (${insp.shapes.length})`}>
                    <div className="sb-uvlist">
                      {insp.shapes.map((s) => (
                        <button key={s.index} className={'sb-uvrow' + (s.index === shapeSel ? ' on' : '')} onClick={() => { setShapeSel(s.index === shapeSel ? null : s.index); setSelUv(null) }}>
                          <span className="grow">{s.name}</span><span className="muted small">{s.vertices.length} pts</span>
                        </button>
                      ))}
                    </div>
                  </Section>
                )}
                {shape && folder && rel && <ShapeEditor folder={folder} rel={rel} own={own} shape={shape} onChanged={reloadInsp} />}
              </div>
            </div>}
          </div>
        )}
      </section>
    </div>
  )
}
