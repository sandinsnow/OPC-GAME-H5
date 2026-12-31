import { render } from 'preact'
import './styles/tokens.css'
import './styles/base.css'
import { GameStore } from './app/store'
import { loadPack, validatePack } from './content/pack'
import { createWebStorage } from './platform/storage'
import { createTelemetry } from './platform/telemetry'
import { App } from './ui/App'

const pack = loadPack()
if (import.meta.env.DEV) validatePack(pack)

const root = document.getElementById('app')
if (!root) throw new Error('缺少 #app 挂载点')

const store = new GameStore(pack, {
  storage: createWebStorage(),
  telemetry: createTelemetry(),
  now: () => Date.now(),
})

void store.boot()
render(<App store={store} pack={pack} />, root)
