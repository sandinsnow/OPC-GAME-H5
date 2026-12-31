import { useState } from 'preact/hooks'
import type { JSX } from 'preact'
import type { GameStore } from '../app/store'
import { t } from '../content/texts'
import { BALANCE } from '../core/balance'
import { canDelay } from '../core/flow'
import { dayView, endingView, stageSummaryView } from '../selectors/views'
import type { ContentPack } from '../core/types'
import { Chip, Field, Modal, Panel } from './components'
import { probeAi, saveAiSettings } from '../ai/service'

export function Guide(props: { store: GameStore }): JSX.Element {
  const lines = ['tx.guide.1', 'tx.guide.2', 'tx.guide.3', 'tx.guide.4']
  const [shown, setShown] = useState(0)
  return (
    <div class="screen">
      <div class="center">
        <h1 class="title-xl">{t('tx.menu.title')}</h1>
        <p class="muted">{t('tx.menu.tagline')}</p>
        <Panel>
          {lines.slice(0, shown + 1).map((key) => (
            <p class="prose" key={key}>
              {t(key)}
            </p>
          ))}
        </Panel>
        <button
          class="primary"
          onClick={() => {
            if (shown < lines.length - 1) setShown(shown + 1)
            else props.store.toRoleCreate()
          }}
        >
          {shown < lines.length - 1 ? t('tx.guide.start') : t('tx.class.pick')}
        </button>
        <button class="ghost" onClick={() => props.store.toRoleCreate()}>
          {t('tx.guide.skip')}
        </button>
      </div>
    </div>
  )
}

export function Menu(props: { store: GameStore }): JSX.Element {
  const state = props.store.state.value
  return (
    <div class="screen">
      <div class="center">
        <h1 class="title-xl">{t('tx.menu.title')}</h1>
        <p class="muted">{t('tx.menu.tagline')}</p>
        {state && state.phase !== 'ended' ? (
          <button class="primary" onClick={() => props.store.resume()}>
            {t('tx.menu.continue', { day: state.day })}
          </button>
        ) : null}
        <button class={state && state.phase !== 'ended' ? 'ghost' : 'primary'} onClick={() => props.store.toRoleCreate()}>
          {t('tx.menu.new')}
        </button>
        <button class="ghost" onClick={() => props.store.toSettings()}>
          {t('tx.menu.settings')}
        </button>
        <button class="ghost" onClick={() => props.store.toHelp()}>
          {t('tx.menu.help')}
        </button>
        <button class="ghost" onClick={() => props.store.openStats()}>
          {t('tx.menu.stats')}
        </button>
        <button class="ghost" onClick={() => props.store.toProfiles()}>
          {t('tx.menu.profiles')}
        </button>
        <p class="muted">{t('tx.menu.corner')}</p>
      </div>
    </div>
  )
}

export function RoleCreate(props: { store: GameStore; pack: ContentPack }): JSX.Element {
  const [classId, setClassId] = useState(props.pack.classes[0]!.id)
  const cls = props.pack.classes.find((item) => item.id === classId)!
  const [talentId, setTalentId] = useState(cls.talents[0]!)
  const [nickname, setNickname] = useState('')

  const pickClass = (id: string): void => {
    setClassId(id)
    const next = props.pack.classes.find((item) => item.id === id)
    setTalentId(next?.talents[0] ?? id)
  }

  return (
    <div class="screen">
      <div class="body">
        <Panel titleKey="tx.class.pick">
          <div class="cards">
            {props.pack.classes.map((item) => (
              <button class="card" key={item.id} onClick={() => pickClass(item.id)}>
                <span class="title">{t(item.nameKey)}</span>
                <span class="muted">{t(item.nameKey + '.desc')}</span>
              </button>
            ))}
          </div>
        </Panel>

        <Panel titleKey="tx.class.talent">
          <div class="list">
            {cls.talents.map((id) => {
              const talent = props.pack.talents.find((item) => item.id === id)!
              return (
                <button class="choice" key={id} onClick={() => setTalentId(id)}>
                  <span class="title">
                    {talentId === id ? '✓ ' : ''}
                    {t(talent.nameKey)}
                  </span>
                  <span class="muted">{t(talent.descKey)}</span>
                </button>
              )
            })}
          </div>
        </Panel>

        <Panel>
          <Field labelKey="tx.class.nickname" value={nickname} onInput={setNickname} maxlength={12} />
          <div class="stats" style={{ marginTop: '12px' }}>
            {(['cash', 'energy', 'reputation', 'traffic', 'knowledge', 'compliance'] as const).map((key) => (
              <span class="res" key={key} data-res={key}>
                <span>{t(`tx.res.${key}`)}</span>
                <b>{Math.round(cls.start[key] ?? 0)}</b>
              </span>
            ))}
          </div>
        </Panel>

        <div class="foot">
          <button
            class="primary"
            onClick={() => props.store.newGame(classId, talentId, nickname || t(cls.nameKey))}
          >
            {t('tx.class.start')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function StageSettle(props: { store: GameStore; pack: ContentPack }): JSX.Element | null {
  const state = props.store.state.value
  const pending = props.store.pendingStage.value
  if (!state || !pending) return null
  const view = dayView(state, props.pack)
  const stage = props.pack.stages.find((item) => item.id === pending.stage)!
  const timeoutChoice = pending.stage === 1 && pending.mainDone === 2 && pending.total === 3 && canDelay(state)
  const summary = stageSummaryView(state, props.pack, pending.stage)

  return (
    <Modal labelledBy="settle-title">
      <h2 id="settle-title">{t('tx.stage.settle', { stage: pending.stage })}</h2>
      <p class="prose">{t(stage.nameKey)} · {pending.mainDone}/{pending.total}</p>
      <div class="list">
        {view.goals.map((goal) => (
          <div class="list-row" key={goal.id}>
            <span>{t(goal.descKey, goal.params)}</span>
            <Chip text={goal.done ? t('tx.common.done') : `${goal.current}/${goal.target}`} done={goal.done} kind={goal.kind} />
          </div>
        ))}
      </div>
      <p class="muted">
        {t('tx.stage.kept', {
          list: view.resources
            .filter((cell) => cell.key !== 'energy' && cell.key !== 'traffic')
            .map((cell) => `${t(cell.labelKey)} ${cell.display}`)
            .join('、'),
        })}
      </p>

      <section class="recap-sec" aria-label={t('tx.stageSummary.events')}>
        <h3>{t('tx.stageSummary.events')}</h3>
        {summary.events.length === 0 ? (
          <p class="muted">{t('tx.stageSummary.none')}</p>
        ) : (
          summary.events.slice(0, 6).map((item) => (
            <p class="recap-row" key={`${item.day}-${item.title}`}>
              <span>
                {t('tx.hud.day', { day: item.day, total: stage.days })} · {item.title}
              </span>
            </p>
          ))
        )}
      </section>

      <section class="recap-sec" aria-label={t('tx.stageSummary.change')}>
        <h3>{t('tx.stageSummary.change')}</h3>
        {summary.rows.map((row) => (
          <p class="recap-row" key={row.key}>
            <span>
              {row.label}：{row.start} → {row.now}（{row.delta}）
            </span>
          </p>
        ))}
      </section>
      <p class="prose muted">{t('tx.stageSummary.note')}</p>
      {pending.stage === 1 ? <p class="muted">{t('tx.stage.rest')}</p> : null}

      {timeoutChoice ? (
        <>
          <p class="prose">{t('tx.stage.timeout.body')}</p>
          <button class="choice" onClick={() => props.store.chooseStageTimeout('delay')}>
            {t('tx.stage.timeout.delay', { cash: BALANCE.stage2.delayCash, energy: BALANCE.stage2.delayEnergy })}
          </button>
          <button class="choice" onClick={() => props.store.chooseStageTimeout('force')}>
            {t('tx.stage.timeout.force', { days: BALANCE.stage2.shakyDays, mult: BALANCE.stage2.shakyMult })}
          </button>
        </>
      ) : (
        <button class="primary" onClick={() => props.store.continueStage()}>
          {pending.stage === 2 ? t('tx.ending.again') : t('tx.stage.next')}
        </button>
      )}
    </Modal>
  )
}

export function Ending(props: { store: GameStore; pack: ContentPack }): JSX.Element | null {
  const state = props.store.state.value
  if (!state) return null
  const view = endingView(state, props.pack)
  return (
    <div class="screen">
      <div class="body">
        <Panel>
          <h1 class="title-xl">{view.terminal ? t(props.pack.terminals[view.terminal].nameKey) : t(view.nameKey)}</h1>
          <p class="prose">{view.terminal ? t(props.pack.terminals[view.terminal].lineKey) : t(view.loglineKey)}</p>
        </Panel>

        <Panel titleKey="tx.ending.stats">
          <div class="stats">
            <span>{t('tx.ending.days', { n: view.days })}</span>
            <span>{t('tx.ending.income', { n: view.income })}</span>
            <span>{t('tx.ending.deliveries', { n: view.deliveries })}</span>
            <span>{t('tx.ending.events', { n: view.eventCount })}</span>
          </div>
        </Panel>

        {view.decisions.length > 0 ? (
          <Panel titleKey="tx.ending.keyDecisions">
            <div class="list">
              {view.decisions.map((item, index) => (
                <div class="list-row" key={`${item.day}-${index}`}>
                  <div>
                    <strong>{item.title}</strong>
                    <div class="muted">{item.choiceText}</div>
                  </div>
                  <span class="muted">{t('tx.common.day', { day: item.day })}</span>
                </div>
              ))}
            </div>
          </Panel>
        ) : null}

        {view.missed.length > 0 ? (
          <Panel titleKey="tx.ending.missed">
            <div class="list">
              {view.missed.map((item) => (
                <div class="list-row" key={item.labelKey}>
                  <span>{t(item.labelKey)}</span>
                  <span class="muted">
                    {item.current} / {item.target}
                  </span>
                </div>
              ))}
            </div>
          </Panel>
        ) : null}

        {view.insights.length > 0 ? (
          <Panel>
            {view.insights.map((item) => (
              <p class="prose" key={item.key}>
                {t(item.key, item.params)}
              </p>
            ))}
          </Panel>
        ) : null}

        <Panel>
          <p class="prose">
            {t('tx.share.text', { days: view.days, ending: t(view.nameKey), income: view.income, deliveries: view.deliveries })}
          </p>
          <button
            class="small"
            onClick={() => {
              const text = t('tx.share.text', { days: view.days, ending: t(view.nameKey), income: view.income, deliveries: view.deliveries })
              navigator.clipboard
                ?.writeText(text)
                .then(() => (props.store.toast.value = { key: 'tx.share.copied', tone: 'info' }))
                .catch(() => (props.store.toast.value = { key: 'tx.share.unsupported', tone: 'warn' }))
            }}
          >
            {t('tx.share.copy')}
          </button>
        </Panel>

        <div class="foot">
          <button class="primary" onClick={() => props.store.toRoleCreate()}>
            {t('tx.ending.again')}
          </button>
          <button class="ghost" onClick={() => props.store.toMenu()}>
            {t('tx.ending.menu')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function Help(props: { store: GameStore }): JSX.Element {
  const glossaryKeys = ['cash', 'energy', 'reputation', 'traffic', 'knowledge', 'compliance'] as const
  return (
    <div class="screen">
      <div class="body">
        <Panel titleKey="tx.help.play.head">
          <p class="prose">{t('tx.help.play.1')}</p>
          <p class="prose">{t('tx.help.play.2')}</p>
          <p class="prose">{t('tx.help.play.3')}</p>
        </Panel>

        <Panel titleKey="tx.help.rules.head">
          <p class="prose">{t('tx.help.rules.1')}</p>
          <p class="prose">{t('tx.help.rules.2')}</p>
          <p class="prose">{t('tx.help.rules.3')}</p>
        </Panel>

        <Panel titleKey="tx.help.glossary.head">
          {glossaryKeys.map((key) => (
            <p class="prose" key={key}>
              {t(`tx.help.glossary.${key}`)}
            </p>
          ))}
        </Panel>

        <Panel titleKey="tx.help.ai.head">
          <p class="prose">{t('tx.help.ai.intro')}</p>
          <p class="prose">{t('tx.help.ai.step1')}</p>
          <p class="prose">{t('tx.help.ai.step2')}</p>
          <p class="prose">{t('tx.help.ai.step3')}</p>
          <p class="prose">{t('tx.help.ai.step4')}</p>
          <details>
            <summary class="muted">{t('tx.settings.ai.ollama')}</summary>
            <p class="prose muted">{t('tx.help.ai.local')}</p>
            <p class="prose muted">{t('tx.help.ai.remote')}</p>
            <p class="prose muted">{t('tx.help.ai.warn')}</p>
          </details>
          <p class="muted">{t('tx.help.ai.slow')}</p>
          <p class="muted">{t('tx.help.ai.fail')}</p>
          <button class="small" onClick={() => props.store.toSettings()}>
            {t('tx.settings.ai')}
          </button>
        </Panel>

        <Panel titleKey="tx.help.privacy.head">
          <p class="prose">{t('tx.help.privacy.1')}</p>
          <p class="prose">{t('tx.help.privacy.2')}</p>
          <p class="prose">{t('tx.help.privacy.3')}</p>
          <p class="prose">{t('tx.help.privacy.4')}</p>
        </Panel>

        <Panel titleKey="tx.help.contact.head">
          <p class="prose">{t('tx.help.contact.1')}</p>
        </Panel>

        <div class="foot">
          <button class="primary" onClick={() => props.store.toMenu()}>
            {t('tx.common.back')}
          </button>
        </div>
      </div>
    </div>
  )
}

export function Settings(props: { store: GameStore }): JSX.Element {
  const [draft, setDraft] = useState(() => ({ ...props.store.settings.value }))
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const test = async (): Promise<void> => {
    setBusy(true)
    setStatus(t('tx.settings.ai.status.none'))
    const result = await probeAi(draft)
    setStatus(result.ok ? t('tx.settings.ai.status.ok', { models: result.models.join(', ') }) : t('tx.err.ai.noConnection'))
    setBusy(false)
  }

  return (
    <div class="screen">
      <div class="body">
        <Panel titleKey="tx.settings.title">
          <div class="list">
            <div class="list-row">
              <span>{t('tx.settings.motion')}</span>
              <button
                class="small"
                onClick={() => setDraft({ ...draft, motion: !draft.motion })}
                aria-pressed={draft.motion}
              >
                {draft.motion ? t('tx.settings.motion.on') : t('tx.settings.motion.off')}
              </button>
            </div>
            <div class="list-row">
              <span>{t('tx.settings.sound')}</span>
              <button class="small" onClick={() => setDraft({ ...draft, sound: !draft.sound })} aria-pressed={draft.sound}>
                {draft.sound ? t('tx.settings.motion.on') : t('tx.settings.motion.off')}
              </button>
            </div>
          </div>
        </Panel>

        <Panel titleKey="tx.settings.ai">
          <div class="list">
            {(['preset', 'ollama', 'remote'] as const).map((provider) => (
              <button
                class="choice"
                key={provider}
                onClick={() => setDraft({ ...draft, aiProvider: provider })}
                aria-pressed={draft.aiProvider === provider}
              >
                {draft.aiProvider === provider ? '✓ ' : ''}
                {t(`tx.settings.ai.${provider}`)}
              </button>
            ))}
          </div>

          {draft.aiProvider === 'ollama' ? (
            <>
              <Field labelKey="tx.settings.ai.url" value={draft.ollamaUrl} onInput={(value) => setDraft({ ...draft, ollamaUrl: value })} inputMode="url" />
              <Field labelKey="tx.settings.ai.model" value={draft.ollamaModel} onInput={(value) => setDraft({ ...draft, ollamaModel: value })} />
            </>
          ) : null}

          {draft.aiProvider === 'remote' ? (
            <>
              <Field labelKey="tx.settings.ai.url" value={draft.remoteUrl} onInput={(value) => setDraft({ ...draft, remoteUrl: value })} inputMode="url" />
              <Field labelKey="tx.settings.ai.model" value={draft.remoteModel} onInput={(value) => setDraft({ ...draft, remoteModel: value })} />
              <Field labelKey="tx.settings.ai.key" value={draft.remoteKey} onInput={(value) => setDraft({ ...draft, remoteKey: value })} type="password" />
            </>
          ) : null}

          <p class="muted">{t('tx.settings.ai.note')}</p>
          {status ? <p class="muted" role="status">{status}</p> : null}
          <div style={{ display: 'flex', gap: '8px' }}>
            <button class="small" onClick={test} disabled={busy || draft.aiProvider === 'preset'}>
              {t('tx.settings.ai.test')}
            </button>
            <button
              class="small"
              onClick={() => {
                void saveAiSettings(draft)
                void props.store.saveSettings(draft)
              }}
            >
              {t('tx.settings.ai.save')}
            </button>
          </div>
        </Panel>

        <div class="foot">
          <button class="primary" onClick={() => props.store.toMenu()}>
            {t('tx.common.back')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** 经营统计（迭代 P1-8）：跨局聚合 + 最近几局明细，附一条管理理念 */
export function Stats(props: { store: GameStore }): JSX.Element | null {
  const records = props.store.stats.value
  if (records === null) return null
  const runs = records.length
  const endings = new Map<string, number>()
  for (const record of records) endings.set(record.endingId, (endings.get(record.endingId) ?? 0) + 1)
  const bestIncome = records.reduce((best, record) => Math.max(best, record.income), 0)
  const avgDays = runs > 0 ? Math.round((records.reduce((sum, r) => sum + r.days, 0) / runs) * 10) / 10 : 0
  return (
    <div class="screen">
      <div class="center">
        <h1 class="title-xl">{t('tx.stats.title')}</h1>
        {runs === 0 ? (
          <p class="prose muted">{t('tx.stats.none')}</p>
        ) : (
          <>
            <p class="prose">
              {t('tx.stats.runs', { n: runs })} · {t('tx.stats.best', { n: bestIncome })} ·{' '}
              {t('tx.stats.avgDays', { n: avgDays })}
            </p>
            <div class="list">
              {Array.from(endings.entries()).map(([id, count]) => (
                <div class="list-row" key={id}>
                  <span>{id}</span>
                  <Chip text={String(count)} done={false} />
                </div>
              ))}
            </div>
            <div class="list">
              {records.slice(-5).reverse().map((record, index) => (
                <div class="list-row" key={`${record.endedAt}-${index}`}>
                  <span>
                    {record.endingId} · {t('tx.stats.days', { n: record.days })} · {record.income} 元 ·{' '}
                    {t('tx.stats.events', { n: record.events })}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
        <p class="prose muted">{t('tx.stats.note')}</p>
        <button class="primary" onClick={() => props.store.closeStats()}>
          {t('tx.common.confirm')}
        </button>
      </div>
    </div>
  )
}

/** 用户档案（迭代 P1-9）：新建 / 切换 / 删除，档案隔离存档与统计 */
export function Profiles(props: { store: GameStore }): JSX.Element | null {
  const profiles = props.store.profiles.value
  const [name, setName] = useState('')
  if (!profiles) return null
  return (
    <div class="screen">
      <div class="center">
        <h1 class="title-xl">{t('tx.profiles.title')}</h1>
        <div class="list">
          {profiles.list.map((profile) => (
            <div class="list-row" key={profile.id}>
              <span>{profile.id === 'default' ? t('tx.profiles.defaultName') : profile.name}</span>
              <span class="muted">
                {profile.id === profiles.activeId ? t('tx.profiles.current') : ''}
              </span>
              {profile.id === profiles.activeId ? null : (
                <>
                  <button class="small" onClick={() => props.store.switchProfile(profile.id)}>
                    {t('tx.profiles.switch')}
                  </button>
                  <button class="small ghost" onClick={() => props.store.deleteProfile(profile.id)}>
                    {t('tx.profiles.delete')}
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
        <div class="field">
          <label for="profile-name">{t('tx.profiles.name')}</label>
          <input
            id="profile-name"
            type="text"
            value={name}
            onInput={(event) => setName((event.target as HTMLInputElement).value)}
          />
        </div>
        <button
          class="primary"
          onClick={() => {
            props.store.createProfile(name)
            setName('')
          }}
        >
          {t('tx.profiles.create')}
        </button>
        <p class="prose muted">{t('tx.profiles.note')}</p>
        <button class="ghost" onClick={() => props.store.closeProfiles()}>
          {t('tx.common.confirm')}
        </button>
      </div>
    </div>
  )
}
