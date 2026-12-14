import { CompBadgeSub } from './CompBadgeSub'
import { memo } from 'react'
import { MAX_LOGO } from '../../state'
import type { LogoPlacement, Logos } from '../../model/design'
import { LOGO_SIZES } from '../../model/design'
import { Row, Slider, Select, AssetPicker, Sub } from '../common'
import type { ListKey } from './consts'
import { useCleanTool } from './cleanTool'
import { newLogo } from './helpers'
import { LogoShineCtx, LogoBlock, Toggle } from './parts'
import type { TabCtx } from './ctx'
import type { LogoMenu } from './useOverlays'

export const LogosTab = memo(function LogosTab({ ctx, setLogoCtx, toOtherKits }: { ctx: TabCtx; setLogoCtx: (m: LogoMenu | null) => void; toOtherKits: (key: ListKey, lp: LogoPlacement) => void }): JSX.Element {
  const { kit, project, assets, up, setProject, addAsset, at, cfg, setCfg } = ctx
  const lsh = kit.logoShine
  const logos = kit.logos
  const cleanOn = useCleanTool((s) => s.active)
  const rects = kit.base.cleanRects ?? []
  const setRects = (fn: (r: typeof rects) => typeof rects): void => up((k) => ({ ...k, base: { ...k.base, cleanRects: fn(k.base.cleanRects ?? []) } }))
  const toOthersBtn = (key: ListKey, lp: LogoPlacement): JSX.Element => <button className="btn tiny" title="Põe este logo também nos outros equipamentos da equipa (os que já o têm ficam como estão)" onClick={() => toOtherKits(key, lp)}>Adicionar aos outros kits</button>
  // right-click on a logo row: copy its look, paste over another logo, duplicate (lists), add to the other kits
  const logoMenu = (lp: LogoPlacement, set: (n: LogoPlacement) => void, key?: ListKey, i?: number) => ({
    onContextMenu: (e: React.MouseEvent): void => { e.preventDefault(); e.stopPropagation(); setLogoCtx({ x: e.clientX, y: e.clientY, lp, set, key, i }) }
  })
  const setList = (key: ListKey, list: LogoPlacement[]): void => setLogos((x) => ({ ...x, [key]: list }))
  const listOf = (key: ListKey): LogoPlacement[] => logos[key] ?? []
  const setLogos = (fn: (l: Logos) => Logos): void => up((k) => ({ ...k, logos: fn(k.logos) }))
  return (
    <LogoShineCtx.Provider value={lsh}>
    <div className="layers-panel logos-tab">
        <Sub id="logos-0" title="Brilho (3D)">
        <label className="check"><input type="checkbox" checked={!!lsh} onChange={(e) => up((k) => ({ ...k, logoShine: e.target.checked ? { all: true, value: 60 } : undefined }))} /> Brilho próprio nos emblemas, marcas e patrocínios</label>
        {lsh && (
          <>
            <Toggle on={lsh.all} label="Igual em todos" onChange={(all) => up((k) => ({ ...k, logoShine: { ...lsh, all } }))} />
            <Row label={lsh.all ? 'Brilho de todos' : 'Brilho geral'}><Slider value={lsh.value} min={0} max={100} onChange={(value) => up((k) => ({ ...k, logoShine: { ...lsh, value } }))} /></Row>
            <div className="muted small">{lsh.all ? 'Todos ligados por defeito; cada logo tem o seu "Brilho" (abre a linha do logo) para mudar a intensidade ou desligar.' : 'Cada logo tem agora o seu "Brilho" (abre a linha do logo).'}</div>
          </>
        )}
        </Sub>
        {kit.base.kind === 'image' && (
        <Sub id="logos-1" title="Remover do kit importado">
            <div className="muted small">Marca na textura 2D as partes do kit importado a apagar (logos, patrocínios…). Cada seleção é uma camada que podes ligar, desligar ou apagar.</div>
            <button className={'btn small' + (cleanOn ? ' primary' : '')} onClick={() => useCleanTool.getState().set(!cleanOn)}>{cleanOn ? 'Concluir seleções' : 'Selecionar na textura'}</button>
            {rects.map((r) => (
              <div key={r.id} className="clean-row">
                <label className="check"><input type="checkbox" checked={r.on} onChange={(e) => setRects((l) => l.map((x) => (x.id === r.id ? { ...x, on: e.target.checked } : x)))} /> {r.name}</label>
                <span className="muted small">{r.x1 - r.x0} × {r.y1 - r.y0}</span>
                <button className="btn tiny ghost" title="Apagar esta seleção" onClick={() => setRects((l) => l.filter((x) => x.id !== r.id))}>✕</button>
              </div>
            ))}
        </Sub>
        )}
        <Sub id="logos-2" title="Emblema do clube" open>
        <Row label="Emblema">
          {project.crestAssetId && project.assets[project.crestAssetId] && <img className="logo-thumb big" src={project.assets[project.crestAssetId].dataUrl} alt="" />}
          <AssetPicker label="Trocar emblema" folderHint="Logos" max={MAX_LOGO} onPick={(a) => setProject((p) => ({
            ...p, assets: { ...p.assets, [a.id]: a }, crestAssetId: a.id,
            kits: p.kits.map((k) => ({ ...k, logos: { ...k.logos, crest: { ...k.logos.crest, assetId: a.id }, shortsCrest: { ...k.logos.shortsCrest, assetId: a.id } } }))
          }))} />
        </Row>
        <label className="check"><input type="checkbox" checked={project.updateGameEmblem} onChange={(e) => setProject((p) => ({ ...p, updateGameEmblem: e.target.checked }))} /> Substituir também o emblema no jogo (menus, placar)</label>
        <div onPointerDown={at('front')} {...logoMenu(logos.crest, (crest) => setLogos((l) => ({ ...l, crest })))}><LogoBlock title="Emblema · Camisola" lp={logos.crest} assets={assets} onAsset={addAsset} folderHint="Logos" onChange={(crest) => setLogos((l) => ({ ...l, crest }))} /></div>
        </Sub>
        <Sub id="logos-3" title="Marca" open>
        <div onPointerDown={at('front')} {...logoMenu(logos.brand, (brand) => setLogos((l) => ({ ...l, brand })))}>
          <LogoBlock title="Marca · Camisola" lp={logos.brand} assets={assets} onAsset={addAsset} folderHint="Brands"
            onChange={(brand) => setLogos((l) => ({
              ...l, brand,
              shortsBrand: brand.alsoShorts ? { ...l.shortsBrand, assetId: brand.assetId, enabled: brand.enabled, tint: brand.tint, color: brand.color } : l.shortsBrand,
              socksBrand: brand.alsoSocks ? { ...l.socksBrand, assetId: brand.assetId, enabled: brand.enabled, tint: brand.tint, color: brand.color } : l.socksBrand,
              sleeveBadges: (l.sleeveBadges ?? []).map((b) => (b.brand ? { ...b, assetId: brand.assetId, enabled: brand.enabled && !!brand.alsoSleeves, tint: brand.tint, color: brand.color } : b))
            }))}
            extra={<div className="check-col">
              <label className="check"><input type="checkbox" checked={!!logos.brand.alsoShorts} onChange={(e) => setLogos((l) => ({ ...l, brand: { ...l.brand, alsoShorts: e.target.checked }, shortsBrand: e.target.checked ? { ...l.shortsBrand, assetId: l.brand.assetId, enabled: true, tint: l.brand.tint, color: l.brand.color } : l.shortsBrand }))} /> Também nos calções</label>
              <label className="check"><input type="checkbox" checked={!!logos.brand.alsoSocks} onChange={(e) => setLogos((l) => ({ ...l, brand: { ...l.brand, alsoSocks: e.target.checked }, socksBrand: e.target.checked ? { ...l.socksBrand, assetId: l.brand.assetId, enabled: true, tint: l.brand.tint, color: l.brand.color } : { ...l.socksBrand, enabled: false } }))} /> Também nas meias</label>
              <label className="check"><input type="checkbox" checked={!!logos.brand.alsoSleeves} onChange={(e) => setLogos((l) => {
                const on = e.target.checked, list = l.sleeveBadges ?? []
                // the sleeve copy is its own row in "Badge / marca nas mangas" (both sleeves, own size and place)
                const badges = on
                  ? (list.some((b) => b.brand) ? list.map((b) => (b.brand ? { ...b, enabled: true, assetId: l.brand.assetId } : b)) : [...list, newLogo(LOGO_SIZES.sleeveBrand, { brand: true, side: 'both', assetId: l.brand.assetId, tint: l.brand.tint, color: l.brand.color })])
                  : list.filter((b) => !b.brand)
                return { ...l, brand: { ...l.brand, alsoSleeves: on }, sleeveBadges: badges }
              })} /> Também nas mangas</label>
            </div>} />
        </div>
        </Sub>
        <Sub id="logos-4" title="Patrocinadores (peito)" open action={(openIt) => <button className="link-add" onClick={() => { setList('sponsors', [...listOf('sponsors'), newLogo(listOf('sponsors').length ? 200 : 380, { dy: listOf('sponsors').length * 150, enabled: false })]); openIt() }}>+ Patrocinador no peito</button>}>
        {listOf('sponsors').map((sp, i) => (
          <div key={i} onPointerDown={at('front')} {...logoMenu(sp, (n) => setList('sponsors', listOf('sponsors').map((x, j) => (j === i ? n : x))), 'sponsors', i)}>
            <LogoBlock title={`Patrocinador ${i + 1}`} lp={sp} assets={assets} onAsset={addAsset} folderHint="Sponsors"
              onChange={(n) => setList('sponsors', listOf('sponsors').map((x, j) => (j === i ? n : x)))} onRemove={() => setList('sponsors', listOf('sponsors').filter((_, j) => j !== i))}
              extra={toOthersBtn('sponsors', sp)} />
          </div>
        ))}
        </Sub>
        <CompBadgeSub ctx={ctx} />
        <Sub id="logos-5" title="Badge / marca nas mangas" action={(openIt) => <button className="link-add" onClick={() => { setList('sleeveBadges', [...listOf('sleeveBadges'), newLogo(LOGO_SIZES.sleeveBadge, { tint: 'original', side: 'right', enabled: false, dy: listOf('sleeveBadges').filter((b) => !b.brand).length * 120 })]); openIt() }}>+ Badge nas mangas</button>}>
        {listOf('sleeveBadges').map((b, i) => (
          <div key={i} onPointerDown={at('sleeve')} {...logoMenu(b, (n) => setList('sleeveBadges', listOf('sleeveBadges').map((x, j) => (j === i ? n : x))), 'sleeveBadges', i)}>
            <LogoBlock title={b.brand ? 'Marca · Mangas' : `Badge ${i + 1}`} lp={b} assets={assets} onAsset={addAsset} folderHint={b.brand ? 'Brands' : 'Badges'}
              onChange={(n) => setList('sleeveBadges', listOf('sleeveBadges').map((x, j) => (j === i ? n : x)))} onRemove={() => setLogos((l) => ({ ...l, brand: b.brand ? { ...l.brand, alsoSleeves: false } : l.brand, sleeveBadges: (l.sleeveBadges ?? []).filter((_, j) => j !== i) }))}
              extra={<><Row label="Manga"><Select value={b.side ?? 'both'} options={[['both', 'As duas'], ['left', 'Esquerda'], ['right', 'Direita']]} onChange={(side) => setList('sleeveBadges', listOf('sleeveBadges').map((x, j) => (j === i ? { ...x, side } : x)))} /></Row>{!b.brand && toOthersBtn('sleeveBadges', b)}</>} />
          </div>
        ))}
        </Sub>
        <Sub id="logos-6" title="Patrocinadores (costas)" action={(openIt) => <button className="link-add" onClick={() => { setList('backSponsors', [...listOf('backSponsors'), newLogo(LOGO_SIZES.backSponsor, { enabled: false, dy: listOf('backSponsors').length * 140 })]); openIt() }}>+ Patrocinador nas costas</button>}>
        {listOf('backSponsors').map((sp, i) => (
          <div key={i} onPointerDown={at('back')} {...logoMenu(sp, (n) => setList('backSponsors', listOf('backSponsors').map((x, j) => (j === i ? n : x))), 'backSponsors', i)}>
            <LogoBlock title={`Costas ${i + 1}`} lp={sp} assets={assets} onAsset={addAsset} folderHint="Sponsors"
              onChange={(n) => setList('backSponsors', listOf('backSponsors').map((x, j) => (j === i ? n : x)))} onRemove={() => setList('backSponsors', listOf('backSponsors').filter((_, j) => j !== i))}
              extra={<><Row label="Posição"><Select value={sp.place ?? 'bottom'} options={[['top', 'Em cima do nome e número'], ['bottom', 'Em baixo do número']]} onChange={(place) => setList('backSponsors', listOf('backSponsors').map((x, j) => (j === i ? { ...x, place } : x)))} /></Row>{toOthersBtn('backSponsors', sp)}</>} />
          </div>
        ))}
      
        </Sub>
        <Sub id="logos-7" title="Calções" action={(openIt) => <button className="link-add" onClick={() => { setList('shortsSponsors', [...listOf('shortsSponsors'), newLogo(160, { enabled: false, spot: listOf('shortsSponsors').length ? 'front' : 'back', dy: listOf('shortsSponsors').filter((x) => x.spot === 'front').length * 60 })]); openIt() }}>+ Patrocinador nos calções</button>}>
      <div onPointerDown={at('shorts')}>
        <div {...logoMenu(logos.shortsCrest, (shortsCrest) => setLogos((l) => ({ ...l, shortsCrest })))}>
        <LogoBlock title="Emblema · Calções" lp={logos.shortsCrest} assets={assets} onAsset={addAsset} folderHint="Logos" onChange={(shortsCrest) => setLogos((l) => ({ ...l, shortsCrest }))}
          extra={<Row label="Perna"><Select value={logos.shortsCrest.side === 'left' || logos.shortsCrest.side === 'both' ? logos.shortsCrest.side : 'right'} options={[['right', 'Direita'], ['left', 'Esquerda'], ['both', 'As duas']]} onChange={(side) => setLogos((l) => ({ ...l, shortsCrest: { ...l.shortsCrest, side } }))} /></Row>} />
        </div>
        <div {...logoMenu(logos.shortsBrand, (shortsBrand) => setLogos((l) => ({ ...l, shortsBrand })))}>
        <LogoBlock title="Marca · Calções" lp={logos.shortsBrand} assets={assets} onAsset={addAsset} folderHint="Brands" onChange={(shortsBrand) => setLogos((l) => ({ ...l, shortsBrand }))}
          extra={<>
            <Row label="Perna"><Select value={logos.shortsBrand.side === 'right' || logos.shortsBrand.side === 'both' ? logos.shortsBrand.side : 'left'} options={[['left', 'Esquerda'], ['right', 'Direita'], ['both', 'As duas']]} onChange={(side) => setLogos((l) => ({ ...l, shortsBrand: { ...l.shortsBrand, side } }))} /></Row>
            <Row label="Onde"><Select value={logos.shortsBrand.spot === 'back' ? 'back' : 'front'} options={[['front', 'Frente da perna'], ['back', 'Parte de trás da perna']]} onChange={(spot) => setLogos((l) => ({ ...l, shortsBrand: { ...l.shortsBrand, spot } }))} /></Row>
          </>} />
        </div>
        {listOf('shortsSponsors').map((sp, i) => {
          const setOne = (n: LogoPlacement): void => setList('shortsSponsors', listOf('shortsSponsors').map((x, j) => (j === i ? n : x)))
          return (
            <div key={i} {...logoMenu(sp, setOne, 'shortsSponsors', i)}>
              <LogoBlock title={`Patrocinador · Calções ${i + 1}`} lp={sp} assets={assets} onAsset={addAsset} folderHint="Sponsors" onChange={setOne}
                onRemove={() => setList('shortsSponsors', listOf('shortsSponsors').filter((_, j) => j !== i))}
                extra={<>
                  <Row label="Onde"><Select value={sp.spot === 'back' ? 'back' : sp.spot === 'middle' ? 'middle' : sp.side === 'left' || sp.side === 'both' ? sp.side : 'right'}
                    options={[['middle', 'Centro (frente)'], ['back', 'Centro (atrás)'], ['left', 'Perna esquerda'], ['right', 'Perna direita'], ['both', 'Ambas as pernas (espelhado)']]}
                    onChange={(v) => setOne(v === 'middle' || v === 'back' ? { ...sp, spot: v } : { ...sp, spot: 'front', side: v as 'left' | 'right' | 'both' })} /></Row>
                  {sp.spot !== 'back' && sp.spot !== 'middle' && <div className="muted small">Esquerda / direita leva o patrocínio à volta da perna, para a frente ou para trás.</div>}
                  {toOthersBtn('shortsSponsors', sp)}
                </>} />
            </div>
          )
        })}
      </div>
        </Sub>
        <Sub id="logos-8" title="Meias" action={(openIt) => <button className="link-add" onClick={() => { setList('socksSponsors', [...listOf('socksSponsors'), newLogo(120, { enabled: false, shine: -1, dy: listOf('socksSponsors').length * 90 })]); openIt() }}>+ Patrocinador nas meias</button>}>
      <div onPointerDown={at('socks')} {...logoMenu(logos.socksBrand, (socksBrand) => setLogos((l) => ({ ...l, socksBrand })))}><LogoBlock title="Marca · Meias" lp={logos.socksBrand} assets={assets} onAsset={addAsset} folderHint="Brands" onChange={(socksBrand) => setLogos((l) => ({ ...l, socksBrand }))} /></div>
      {listOf('socksSponsors').map((sp, i) => {
        const setOne = (n: LogoPlacement): void => setList('socksSponsors', listOf('socksSponsors').map((x, j) => (j === i ? n : x)))
        return (
          <div key={i} onPointerDown={at('socks')} {...logoMenu(sp, setOne, 'socksSponsors', i)}>
            <LogoBlock title={`Patrocinador · Meias ${i + 1}`} lp={sp} assets={assets} onAsset={addAsset} folderHint="Sponsors" onChange={setOne}
              onRemove={() => setList('socksSponsors', listOf('socksSponsors').filter((_, j) => j !== i))}
              extra={<>
                <Row label="Onde"><Select value={sp.side === 'left' || sp.side === 'right' ? sp.side : 'both'} options={[['both', 'Ambas as meias'], ['left', 'Meia esquerda'], ['right', 'Meia direita']]} onChange={(side) => setOne({ ...sp, side: side as 'left' | 'right' | 'both' })} /></Row>
                {toOthersBtn('socksSponsors', sp)}
              </>} />
          </div>
        )
      })}
        </Sub>
    </div>
    </LogoShineCtx.Provider>
  )
})
