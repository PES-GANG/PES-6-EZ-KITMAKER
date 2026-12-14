import { askConfirm, askPrompt } from './dialogs'
import { useEffect, useMemo, useState } from 'react'
import { useApp, assetFromFile, type UserLayerSet } from '../state'
import { LocalImg, AssetPicker, Pop, MenuList } from './common'
import { Icon } from './icons'
import { MonoLogoModal } from './MonoLogo'
import { listLayerSets } from './LayerSets'
import type { Asset } from '../model/design'

export function Library(): JSX.Element {
  const { library, settings, refreshLibrary, notify } = useApp()
  const [q, setQ] = useState('')
  const [folder, setFolder] = useState('')
  const [mono, setMono] = useState<Asset | null>(null)
  const openLayerSet = useApp((s) => s.openLayerSet)
  const [lsets, setLsets] = useState<UserLayerSet[]>([])
  const loadSets = (): void => { listLayerSets().then(setLsets) }
  useEffect(loadSets, [])
  const showSets = folder === '\u0000layers'
  const folders = settings?.logoFolders ?? []
  const items = useMemo(() => library.filter((l) => (!folder || l.folder === folder) && l.name.toLowerCase().includes(q.toLowerCase())).slice(0, 600), [library, folder, q])
  const saveFolders = async (logoFolders: string[]): Promise<void> => {
    const s = await window.kc.saveSettings({ logoFolders })
    useApp.setState({ settings: s })
    await refreshLibrary()
  }
  return (
    <div className="library">
      <aside className="leagues">
        <div className="leagues-head">Pastas</div>
        <button className={'league' + (showSets ? ' active' : '')} onClick={() => { setFolder('\u0000layers'); loadSets() }}>Camadas guardadas <span>{lsets.length}</span></button>
        <button className={'league' + (!folder ? ' active' : '')} onClick={() => setFolder('')}>Todas <span>{library.length}</span></button>
        {folders.map((f) => {
          const name = f.split(/[\\/]/).pop()!
          return (
            <div key={f} className="folder-row">
              <button className={'league' + (folder === name ? ' active' : '')} title={f} onClick={() => setFolder(name)}>{name} <span>{library.filter((l) => l.folder === name).length}</span></button>
              <button className="btn tiny ghost" title="Abrir pasta" onClick={() => window.kc.openPath(f)}>↗</button>
              <button className="btn tiny ghost" title="Remover da lista" onClick={() => saveFolders(folders.filter((x) => x !== f))}>✕</button>
            </div>
          )
        })}
        <button className="btn small" onClick={async () => {
          const d = await window.kc.pickFolder('Pasta com logos, marcas ou patrocínios')
          if (d && !folders.includes(d)) await saveFolders([...folders, d])
        }}>+ Adicionar pasta</button>
        <div className="muted small pad">Põe PNG/WEBP/SVG nestas pastas e ficam disponíveis em todo o lado. Também podes usar um URL diretamente no editor.</div>
        <div className="pad">
          <b>Logo monocromático</b>
          <div className="muted small">Converte um logo numa só cor (branco, preto, dourado…). Também podes clicar num logo da lista.</div>
          <AssetPicker label="Escolher logo…" onPick={setMono} />
        </div>
      </aside>
      <section className="team-list">
        <div className="toolbar">
          <input className="search" placeholder="Pesquisar…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn ghost" title="Voltar a ler as pastas" aria-label="Atualizar" onClick={refreshLibrary}><Icon name="refresh" size={15} /></button>
        </div>
        {showSets && (
          <div className="tpl-grid">
            {!lsets.length && <div className="muted pad">Ainda não há camadas guardadas. No separador Analisador, analisa uma textura e usa «Guardar na biblioteca». No editor: Adicionar camada → Da biblioteca.</div>}
            {lsets.filter((t) => t.name.toLowerCase().includes(q.toLowerCase())).map((t) => (
              <div key={t.id} className="tpl-card">
                <div className="tpl-img az-thumb">{t.thumb ? <img src={t.thumb} alt="" /> : null}</div>
                <b title={t.name}>{t.name}</b>
                <span className="muted small">{`${t.layers.length} camada(s) · ${new Date(t.date).toLocaleDateString()}`}</span>
                <div className="btn-row">
                  <button className="btn small" title="Abre no editor (3D e textura 2D) para mudar, vetorizar e acrescentar camadas" onClick={() => openLayerSet(t)}>Editar</button>
                  <Pop iconOnly icon="dotsH" title="Mais ações" align="right">
                    {(close) => (
                      <MenuList close={close} items={[
                        { label: 'Renomear…', icon: 'swap', onClick: async () => {
                          const name = await askPrompt('Nome do conjunto de camadas', t.name)
                          if (!name || name === t.name) return
                          await window.kc.saveUserLayers(t.id, JSON.stringify({ ...t, name }))
                          loadSets()
                        } },
                        'sep',
                        { label: 'Apagar…', icon: 'trash', danger: true, onClick: async () => { if (!(await askConfirm(`Apagar "${t.name}"?`, { ok: 'Apagar', danger: true }))) return; await window.kc.deleteUserLayers(t.id); loadSets() } }
                      ]} />
                    )}
                  </Pop>
                </div>
              </div>
            ))}
          </div>
        )}
        {!showSets && <div className="lib-grid big">
          {!items.length && <div className="muted pad lib-empty">{q ? `Nenhum logo corresponde a "${q}".` : 'Esta pasta ainda não tem imagens. Põe PNG, WEBP ou SVG nela e aparecem aqui.'}</div>}
          {items.map((it) => (
            <div key={it.path} className="lib-item" title={it.path + ' — clicar para fazer uma versão monocromática'} onClick={() => assetFromFile(it.path).then(setMono).catch((e) => notify('err', String(e)))}><LocalImg path={it.path} /><span>{it.name}</span></div>
          ))}
        </div>}
      </section>
      {mono && <MonoLogoModal asset={mono} onClose={() => setMono(null)} />}
    </div>
  )
}
