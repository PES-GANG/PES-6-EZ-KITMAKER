import '@fontsource-variable/inter'
import '@fontsource/sora/400.css'
import '@fontsource/sora/700.css'
import './kc'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'
import { startFontWatcher } from './fonts'

startFontWatcher()

createRoot(document.getElementById('root')!).render(<App />)
