import { useEffect, useState } from 'preact/hooks'
import type { JSX } from 'preact'
import type { GameStore } from '../app/store'
import type { ContentPack } from '../core/types'
import { t } from '../content/texts'
import { Toast } from './components'
import { Game } from './game'
import { Ending, Guide, Help, Menu, Profiles, RoleCreate, Settings, StageSettle, Stats } from './screens'
import stageOneScene from '../assets/scenes/stage-1.svg'

export function App(props: { store: GameStore; pack: ContentPack }): JSX.Element {
  const screen = props.store.screen.value
  const settings = props.store.settings.value
  const stage = props.store.state.value?.stage ?? 1
  const [scene, setScene] = useState(stageOneScene)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    document.documentElement.dataset.theme = 'auto'
    document.documentElement.dataset.motion = settings.motion ? 'on' : 'off'
  }, [settings.motion])

  useEffect(() => {
    // boot 是异步的（读存档 + 设置），完成前显示一句白屏文案而不是空白
    const timer = window.setTimeout(() => setReady(true), 150)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (stage === 1) {
      setScene(stageOneScene)
      return
    }
    let active = true
    const image = new Image()
    image.onload = () => {
      if (active) setScene(image.src)
    }
    image.src = new URL('../assets/scenes/stage-2.svg', import.meta.url).href
    return () => {
      active = false
    }
  }, [stage])

  if (!ready && screen === 'boot') {
    return (
      <div class="app">
        <div class="center">
          <p class="muted">{t('tx.boot.loading')}</p>
        </div>
      </div>
    )
  }

  return (
    <div class="app" style={{ '--scene-image': `url("${scene}")` }}>
      {screen === 'menu' ? <Menu store={props.store} /> : null}
      {screen === 'guide' ? <Guide store={props.store} /> : null}
      {screen === 'roleCreate' ? <RoleCreate store={props.store} pack={props.pack} /> : null}
      {screen === 'game' || screen === 'stageSettle' ? <Game store={props.store} pack={props.pack} /> : null}
      {screen === 'stageSettle' ? <StageSettle store={props.store} pack={props.pack} /> : null}
      {screen === 'ending' ? <Ending store={props.store} pack={props.pack} /> : null}
      {screen === 'settings' ? <Settings store={props.store} /> : null}
      {screen === 'help' ? <Help store={props.store} /> : null}
      {screen === 'stats' ? <Stats store={props.store} /> : null}
      {screen === 'profiles' ? <Profiles store={props.store} /> : null}
      <Toast message={props.store.toast.value} onHide={() => (props.store.toast.value = null)} />
    </div>
  )
}
