// Builds the app and copies the exe to dist-portable/. Two builds come out of the same code:
//   node scripts/build.mjs          main build: PES-KitLab-<version>-portable.exe, without the unfinished Scoreboards tabs
//   node scripts/build.mjs --beta   beta build: PES-KitLab-<version>-beta-portable.exe, with them (local only, never published)
// Both share dist-portable/KitCreatorData; only the earlier exes of the same build are deleted.
import { readFileSync, mkdirSync, copyFileSync, readdirSync, unlinkSync } from 'fs'
import { spawnSync } from 'child_process'
const beta = process.argv.includes('--beta')
const env = { ...process.env, VITE_NO_SB: beta ? '' : '1', VITE_BETA: beta ? '1' : '' }
const r = spawnSync('npx tauri build --no-bundle', { cwd: new URL('..', import.meta.url), stdio: 'inherit', shell: true, env })
if (r.status !== 0) process.exit(r.status ?? 1)
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const out = new URL('../dist-portable/', import.meta.url)
mkdirSync(out, { recursive: true })
const name = `PES-KitLab-${pkg.version}${beta ? '-beta' : ''}-portable.exe`
for (const f of readdirSync(out)) {
  if (f !== name && /^PES-Kit-?(Creator|Lab)-.*-portable\.exe$/i.test(f) && /-beta-portable\.exe$/i.test(f) === beta) {
    try { unlinkSync(new URL(f, out)); console.log('removed', f) } catch (e) { console.log('could not remove', f, String(e)) }
  }
}
const dst = new URL(name, out)
copyFileSync(new URL('../src-tauri/target/release/pes-kit-creator.exe', import.meta.url), dst)
console.log('->', decodeURIComponent(dst.pathname.slice(1)))
