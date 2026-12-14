import { useCallback, useEffect, useState } from 'react'
import type { NumberSet } from '@shared/ipc'
import type { TexPick, UserTpl, Fly } from './consts'

type TexLib = { root: string; items: { path: string; name: string; category: string }[]; categories: string[] }

/** The pickers that open beside the editor (flyouts, graphics / patterns, saved templates) and what they list. Only one is open at a time. */
export function usePickers() {
  const [fly, setFly] = useState<Fly | null>(null)
  const [texPick, setTexPick] = useState<TexPick | null>(null)
  const [collarShape, setCollarShape] = useState('')
  const [userTpl, setUserTpl] = useState<UserTpl[] | null>(null) // open = side panel shown
  const [tplImgs, setTplImgs] = useState<{ path: string; name: string; category: string }[]>([])
  const [texLib, setTexLib] = useState<TexLib>({ root: '', items: [], categories: [] })
  const [collars, setCollars] = useState<number[]>([])
  const [numberSets, setNumberSets] = useState<NumberSet[]>([])
  // number sets: search + favourites (★, kept in KitCreatorData/settings.json)
  const [nsQ, setNsQ] = useState('')
  const [nsCat, setNsCat] = useState('')
  const [numberGroups, setNumberGroups] = useState<number[][]>([])
  const [favOnly, setFavOnly] = useState(false)
  const [favs, setFavs] = useState<string[]>([])

  const loadUserTpls = useCallback((): void => {
    window.kc.listTemplateImages().then(setTplImgs).catch(() => setTplImgs([]))
    window.kc.listUserTemplates().then((l) => setUserTpl(l.map((j) => { try { return JSON.parse(j) } catch { return null } }).filter(Boolean).sort((a, b) => String(b.date).localeCompare(String(a.date))))).catch(() => setUserTpl([]))
  }, [])
  const toggleFav = useCallback((id: string): void => {
    setFavs((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
      window.kc.saveSettings({ favNumberSets: next } as never).catch(() => undefined)
      return next
    })
  }, [])

  // only one side panel at a time
  useEffect(() => { if (fly) setTexPick(null) }, [fly])
  useEffect(() => { if (texPick) setFly(null) }, [texPick])
  useEffect(() => {
    if (!texPick) return
    const load = (): void => { window.kc.listTextures(texPick.kind).then(setTexLib).catch(() => undefined) }
    load()
    window.addEventListener('kc:library', load)
    return () => window.removeEventListener('kc:library', load)
  }, [texPick?.kind]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    window.kc.listCollars().then(setCollars).catch(() => setCollars([]))
    window.kc.listNumberSets().then(setNumberSets).catch(() => setNumberSets([]))
    window.kc.listNumberGroups().then(setNumberGroups).catch(() => setNumberGroups([]))
    window.kc.getSettings().then((s) => setFavs(((s as unknown as { favNumberSets?: string[] }).favNumberSets) ?? [])).catch(() => undefined)
  }, [])
  return { fly, setFly, texPick, setTexPick, collarShape, setCollarShape, userTpl, setUserTpl, tplImgs, texLib, collars, numberSets, numberGroups, nsQ, setNsQ, nsCat, setNsCat, favOnly, setFavOnly, favs, toggleFav, loadUserTpls }
}
