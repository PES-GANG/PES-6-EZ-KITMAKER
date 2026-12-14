import { useEffect, useState } from 'react'
import type { KitDesign, TeamProject } from '../../model/design'
import { loadAsset } from '../../compositor/images'
import { partPalettes } from './helpers'

/** Pixel size of the image of every image layer (the 2D select tool and the nudge keys need it). */
export function useLayerDims(kit: KitDesign | undefined, project: TeamProject | null): Record<string, { w: number; h: number }> {
  const [dims, setDims] = useState<Record<string, { w: number; h: number }>>({})
  useEffect(() => {
    for (const L of kit?.layers ?? []) {
      const a = L.assetId && project?.assets[L.assetId]
      if (L.kind !== 'image' || !a || dims[a.id]) continue
      loadAsset(a).then((b) => setDims((d) => ({ ...d, [a.id]: { w: b.width, h: b.height } }))).catch(() => undefined)
    }
  }, [kit?.layers, project?.assets]) // eslint-disable-line react-hooks/exhaustive-deps
  return dims
}

/** The main colours of each part of an imported (image) kit, for the recolour rows. */
export function usePartPalette(kit: KitDesign | undefined, project: TeamProject | null): Record<string, string[]> {
  const [partPal, setPartPal] = useState<Record<string, string[]>>({})
  const baseId = kit?.base.kind === 'image' ? kit.base.imageAssetId : undefined
  useEffect(() => {
    setPartPal({})
    if (!baseId || !project?.assets[baseId]) return
    loadAsset(project.assets[baseId]).then((b) => setPartPal(partPalettes(b)))
  }, [baseId, project?.assets])
  return partPal
}
