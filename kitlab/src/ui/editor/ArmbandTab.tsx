import { memo } from 'react'
import { MAX_LOGO } from '../../state'
import type { KitDesign } from '../../model/design'
import { loadAsset, imgW, imgH } from '../../compositor/images'
import { Row, ColorInput, Slider, Select, AssetPicker, Sub } from '../common'
import { FillRow } from '../FillInput'
import { ROT_SNAPS } from './consts'
import { FontSelect } from './parts'
import type { TabCtx } from './ctx'

export const ArmbandTab = memo(function ArmbandTab({ ctx, ab, setAb }: { ctx: TabCtx; ab: NonNullable<KitDesign['armband']>; setAb: (patch: Partial<NonNullable<KitDesign['armband']>>) => void }): JSX.Element {
  const { assets, setProject, addAsset } = ctx
  return (
    <>
      <label className="check" title="As alterações à braçadeira passam a valer para todos os equipamentos da equipa"><input type="checkbox" checked={!!ab.all} onChange={(e) => {
        if (e.target.checked) setAb({ all: true })
        else setProject((p) => ({ ...p, kits: p.kits.map((k) => (k.armband ? { ...k, armband: { ...k.armband, all: undefined } } : k)) }))
      }} /> Aplicar a todos os kits</label>
      <Sub id="ab-text" title="Cor e texto" open>
      <FillRow label="Cor" value={ab.fill} onChange={(fill) => setAb({ fill })} />
      <Row label="Texto"><input value={ab.text} maxLength={10} onChange={(e) => setAb({ text: e.target.value })} /></Row>
      <Row label="Cor do texto"><ColorInput value={ab.textColor} onChange={(textColor) => setAb({ textColor })} /></Row>
      <Row label="Fonte"><FontSelect value={ab.font} onChange={(font) => setAb({ font })} /></Row>
      <Row label="Tamanho da fonte"><Slider value={ab.textSize ?? 100} min={30} max={160} snaps={[100]} onChange={(textSize) => setAb({ textSize })} /></Row>
      <label className="check"><input type="checkbox" checked={!!ab.crest} onChange={(e) => setAb({ crest: e.target.checked })} /> Emblema do clube na braçadeira</label>
      {ab.crest && <Row label="Tamanho do emblema"><Slider value={ab.crestSize ?? 100} min={40} max={128} onChange={(crestSize) => setAb({ crestSize })} /></Row>}
      </Sub>
      <Sub id="ab-image" title="Imagem e padrão">
      <Row label="Imagem/textura">
        {ab.image && assets[ab.image] && <img className="logo-thumb" src={assets[ab.image].dataUrl} alt="" />}
        <AssetPicker label={ab.image ? 'Trocar' : 'Escolher'} max={MAX_LOGO} fullKit onPick={async (a) => {
          addAsset(a)
          let sq = false
          try { const im = await loadAsset(a); sq = Math.abs(imgW(im) - imgH(im)) < 4 && imgW(im) >= 1024 } catch { /* keep the mode */ }
          setAb({ image: a.id, imageMode: sq ? 'uv' : 'stretch', imageSize: 100, imageDx: 0, imageDy: 0 })
        }} />
        {ab.image && <button className="btn tiny ghost" title="Tirar a imagem" onClick={() => setAb({ image: undefined, imageMode: undefined })}>✕</button>}
      </Row>
      {ab.image && (
        <>
          <Row label="Modo"><Select value={ab.imageMode ?? 'stretch'} options={[['stretch', 'Ocupar a braçadeira toda'], ['free', 'Imagem solta (proporção mantida)'], ['uv', 'Textura completa (só a braçadeira)']]} onChange={(imageMode) => setAb({ imageMode: imageMode as 'stretch' | 'free' | 'uv' })} /></Row>
          {(ab.imageMode ?? 'stretch') !== 'uv' && (
            <>
              <Row label="Tamanho"><Slider value={ab.imageSize ?? 100} min={20} max={400} snaps={[100]} onChange={(imageSize) => setAb({ imageSize })} /></Row>
              <Row label="Posição X"><Slider value={ab.imageDx ?? 0} min={-256} max={256} snaps={[0]} onChange={(imageDx) => setAb({ imageDx })} /></Row>
              <Row label="Posição Y"><Slider value={ab.imageDy ?? 0} min={-64} max={64} snaps={[0]} onChange={(imageDy) => setAb({ imageDy })} /></Row>
            </>
          )}
        </>
      )}
      <Row label="Padrão"><Select value={ab.pattern ?? 'none'} options={[['none', 'Liso'], ['stripes', 'Riscas'], ['hoops', 'Listas nas bordas'], ['check', 'Quadrados'], ['diagonal', 'Diagonais']]} onChange={(pattern) => setAb({ pattern })} /></Row>
      {ab.pattern && ab.pattern !== 'none' && (
        <>
          <Row label="Cor do padrão"><ColorInput value={ab.patternColor ?? '#ffffff'} onChange={(patternColor) => setAb({ patternColor })} /></Row>
          <Row label="Tamanho"><Slider value={ab.patternScale ?? 100} min={20} max={400} onChange={(patternScale) => setAb({ patternScale })} /></Row>
          <Row label="Espessura"><Slider value={ab.patternWidth ?? 100} min={10} max={400} onChange={(patternWidth) => setAb({ patternWidth })} /></Row>
          <Row label="Rotação"><Slider value={ab.patternAngle ?? 0} min={-180} max={180} snaps={ROT_SNAPS} onChange={(patternAngle) => setAb({ patternAngle })} /></Row>
          <Row label="Deslocamento"><Slider value={ab.patternDx ?? 0} min={-256} max={256} snaps={[0]} onChange={(patternDx) => setAb({ patternDx })} /></Row>
        </>
      )}
      </Sub>
    </>
  )
})
