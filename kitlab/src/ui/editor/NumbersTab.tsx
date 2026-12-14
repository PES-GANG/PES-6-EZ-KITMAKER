import { memo } from 'react'
import type { KitDesign, Asset } from '../../model/design'
import { uid, NUMBER_DEFAULTS } from '../../model/design'
import { rgbaToCanvas, canvasToDataUrl, dataUrlFromBytes } from '../../compositor/images'
import { registerFont, ensureUserFont } from '../../compositor/numbers'
import { nameBelow, nameYFor } from '../../compositor/decorate'
import { addUserFont } from '../../fonts'
import { ContrastPanel } from '../ContrastPanel'
import { Row, ColorInput, Slider, Select, Pop, MenuList } from '../common'
import type { PartNumSpec } from '../../model/design'
import { partSpec } from './helpers'
import { FontSelect, Toggle, ShineRow } from './parts'
import type { TabCtx } from './ctx'

export const NumbersTab = memo(function NumbersTab({ ctx, importAtlas, sampleName, sampleNum }: { ctx: TabCtx; importAtlas: (part: 'backAsset' | 'legAsset' | 'nameAsset') => Promise<void>; sampleName: string; sampleNum: string }): JSX.Element {
  const { kit, assets, atlases, up, notify, addAsset, setFly, cfg, setCfg, at } = ctx
  const below = nameBelow(cfg)
  const partNumBlock = (part: 'chest' | 'leg'): JSX.Element => {
    const sp = partSpec(kit, part)
    const ch = (patch: Partial<PartNumSpec>): void => up((k) => ({ ...k, numbers: { ...k.numbers, [part]: { ...partSpec(k, part), ...patch } } }))
    return (
      <div className="part-num">
        <Row label="Aspeto"><Select value={sp.mode} options={[['same', 'Igual aos das costas'], ['recolor', 'Recolorir'], ['font', 'Fonte do PC'], ['file', 'Ficheiro / do jogo']]} onChange={(mode) => ch({ mode })} /></Row>
        {sp.mode === 'file' && (
          <div className="btn-row">
            <button className="btn small" onClick={() => setFly({ kind: 'numberSet', target: part })}>Escolher do jogo ▸</button>
            <button className="btn small" onClick={async () => {
              const f = await window.kc.pickFiles([{ name: 'Texturas', extensions: ['ftex', 'dds', 'png'] }])
              if (!f[0]) return
              const img = await window.kc.decodeImageFile(f[0])
              if (!img) return notify('err', 'Não consegui ler o ficheiro')
              const a: Asset = { id: uid(), name: f[0].split(/[\\/]/).pop()!, dataUrl: await canvasToDataUrl(rgbaToCanvas(img)) }
              addAsset(a); ch({ asset: a.id })
            }}>{sp.asset ? 'Ficheiro ✓' : 'Importar FTEX'}</button>
          </div>
        )}
        {sp.mode === 'font' && <Row label="Fonte"><FontSelect value={sp.font} onChange={(font) => ch({ font })} /></Row>}
        {sp.mode === 'file' && <label className="check"><input type="checkbox" checked={!!sp.recolor} onChange={(e) => ch({ recolor: e.target.checked })} /> Recolorir estes números</label>}
        {(sp.mode === 'font' || sp.mode === 'recolor' || (sp.mode === 'file' && sp.recolor)) && <Row label="Cor"><ColorInput value={sp.fill} onChange={(fill) => ch({ fill })} /></Row>}
        {sp.mode !== 'same' && (
          <>
            <Row label="Contorno"><ColorInput value={sp.outline} onChange={(outline) => ch({ outline })} /></Row>
            <Row label="Espessura contorno"><Slider value={sp.outlineWidth} min={0} max={12} onChange={(outlineWidth) => ch({ outlineWidth })} /></Row>
          </>
        )}
      </div>
    )
  }

  const ns = kit.numberShine

  const setNs = (patch: Partial<NonNullable<KitDesign['numberShine']>>): void => up((k) => ({ ...k, numberShine: { all: true, value: 60, ...k.numberShine, ...patch } }))

  const numberShineBlock = (
    <>
      <div className="sub-title">Brilho (3D)</div>
      <label className="check"><input type="checkbox" checked={!!ns} onChange={(e) => up((k) => ({ ...k, numberShine: e.target.checked ? { all: true, value: 60 } : undefined }))} /> Brilho próprio no nome e nos números</label>
      {ns && (
        <>
          <Toggle on={ns.all} label="Igual em todos" onChange={(all) => setNs({ all })} />
          {ns.all
            ? <Row label="Brilho"><Slider value={ns.value} min={0} max={100} onChange={(value) => setNs({ value })} /></Row>
            : (['back', 'name', 'chest', 'leg'] as const).map((part) => (
              <ShineRow key={part} label={{ back: 'Número das costas', name: 'Nome', chest: 'Número do peito', leg: 'Número dos calções' }[part]} value={ns[part]} fallback={ns.value} onChange={(v) => setNs({ [part]: v })} />
            ))}
          <div className="muted small">Só na pré-visualização 3D (com "Nome e número" ligado no 3D).</div>
        </>
      )}
    </>
  )

  return (
    <div className="layers-panel numbers-tab">
      <div className="muted small">O nome e o número de exemplo editam-se em baixo à esquerda do 3D.</div>
      {numberShineBlock}
      <ContrastPanel kit={kit} assets={assets} atlases={atlases} sampleName={sampleName} sampleNum={sampleNum} onNumbers={(numbers) => up((k) => ({ ...k, numbers }))} />
      <div className="sub-title">Impressão</div>

        <Row label="Letras e números">
          <Select value={kit.numbers.mode} options={[['game', 'Manter os do jogo'], ['recolor', 'Recolorir os do jogo'], ['font', 'Fonte do PC'], ['import', 'Importar (fonte sem instalar)'], ['file', 'Ficheiros (FTEX) / do jogo']]} onChange={(m) => up((k) => ({ ...k, numbers: { ...k.numbers, mode: m } }))} />
        </Row>
        {kit.numbers.mode === 'file' && (
          <div className="btn-row">
            <Pop label="Escolher do jogo" icon="folder" title="Usa os números e letras de uma camisola do jogo">
              {(close) => (
                <MenuList close={close} items={[
                  { label: 'Números + letras', onClick: () => setFly({ kind: 'numberSet', target: 'both' }) },
                  { label: 'Só números', onClick: () => setFly({ kind: 'numberSet', target: 'numbers' }) },
                  { label: 'Só letras', onClick: () => setFly({ kind: 'numberSet', target: 'name' }) }
                ]} />
              )}
            </Pop>
            <Pop label="Importar ficheiro" icon="upload" title="Importa uma textura (FTEX, DDS ou PNG)">
              {(close) => (
                <MenuList close={close} items={[
                  { label: 'Números', checked: !!kit.numbers.backAsset, onClick: () => importAtlas('backAsset') },
                  { label: 'Letras', checked: !!kit.numbers.nameAsset, onClick: () => importAtlas('nameAsset') },
                  { label: 'Números dos calções (opcional)', checked: !!kit.numbers.legAsset, onClick: () => importAtlas('legAsset') }
                ]} />
              )}
            </Pop>
          </div>
        )}
        {kit.numbers.mode === 'import' && (
          <>
            <div className="btn-row">
              <button className="btn small" onClick={async () => {
                const f = await window.kc.pickFiles([{ name: 'Fontes', extensions: ['ttf', 'otf', 'woff', 'woff2'] }])
                if (!f[0]) return
                const file = f[0].split(/[\\/]/).pop()!
                const name = file.replace(/\.\w+$/, '')
                const bytes = await window.kc.readFile(f[0])
                const ext = (file.split('.').pop() ?? 'ttf').toLowerCase()
                const mime = ext === 'otf' ? 'font/otf' : ext === 'woff' ? 'font/woff' : ext === 'woff2' ? 'font/woff2' : 'font/ttf'
                const a: Asset = { id: uid(), name: file, dataUrl: await dataUrlFromBytes(bytes, mime) }
                try { await ensureUserFont(name, a.dataUrl) } catch { return notify('err', 'Não consegui ler a fonte') }
                addAsset(a)
                up((k) => ({ ...k, numbers: { ...k.numbers, font: name, fontAsset: a.id } }))
              }}>{kit.numbers.fontAsset ? 'Fonte ✓ ' + kit.numbers.font : 'Importar fonte (TTF/OTF)…'}</button>
            </div>
            <Row label="Ou escolhe uma fonte instalada (escreve para filtrar):">
              <FontSelect value={kit.numbers.font} onChange={(font) => up((k) => ({ ...k, numbers: { ...k.numbers, font, fontAsset: undefined } }))} />
            </Row>
            <div className="muted small">A fonte importada vai dentro do projeto e do ficheiro .kitlab, e as letras e números já vão desenhados no kit exportado.</div>
          </>
        )}
        {kit.numbers.mode === 'font' && (
          <Row label="Fonte">
            <FontSelect value={kit.numbers.font} onChange={(font) => up((k) => ({ ...k, numbers: { ...k.numbers, font } }))} />
            <button className="btn tiny" onClick={async () => {
              const f = await window.kc.pickFiles([{ name: 'Fontes', extensions: ['ttf', 'otf', 'woff', 'woff2'] }])
              if (!f[0]) return
              const name = f[0].split(/[\\/]/).pop()!.replace(/\.\w+$/, '')
              await registerFont(name, await window.kc.readFile(f[0]))
              addUserFont(name)
              up((k) => ({ ...k, numbers: { ...k.numbers, font: name } }))
            }}>TTF…</button>
          </Row>
        )}
        {kit.numbers.mode === 'file' && (
          <label className="check"><input type="checkbox" checked={!!kit.numbers.fileRecolor} onChange={(e) => up((k) => ({ ...k, numbers: { ...k.numbers, fileRecolor: e.target.checked } }))} /> Recolorir os números e letras escolhidos</label>
        )}
        {(kit.numbers.mode === 'font' || kit.numbers.mode === 'import' || kit.numbers.mode === 'recolor' || (kit.numbers.mode === 'file' && kit.numbers.fileRecolor)) && (
          <Row label="Cor"><ColorInput value={kit.numbers.fill} onChange={(fill) => up((k) => ({ ...k, numbers: { ...k.numbers, fill } }))} /></Row>
        )}
        <Row label="Contorno"><ColorInput value={kit.numbers.outline} onChange={(outline) => up((k) => ({ ...k, numbers: { ...k.numbers, outline } }))} /></Row>
        <Row label="Espessura contorno"><Slider value={kit.numbers.outlineWidth} min={0} max={12} onChange={(outlineWidth) => up((k) => ({ ...k, numbers: { ...k.numbers, outlineWidth } }))} /></Row>
        <div className="sub-title">Número no peito</div>
        <label className="check" onPointerDown={at('front')}><input type="checkbox" checked={cfg('ChestNumberSize', 0) > 0} onChange={(e) => setCfg('ChestNumberSize', e.target.checked ? 14 : 0)} /> Mostrar número no peito</label>
        {cfg('ChestNumberSize', 0) > 0 && (
          <div onPointerDown={at('front')}>
            {partNumBlock('chest')}
            <Row label="Esquerda / direita"><Slider value={cfg('ChestNumberX', 15)} min={0} max={29} onChange={(v) => setCfg('ChestNumberX', v)} /></Row>
            <Row label="Altura"><Slider invert value={cfg('ChestNumberY', 15)} min={0} max={29} onChange={(v) => setCfg('ChestNumberY', v)} /></Row>
            <Row label="Tamanho"><Slider value={cfg('ChestNumberSize', 14)} min={1} max={28} onChange={(v) => setCfg('ChestNumberSize', v)} /></Row>
          </div>
        )}
        <div className="sub-title">Nome</div>
        <Row label="Mostrar nome"><Select value={String(cfg('Name', 0))} options={[['0', 'Sim'], ['1', 'Não']]} onChange={(v) => setCfg('Name', Number(v))} /></Row>
        <Row label="Posição"><Select value={below ? 'below' : 'above'} options={[['above', 'Acima do número'], ['below', 'Abaixo do número']]} onChange={(v) => { setCfg('NameY', nameYFor(v === 'below', cfg)); if (v === 'below') setCfg('NameShape', 0) }} /></Row>
        <Row label="Altura"><Slider value={cfg('NameY', NUMBER_DEFAULTS.NameY)} min={0} max={39} onChange={(v) => setCfg('NameY', v)} /></Row>
        <Row label="Tamanho"><Slider value={cfg('NameSize', NUMBER_DEFAULTS.NameSize)} min={0} max={20} onChange={(v) => setCfg('NameSize', v)} /></Row>
        <Row label="Espaçamento"><Slider value={cfg('NameStretch', NUMBER_DEFAULTS.NameStretch)} min={0} max={3} onChange={(v) => setCfg('NameStretch', v)} /></Row>
        {!below && <Row label="Arco"><Select value={String(cfg('NameShape', 1))} options={[['0', 'Reto'], ['1', 'Curva ligeira'], ['2', 'Curva média'], ['3', 'Curva forte']]} onChange={(v) => setCfg('NameShape', Number(v))} /></Row>}
        <div className="sub-title">Número nas costas</div>
        <Row label="Altura"><Slider value={cfg('BackNumberY', NUMBER_DEFAULTS.BackNumberY)} min={0} max={29} onChange={(v) => setCfg('BackNumberY', v)} /></Row>
        <Row label="Tamanho"><Slider value={cfg('BackNumberSize', NUMBER_DEFAULTS.BackNumberSize)} min={0} max={28} onChange={(v) => setCfg('BackNumberSize', v)} /></Row>
        <Row label="Espaçamento"><Slider value={cfg('BackNumberSpacing', NUMBER_DEFAULTS.BackNumberSpacing)} min={0} max={14} onChange={(v) => setCfg('BackNumberSpacing', v)} /></Row>
        <Row label="Dois dígitos"><Select value={String(cfg('BackNumberType', 0))} options={[['0', 'Normal'], ['1', 'Sempre dois dígitos']]} onChange={(v) => setCfg('BackNumberType', Number(v))} /></Row>
      
      <div className="sub-title">Número nos calções</div>
      <div onPointerDown={at('shorts')}>

        <Row label="Perna"><Select value={String(cfg('ShortsNumberSide', NUMBER_DEFAULTS.ShortsNumberSide))} options={[['1', 'Direita'], ['0', 'Esquerda']]} onChange={(v) => setCfg('ShortsNumberSide', Number(v))} /></Row>
        <Row label="Tamanho (0 = sem)"><Slider value={cfg('ShortsNumberSize', NUMBER_DEFAULTS.ShortsNumberSize)} min={0} max={28} onChange={(v) => setCfg('ShortsNumberSize', v)} /></Row>
        <Row label="Esquerda / direita"><Slider invert value={cfg('ShortsNumberX', NUMBER_DEFAULTS.ShortsNumberX)} min={0} max={28} onChange={(v) => setCfg('ShortsNumberX', v)} /></Row>
        <Row label="Baixo / cima"><Slider value={cfg('ShortsNumberY', NUMBER_DEFAULTS.ShortsNumberY)} min={0} max={27} onChange={(v) => setCfg('ShortsNumberY', v)} /></Row>
        {partNumBlock('leg')}
        <div className="muted small">O jogo só permite o número dos calções à frente.</div>
      
      </div>
    </div>
  )
})
