import { askConfirm } from '../dialogs'
import { useEffect, useRef } from 'react'
import { registerHandlers, CAM_SHORTCUTS } from '../shortcuts'
import { useRef2 } from '../reference'
import { nudgeLayer, resizeLayer, rotateLayer, reorderLayer, duplicateLayer } from '../layerKeys'
import { TABS } from './consts'
import type { KitDesign, OverlayLayer } from '../../model/design'
import type { Tab, Fly } from './consts'
import type { CamView } from '../../three/KitViewer'
import type { Zone2D } from '../select2d'

/** The keyboard shortcuts of the editor: tabs, reference image, and the keys that act on the selected / open layer. */
export function useEditorShortcuts({ kit, tab, setTab, go, setFly, sel, setSel, openLayer, setOpenLayer, dims, up, setLayer, setMode, mode, setSpin }: {
  mode: '3d' | '2d'; setSpin: (v: boolean) => void
  kit: KitDesign; tab: Tab; setTab: (t: Tab) => void; go: (view: CamView, force?: boolean) => void; setFly: (f: Fly | null) => void
  sel: { id: string; z: Zone2D } | null; setSel: (s: null) => void; openLayer: string | null; setOpenLayer: (id: string | null) => void
  dims: Record<string, { w: number; h: number }>; up: (fn: (k: KitDesign) => KitDesign) => void; setLayer: (id: string, fn: (l: OverlayLayer) => OverlayLayer) => void
  setMode: (fn: (m: '3d' | '2d') => '3d' | '2d') => void
}): void {
  // handlers are filled in on every render; the catalogue asks for them by id
  const kbd = useRef<Record<string, () => boolean | void>>({})
  useEffect(() => registerHandlers((id) => (id === 'view.toggle' ? () => setMode((m) => (m === '3d' ? '2d' : '3d')) : kbd.current[id])), [setMode])
  // the layer the keys act on: the one selected on the 2D view, else the open one in the list
  const cur = (sel?.id ?? openLayer) ? kit.layers.find((l) => l.id === (sel?.id ?? openLayer)) : undefined
  const onLayer = (fn: (L: OverlayLayer) => boolean | void, edits = true) => (): boolean | void => { if (!cur || (edits && cur.locked)) return false; return fn(cur) }
  const nudge = (dx: number, dy: number) => onLayer((L) => { const p = nudgeLayer(L, dx, dy, (id) => dims[id]); if (!p) return false; setLayer(L.id, (x) => ({ ...x, ...p })) })
  const goTab = (i: number): void => { const [t, , view] = TABS[(i + TABS.length) % TABS.length]; setTab(t); go(view); setFly(null) }
  const tabAt = TABS.findIndex(([t]) => t === tab)
  const k: Record<string, () => boolean | void> = {
    'ref.toggle': () => { const r = useRef2.getState(); if (!r.url) return false; r.setWin({ open: !r.win.open, min: false }) },
    'tab.prev': () => goTab(tabAt - 1),
    'tab.next': () => goTab(tabAt + 1),
    'layer.left': nudge(-1, 0), 'layer.right': nudge(1, 0), 'layer.up': nudge(0, -1), 'layer.down': nudge(0, 1),
    'layer.left10': nudge(-10, 0), 'layer.right10': nudge(10, 0), 'layer.up10': nudge(0, -10), 'layer.down10': nudge(0, 10),
    'layer.forward': onLayer((L) => { const r = reorderLayer(kit.layers, L.id, 1); if (!r) return false; up((x) => ({ ...x, layers: r })) }),
    'layer.backward': onLayer((L) => { const r = reorderLayer(kit.layers, L.id, -1); if (!r) return false; up((x) => ({ ...x, layers: r })) }),
    'layer.delete': onLayer((L) => {
      void (async () => {
        if (L.kind === 'group' && kit.layers.some((x) => x.group === L.id) && !(await askConfirm('Apagar o grupo e todas as camadas dele? (Para manter as camadas usa "Desagrupar".)', { ok: 'Apagar', danger: true }))) return
        up((x) => ({ ...x, layers: x.layers.filter((y) => y.id !== L.id && y.group !== L.id) }))
        setSel(null); setOpenLayer(null)
      })()
    }),
    'layer.duplicate': onLayer((L) => { up((x) => ({ ...x, layers: duplicateLayer(x.layers, L) })) }, false),
    'layer.hide': onLayer((L) => { setLayer(L.id, (x) => ({ ...x, visible: !x.visible })) }, false),
    'layer.lock': onLayer((L) => { setLayer(L.id, (x) => ({ ...x, locked: !x.locked || undefined })) }, false),
    'layer.bigger': onLayer((L) => { setLayer(L.id, (x) => ({ ...x, ...resizeLayer(x, true) })) }),
    'layer.smaller': onLayer((L) => { setLayer(L.id, (x) => ({ ...x, ...resizeLayer(x, false) })) }),
    'layer.rotate': onLayer((L) => { setLayer(L.id, (x) => ({ ...x, ...rotateLayer(x) })) })
  }
  TABS.forEach((_, i) => { k['tab.' + (i + 1)] = () => goTab(i) })
  CAM_SHORTCUTS.forEach(([view], i) => { k['cam.' + (i + 1)] = () => { if (mode !== '3d') return false; setSpin(false); go(view, true) } })
  kbd.current = k
}
