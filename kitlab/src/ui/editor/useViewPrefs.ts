import { useCallback, useEffect, useState } from 'react'
import { type LightPreset, type EnvKind, readLight } from '../../three/KitViewer'
import { readWidth } from './helpers'

const get = (k: string, d: string): string => { try { return localStorage.getItem(k) ?? d } catch { return d } }
const put = (k: string, v: string): void => { try { localStorage.setItem(k, v) } catch { /* no storage: the preference lasts until the app closes */ } }

/** A boolean preference kept in localStorage (`on` = what an unset key means). */
function useFlag(key: string, on: boolean): [boolean, (v: boolean) => void] {
  const [v, set] = useState(() => (on ? get(key, '1') !== '0' : get(key, '0') === '1'))
  return [v, useCallback((n: boolean) => { put(key, n ? '1' : '0'); set(n) }, [key])]
}

/** A text preference kept in localStorage. */
function useText(key: string, d: string): [string, (v: string) => void] {
  const [v, set] = useState(() => get(key, d))
  return [v, useCallback((n: string) => { put(key, n); set(n) }, [key])]
}

/** The viewing preferences of the editor (what is shown, the sample name / number, the 3D view settings, the side panel width), all kept between sessions. */
export function useViewPrefs() {
  const [showNames, setShowNames] = useFlag('kc.showNames', true)
  const [sampleName, setSampleName] = useText('kc.sampleName', 'JOGADOR')
  const [sampleNum, setSampleNum] = useText('kc.sampleNum', '10')
  const [texBg, setTexBg] = useText('kc.texBg', '#1b1e25')
  const [showTexBg, setShowTexBg] = useFlag('kc.showTexBg', true)
  const [showFabric, setShowFabric] = useFlag('kc.showFabric', true)
  const [showStitch, setShowStitch] = useFlag('kc.showStitch', true)
  const [tucked, setTucked] = useFlag('kc.tucked', false)
  const [showMesh, setShowMesh] = useFlag('kc.mesh3d', false)
  const [showOutline] = useFlag('kc.tplOutline', false)
  const [dev] = useFlag('kc.dev', false)
  const [light, setLightState] = useState(readLight)
  const setLight = useCallback((v: number) => { put('kc.light2', String(v)); setLightState(v) }, [])
  // 3D view settings
  const [view3d, setView3dState] = useState(() => ({ preset: get('kc.v3.preset', 'hdri') as LightPreset, env: get('kc.v3.env', 'room') as EnvKind, bg: get('kc.v3.bg', ''), hideShorts: get('kc.v3.hs', '0') === '1', hideSocks: get('kc.v3.hk', '0') === '1', sockKnit: get('kc.v3.sk', '1') === '1', sockScale: Number(get('kc.v3.ss', '100')), sockStrength: Number(get('kc.v3.sg', '100')), sockMix: Number(get('kc.v3.sm', '100')) }))
  const setView3d = useCallback((patch: Partial<typeof view3d>): void => setView3dState((v) => {
    const n = { ...v, ...patch }
    put('kc.v3.preset', n.preset); put('kc.v3.env', n.env); put('kc.v3.bg', n.bg); put('kc.v3.hs', n.hideShorts ? '1' : '0'); put('kc.v3.hk', n.hideSocks ? '1' : '0')
    put('kc.v3.sk', n.sockKnit ? '1' : '0'); put('kc.v3.ss', String(n.sockScale)); put('kc.v3.sg', String(n.sockStrength)); put('kc.v3.sm', String(n.sockMix))
    return n
  }), [])
  // side panel width (saved when a drag ends, see startDrag in the editor)
  const [width, setWidth] = useState(readWidth)
  useEffect(() => { document.documentElement.style.setProperty('--sidebar-w', width + 'px') }, [width])
  return { showNames, setShowNames, sampleName, setSampleName, sampleNum, setSampleNum, texBg, setTexBg, showTexBg, setShowTexBg, showFabric, setShowFabric, showStitch, setShowStitch, tucked, setTucked, showMesh, setShowMesh, showOutline, dev, light, setLight, view3d, setView3d, width, setWidth }
}

export type ViewPrefs = ReturnType<typeof useViewPrefs>
