import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import { rmSync } from 'fs'

export default defineConfig({
  // the main build leaves out the game font and screenshots of the Scoreboards tabs (git-ignored, not ours to publish)
  plugins: [react(), { name: 'no-sb-assets', closeBundle() { if (process.env.VITE_NO_SB === '1') for (const d of ['fonts', 'scenarios']) rmSync(resolve(__dirname, 'dist', d), { recursive: true, force: true }) } }],
  resolve: { alias: { '@shared': resolve(__dirname, 'src/shared') } },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_'],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 }
})
