import { useState } from 'preact/hooks'
import type { JSX } from 'preact'
import type { GameStore } from '../app/store'
import { BALANCE } from '../core/balance'
import { energyCap } from '../core/formulas'
import type { ActionCard, ContentPack } from '../core/types'
import { t } from '../content/texts'
import { dayView, eventView, recapView, skillsView, staffView, toolsView, type DayView } from '../selectors/views'
import { Chip, EffectList, Modal, Panel, ProgressBar } from './components'

export function Game(props: { store: GameStore; pack: ContentPack }): JSX.Element | null {
  const state = props.store.state.value
  if (!state) return null
  const view = dayView(state, props.pack)
  // 审查 P0（玩法）：信誉门槛原来在 makeOffer 里静默过滤订单池，
  // 玩家看不到「还有下一档单」。这里把未达门槛的档位灰显并明示差距。
  const lockedOrders = props.pack.orders
    .filter((spec) => state.res.reputation < spec.requiresReputation)
    .sort((a, b) => a.requiresReputation - b.requiresReputation)
  const [picking, setPicking] = useState<{ card: ActionCard } | null>(null)
  const [drawer, setDrawer] = useState<'tools' | 'staff' | 'skills' | 'log' | null>(null)

  const fill = (card: ActionCard): void => {
    const free = view.slots.find((slot) => slot.plan === null)
    if (!free) return
    if (card.id === 'deliver' || card.id === 'buildStaff' || card.id === 'learn') {
      setPicking({ card })
      return
    }
    props.store.place(free.index, { cardId: card.id })
  }

  const fillWithTarget = (cardId: string, targetId: string): void => {
    const free = view.slots.find((slot) => slot.plan === null)
    if (!free) return
    const plan =
      cardId === 'deliver'
        ? { cardId, orderId: targetId }
        : cardId === 'buildStaff'
          ? { cardId, deptId: targetId }
          : { cardId, skillId: targetId }
    props.store.place(free.index, plan)
    setPicking(null)
  }

  const emptySlots = view.slots.filter((slot) => slot.plan === null).length

  return (
    <div class="screen">
      <ResBar view={view} cap={view.energyCap} />

      <div class="stage-band">
        <span>
          {t('tx.hud.stage', { stage: view.stage, name: t(view.stageNameKey) })} ·{' '}
          {t('tx.hud.day', { day: view.day, total: view.dayLength })}
        </span>
        <div class="goals" aria-label={t('tx.hud.objectives')}>
          {view.goals
            .filter((goal) => goal.kind === 'main')
            .map((goal) => (
              <div class={`goal-chip${goal.done ? ' done' : ''}`} key={goal.id}>
                <span class="goal-name">{t(goal.descKey, goal.params)}</span>
                {goal.done ? (
                  <b aria-label={t('tx.milestone.done')}>✓</b>
                ) : (
                  <>
                    <ProgressBar percent={Math.max(0, Math.min(100, Math.round((goal.current / goal.target) * 100)))} />
                    <b>
                      {Math.round(goal.current)}/{goal.target}
                    </b>
                  </>
                )}
              </div>
            ))}
          {view.flags.map((flag) => (
            <Chip key={flag.flag} text={t(flag.labelKey)} kind="flag" />
          ))}
        </div>
      </div>

      <div class="body">
        {props.store.autoReport.value ? <AutoReport store={props.store} /> : null}

      {view.bedridden ? (
          <Panel titleKey="tx.hud.status.bedridden">
            <p class="prose">{t('tx.hud.status.bedridden')}</p>
          </Panel>
        ) : null}

        {view.restDays > 0 ? (
          <p class="band band-rest" role="status">
            {t('tx.recap.restBanner', { n: BALANCE.stage2.restRecover, left: view.restDays })}
          </p>
        ) : null}

        <section class="slots">
          {view.slots.map((slot) => (
            <div class="slot" key={slot.index} data-filled={String(slot.plan !== null)} data-night={String(slot.isNightProduce)}>
              <span>
                <strong>{t(slot.labelKey)}</strong>
                {slot.plan ? <span class="muted"> · {t(nameKeyOf(view, slot.plan.cardId))}</span> : null}
                {slot.ep !== undefined ? <span class="ep muted"> {t('tx.common.ep', { n: slot.ep })}</span> : null}
              </span>
              {slot.plan ? (
                <button class="small ghost" onClick={() => props.store.place(slot.index, null)}>
                  {t('tx.action.cleared')}
                </button>
              ) : slot.index === 2 ? (
                <span class="muted">{t('tx.hud.slot.nightWarn')}</span>
              ) : null}
            </div>
          ))}
        </section>

        <div class="cards">
          {view.cards.map((card) => (
            <button
              class="card"
              key={card.id}
              disabled={!card.available || emptySlots === 0}
              onClick={() => {
                const found = props.pack.actions.find((item) => item.id === card.id)
                if (found) fill(found)
              }}
              aria-label={`${t(card.nameKey)} ${t('tx.common.ep', { n: card.ep })}`}
            >
              <span class="title">{t(card.nameKey)}</span>
              <span class="ep">{t('tx.common.ep', { n: card.ep })}</span>
              <span class="muted">{card.available ? t(card.descKey, card.hintParams ?? {}) : t(card.reasonKey ?? 'tx.common.locked', card.hintParams ?? {})}</span>
            </button>
          ))}
        </div>

        <Panel titleKey="tx.hud.orders">
          {view.orders.length === 0 ? (
            <p class="prose muted">{t('tx.hud.ordersNone')}</p>
          ) : (
            <div class="list">
              {view.orders.map((order) => (
                <div class="order list-row" key={order.id}>
                  <div>
                    <strong>{t(order.nameKey)}</strong>
                    <div class="muted">
                      {t(order.clientKey)} · {t('tx.common.yuan', { n: order.price })} · {t('tx.order.qualityExpect', { q: order.expectedQuality })}
                    </div>
                    <ProgressBar percent={order.percent} />
                    <div class="muted">
                      {t('tx.order.progress', { done: order.workDone, total: order.workTotal })} ·{' '}
                      {t('tx.order.due', { days: order.daysLeft })} · {t('tx.order.compare', { expect: order.expectedQuality, now: view.qualityNow })}
                    </div>
                    {!order.active && order.expectedQuality > view.qualityNow ? (
                      <span class="chip" data-flag="true">{t('tx.order.risky')}</span>
                    ) : null}
                  </div>
                  {order.active ? null : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <button class="small" onClick={() => props.store.accept(order.id, false)}>
                        {t('tx.order.accept')}
                      </button>
                      <button class="small ghost" onClick={() => props.store.decline(order.id)}>
                        {t('tx.order.decline')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {lockedOrders.length > 0 ? (
            <div class="list">
              <p class="muted">{t('tx.order.lockedTitle')}</p>
              {lockedOrders.map((spec) => (
                <div class="order list-row order-locked" key={spec.id}>
                  <div>
                    <strong>{t(spec.nameKey)}</strong>
                    <div class="muted">
                      {t('tx.common.yuan', { n: spec.priceMin })} ~ {t('tx.common.yuan', { n: spec.priceMax })} ·{' '}
                      {t('tx.order.lockedHint', {
                        req: spec.requiresReputation,
                        gap: Math.ceil(spec.requiresReputation - state.res.reputation),
                      })}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </Panel>
      </div>

      <div class="foot">
        <button class="ghost" onClick={() => setDrawer('tools')}>
          {t('tx.hud.tools')}
        </button>
        <button class="ghost" onClick={() => setDrawer('staff')}>
          {t('tx.hud.staff')}
        </button>
        <button class="ghost" onClick={() => setDrawer('skills')}>
          {t('tx.hud.skills')}
        </button>
        <button class="ghost" onClick={() => setDrawer('log')}>
          {t('tx.hud.log')}
        </button>
        <button
          class="ghost"
          onClick={() => props.store.autoRun(7)}
          aria-label={t('tx.auto.run')}
        >
          {t('tx.auto.run')}
        </button>
        <button
          class="primary"
          onClick={() => {
            props.store.endDay()
            setPicking(null)
          }}
        >
          {t('tx.hud.endDay')}
          {emptySlots > 0 ? <span class="muted"> · {t('tx.hud.endDayDisabled', { n: emptySlots })}</span> : null}
        </button>
      </div>

      {state.phase === 'awaitEvent' && state.pendingEvent ? <EventModal store={props.store} /> : null}
      {props.store.recap.value ? <RecapSheet store={props.store} pack={props.pack} /> : null}
      {picking ? <TargetPicker store={props.store} view={view} card={picking.card} onDone={() => setPicking(null)} onPick={fillWithTarget} /> : null}
      {drawer ? <Drawer name={drawer} store={props.store} pack={props.pack} onClose={() => setDrawer(null)} /> : null}
    </div>
  )
}

function nameKeyOf(view: DayView, cardId: string): string {
  return view.cards.find((card) => card.id === cardId)?.nameKey ?? 'tx.common.none'
}

function ResBar(props: { view: DayView; cap: number }): JSX.Element {
  return (
    <header class="res-bar" aria-label={t('tx.hud.objectives')}>
      {props.view.resources.map((cell) => (
        <span class="res" key={cell.key} data-res={cell.key} data-warning={String(cell.warning)}>
          <span>{t(cell.labelKey)}</span>
          <b aria-live="polite">{cell.display}</b>
          {cell.key === 'energy' ? <span class="muted">/{Math.round(props.cap)}</span> : null}
        </span>
      ))}
    </header>
  )
}

/** 挂机周报弹窗（迭代 P1-5）：周期结算摘要 + 一条经营理念 */
function AutoReport(props: { store: GameStore }): JSX.Element | null {
  const report = props.store.autoReport.value
  if (!report) return null
  return (
    <Modal labelledBy="auto-title" onClose={props.store.closeAutoReport}>
      <h2 id="auto-title">{t('tx.auto.title', { n: report.ran })}</h2>
      {report.days.length === 0 ? <p class="prose muted">{t('tx.auto.none')}</p> : null}
      <div class="list">
        {report.days.map((row, index) => (
          <div class="list-row" key={`${row.day}-${index}`}>
            <span>{t('tx.auto.day', { day: row.day })}</span>
            <span class="muted">
              {t('tx.auto.income', { n: row.income })} · {t('tx.auto.energy', { n: row.energyNet })} ·{' '}
              {row.eventTitle ? (row.viaAi ? t('tx.auto.aiChoice', { title: row.eventTitle }) : t('tx.auto.event', { title: row.eventTitle })) : t('tx.auto.noEvent')}
            </span>
          </div>
        ))}
      </div>
      <p class="prose muted">{t('tx.auto.note')}</p>
      <button class="primary" onClick={() => props.store.closeAutoReport()}>
        {t('tx.common.confirm')}
      </button>
    </Modal>
  )
}

export function EventModal(props: { store: GameStore }): JSX.Element | null {
  const state = props.store.state.value
  if (!state?.pendingEvent) return null
  const view = eventView(state)
  const [feedback, setFeedback] = useState<{ text: string; index: number } | null>(null)

  return (
    <Modal labelledBy="event-title">
      <div>
        <span class="muted">{t(view.sourceLabelKey)} · {view.tag}</span>
        <h2 id="event-title">{view.title}</h2>
      </div>
      <p class="prose">{view.description}</p>
      {feedback ? (
        <>
          <p class="prose">{feedback.text}</p>
          <button
            class="primary"
            onClick={() => {
              props.store.chooseEvent(feedback.index)
              setFeedback(null)
            }}
          >
            {t('tx.common.confirm')}
          </button>
        </>
      ) : (
        <div class="list">
          {view.choices.map((choice) => (
            <button
              class="choice"
              key={choice.index}
              onClick={() => {
                const event = state.pendingEvent?.event
                const raw = event?.choices[choice.index]
                const text = raw ? (raw.risk ? `${raw.feedback} ${t('tx.event.risk')}` : raw.feedback) : ''
                setFeedback({ text, index: choice.index })
              }}
            >
              <span class="title">{choice.text}</span>
              <EffectList effects={choice.effects} />
              {choice.hasRisk ? <span class="muted">{t('tx.event.risk')}</span> : null}
            </button>
          ))}
        </div>
      )}
      {view.annotation ? (
        <details>
          <summary class="muted">{t('tx.event.annotation')}</summary>
          <p class="prose muted">{view.annotation}</p>
        </details>
      ) : null}
    </Modal>
  )
}

export function RecapSheet(props: { store: GameStore; pack: ContentPack }): JSX.Element | null {
  const state = props.store.state.value
  const result = props.store.lastResult.value
  if (!state || !result) return null
  const view = recapView(state, props.pack, result)
  const close = (): void => props.store.dismissRecap()

  return (
    <Modal labelledBy="recap-title" variant="sheet" onClose={close}>
      <div class="recap-head">
        <h2 id="recap-title">{t('tx.recap.title', { day: view.day })}</h2>
        <div class="totals" aria-label={t('tx.recap.total')}>
          {view.totals.length === 0 ? <span class="muted">{t('tx.common.none')}</span> : null}
          {view.totals.map((total) => (
            <span
              class="total"
              data-sign={total.value > 0 ? 'pos' : 'neg'}
              data-res={total.key}
              data-top={view.keyChanges.some((change) => change.key === total.key) ? '1' : '0'}
              key={total.key}
            >
              {t(`tx.res.${total.key}`)} {total.display}
            </span>
          ))}
        </div>
      </div>

      {view.diagnosis.length > 0 ? (
        <section class="recap-sec diag" key="diagnosis">
          <h3>{t('tx.diag.title')}</h3>
          {view.diagnosis.map((item) => (
            <p class="recap-row" data-tone="warn" key={item.id}>
              <span>{item.text}</span>
            </p>
          ))}
        </section>
      ) : null}

      {view.sections.map((section) => (
        <section class="recap-sec" key={section.titleKey}>
          <h3>{t(section.titleKey)}</h3>
          {section.rows.map((row) => (
            <p class="recap-row" data-tone={row.tone ?? 'plain'} key={row.id}>
              <span>{row.text}</span>
              {row.chips && row.chips.length > 0 ? <EffectList effects={row.chips} /> : null}
            </p>
          ))}
        </section>
      ))}

      {view.warnings.length > 0 ? (
        <div class="recap-warn">
          {view.warnings.map((warning) => (
            <p key={warning.id}>{warning.text}</p>
          ))}
        </div>
      ) : null}

      <button class="primary" onClick={close}>
        {t('tx.recap.close', { day: view.nextDay })}
      </button>
    </Modal>
  )
}

function TargetPicker(props: {
  store: GameStore
  view: DayView
  card: ActionCard
  onDone: () => void
  onPick: (cardId: string, targetId: string) => void
}): JSX.Element {
  const cardView = props.view.cards.find((item) => item.id === props.card.id)
  const targets = cardView?.targets ?? []
  return (
    <Modal labelledBy="pick-title" onClose={props.onDone}>
      <h2 id="pick-title">{t(props.card.nameKey)}</h2>
      {targets.length === 0 ? <p class="prose muted">{t('tx.common.none')}</p> : null}
      <div class="list">
        {targets.map((target) => (
          <button class="choice" key={target.id} onClick={() => props.onPick(props.card.id, target.id)}>
            <span class="title">{t(target.labelKey, target.params ?? {})}</span>
          </button>
        ))}
      </div>
      <button class="ghost" onClick={props.onDone}>
        {t('tx.common.cancel')}
      </button>
    </Modal>
  )
}

function Drawer(props: { name: 'tools' | 'staff' | 'skills' | 'log'; store: GameStore; pack: ContentPack; onClose: () => void }): JSX.Element {
  const state = props.store.state.value
  if (!state) return <span />
  return (
    <Modal labelledBy="drawer-title" variant="drawer" onClose={props.onClose}>
      <h2 id="drawer-title">
        {props.name === 'tools' ? t('tx.tools.title') : props.name === 'staff' ? t('tx.staff.title') : props.name === 'skills' ? t('tx.skills.title') : t('tx.log.title')}
      </h2>

      {props.name === 'tools' ? (
        <div class="list">
          {toolsView(state, props.pack).items.map((tool) => (
            <div class="list-row" key={tool.id}>
              <div>
                <strong>{t(tool.nameKey)}</strong>
                <div class="muted">{t(tool.descKey)}</div>
                <div class="muted">{t('tx.common.monthly', { n: tool.monthlyCost })}</div>
              </div>
              <button
                class="small"
                onClick={() => (tool.subscribed ? props.store.unsubscribe(tool.id) : props.store.subscribe(tool.id))}
              >
                {tool.subscribed ? t('tx.tools.unsubscribe') : t('tx.tools.subscribe')}
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {props.name === 'staff' ? (() => {
        const view = staffView(state, props.pack)
        return (
          <div class="list">
            {view.built.map((dept) => (
              <div class="list-row" key={dept.id}>
                <div>
                  <strong>{t(dept.nameKey)}</strong>
                  <div class="muted">{t(dept.descKey)}</div>
                  <div class="muted">{t('tx.staff.quality', { q: dept.quality })} · {t('tx.staff.running', { days: dept.days })} · {t('tx.common.perDay', { n: dept.upkeep })}</div>
                </div>
              </div>
            ))}
            <p class="muted">{t('tx.staff.capHint', { cap: view.qualityCap })}</p>
            {view.available.map((dept) => (
              <div class="list-row" key={dept.id}>
                <div>
                  <strong>{t(dept.nameKey)}</strong>
                  <div class="muted">{t(dept.descKey)}</div>
                  <div class="muted">{t('tx.common.yuan', { n: dept.buildCost })} · {t('tx.common.ep', { n: dept.buildEp })}</div>
                </div>
              </div>
            ))}
          </div>
        )
      })() : null}

      {props.name === 'skills' ? (
        (() => {
          const view = skillsView(state, props.pack)
          return (
            <div class="list">
              {view.items.map((skill) => (
                <div class="list-row" key={skill.id}>
                  <div>
                    <strong>{t(skill.nameKey)}</strong>
                    <div class="muted">{t(skill.descKey)}</div>
                    <div class="muted">
                      {t('tx.skill.level', { n: skill.level })} · {skill.exp}/{BALANCE.skill.expPerLevel} · {t('tx.common.yuan', { n: skill.cost })}
                    </div>
                  </div>
                  <button class="small" disabled={!skill.canLearn} onClick={() => props.store.learnNow(skill.id)}>
                    {skill.canLearn ? t('tx.skill.learn') : t(skill.learnReasonKey ?? 'tx.skill.max')}
                  </button>
                </div>
              ))}
              <p class="muted">{t('tx.skill.hint', { n: view.maxPerStage })}</p>
            </div>
          )
        })()
      ) : null}

      {props.name === 'log' ? (
        <div class="list">
          {state.history.length === 0 ? <p class="muted">{t('tx.log.empty')}</p> : null}
          {state.history
            .slice(-20)
            .reverse()
            .map((record) => (
              <div class="list-row" key={record.day}>
                <div>
                  <strong>{t('tx.common.day', { day: record.day })}</strong>
                  <div class="muted">
                    {record.slots
                      .filter(Boolean)
                      .map((plan) => t(`tx.action.${plan?.cardId ?? ''}`))
                      .join(' · ')}
                  </div>
                  {record.event ? (
                    <div class="muted">{t('tx.log.event', { day: record.day, title: titleOf(props.pack, record.event.eventId), choice: choiceOf(props.pack, record.event) })}</div>
                  ) : null}
                </div>
                <span class="muted">
                  {t('tx.common.yuan', { n: record.income })} / -{record.cost}
                </span>
              </div>
            ))}
        </div>
      ) : null}

      <button class="ghost" onClick={props.onClose}>
        {t('tx.common.close')}
      </button>
    </Modal>
  )
}

function titleOf(pack: ContentPack, eventId: string): string {
  return pack.events.find((event) => event.id === eventId)?.title ?? eventId
}

function choiceOf(pack: ContentPack, choice: { eventId: string; choiceIndex: number }): string {
  const event = pack.events.find((item) => item.id === choice.eventId)
  return event?.choices[choice.choiceIndex]?.text ?? ''
}

export function EnergyHint(props: { energy: number; fatigued: boolean }): JSX.Element | null {
  const cap = energyCap(props.fatigued)
  if (props.energy > cap * 0.2) return null
  return <p class="muted">{t('tx.hud.energyLow')}</p>
}
