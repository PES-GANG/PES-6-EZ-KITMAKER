import { useEffect, useState } from 'react'
import type { LogoPlacement } from '../../model/design'
import type { ListKey } from './consts'

export type LayerMenu = { x: number; y: number; layer?: string; part: 'torso' | 'shorts' | 'socks' }
export type LogoMenu = { x: number; y: number; lp: LogoPlacement; set: (n: LogoPlacement) => void; key?: ListKey; i?: number }

/** Closes `open` (a menu) when the user clicks elsewhere (or the window loses focus, with `onBlur`). */
export function useDismiss(open: boolean, close: () => void, onBlur = true): void {
  useEffect(() => {
    if (!open) return
    window.addEventListener('pointerdown', close)
    if (onBlur) window.addEventListener('blur', close)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('blur', close) }
  }, [open, close, onBlur])
}

/** Right-click menus, the layer-set picker and the pen editor. */
export function useOverlays() {
  const [ctx, setCtx] = useState<LayerMenu | null>(null)
  const [logoCtx, setLogoCtx] = useState<LogoMenu | null>(null)
  const [setsOpen, setSetsOpen] = useState(false)
  const [vecEdit, setVecEdit] = useState<string | null>(null) // vector layer open in the pen editor
  useDismiss(!!ctx, () => setCtx(null))
  useDismiss(!!logoCtx, () => setLogoCtx(null))
  return { ctx, setCtx, logoCtx, setLogoCtx, setsOpen, setSetsOpen, vecEdit, setVecEdit }
}
