import { PRESET_TEAM, USER_TPL_TEAM, LAYERSET_TEAM } from '../../state'
import { SLOT_LABEL, ALL_SLOTS, fillMain, isRefereeId, slotLabel, slotBase, slotOrder, slotVersion, REFEREE_VARIANT_CODES } from '../../model/design'
import { useApp } from '../../state'
import { Icon } from '../icons'
import { TAB_ICONS, TAB_SHORT, TABS } from './consts'
import type { TeamProject, KitDesign } from '../../model/design'
import type { CamView } from '../../three/KitViewer'
import type { Tab } from './consts'

export function PanelHead({ project, kit, dirty, tab, onTab, setActiveSlot, addSlot, addVariant }: { project: TeamProject; kit: KitDesign; dirty: boolean; tab: Tab; onTab: (t: Tab, view: CamView) => void; setActiveSlot: (s: string) => void; addSlot: (slot: string) => void; addVariant: (base: string) => void }): JSX.Element {
  const isReferee = isRefereeId(project.teamId)
  const code = useApp((st) => (isReferee ? st.teams.find((t) => t.id === project.teamId)?.abbr : undefined))
  const extra = isReferee && !!code && REFEREE_VARIANT_CODES.includes(code) ? ['p6', 'p7', 'p8', 'p9'].filter((s) => !project.kits.some((k) => k.slot === s)) : [] // referee sets: no captain armband, no numbers, five kits (referee_1 to 5)
  // versions (p1x1, p1x2…) sit after their main kit, without a colour; a version whose main kit is missing shows as a tab of its own
  const sorted = [...project.kits].sort((a, b) => slotOrder(a.slot, b.slot))
  const mains = sorted.filter((k) => !slotVersion(k.slot) || !sorted.some((m) => m.slot === slotBase(k.slot)))
  const versions = new Map<string, KitDesign[]>()
  for (const k of sorted) if (slotVersion(k.slot) && sorted.some((m) => m.slot === slotBase(k.slot))) versions.set(slotBase(k.slot), [...(versions.get(slotBase(k.slot)) ?? []), k])
  const presetMode = project.teamId === PRESET_TEAM, tplMode = project.teamId === USER_TPL_TEAM, lsMode = project.teamId === LAYERSET_TEAM
  return (
        <div className="panel-head">
          <div className="team-title"><b>{project.teamName}</b>{!presetMode && !tplMode && !lsMode && <span className="muted">#{project.teamId}</span>}{dirty && <span className="dirty">● por guardar</span>}</div>
          {lsMode && <div className="preset-banner">A editar um conjunto de camadas da biblioteca. Podes mudar, vetorizar (Converter em vetor), acrescentar e apagar camadas; "Guardar" grava as alterações no conjunto.</div>}
          {tplMode && <div className="preset-banner">A editar um template guardado (sem emblema nem patrocinadores). "Guardar" grava as alterações no template.</div>}
          {presetMode && <div className="preset-banner">Templates do kit novo: cada equipamento aqui (Principal, Alternativo, 3.º, 4.º, GR) é o template desse tipo. "Guardar" passa a usá-los nos kits novos, com as cores de cada equipa.</div>}
          <div className="slot-tabs">
            {mains.map((k) => (
              <span key={k.slot} className="slot-group">
                <button className={'slot-tab' + (k.slot === kit.slot ? ' active' : '')} onClick={() => setActiveSlot(k.slot)}>
                  <span className="swatch" style={{ background: fillMain(k.fills?.shirt, k.colors.shirt) }} />{slotLabel(project.teamId, k.slot)}
                </button>
                {(versions.get(k.slot) ?? []).map((v) => (
                  <button key={v.slot} className={'slot-tab slot-ver' + (v.slot === kit.slot ? ' active' : '')} title={SLOT_LABEL[v.slot]} onClick={() => setActiveSlot(v.slot)}>V{slotVersion(v.slot) + 1}</button>
                ))}
                {!isReferee && (versions.get(k.slot)?.length ?? 0) < 9 && <button className="slot-tab slot-ver slot-plus" title={`Nova versão de ${slotLabel(project.teamId, k.slot)} (copia o kit inteiro)`} aria-label={`Nova versão de ${slotLabel(project.teamId, k.slot)}`} onClick={() => addVariant(k.slot)}>+</button>}
              </span>
            ))}
            {(!isReferee || extra.length > 0) && <select className="slot-add" value="" onChange={(e) => e.target.value && addSlot(e.target.value)}>
              <option value="">+ kit</option>
              {(isReferee ? extra : ALL_SLOTS.filter((s) => !project.kits.some((k) => k.slot === s))).map((s) => <option key={s} value={s}>{isReferee ? slotLabel(project.teamId, s) : SLOT_LABEL[s]}</option>)}
            </select>}
          </div>
          <div className="cat-tabs">
            {TABS.filter(([t]) => !isReferee || (t !== 'armband' && t !== 'numbers')).map(([t, label, view]) => <button key={t} className={'icon-tab' + (tab === t ? ' active' : '')} title={label} aria-label={label} onClick={() => onTab(t, view)}><Icon name={TAB_ICONS[t]} size={18} /><span className="tab-l">{TAB_SHORT[t]}</span></button>)}
          </div>
        </div>
  )
}
