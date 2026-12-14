import { askConfirm } from './dialogs'
/**
 * Settings tab, three cards sized to their content:
 *  - Geral: language, game folder, data folder, export;
 *  - 2D, 3D e pré-visualizações: 3D view defaults, the 2D texture background, the grids' preview colours;
 *  (the templates of new kits and their options are in Kits → Templates)
 */
import { useState } from 'react'
import { useApp } from '../state'
import { LIGHT_PRESETS, readLight } from '../three/KitViewer'
import { ColorInput } from './common'
import { GUIDE_COLOR, PRESET_COLOR, SNAP_ANGLE } from './guides'
import { DiscordButton, Footer, KofiButton } from './Footer'
import { ShortcutSettings } from './ShortcutSettings'
import { checkForUpdates } from './UpdateModal'
import { checkWorldMismatch } from './WorldMismatch'
import { KitCheck } from './KitCheck'
import type { Settings as S } from '@shared/ipc'

const ls = (k: string, d: string): string => { try { return localStorage.getItem(k) ?? d } catch { return d } }
const lsSet = (k: string, v: string): void => { try { localStorage.setItem(k, v) } catch { /* ignore */ } }

export function Settings(): JSX.Element {
  const { settings, status, notify, openGame } = useApp()
  const save = async (patch: Partial<S>): Promise<void> => {
    const s = await window.kc.saveSettings(patch)
    useApp.setState({ settings: s })
  }
  const sel = (value: string | number | undefined, options: [string | number, string][], on: (v: string) => void): JSX.Element => (
    <select value={String(value ?? '')} onChange={(e) => on(e.target.value)}>{options.map(([v, l]) => <option key={String(v)} value={String(v)}>{l}</option>)}</select>
  )
  // 2D texture view (the editor reads these when it opens)
  const [texBg, setTexBg] = useState(() => ls('kc.texBg', '#1b1e25'))
  const [showBg, setShowBg] = useState(() => ls('kc.showTexBg', '1') !== '0')
  const [outline, setOutline] = useState(() => ls('kc.tplOutline', '0') === '1')
  const pc = settings?.previewColors ?? ['#ff1493', '#39ff14', '#00e5ff']
  return (
    <div className="settings-wrap">
    <div className="settings-page">
      <section className="set-card">
        <h3>Geral</h3>
        <div className="set-sub" data-notr>Idioma · Language</div>
        {sel(settings?.lang ?? 'en', [['pt', 'Português'], ['en', 'English'], ['es', 'Español'], ['fr', 'Français'], ['de', 'Deutsch'], ['it', 'Italiano']], (lang) => { void save({ lang: lang as S['lang'] }); notify('ok', lang === 'pt' ? 'Idioma: Português' : lang === 'en' ? 'Language: English' : lang === 'fr' ? 'Langue : français' : lang === 'de' ? 'Sprache: Deutsch' : lang === 'it' ? 'Lingua: italiano' : 'Idioma: Español') })}

        <div className="set-sub">Pasta do jogo</div>
        <div className="set-row"><code className="grow">{settings?.gameRoot ?? status?.root ?? '—'}</code>
          <button className="btn small" onClick={async () => {
            const d = await window.kc.pickFolder('Pasta do jogo PES 6 (onde está o PES6.exe e Kitserver)')
            if (!d) return
            try { await openGame(d); notify('ok', 'Jogo: ' + d) } catch (e) { notify('err', String((e as Error).message ?? e)) }
          }}>Alterar…</button>
          {settings?.gameRoot && <button className="btn small ghost" onClick={() => window.kc.openPath(settings.gameRoot!)}>Abrir</button>}
        </div>
        <div className="muted small">Escolhe a pasta do PES 6 onde estão o PES6.exe e a pasta Kitserver\GDB.</div>

        <div className="set-sub" data-notr>Option File (KONAMI-WIN32PES6OPT)</div>
        <div className="set-row"><code className="grow" data-notr>{settings?.optionFile || status?.optionFile || 'Auto'}</code>
          <button className="btn small" onClick={async () => {
            const [f] = await window.kc.pickFiles([{ name: 'PES 6 Option File', extensions: ['*'] }])
            if (!f) return
            await save({ optionFile: f })
            const root = settings?.gameRoot ?? status?.root
            if (root) {
              try { await openGame(root); notify('ok', 'Option File: ' + f) } catch (e) { notify('err', String((e as Error).message ?? e)) }
            }
          }}>Alterar…</button>
          {settings?.optionFile && <button className="btn small ghost" onClick={async () => {
            await save({ optionFile: '' })
            const root = settings?.gameRoot ?? status?.root
            if (root) await openGame(root)
          }}>Limpar</button>}
        </div>

        <div className="set-sub">Dados</div>
        <div className="set-row">
          <button className="btn small" onClick={async () => { const t = await window.kc.listTextures('patterns'); window.kc.openPath(t.root.replace(/[\\/]library[\\/][^\\/]+$/, '')) }}>Abrir a pasta KitCreatorData</button>
          <button className="btn small ghost" onClick={async () => { if (!(await askConfirm('Repor as preferências da interface (painéis, vista 3D, cores guardadas)?', { ok: 'Repor' }))) return; try { Object.keys(localStorage).filter((k) => k.startsWith('kc.')).forEach((k) => localStorage.removeItem(k)) } catch { /* ignore */ } notify('ok', 'Preferências repostas') }}>Repor preferências da interface</button>
        </div>

        <div className="set-sub">Gravação automática</div>
        <div className="set-grid">
          <label>Guardar a equipa aberta</label>{sel(settings?.autoSave ?? 0, [[0, 'Desligada'], [2, 'De 2 em 2 minutos'], [5, 'De 5 em 5 minutos'], [10, 'De 10 em 10 minutos'], [15, 'De 15 em 15 minutos']], (v) => save({ autoSave: Number(v) as S['autoSave'] }))}
        </div>
        <div className="set-sub">Atualizações</div>
        <div className="set-row">
          <button className="btn small" onClick={() => void checkForUpdates(true, notify)}>Verificar atualização</button>
        </div>
        <label className="check"><input type="checkbox" checked={settings?.autoUpdateCheck ?? true} onChange={(e) => save({ autoUpdateCheck: e.target.checked })} /> Verificar ao abrir o programa</label>
        <div className="set-sub">Mundo do jogo</div>
        <div className="set-row">
          <button className="btn small" onClick={() => void checkWorldMismatch(true)} title="Compara os kits guardados em KitCreatorData/teams com as equipas do jogo (depois de atualizar o mundo)">Verificar IDs das equipas</button>
        </div>
      </section>

      <section className="set-card">
        <h3>Exportação</h3>
        <div className="set-sub">Pasta de exportação dos kits</div>
        <div className="set-row">
          <code className="grow" style={{ opacity: settings?.kitExportAsk ?? true ? 0.45 : 1 }}>{settings?.kitExportDir || '—'}</code>
          <button className="btn small" disabled={settings?.kitExportAsk ?? true} onClick={async () => {
            const d = await window.kc.pickFolder('Pasta predefinida para exportar os kits')
            if (d) await save({ kitExportDir: d })
          }}>Alterar…</button>
          {settings?.kitExportDir && <button className="btn small ghost" onClick={() => window.kc.openPath(settings.kitExportDir!)}>Abrir</button>}
        </div>
        <label className="check"><input type="checkbox" checked={settings?.kitExportAsk ?? true} onChange={(e) => save({ kitExportAsk: e.target.checked })} /> Perguntar sempre</label>
        <div className="muted small">Cada clube é exportado para uma pasta com o seu nome dentro desta pasta.</div>

        <div className="set-sub">Verificar kits</div>
        <KitCheck />

        <div className="set-sub">Formato da textura</div>
        <div className="set-grid">
          <label>Tamanho da textura</label>{sel(settings?.exportSize ?? 1024, [[512, '512 px (SD)'], [1024, '1024 px (HD PES 6)']], (v) => save({ exportSize: Number(v) as S['exportSize'] }))}
        </div>
      </section>


      <section className="set-card">
        <h3>2D, 3D e pré-visualizações</h3>
        <div className="set-sub">Vista 3D</div>
        <div className="set-grid">
          <label>Luz</label>{sel(ls('kc.v3.preset', 'hdri'), LIGHT_PRESETS, (v) => { lsSet('kc.v3.preset', v); notify('ok', 'Luz predefinida guardada') })}
          <label>Intensidade</label><input type="number" min={0} max={100} defaultValue={readLight()} onChange={(e) => lsSet('kc.light2', String(Math.max(0, Math.min(100, Number(e.target.value) || 0))))} />
          <label>Camisola</label>{sel(ls('kc.tucked', '0'), [['0', 'Por fora dos calções'], ['1', 'Por dentro dos calções']], (v) => lsSet('kc.tucked', v))}
        </div>
        <label className="check" title="Mostra, no menu da câmara do editor, a ferramenta para guardar as vistas 3D predefinidas"><input type="checkbox" defaultChecked={ls('kc.dev', '0') === '1'} onChange={(e) => lsSet('kc.dev', e.target.checked ? '1' : '0')} /> Ferramentas de desenvolvedor (guardar vistas 3D)</label>
        <div className="set-sub">Textura 2D</div>
        <label className="check"><input type="checkbox" checked={showBg} onChange={(e) => { setShowBg(e.target.checked); lsSet('kc.showTexBg', e.target.checked ? '1' : '0') }} /> Pintar o fundo (zonas que o jogo não usa)</label>
        <label className="check"><input type="checkbox" checked={outline} onChange={(e) => { setOutline(e.target.checked); lsSet('kc.tplOutline', e.target.checked ? '1' : '0') }} /> Mostrar os contornos do template</label>
        <div className="set-grid"><label>Cor do fundo</label><ColorInput value={texBg} onChange={(v) => { setTexBg(v); lsSet('kc.texBg', v) }} /></div>
        <label className="check"><input type="checkbox" checked={settings?.guideTags ?? true} onChange={(e) => void save({ guideTags: e.target.checked })} /> Mostrar as etiquetas das guias</label>
        <div className="set-grid">
          <label>Cor das guias</label><ColorInput value={settings?.guideColor ?? GUIDE_COLOR} onChange={(guideColor) => void save({ guideColor })} />
          <label>Cor das guias de presets</label><ColorInput value={settings?.guidePresetColor ?? PRESET_COLOR} onChange={(guidePresetColor) => void save({ guidePresetColor })} />
          <label title="Ao mover na textura com Shift premido, o movimento fica preso a linhas com este ângulo">Ângulo do Shift</label>{sel(settings?.snapAngle ?? SNAP_ANGLE, [[15, '15°'], [30, '30°'], [45, '45°'], [90, '90° (só horizontal e vertical)']], (v) => void save({ snapAngle: Number(v) }))}
        </div>
        <div className="set-sub">Pré-visualizações das grelhas</div>
        <div className="muted small">Cores com que as grelhas de Designs, Padrões, golas e punhos mostram cada design (1.ª, 2.ª e 3.ª cor) e a cor do kit por baixo.</div>
        <div className="set-grid">
          {(['1.ª cor', '2.ª cor', '3.ª cor'] as const).map((label, i) => [
            <label key={'l' + i}>{label}</label>,
            <ColorInput key={'c' + i} value={pc[i]} onChange={(v) => { const n = [...pc]; n[i] = v; void save({ previewColors: n }) }} />
          ])}
          <label>Kit por baixo</label><ColorInput value={settings?.previewBase ?? '#eeeeee'} onChange={(previewBase) => void save({ previewBase })} />
        </div>
        <div className="set-row"><button className="btn small ghost" onClick={() => void save({ previewColors: ['#ff1493', '#39ff14', '#00e5ff'], previewBase: '#eeeeee' })}>Repor cores</button></div>
        <div className="muted small">A vista 3D e a textura 2D aplicam-se da próxima vez que abrires o editor.</div>
      </section>

      <section className="set-card">
        <h3>Apoiar o projeto</h3>
        <div className="muted small">O PES KitLab é gratuito. Se te poupa tempo, podes ajudar a manter o desenvolvimento.</div>
        <div className="set-row"><KofiButton /></div>
        <div className="set-row"><DiscordButton /></div>
        <div className="muted small">Servidor da comunidade: partilha templates, assets e kits que criaste, abre tickets de bugs e pede acesso à beta.</div>
      </section>
    </div>
    <Footer />
    </div>
  )
}
