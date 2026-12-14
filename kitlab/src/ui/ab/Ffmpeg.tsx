/** Install, reinstall or remove the app's own ffmpeg (beta: the adboard videos need one). */
import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../../state'
import { askConfirm } from '../dialogs'

export function FfmpegSetup({ onDone }: { onDone?: () => void }): JSX.Element {
  const notify = useApp((s) => s.notify)
  const [info, setInfo] = useState<{ ours: boolean; size: number } | null>(null)
  const [pct, setPct] = useState<number | null>(null)
  const load = useCallback(() => window.kc.ffmpegInfo().then(setInfo, (e) => notify('err', String((e as Error)?.message ?? e))), [notify])
  useEffect(() => { void load() }, [load])
  useEffect(() => window.kc.onFfmpegProgress(setPct), [])
  const run = async (f: () => ReturnType<typeof window.kc.ffmpegInstall>, ok: string): Promise<void> => {
    setPct(0)
    try { useApp.setState({ settings: await f() }); notify('ok', ok); onDone?.() } catch (e) { notify('err', String((e as Error)?.message ?? e)) }
    setPct(null)
    await load()
  }
  if (!info) return <></>
  const size = `${Math.round(info.size / 1048576)} MB`
  return (
    <div className="ffmpeg-setup">
      {pct !== null ? (
        <>
          <progress max={100} value={pct} />
          <span className="muted small"><span>A descarregar o ffmpeg</span> <span data-notr>{pct}% · {size}</span></span>
        </>
      ) : (
        <div className="btn-row">
          <button className={'btn small' + (info.ours ? '' : ' primary')} onClick={() => run(window.kc.ffmpegInstall, 'ffmpeg instalado')}>
            <span>{info.ours ? 'Reinstalar ffmpeg' : 'Descarregar e instalar ffmpeg'}</span> <span data-notr>({size})</span>
          </button>
          {info.ours && <button className="btn small ghost" onClick={async () => { if (await askConfirm('Desinstalar o ffmpeg que a app instalou?', { ok: 'Desinstalar', danger: true })) await run(window.kc.ffmpegRemove, 'ffmpeg desinstalado') }}>Desinstalar</button>}
        </div>
      )}
      <span className="muted small">Descarrega o ffmpeg (software livre) de github.com/GyanD/codexffmpeg para a pasta KitCreatorData.</span>
    </div>
  )
}
