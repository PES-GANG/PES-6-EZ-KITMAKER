import { useCallback, useRef, useState } from 'react'
import type { CamView } from '../../three/KitViewer'

/** The preview stage: 3D / 2D, the camera and what the 3D view shows. */
export function useStage() {
  const [mode, setMode] = useState<'3d' | '2d'>('3d')
  const [cam, setCam] = useState<{ view: CamView; n: number }>({ view: 'front', n: 0 })
  const [spin, setSpin] = useState(false)
  const [longSleeves, setLongSleeves] = useState(false)
  const [camMenu, setCamMenu] = useState(false)
  // developer tool (Settings): save the camera as one of the preset views
  const [devCam, setDevCam] = useState<CamView>('front')
  // the 3D view hands over a function that takes a PNG of itself
  const shot3d = useRef<(() => Promise<Blob | null>) | null>(null)
  const setShot3d = useCallback((f: () => Promise<Blob | null>) => { shot3d.current = f }, [])
  /** Point the camera at a view (`force`: even if it is already there). */
  const go = useCallback((view: CamView, force = false) => setCam((c) => (c.view === view && !force ? c : { view, n: c.n + 1 })), [])
  return { mode, setMode, cam, go, spin, setSpin, longSleeves, setLongSleeves, camMenu, setCamMenu, devCam, setDevCam, shot3d, setShot3d }
}

export type StageState = ReturnType<typeof useStage>
