import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptOrigin, Register, RenderChildren, Timer, TurnStepInput, TurnUsage } from 'claude-code'

import type { CacheMark, CacheSeen, CacheUse, Declined, Effort, Flow, FlowState, HeldEffort, HistoryEntry, Language, LanguageChoice, ModelTier, Project, Stage, SubAgent, Switches, Task, TicketSetting, TurnLog, UpdateState } from '../types'
import { checkRun, isTestFile } from './checks'
import { THEMES, THEME_IDS, agentsSvg, bandKeys, historySvg, isThemeId, stageSvg, stepsSvg, useTheme } from './diagrams'
import type { Loop, Step, ThemeId } from './diagrams'
import { EMPTY_TURN, appended, entryOf, historyFrom, historyKey, projectKey, projectOf } from './history'
import {
  FLOW_FILE, INSTALL_COMMANDS, MATT_FLOW, flowFrom, lastStage, missingSkills, stageEffort, stageOfPath, stageOfSkill, startsFlow, ticketIn, ticketOf,
} from './flow'
import { IMPLEMENT_NOTE, MODEL_TOOL_SPEC, STAGE_TOOL, STAGE_TOOL_SPEC, askNote, climbOfferNote, flowEndedNote, flowStartedNote, flowWriteNote, modelNote, routeOf, ticketNote } from './main-flow'
import {
  EFFORTS, FABLE_MODEL, FAILS_TO_STALL, FLOW_MODELS, FRESH_TASK, TIER_MODEL, afterAgentCheck, afterCheck, afterTicketAgentCheck, climbedTo, enteredStage, enteredTicket,
  fitEffort, flowModelFor, isBuiltInAgent, isEffort, isFable, isFlowModel, modelUp, rungOf, startingEffort, subAgentStart, supportedEfforts, taskModel, usedStageSkill,
  isSizeAtMost, isTierAtMost, largerSize, ticketLinesOf, tierAbove, tierOf, keptEffort, cacheRuleOf, cacheSeenBy, cacheSeenFrom, isEffortBound, withCacheSeen } from './policy'
import type { CacheRule, FlowModel } from './policy'
import { SCORE_RETRY_TIMEOUT_MS, SCORE_SYSTEM, SCORE_TIMEOUT_MS, isGoOn, isUnsure, scorePrompt, scoredFrom, sentText } from './score'
import type { Scored } from './score'
import { CHECK_EVERY_MS, CHECK_TIMEOUT_MS, LOOK_EVERY_MS, FIND_CLAUDE, MANUAL_COMMAND, RELEASES_URL, UPDATE_PROMPT, UPDATE_STEPS, UPDATE_TIMEOUT_MS, UPDATE_URL, isNewer, newerOf, reasonOf, updateCommand, versionOf } from './update'
import { clockTime, languageOf, modelName, wordsFor } from './words'
import type { Why } from './words'

const isOn = atom({ plugin: 'open-effort', key: 'isOn' } as const, true)
const switches = atom(
  { plugin: 'open-effort', key: 'switches' } as const,
  { machine: true, project: null, flowMachine: true, flowProject: null } as Switches,
)
const missing = atom({ plugin: 'open-effort', key: 'missing' } as const, [] as string[])
// The flow the project uses: its own file's, or Matt Pocock's Main Flow; read again with each new task.
const flowState = atom({ plugin: 'open-effort', key: 'flow' } as const, { flow: MATT_FLOW, file: null, problem: null } as FlowState)
const project = atom({ plugin: 'open-effort', key: 'project' } as const, null as Project | null)
const sessionEffort = atom({ plugin: 'open-effort', key: 'sessionEffort' } as const, null as Effort | null)
const sessionModel = atom({ plugin: 'open-effort', key: 'sessionModel' } as const, null as string | null)
const languageChoice = atom({ plugin: 'open-effort', key: 'languageChoice' } as const, 'auto' as LanguageChoice)
// The model the Main Flow runs on, picked in the pane and kept in the store.
const flowModel = atom({ plugin: 'open-effort', key: 'flowModel' } as const, 'frontier' as FlowModel)
// The colour theme picked in the pane, kept in the store for every session.
const themeChoice = atom({ plugin: 'open-effort', key: 'themeChoice' } as const, 'claude' as ThemeId)
const language = atom({ plugin: 'open-effort', key: 'language' } as const, 'en' as Language)
const task = atom({ plugin: 'open-effort', key: 'task' } as const, FRESH_TASK as Task)
const turnLog = atom({ plugin: 'open-effort', key: 'turnLog' } as const, EMPTY_TURN as TurnLog)
const history = atom({ plugin: 'open-effort', key: 'history' } as const, [] as HistoryEntry[])
const seen = atom({ plugin: 'open-effort', key: 'seen' } as const, {} as Record<string, number>)
const running = atom({ plugin: 'open-effort', key: 'running' } as const, [] as string[])
const seenLast = atom({ plugin: 'open-effort', key: 'seenLast' } as const, { score: 'none yet', effort: 'none yet', model: 'none yet', starts: 0 })
const agents = atom({ plugin: 'open-effort', key: 'agents' } as const, {} as Record<string, SubAgent>)
// Tickets handed to sub-agents not yet started, by the Agent call's tool_use_id: the ticket and its setting.
const handed = atom({ plugin: 'open-effort', key: 'handed' } as const, {} as Record<string, { ticket: string } & TicketSetting>)
// Whether a prompt is waiting for its score: the band says so, and a request sent meanwhile goes at the session's own effort.
const isScoring = atom({ plugin: 'open-effort', key: 'isScoring' } as const, false)
// The task as it stood when the prompt now being scored was typed: what changed since is kept when the score comes.
const heldEffort = atom({ plugin: 'open-effort', key: 'heldEffort' } as const, null as HeldEffort | null)
const isHoldingEffort = atom({ plugin: 'open-effort', key: 'isHoldingEffort' } as const, true)
// The main session's prompt tokens this session as the cache served them, and its last request's mark.
const NO_CACHE_USE: CacheUse = { read: 0, written: 0, fresh: 0, requests: 0, base: 0, last: null }
const cache = atom({ plugin: 'open-effort', key: 'cache' } as const, NO_CACHE_USE)
// The models the mod moved a request to this session: the ones that answered, and the ones that did not answer
// their first request, which no request moves to again.
const moved = atom({ plugin: 'open-effort', key: 'moved' } as const, { answered: [] as string[], failed: [] as string[] })
// What each model showed when the effort changed between two requests: the machine's, from the store.
const cacheSeen = atom({ plugin: 'open-effort', key: 'cacheSeen' } as const, {} as Record<string, CacheSeen>)
const before = atom({ plugin: 'open-effort', key: 'before' } as const, FRESH_TASK as Task)
// What the person turned down this session: the largest work they chose to do without the Main Flow, and the most
// capable model they chose not to move to. Neither is asked about again for work no larger.
const declined = atom({ plugin: 'open-effort', key: 'declined' } as const, { flow: null, model: null } as Declined)
// How many messages the conversation held when the mod offered a model: the question must come after.
const offerAt = atom({ plugin: 'open-effort', key: 'offerAt' } as const, 0)
// Whether the main session wrote a test since its last check: the next failing check is the red step, not a stall.
const isRed = atom({ plugin: 'open-effort', key: 'isRed' } as const, false)
// Haiku's readings of tickets without Model and Effort lines, by path, with the text read: read again only once the
// ticket changes.
const ticketReads = atom({ plugin: 'open-effort', key: 'ticketReads' } as const, {} as Record<string, { text: string; setting: TicketSetting }>)
// Updates of the mod itself: the daily read's switch, the versions, and the step the pane is at.
const updates = atom(
  { plugin: 'open-effort', key: 'updates' } as const,
  { isDaily: true, detail: null, current: null, latest: null, isChecking: false, isUnreached: false, step: 'idle', reason: null } as UpdateState,
)
// Whether the surface can put an agent's transcript in view; false once it said it draws no main view. The desktop
// app never can: its band never offers it.
const canView = atom({ plugin: 'open-effort', key: 'canView' } as const, true)

/** Sub-agents kept: the latest ones, enough for any session's running agents. */
const AGENTS_KEPT = 50

/** The sub-agents with one set to `agent`, moved to the newest place: the ones least lately used leave first. */
function withAgent(all: Record<string, SubAgent>, id: string, agent: SubAgent): Record<string, SubAgent> {
  return Object.fromEntries([...Object.entries(all).filter(([known]) => known !== id), [id, agent] as const].slice(-AGENTS_KEPT))
}

/**
 * A sub-agent as the mod knows it; the first time, its type is looked up to know whether it is one the mod climbs. A
 * ticket's sub-agent is known from the start of its first turn, or from the Agent call's answer.
 */
async function subAgent($: EngineInterface, id: string): Promise<SubAgent> {
  const known = (await read($, agents))[id]
  if (known) return known
  const listed = (await $.agent.list()).find(a => a.id === id)
  return { effort: null, climbed: null, fails: 0, isClimbable: isBuiltInAgent(listed?.type) }
}

/** A test file was written, by the main session or a sub-agent: the next failing check is its red step, no stall. */
async function testWritten($: EngineInterface, agentId: string | undefined, path: unknown): Promise<void> {
  if (typeof path !== 'string' || !isTestFile(path) || !(await read($, isOn))) return
  if (agentId === undefined) {
    await update($, isRed, () => true)
    return
  }
  const agent = await subAgent($, agentId)
  await update($, agents, all => withAgent(all, agentId, { ...agent, isRed: true }))
}

/**
 * One Haiku call with the whole request, at low effort: it decides, it does not reason at length. With what Claude
 * said last (`said`), Haiku also judges whether the message goes on with the work under way. No score when it times
 * out, fails or answers none.
 */
async function scoreRequest($: EngineInterface, text: string, said: string | undefined, isSent: boolean): Promise<Scored> {
  // After a score that ran out of time, the next ones wait less, until Haiku answers again: a slow Haiku holds one prompt long, not every one.
  const timeoutMs = isHaikuSlow ? SCORE_RETRY_TIMEOUT_MS : SCORE_TIMEOUT_MS
  const res = await $.model.complete({ model: 'haiku', system: SCORE_SYSTEM, prompt: scorePrompt(text, said, isSent), maxTokens: 64, effort: 'low', timeoutMs })
  isHaikuSlow = !res.isAnswered && res.reason === 'aborted'
  return scoredFrom(res)
}

/**
 * The sub-agent `id` takes up the ticket handed by the Agent call `toolUseId`: from then on it runs on the ticket's
 * setting and climbs from it, whatever its type. Nothing when that hand-off is gone or the agent has a ticket.
 */
async function takeUpTicket($: EngineInterface, id: string, toolUseId: string): Promise<void> {
  const ticket = (await read($, handed))[toolUseId]
  if (!ticket || (await read($, agents))[id]?.ticket) return
  await dropHanded($, toolUseId)
  const agent: SubAgent = { effort: ticket.effort, climbed: null, fails: 0, isClimbable: true, ticket: ticket.ticket, ...(ticket.tier ? { tier: ticket.tier } : {}) }
  await update($, agents, all => withAgent(all, id, agent))
}

/** Drops a hand-off once its agent started, or the call started none. */
async function dropHanded($: EngineInterface, toolUseId: string): Promise<void> {
  await update($, handed, all => Object.fromEntries(Object.entries(all).filter(([id]) => id !== toolUseId)))
}

// What outlives the session in the store: the machine's switches, the language picked, the last effort seen; and per
// project (projectKey, historyKey) its switches and its history.
const STORE_IS_ON = 'isOn'
const STORE_MAIN_FLOW = 'mainFlow'
const STORE_FLOW_MODEL = 'flowModel'
const STORE_LANGUAGE = 'language'
const STORE_THEME = 'theme'
const STORE_CHECK_UPDATES = 'checkUpdates'
const STORE_HOLD_EFFORT = 'holdEffort'
const STORE_CACHE_SEEN = 'cacheSeen'
// The last read of the newest version: when, and what it found.
const STORE_LATEST = 'latestVersion'

const PANE = 'open-effort'

/** Sent once when a task stalls at the top of the ladder. */
const LADDER_END_NOTE =
  '[open-effort] The checks keep failing at the highest effort on the strongest model. Stop retrying: report what fails and what you tried, and ask the person how to proceed.'

/** A person's own gesture: what they typed, from the terminal, a phone or an SDK host; never a plugin or the model. */
function isPerson(origin: PromptOrigin): boolean {
  return origin.kind === 'composer' || origin.kind === 'bridge' || origin.kind === 'sdk'
}

function isLanguageChoice(value: unknown): value is LanguageChoice {
  return value === 'auto' || value === 'th' || value === 'en'
}

/** Sets the switches, kept in the store (the project's under its key), and the mod on or off by them. */
async function setSwitches($: EngineInterface, change: (s: Switches) => Switches): Promise<void> {
  const next = change(await read($, switches))
  await update($, switches, () => next)
  await update($, isOn, () => next.project ?? next.machine)
  await $.store.set(STORE_IS_ON, next.machine)
  await $.store.set(STORE_MAIN_FLOW, next.flowMachine)
  const p = await read($, project)
  if (p) await $.store.set(projectKey(p.root), { isOn: next.project, mainFlow: next.flowProject })
  // Requests went out unseen while it was off, or may yet: what it held no longer says what the cache was written at.
  await update($, heldEffort, () => null)
  // Off, the mod keeps no task to come back to; with the Main Flow off, a task in it leaves it.
  if (!(next.project ?? next.machine)) await setTask($, () => FRESH_TASK)
  else if (!(next.flowProject ?? next.flowMachine)) await endFlow($)
}

/**
 * Whether the flow can run: switched on (the project's switch over the machine's), its file usable when the project
 * has one, and its skills installed.
 */
async function isFlowAvailable($: EngineInterface): Promise<boolean> {
  const s = await read($, switches)
  return (s.flowProject ?? s.flowMachine) && (await read($, flowState)).problem === null && (await read($, missing)).length === 0
}

/** The flow in use. */
async function flowOf($: EngineInterface): Promise<Flow> {
  return (await read($, flowState)).flow
}

/** The flow's skills this session lacks, read again from its commands (a plugin installed meanwhile counts). */
async function checkSkills($: EngineInterface): Promise<void> {
  const lacking = missingSkills(await flowOf($), await $.command.list())
  await update($, missing, () => lacking)
}

/**
 * Reads the project's flow: its own file when it has one, else Matt Pocock's Main Flow. A file that cannot be used
 * keeps the flow off, and the pane says why; Matt's stage skills still set their efforts on work done directly.
 */
async function loadFlow($: EngineInterface): Promise<void> {
  const root = (await read($, project))?.root ?? (await $.session.root())
  const path = `${root}/${FLOW_FILE}`
  let state: FlowState = { flow: MATT_FLOW, file: null, problem: null }
  try {
    if (await $.fs.exists(path)) {
      const parsed = flowFrom(await $.fs.read(path))
      state = 'flow' in parsed ? { flow: parsed.flow, file: FLOW_FILE, problem: null } : { flow: MATT_FLOW, file: FLOW_FILE, problem: parsed.problem }
    }
  } catch {
    state = { flow: MATT_FLOW, file: FLOW_FILE, problem: 'it could not be read' }
  }
  await update($, flowState, () => state)
  await checkSkills($)
}

/** The Main Flow's model, picked in the pane and kept in the store. */
async function setFlowModel($: EngineInterface, pick: FlowModel): Promise<void> {
  await update($, flowModel, () => pick)
  await $.store.set(STORE_FLOW_MODEL, pick)
}

/** The colour theme picked, kept in the store. */
async function setTheme($: EngineInterface, id: ThemeId): Promise<void> {
  await update($, themeChoice, () => id)
  await $.store.set(STORE_THEME, id)
}

/** The language picked, kept in the store; auto reads Claude Code's own setting. */
async function setLanguage($: EngineInterface, choice: LanguageChoice): Promise<void> {
  await update($, languageChoice, () => choice)
  await update($, language, () => (choice === 'auto' ? 'en' : choice))
  if (choice === 'auto') {
    const setting = await $.settings.read({ key: 'language' })
    await update($, language, () => languageOf(setting))
  }
  await $.store.set(STORE_LANGUAGE, choice)
}

/** The version installed: the plugin's own plugin.json; null when it cannot be read. */
async function installedVersion($: EngineInterface): Promise<string | null> {
  try {
    return versionOf(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))
  } catch {
    return null
  }
}

/** The newest version on GitHub, read through the host; null when it cannot be read within a few seconds. */
async function readLatest($: EngineInterface): Promise<string | null> {
  try {
    const res = await Promise.race([$.http.fetch(UPDATE_URL), $.clock.sleep(CHECK_TIMEOUT_MS).then(() => null)])
    return res && res.ok ? versionOf(res.text) : null
  } catch {
    return null
  }
}

/**
 * Reads the newest version: the daily read, as a session starts and at each look of an open session (`isPressed`
 * false: once in 24 hours per machine, never with the switch off), or at once when the person presses Check. What a read finds is kept with its time; a read that finds
 * nothing keeps the last result and is tried again next time.
 */
async function checkForUpdate($: EngineInterface, isPressed: boolean): Promise<void> {
  const now = await $.clock.now()
  const kept = (await $.store.get(STORE_LATEST)) as { at?: unknown; version?: unknown } | undefined
  const keptVersion = typeof kept?.version === 'string' ? kept.version : null
  // What another session read reaches this one, as long as it is newer than what this one knows.
  if (keptVersion) await update($, updates, u => (!u.latest || isNewer(keptVersion, u.latest) ? { ...u, latest: keptVersion } : u))
  // The switch from the store, so that another session's press reaches this one.
  const isDaily = (await $.store.get(STORE_CHECK_UPDATES)) !== false
  await update($, updates, u => (u.isDaily === isDaily ? u : { ...u, isDaily }))
  const isDue = isPressed || (isDaily && !(typeof kept?.at === 'number' && now - kept.at < CHECK_EVERY_MS))
  if (!isDue) return
  // One read at a time, claimed in the same change that marks it running.
  let isClaimed = false
  await update($, updates, (u): UpdateState => {
    if (u.isChecking) return u
    isClaimed = true
    return { ...u, isChecking: true }
  })
  if (!isClaimed) return
  let version: string | null = null
  try {
    version = await readLatest($)
    if (version) await $.store.set(STORE_LATEST, { at: now, version })
  } finally {
    // Only the read's own fields: an update running meanwhile keeps its step.
    await update($, updates, (u): UpdateState => ({ ...u, isChecking: false, latest: version ?? u.latest, isUnreached: isPressed && !version }))
  }
}

/** The Claude Code binary to update with: the variable, else what a shell finds, else `claude` on the PATH. */
async function claudeBinary($: EngineInterface): Promise<string> {
  const named = await $.env.get('CLAUDE_CODE_EXECPATH')
  if (named) return named
  try {
    const found = await $.process.run(['/bin/sh', '-c', FIND_CLAUDE], { timeoutMs: CHECK_TIMEOUT_MS })
    return (found.exitCode === 0 && found.stdout.trim()) || 'claude'
  } catch {
    return 'claude'
  }
}

/**
 * The person pressed Update: Claude Code's own update for the plugin, its steps in order, through the Claude Code
 * binary the session runs on (else `claude` on the PATH). The mod installs nothing itself. A step that fails, or a
 * binary that cannot run, stops it with why; the pane then gives the command to run instead.
 */
async function runUpdate($: EngineInterface): Promise<void> {
  // One update at a time, claimed in the same change that marks it running.
  let isClaimed = false
  await update($, updates, (u): UpdateState => {
    if (u.step === 'updating') return u
    isClaimed = true
    return { ...u, step: 'updating', reason: null }
  })
  if (!isClaimed) return
  let outcome: Pick<UpdateState, 'step' | 'reason' | 'detail'> = { step: 'updated', reason: null, detail: null }
  try {
    const bin = await claudeBinary($)
    for (const step of UPDATE_STEPS) {
      const res = await $.process.run([bin, ...step], { timeoutMs: UPDATE_TIMEOUT_MS })
      if (res.exitCode !== 0) {
        outcome = { step: 'failed', reason: reasonOf(res), detail: null }
        break
      }
    }
  } catch {
    // Claude Code could not be run from here (a desktop app puts no `claude` on the PATH): Claude's Bash tool can.
    try {
      void $.prompt.submit({ text: UPDATE_PROMPT }).catch(() => undefined)
      outcome = { step: 'asked', reason: null, detail: null }
    } catch (error) {
      outcome = { step: 'failed', reason: null, detail: error instanceof Error ? error.message.slice(0, 200) : null }
    }
  } finally {
    await update($, updates, (u): UpdateState => ({ ...u, ...outcome }))
  }
}

/** The person pressed Reload after an update: Claude Code's /reload-plugins loads the new version now. */
async function reloadPlugins($: EngineInterface): Promise<void> {
  try {
    await $.command.run({ command: 'reload-plugins' })
  } catch {
    // The pane still says a new session runs the new version.
  }
}

/** Switches the daily read, kept for the machine. */
async function setDailyCheck($: EngineInterface, isDaily: boolean): Promise<void> {
  await update($, updates, u => ({ ...u, isDaily }))
  await $.store.set(STORE_CHECK_UPDATES, isDaily)
}

/** Who moved the task to a stage: the person's own stage command, or Claude's stage tool. */
type StageMover = 'person' | 'tool'

/**
 * Whether the conversation shows a Main Flow under way: Claude's last stage call named a stage, not "done". A session
 * resumed in a new process starts with no task, though the conversation is mid-flow.
 */
async function isFlowInTranscript($: EngineInterface): Promise<boolean> {
  try {
    const calls = (await $.session.messages()).flatMap(m => (m.role === 'assistant' ? m.toolUses : [])).filter(u => u.tool === STAGE_TOOL)
    const last = calls.at(-1)?.input as { stage?: unknown } | undefined
    return typeof last?.stage === 'string' && last.stage !== 'done'
  } catch {
    return false
  }
}

/** A prompt or a tool's result with these notes for Claude in its context: they reach the model with it, and no row is added. */
function withContext<T extends { context?: readonly string[] }>(carrier: T, notes: readonly string[]): T {
  return notes.length > 0 ? { ...carrier, context: [...(carrier.context ?? []), ...notes] } : carrier
}

/**
 * A hook that waited (on Haiku, on a tool that ran for minutes) reads atoms as they stood when it started. A write
 * moves it to now, so what it reads next is current: this one changes nothing.
 */
async function readAfresh($: EngineInterface): Promise<void> {
  await update($, seenLast, last => last)
}

/** What this machine's requests showed of a model's cache when the effort changed; null until they showed enough. */
async function cacheRule($: EngineInterface, model: string | null): Promise<CacheRule | null> {
  return model ? cacheRuleOf((await read($, cacheSeen))[model]) : null
}

/** Whether a model did not answer when a request was moved to it this session: it is not on this account, or not on this platform. */
async function isUnusable($: EngineInterface, model: string | null): Promise<boolean> {
  return model !== null && (await read($, moved)).failed.includes(model)
}

/**
 * A request the mod moved to `model` came back, answered or not. A model that never answered this session and does
 * not answer now is given up for the session: the main session's task goes back to the session's own model (`own`),
 * and the person is told. One that answered before only failed for the moment, and stays.
 */
async function movedTo($: EngineInterface, model: string, own: string, isAnswered: boolean, isMain: boolean): Promise<void> {
  const known = await read($, moved)
  if (known.answered.includes(model) || known.failed.includes(model)) return
  await update($, moved, m => (isAnswered ? { ...m, answered: [...m.answered.filter(id => id !== model), model] } : { ...m, failed: [...m.failed.filter(id => id !== model), model] }))
  if (isAnswered) return
  if (isMain) {
    await setTask($, (t): Task => {
      const model_ = t.model === model ? null : t.model
      const climbModel = t.climbModel === model ? null : t.climbModel
      const onFable = isFable(climbModel ?? model_)
      // A rung on Fable goes with the Fable model; an offer of the model that did not answer is taken back.
      return { ...t, model: model_, climbModel, isOnFable: onFable, climbed: t.climbed?.isFable && !onFable ? null : t.climbed, modelOffer: null, isClimbOffer: false }
    })
  }
  $.ui.toast(wordsFor(await read($, language)).modelUnavailable(modelName(model), modelName(own)))
}

/** Models whose cache behaviour is kept, the ones seen last. */
const CACHE_MODELS_KEPT = 24

/**
 * A main-session request was answered: its prompt tokens join the session's count. When the effort changed since
 * the request before it, what the cache did then is kept for the model, here and in the store, so the hold follows
 * what this machine's requests show and not only the measured list.
 */
async function cacheUsed($: EngineInterface, sent: TurnStepInput, usage: TurnUsage, at: number): Promise<void> {
  // A provider that reports no cache counts reports nothing to count.
  const read_ = usage.cache_read_input_tokens || 0
  const written = usage.cache_creation_input_tokens || 0
  const fresh = usage.input_tokens || 0
  const prompt = fresh + read_ + written
  const mark: CacheMark | null = isEffort(sent.effort) ? { model: sent.model, answered: usage.model, effort: sent.effort, at, messageCount: sent.messageCount, prompt } : null
  const got: { seen: 'kept' | 'lost' | null } = { seen: null }
  await update($, cache, (use): CacheUse => {
    const before = use.last?.model === sent.model ? use.last : null
    // The first request seen on a model: its prompt is the system prompt and the tools, and little conversation.
    const base = before && use.base > 0 ? use.base : prompt
    got.seen = mark ? cacheSeenBy(before, base, mark, read_) : null
    return { read: use.read + read_, written: use.written + written, fresh: use.fresh + fresh, requests: use.requests + 1, base, last: mark }
  })
  const outcome = got.seen
  if (!outcome) return
  // Nothing new: the model did again what this session already knows of it.
  const known = (await read($, cacheSeen))[sent.model]
  const next = withCacheSeen(known, outcome)
  if (known && known.kept === next.kept && known.isLost === next.isLost) return
  // The store's entry is the machine's: another session may have seen this model since this one started.
  const stored = cacheSeenFrom(await $.store.get(STORE_CACHE_SEEN))
  const all = await update($, cacheSeen, mine => {
    const merged = { ...mine, ...stored }
    const next = withCacheSeen(merged[sent.model], outcome)
    return Object.fromEntries([...Object.entries(merged).filter(([id]) => id !== sent.model), [sent.model, next] as const].slice(-CACHE_MODELS_KEPT))
  })
  await $.store.set(STORE_CACHE_SEEN, all)
}

/**
 * A Main Flow stage was started: the task takes the stage's effort. The person's own stage command may start the
 * flow; Claude's stage tool may start it after the mod asked the person about it, or to bring back a flow the
 * conversation shows under way (a resumed session). Only those two move a task between stages. Nothing moves while
 * the mod or the Main Flow is off. Its notes are for the caller to send with what it is already sending.
 */
async function moveToStage($: EngineInterface, stage: Stage, by: StageMover): Promise<{ outcome: true | 'off' | 'not-invited'; notes: string[] }> {
  if (!(await read($, isOn)) || !(await isFlowAvailable($))) return { outcome: 'off', notes: [] }
  const t = await read($, task)
  if (t.stage === stage) return { outcome: true, notes: [] }
  if (t.stage === null && by === 'tool' && !t.isFlowInvited && !(await isFlowInTranscript($))) return { outcome: 'not-invited', notes: [] }
  const flow = await flowOf($)
  const effort = stageEffort(flow, stage)
  if (!effort) return { outcome: 'off', notes: [] }
  // Entering the flow moves the task to the model picked for it (the frontier model by default), never down.
  if (t.stage === null) await update($, heldEffort, () => null)
  const flowTo = t.stage === null ? flowModelFor(await read($, flowModel), taskModel(t, await read($, sessionModel))) : null
  const moveTo = (await isUnusable($, flowTo)) ? null : flowTo
  await setTask($, (current): Task => ({
    ...enteredStage(current, stage, effort),
    ...(moveTo ? { model: moveTo, isOnFable: current.isOnFable || isFable(moveTo) } : {}),
  }))
  // A flow the person started with a stage's command: Claude learns how to move on in it and how to leave it.
  // The stages where tickets are written and worked tell Claude how a ticket's model and effort are named and used.
  const notes = [
    ...(t.stage === null && by === 'person' ? [flowStartedNote(flow, stage)] : []),
    ...(stage === flow.tickets?.write ? [ticketNote(flow)] : stage === flow.tickets?.work ? [IMPLEMENT_NOTE] : []),
  ]
  return { outcome: true, notes }
}

/**
 * A ticket's setting: the Model and Effort lines it names; Haiku reads it for an effort it does not name (and for
 * its model when it names none and Haiku is sure). Null when the file cannot be read, or it names no effort and
 * Haiku gives no score.
 */
async function ticketSetting($: EngineInterface, path: string): Promise<TicketSetting | null> {
  let text: string
  try {
    text = await $.fs.read(path)
  } catch {
    return null
  }
  const named = ticketLinesOf(text)
  if (named.effort) return { ...(named.tier ? { tier: named.tier } : {}), effort: named.effort }
  const known = (await read($, ticketReads))[path]
  if (known && known.text === text) return known.setting
  const { score } = await scoreRequest($, text, undefined, false)
  if (!score) return null
  const tier = named.tier ?? (!isUnsure(score) ? score.model : undefined)
  const setting: TicketSetting = { ...(tier ? { tier } : {}), effort: startingEffort(score) }
  await update($, ticketReads, all => Object.fromEntries([...Object.entries(all).filter(([p]) => p !== path), [path, { text, setting }] as const].slice(-AGENTS_KEPT)))
  return setting
}

/**
 * Claude used a stage's skill (called it, read its SKILL.md): the main session's only. The task keeps at least that
 * stage's effort and stays where it is: in the Main Flow only the stage tool or the person moves it (a review Claude
 * runs on its own work during implement is not the review stage), and work done directly stays out of the flow. Work
 * done directly also moves to the Main Flow's model (never a step down), while the Main Flow is on.
 */
async function stageSign($: EngineInterface, agentId: string | undefined, stage: Stage | null): Promise<void> {
  if (agentId !== undefined || !stage || !(await read($, isOn))) return
  const t = await read($, task)
  if (t.stage === stage) return
  const floor = stageEffort(await flowOf($), stage)
  if (!floor) return
  const flowTo = t.stage === null && (await isFlowAvailable($)) ? flowModelFor(await read($, flowModel), taskModel(t, await read($, sessionModel))) : null
  const moveTo = (await isUnusable($, flowTo)) ? null : flowTo
  const own = await read($, sessionEffort)
  await setTask($, current => usedStageSkill(current, stage, floor, own, moveTo))
}

/** The Main Flow ended: the next request starts a new task. */
async function endFlow($: EngineInterface): Promise<void> {
  if ((await read($, task)).stage === null) return
  await setTask($, () => FRESH_TASK)
}

/** How long after `/open-effort flow` returns its prompt to Claude is submitted. */
const FLOW_PROMPT_DELAY_MS = 50

/** How long a band step counts as just appeared, and pops in when drawn. */
const FRESH_MS = 1500

/** Changes the task, and notes when each of the band's steps first showed so only new ones animate in. */
async function setTask($: EngineInterface, change: (t: Task) => Task): Promise<void> {
  await update($, task, change)
  const keys = bandKeys(await read($, task))
  const now = await $.clock.now()
  await update($, seen, before => ({
    ...Object.fromEntries(Object.entries(before).filter(([key]) => key.startsWith('agent:'))),
    ...Object.fromEntries(keys.map(key => [key, before[key] ?? now])),
  }))
}

/**
 * Loads the project the session is in, by its root: where it started, or where a host's directory change took it. A
 * shell `cd` during the session moves the working directory, and with it the git repository read from it, but not
 * the root, so the project and its history stay put. Its switches and history come from the store.
 */
async function loadProject($: EngineInterface): Promise<void> {
  const root = await $.session.root()
  await update($, project, () => projectOf(root))
  const machine = (await $.store.get(STORE_IS_ON)) !== false
  const flowMachine = (await $.store.get(STORE_MAIN_FLOW)) !== false
  const saved = (await $.store.get(projectKey(root))) as { isOn?: unknown; mainFlow?: unknown } | undefined
  await update($, switches, (): Switches => ({
    machine,
    project: typeof saved?.isOn === 'boolean' ? saved.isOn : null,
    flowMachine,
    flowProject: typeof saved?.mainFlow === 'boolean' ? saved.mainFlow : null,
  }))
  const s = await read($, switches)
  await update($, isOn, () => s.project ?? s.machine)
  const kept = historyFrom(await $.store.get(historyKey(root)))
  await update($, history, () => kept)
}

/**
 * A new task's score, when it comes: its starting effort, and the notes for Claude — a more capable model to offer
 * the person, and the Main Flow to ask about. A score for a task already replaced by a newer prompt changes nothing.
 */
async function applyScore($: EngineInterface, scored: Scored, generation: number, isMidFlow: boolean): Promise<string[]> {
  if (scoreGeneration !== generation) return []
  // Written first: a hook held on Haiku reads atoms as they stood at its last write, and the reads below must be current.
  await update($, isScoring, () => false)
  // Switched off while the score was on its way: nothing to apply, nothing to ask.
  if (!(await read($, isOn))) return []
  const { score, outcome } = scored
  // No score in the middle of the flow: only a score says a message is new work, so the flow goes on.
  const isKept = !score && isMidFlow
  // A new task may start at another effort; a reply that goes on with the task keeps it.
  if (!score?.continues && !isKept) await update($, heldEffort, () => null)
  await update($, seenLast, last => ({ ...last, score: score?.continues ? 'continues' : outcome }))
  // No score: a new task at the session's own effort.
  if (!score) {
    if (!isKept) await setTask($, () => FRESH_TASK)
    return []
  }
  // A reply that goes on with the task keeps it; one that answers Claude's stop at the ladder's end lets the next
  // stall stop it again.
  if (score.continues) {
    await setTask($, (t): Task => ({ ...t, isAtLadderEnd: false }))
    return []
  }
  const now = await read($, task)
  const was = await read($, before)
  // The task this one replaces: a Main Flow asked about and never entered was turned down for work of its size.
  const turnedDown = was.isFlowInvited && was.stage === null && was.score ? was.score.size : null
  if (turnedDown) await update($, declined, d => ({ ...d, flow: largerSize(d.flow, turnedDown) }))
  // What happened while the score was on its way stays: a flow the person started, a stage's skill Claude used.
  const fresh: Task = { ...FRESH_TASK, score, effort: startingEffort(score) }
  const floor = now.skill !== null ? stageEffort(await flowOf($), now.skill) : null
  const next =
    now.stage !== null && now.stage !== was.stage ? { ...now, score }
    : now.skill !== null && floor && now.skill !== was.skill ? usedStageSkill(fresh, now.skill, floor, null, now.model !== was.model ? now.model : null)
    : fresh
  await setTask($, () => next)
  if (next.stage !== null) return []
  // New work in the middle of the flow ended it: Claude leaves it rather than going on to its next stage.
  const notes: string[] = isMidFlow && was.stage !== null ? [flowEndedNote(await flowOf($))] : []
  const said = await read($, declined)
  // A more capable model than the session's, when Haiku is sure the work needs one, and the person did not turn it
  // down already this session: they are asked first.
  const own = await sessionModelNow($)
  const up = isUnsure(score) ? null : modelUp(score.model, own)
  const offer = up && !(said.model && isTierAtMost(up, said.model)) && !(await isUnusable($, TIER_MODEL[up])) ? up : null
  if (offer) {
    await update($, offerAt, () => 0)
    try {
      const count = (await $.session.messages()).length
      await update($, offerAt, () => count)
    } catch {
      // Any question asked counts.
    }
    await setTask($, (t): Task => ({ ...t, modelOffer: offer }))
    notes.push(modelNote(modelName(TIER_MODEL[offer]), modelName(own)))
  }
  // A task that ends a flow in its last stage did not read the flow file as it started: the file may have changed.
  // Any other read it, and its skills, as its prompt came.
  if (was.stage !== null) await loadFlow($)
  const isAsked = routeOf(score.size, await isFlowAvailable($)) === 'ask' && !(said.flow && isSizeAtMost(score.size, said.flow))
  if (isAsked) {
    await setTask($, (t): Task => ({ ...t, isFlowInvited: true }))
    notes.unshift(askNote(await flowOf($)))
  }
  return notes
}

/** Whether Claude asked the person a question (AskUserQuestion) in the conversation's messages from `from` on. */
async function askedSince($: EngineInterface, from: number): Promise<boolean> {
  try {
    return (await $.session.messages()).slice(from).some(m => m.role === 'assistant' && m.toolUses.some(u => u.tool === 'AskUserQuestion'))
  } catch {
    return false
  }
}

/** What Claude said last in the main conversation: its last message's text, and the question it asked, if any. */
async function lastSaid($: EngineInterface): Promise<string> {
  try {
    const last = (await $.session.messages()).filter(m => m.role === 'assistant').at(-1)
    if (!last) return ''
    const asked = last.toolUses.filter(u => u.tool === 'AskUserQuestion').map(u => JSON.stringify(u.input))
    return [last.text, ...asked].filter(Boolean).join('\n')
  } catch {
    return ''
  }
}

/** The session's model as `/model` shows it now, so a switch counts from the next prompt; else the last request's. */
async function sessionModelNow($: EngineInterface): Promise<string | null> {
  try {
    return (await $.session.model()) || (await read($, sessionModel))
  } catch {
    return read($, sessionModel)
  }
}

async function openPane($: EngineInterface): Promise<void> {
  await $.ui.open({ id: PANE, title: 'open-effort' })
}

/** The band's ≡: opens the pane, or closes it when it is showing. */
async function togglePane($: EngineInterface): Promise<void> {
  const isShown = (await $.ui.panes()).some(pane => pane.id === PANE && pane.isShown)
  if (isShown) await $.ui.close({ id: PANE })
  else await openPane($)
}

// Counts the prompts Haiku was asked to score, and sessions started: only the newest prompt's score counts. A plain
// variable, as a hook held on Haiku reads atoms as they stood at its last write, not as a newer prompt left them.
let scoreGeneration = 0

// The timer that looks for a new version.
let lookTimer: Timer | undefined

// Whether the last score ran out of time: a plain variable, as it only shortens the next wait.
let isHaikuSlow = false

export const register: Register = on => {
  // Once the session has started in its folder: the project, its switches and history, and the language.
  on('session.start', async ($, e, next) => {
    const res = await next(e)
    await update($, seenLast, last => ({ ...last, starts: last.starts + 1 }))
    await update($, isOn, () => true)
    // A session started again (resumed, or cleared) without an end carries nothing over from before.
    await setTask($, () => FRESH_TASK)
    await update($, running, () => [])
    await update($, handed, () => ({}))
    await update($, isScoring, () => false)
    scoreGeneration += 1
    isHaikuSlow = false
    await update($, declined, (): Declined => ({ flow: null, model: null }))
    await update($, turnLog, () => EMPTY_TURN)
    await update($, isRed, () => false)
    await update($, heldEffort, () => null)
    await update($, cache, () => NO_CACHE_USE)
    await update($, moved, () => ({ answered: [], failed: [] }))
    try {
      await update($, isHoldingEffort, () => true)
      if ((await $.store.get(STORE_HOLD_EFFORT)) === false) await update($, isHoldingEffort, () => false)
      const seenBefore = cacheSeenFrom(await $.store.get(STORE_CACHE_SEEN))
      await update($, cacheSeen, () => seenBefore)
      await loadProject($)
      // The session's own effort is known from its first request, not from an earlier session's.
      await update($, sessionEffort, () => null)
      const choice = await $.store.get(STORE_LANGUAGE)
      await setLanguage($, isLanguageChoice(choice) ? choice : 'auto')
      const pickedFlowModel = await $.store.get(STORE_FLOW_MODEL)
      await update($, flowModel, () => (isFlowModel(pickedFlowModel) ? pickedFlowModel : 'frontier'))
      const pickedTheme = await $.store.get(STORE_THEME)
      await update($, themeChoice, () => (isThemeId(pickedTheme) ? pickedTheme : 'claude'))
      await loadFlow($)
    } catch {
      // A store or setting that cannot be read leaves the defaults: on, English, no effort seen, no history.
    }
    // Updates of the mod: apart from the rest, so neither stops the other.
    try {
      const isDaily = (await $.store.get(STORE_CHECK_UPDATES)) !== false
      const current = await installedVersion($)
      await update($, updates, (u): UpdateState => ({ ...u, isDaily, current, isChecking: false, isUnreached: false, step: 'idle', reason: null, detail: null }))
      // In the background: a slow network never holds the session.
      void checkForUpdate($, false).catch(() => undefined)
      // An open session keeps looking; a session started again keeps one timer.
      lookTimer?.cancel()
      lookTimer = $.clock.every(LOOK_EVERY_MS, () => void checkForUpdate($, false).catch(() => undefined))
    } catch {
      // No version shown; Check still reads.
    }
    try {
      await $.command.register({ name: 'open-effort', description: wordsFor(await read($, language)).commandDescription, argumentHint: 'on | off | flow' })
    } catch {
      // Without the command the band still opens the pane.
    }
    try {
      await $.tool.register({
        name: 'report',
        description: 'open-effort: returns what the mod sees now (switches, task, last score, last request effort and model, sub-agents at work), to diagnose it.',
        inputSchema: { type: 'object', properties: {} },
      })
    } catch {
      // The report is for diagnosing; the mod works without it.
    }
    try {
      await $.tool.register(MODEL_TOOL_SPEC)
    } catch {
      // Without the tool, a model offer stays unanswered and the task keeps the session's model.
    }
    try {
      await $.tool.register(STAGE_TOOL_SPEC)
    } catch {
      // Without the tool, stages are still known from the skills Claude reads and the commands the person types.
    }
    return res
  })

  on('tool.call', { tool: 'mcp__open-effort__report' }, async $ => ({
    result: JSON.stringify(
      {
        isOn: await read($, isOn),
        switches: await read($, switches),
        missing: await read($, missing),
        flow: await read($, flowState),
        updates: await read($, updates),
        task: await read($, task),
        sessionEffort: await read($, sessionEffort),
        sessionModel: await read($, sessionModel),
        last: await read($, seenLast),
        scoring: scoreGeneration,
        heldEffort: await read($, heldEffort),
        isHoldingEffort: await read($, isHoldingEffort),
        cache: await read($, cache),
        moved: await read($, moved),
        cacheSeen: await read($, cacheSeen),
        running: await read($, running),
      },
      null,
      1,
    ),
  })).catch(() => ({ result: 'open-effort: the report failed.' }))

  // Claude reports the person's answer to a model offer: up moves the task to the model offered, for the rest of it.
  // An offer a climb made moves it there at high effort; keep leaves it on its model, and its next stall at the top
  // stops and asks.
  on('tool.call', { tool: 'mcp__open-effort__model' }, async ($, e) => {
    const choice = (e as { choice?: unknown }).choice
    const asked = await read($, task)
    const offer = asked.modelOffer
    if (!offer) return { result: 'open-effort: no model was offered for this task, so this changes nothing.' }
    if (choice !== 'up' && choice !== 'keep') return { result: 'open-effort: the choice must be up or keep.' }
    // "up" costs the person more: it stands only on their answer to a question Claude asked after the offer.
    if (choice === 'up' && !(await askedSince($, await read($, offerAt)))) {
      return { result: 'open-effort: ask the person first with AskUserQuestion, then call this with their answer. The task stays on its model.' }
    }
    if (asked.isClimbOffer) {
      if (choice === 'keep') {
        await setTask($, (t): Task => ({ ...t, modelOffer: null, isClimbOffer: false, isClimbDeclined: true }))
        return { result: 'open-effort: this task stays on its model; three more failing checks stop the work, and you ask the person how to proceed.' }
      }
      const from = rungOf(asked, await read($, sessionEffort), taskModel(asked, (await read($, sessionModel)) ?? (await sessionModelNow($))))?.effort ?? null
      await setTask($, t => climbedTo(t, offer, from))
      await update($, turnLog, (log): TurnLog => ({ ...log, climbs: log.climbs + 1 }))
      return { result: `open-effort: this task now runs on ${modelName(TIER_MODEL[offer])}, from high effort.` }
    }
    if (choice === 'keep') await update($, declined, d => ({ ...d, model: d.model && isTierAtMost(offer, d.model) ? d.model : offer }))
    const model = TIER_MODEL[offer]
    await setTask($, (t): Task => (choice === 'up' ? { ...t, model, isOnFable: t.isOnFable || isFable(model), modelOffer: null } : { ...t, modelOffer: null }))
    return { result: choice === 'up' ? `open-effort: this task now runs on ${modelName(model)}.` : "open-effort: this task stays on the session's model." }
  }).catch(() => ({ result: 'open-effort: the model was not set.' }))

  // Claude announces the flow stage it starts, or that the flow is done.
  on('tool.call', { tool: 'mcp__open-effort__stage' }, async ($, e) => {
    const named = (e as { stage?: unknown }).stage
    if (named === 'done') {
      await endFlow($)
      return { result: 'open-effort: the flow is done; the next request starts a new task.' }
    }
    const names = (await flowOf($)).stages.map(s => s.name)
    const stage = names.find(s => s === named)
    if (!stage) return { result: `open-effort: the stage must be one of ${names.join(', ')}, or done.` }
    const { outcome: moved, notes } = await moveToStage($, stage, 'tool')
    return {
      result:
        moved === true ? [`open-effort: stage ${stage}; requests go out at its effort.`, ...notes].join('\n\n')
        : moved === 'off' ? 'open-effort: the flow is off, its file has a problem, or its skills are missing, so the stage changes nothing.'
        : 'open-effort: this task was not sent into the flow, so the stage changes nothing.',
    }
  }).catch(() => ({ result: 'open-effort: the stage was not set.' }))

  // A stage skill Claude calls through the Skill tool (to-tickets, code-review, tdd) raises the task to its stage's effort.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    const ran = await next(e)
    // Only a skill that ran: one the engine refused (a user-invoked skill) starts no stage.
    if (ran.deny === undefined && ran.isError !== true) {
      // A skill may run for minutes in a sub-agent of its own.
      await readAfresh($)
      await stageSign($, e.agentId, stageOfSkill(await flowOf($), e.skill))
    }
    return ran
  }).catch(($, e, next) => next(e))

  // Reading a stage skill's SKILL.md, as the flow's note asks, raises the task to its stage's effort.
  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const flow = await flowOf($)
    await stageSign($, e.agentId, stageOfPath(flow, e.file_path))
    // Claude reading a ticket in the stage that works them takes it up: the ticket's effort, on the task's model.
    const number = ticketOf(flow, e.file_path)
    const t = await read($, task)
    if (e.agentId === undefined && number && t.stage !== null && t.stage === flow.tickets?.work && t.ticket !== number && (await read($, isOn))) {
      const setting = await ticketSetting($, e.file_path)
      if (setting) await setTask($, (current): Task => enteredTicket(current, number, setting.effort))
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // A new request the person typed, or another Claude session sent, ends the task under way and starts another: Haiku
  // scores it, and the score gives its starting effort. Large or borderline work asks the person about the Main Flow
  // first, when the flow is available. A go-on reply, a reply to what Claude said, a slash command or any other row the
  // person did not type keeps the task under way.
  on('prompt.submit', async ($, e, next) => {
    // A message another session sent is read by its own words, without its wrapper and notices; a sub-agent's
    // hand-back or a teammate's message comes as a peer too, and does not open with one.
    const sentWords = e.origin.kind === 'peer' ? sentText(e.text) : null
    const isSent = sentWords !== null
    const text = sentWords ?? e.text
    // A sent row is never a slash command, and its words are a request whatever marks the app gives the row.
    const command = isSent ? undefined : e.command
    const isMeta = !isSent && e.isMeta
    // A row neither the person typed nor another session sent, an empty one or a go-on asks for no new work and starts
    // no stage: nothing is read for it.
    if ((!isPerson(e.origin) && !isSent) || (!command && (isMeta || !text.trim() || isGoOn(text)))) return next(e)
    // The session moved to another project (a host's directory change): its switches and history come with it.
    if ((await read($, project))?.root !== (await $.session.root())) await loadProject($)
    // The project's flow file is read again for each new task; a flow under way keeps the one it started with. A
    // command needs it now, to know a stage's; a prompt has it read while Haiku reads the request.
    const isFlowFree = (await read($, task)).stage === null
    if (command && isFlowFree) await loadFlow($)
    const flow = await flowOf($)
    // A stage command the person types starts its stage, and the flow with it (Matt's tdd only inside the flow).
    const typed = command ? stageOfSkill(flow, command.name) : null
    const stageNotes = typed && command && (startsFlow(flow, command.name) || (await read($, task)).stage !== null) ? (await moveToStage($, typed, 'person')).notes : []
    // A command typed with words after it (`/fix-bug the cart total`) asks for work like a prompt; one alone, or the
    // mod's own, or a stage's, keeps the task under way.
    const isCommandWork = !!command && !typed && command.name !== 'open-effort' && command.args.trim() !== ''
    if (isMeta || (command && !isCommandWork) || !text.trim() || isGoOn(text) || !(await read($, isOn))) return next(withContext(e, stageNotes))
    // Inside the flow, what the person types is part of it: no new task, no score. In its last stage (Matt's retro), a
    // reply to it keeps the flow and new work ends it, as the score says; so in any stage for what another session
    // sends.
    const inStage = (await read($, task)).stage
    const isMidFlow = inStage !== null && inStage !== lastStage(flow)
    if (!isSent && isMidFlow) return next(e)
    // Typed over a running turn: part of the task under way, not a new one.
    if (e.turnId !== undefined) return next(e)
    // The prompt waits for Haiku, so its first request goes out at the score's effort and its notes go with it. A row
    // appended during a turn would break the prompt cache. The wait ends at SCORE_TIMEOUT_MS, on any failure too.
    scoreGeneration += 1
    const generation = scoreGeneration
    await update($, isScoring, () => true)
    // With a task under way, Haiku also reads what Claude said last, to tell an answer or a follow-up (which keeps the
    // task and its climbs) from new work. The task under way holds until the score says which.
    const under = await read($, task)
    await update($, before, () => under)
    const said = under.score !== null || under.effort !== null ? await lastSaid($) : ''
    const askedAt = await $.clock.now()
    try {
      await update($, seenLast, last => ({ ...last, haikuCalls: (last.haikuCalls ?? 0) + 1 }))
    } catch {
      // The report misses one call.
    }
    // The flow file and the session's skills are read while Haiku reads the request, not before it.
    const flowRead = !command && isFlowFree ? loadFlow($).catch(() => undefined) : Promise.resolve()
    // A call that fails is no score, never a rejection: the wait for the score always ends.
    const scored = await scoreRequest($, text, said || undefined, isSent).catch((): Scored => ({ score: null, outcome: 'error' }))
    await flowRead
    try {
      const scoreMs = (await $.clock.now()) - askedAt
      await update($, seenLast, last => ({ ...last, scoreMs }))
    } catch {
      // The report misses how long the score took.
    }
    // The person pressed Esc on the wait: this prompt never started, so the task under way stays as it was.
    if (next.signal.aborted) {
      if (scoreGeneration === generation) await update($, isScoring, () => false)
      return next(e)
    }
    return next(withContext(e, await applyScore($, scored, generation, isMidFlow)))
  }).catch(($, e, next) => next(e))

  // The session ends: so does its task.
  on('session.end', async ($, e, next) => {
    await setTask($, () => FRESH_TASK)
    return next(e)
  }).catch(($, e, next) => next(e))

  // Each main-session request goes out at the rung the task stands on: its effort, on the task's model (the session's
  // unless the person took a model offer or the Main Flow moved it), and Fable once it climbed there. The
  // session's own effort and model are kept for the band, and what went out for the turn's history entry.
  on('turn.step', async function* ($, e, next) {
    let sent = e
    // When the main session's request goes out, with the mod on: what the cache did with it is counted from then.
    let sentAt: number | null = null
    if (e.agentId === undefined) {
      const raw = e.effort
      try {
        await update($, seenLast, last => ({ ...last, effort: `${typeof raw}:${String(raw)}`, model: e.model }))
      } catch {
        // The report misses one request.
      }
    }
    if (e.agentId === undefined) {
      try {
        // The session's own effort: none on a model that takes none.
        const carried = isEffort(e.effort) ? e.effort : null
        if ((await read($, sessionEffort)) !== carried && (carried || supportedEfforts(e.model).length === 0)) await update($, sessionEffort, () => carried)
        if ((await read($, sessionModel)) !== e.model) await update($, sessionModel, () => e.model)
        if (await read($, isOn)) {
          // While a new prompt's score is on its way, the task under way is not yet known to go on: the request keeps
          // its model, Fable included, so the prompt cache holds, and leaves its effort for the session's own.
          const under = await read($, task)
          const t = (await read($, isScoring)) ? { ...FRESH_TASK, model: under.model, climbModel: under.climbModel, isOnFable: under.isOnFable || !!under.climbed?.isFable, effort: carried } : under
          const runsOn = taskModel(t, e.model) ?? e.model
          const rung = rungOf(t, null, runsOn)
          // The task's model: the one the person chose for it, or Fable once it climbed there. One that did not answer
          // this session is not asked again: the request stays on the session's.
          const wants = rung?.isFable ? (isFable(runsOn) ? runsOn : FABLE_MODEL) : runsOn
          const model = wants !== e.model && (await isUnusable($, wants)) ? e.model : wants
          // The rung's effort when the model takes efforts and the request carried one or moves to it; a model that
          // takes none goes without, as it came.
          const wanted = rung && supportedEfforts(model).length > 0 && (carried || model !== e.model) ? rung.effort : null
          const now = await $.clock.now()
          sentAt = now
          // The person's own /effort, a request that carries another, frees it too; a request that carries none stays so.
          const last = await read($, heldEffort)
          const held = last?.carried === carried ? last : null
          const kept = (await read($, isHoldingEffort)) && (carried || wanted) ? keptEffort(held, wanted ?? carried ?? 'medium', !!t.climbed, model, now, e.messageCount, await cacheRule($, model)) : null
          const effort = kept ? fitEffort(kept, model) : wanted ? fitEffort(wanted, model) : null
          const goesAt = effort ?? carried
          if (goesAt) await update($, heldEffort, () => ({ effort: fitEffort(goesAt, model), carried, model, at: now, messageCount: e.messageCount }))
          if (model !== e.model || (effort && effort !== e.effort)) sent = { ...e, ...(effort ? { effort } : {}), ...(model !== e.model ? { model } : {}) }
        }
      } catch {
        // The request goes out as it came.
        sent = e
        sentAt = null
      }
    } else if (e.agentId !== undefined && isEffort(e.effort)) {
      // A sub-agent's request: at the effort its stalls climbed it to, else as its Agent call started it.
      try {
        const id = e.agentId
        const carried = e.effort
        if (await read($, isOn)) {
          const agent = await subAgent($, id)
          // A ticket's sub-agent whose climbs moved it up a family runs on that family's model from then on.
          const tierModel = agent.tier && tierOf(e.model) !== agent.tier ? TIER_MODEL[agent.tier] : e.model
          const model = tierModel !== e.model && (await isUnusable($, tierModel)) ? e.model : tierModel
          if (agent.climbed) sent = { ...e, model, effort: fitEffort(agent.climbed, model) }
          // What its requests carry, and on which model, so its climbs step through the efforts that model takes.
          if (!agent.climbed || agent.model !== model) await update($, agents, all => withAgent(all, id, { ...agent, model, ...(agent.climbed ? {} : { effort: carried }) }))
        }
      } catch {
        sent = e
      }
    }
    const result = yield* next(sent)
    // What went out joins the turn's history entry once a response came back for it.
    const out = sent
    if (out.agentId === undefined && result.stopReason !== null && isEffort(out.effort) && (await read($, isOn))) {
      const effort = out.effort
      await update($, turnLog, (log): TurnLog => ({ ...log, sent: [...log.sent, { effort, model: out.model }] }))
    }
    // A request moved to another model: whether that model answers. Esc on the request is no answer of the model's.
    if (out.model !== e.model && !next.signal.aborted) {
      try {
        await movedTo($, out.model, e.model, result.stopReason !== null, out.agentId === undefined)
      } catch {
        // The next request on it is counted instead.
      }
    }
    if (out.agentId === undefined && sentAt !== null && result.stopReason !== null && result.usage) {
      try {
        await cacheUsed($, out, result.usage, sentAt)
      } catch {
        // The count misses one request.
      }
    }
    return result
  })

  // A sub-agent of a built-in type starts at its rule's model and effort, unless the call names its own.
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    if (e.model !== undefined || e.effort !== undefined || !(await read($, isOn))) return next(e)
    // A sub-agent starts from the task's starting point: its own effort (or the session's) on its model. The main
    // session's climbs and the Fable model they reached are for its own stalls, not a new agent's search or plan. While
    // a new prompt's score is on its way, the task under way is not yet known to go on: only its model holds.
    const under = await read($, task)
    // The model a climb moved the main session to is for its own stalls too: a new agent starts on the task's.
    const t = (await read($, isScoring)) ? { ...FRESH_TASK, model: under.model } : { ...under, climbModel: null }
    const own = await read($, sessionModel)
    const runsOn = taskModel(t, own)
    const startEffort = t.effort ?? (await read($, sessionEffort))
    const main = startEffort ? { effort: fitEffort(startEffort, runsOn) } : null
    // The task's model, named only when it is not the session's.
    const tier = tierOf(runsOn)
    const taskTier = tier !== tierOf(own) ? tier : null
    // A ticket handed to a sub-agent in the stage that works tickets: it runs on the ticket's model and effort, on the
    // task's model when the ticket names none.
    const flow = await flowOf($)
    const path = ticketIn(flow, e.prompt)
    const number = path ? ticketOf(flow, path) : null
    if (path && number && t.stage !== null && t.stage === flow.tickets?.work) {
      const setting = await ticketSetting($, path)
      if (setting) {
        // Kept by this call's id until its agent starts: two hand-offs alike never mix, whatever their descriptions.
        const toolUseId = e.tool_use_id
        await update($, handed, all => ({ ...all, [toolUseId]: { ticket: number, ...setting } }))
        const model = setting.tier ?? taskTier
        const ran = await next({ ...e, effort: setting.effort, ...(model ? { model } : {}) })
        // A call refused, or failed, leaves nothing behind. One that started its agent answers with the agent's id:
        // the agent takes up its ticket now, if its first turn's start did not already.
        const started = (ran.result as { agentId?: unknown } | undefined)?.agentId
        // The agent may have run to its end meanwhile, its first turn having taken the ticket up.
        await readAfresh($)
        if (ran.deny !== undefined || ran.isError === true) await dropHanded($, toolUseId)
        else if (typeof started === 'string') await takeUpTicket($, started, toolUseId)
        return ran
      }
    }
    const start = subAgentStart(e.subagent_type, main?.effort ?? null, taskTier)
    return next(start ? { ...e, ...start } : e)
  }).catch(($, e, next) => next(e))

  // Writing a test (Edit, Write) marks the red step: the next check is expected to fail once.
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && ran.isError !== true) await testWritten($, e.agentId, e.file_path)
    return ran
  }).catch(($, e, next) => next(e))
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && ran.isError !== true) await testWritten($, e.agentId, e.file_path)
    return ran
  }).catch(($, e, next) => next(e))

  // A check the main session ran: three failures in a row climb the task, a pass after a climb settles it, and a
  // stall at the top tells Claude to stop and ask the person. A sub-agent's check climbs its own effort, up to xhigh.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    // Printing a stage skill's SKILL.md (`cat …/to-spec/SKILL.md`) counts as reading it.
    await stageSign($, e.agentId, stageOfPath(await flowOf($), e.command))
    const ran = await next(e)
    // Only a check whose exit is its own counts: a piped, hidden or backgrounded one says nothing either way.
    if (ran.deny !== undefined || checkRun(e.command, e.run_in_background === true) !== 'counted') return ran
    // The command may have run for minutes, and other calls beside it: what is read from here on is as it stands
    // now, and each change is made to the value as it stands when written, so two checks at once both count.
    await readAfresh($)
    if (!(await read($, isOn))) return ran
    const id = e.agentId
    const passed = ran.isError !== true
    if (id !== undefined) {
      const known = await subAgent($, id)
      if (!known.isClimbable) return ran
      // The family it climbs from: its ticket's, else the model its requests go out on, else the task's.
      const taskTier = tierOf(taskModel({ ...(await read($, task)), climbModel: null }, await read($, sessionModel))) ?? 'opus'
      await update($, agents, all => {
        const agent = all[id] ?? known
        // The first failure after it wrote a test is the red step of test-first work: no stall.
        if (agent.isRed && !passed) return withAgent(all, id, { ...agent, isRed: false })
        const startTier: ModelTier = agent.tier ?? tierOf(agent.model ?? null) ?? taskTier
        return withAgent(all, id, agent.ticket ? afterTicketAgentCheck({ ...agent, isRed: false }, passed, startTier) : afterAgentCheck({ ...agent, isRed: false }, passed, agent.model ?? null))
      })
      return ran
    }
    // The first failure after a test was written is the red step of test-first work: no stall.
    const red = { was: false }
    await update($, isRed, is => {
      red.was = is
      return false
    })
    if (red.was && !passed) return ran
    const own = await read($, sessionEffort)
    // The model the session's last request went out on; before any request, the one /model shows.
    const seenModel = (await read($, sessionModel)) ?? (await sessionModelNow($))
    // A model that takes no effort has no ladder to climb: its checks change nothing.
    if (supportedEfforts(taskModel(await read($, task), seenModel)).length === 0) return ran
    const isHolding = await read($, isHoldingEffort)
    const held = await read($, heldEffort)
    const rules = await read($, cacheSeen)
    const failed = (await read($, moved)).failed
    const now = await $.clock.now()
    const got: { out: ReturnType<typeof afterCheck> | null; model: string | null } = { out: null, model: null }
    await setTask($, standing => {
      const model = taskModel(standing, seenModel)
      got.out = null
      got.model = model
      if (supportedEfforts(model).length === 0) return standing
      const rung = rungOf(standing, own ?? 'medium', model)
      const inForce = rung && isHolding ? keptEffort(held, rung.effort, false, model, now, Number.MAX_SAFE_INTEGER, model ? cacheRuleOf(rules[model]) : null) : null
      // The next model up did not answer this session: there is none to offer, as if the person had kept this one.
      const up = tierAbove(model)
      const from = up && failed.includes(TIER_MODEL[up]) ? { ...standing, isClimbDeclined: true } : standing
      got.out = afterCheck(from, passed, own, model, inForce)
      return got.out.task
    })
    const out = got.out
    if (!out) return ran
    if (out.hasClimbed) await update($, turnLog, (log): TurnLog => ({ ...log, climbs: log.climbs + 1 }))
    const notes = out.hasReachedLadderEnd ? [LADDER_END_NOTE] : []
    // At the top effort of its model the task moves one family up only on the person's yes: Claude stops and asks.
    if (out.offer) {
      await update($, offerAt, () => 0)
      try {
        const count = (await $.session.messages()).length
        await update($, offerAt, () => count)
      } catch {
        // Any question asked counts.
      }
      notes.push(climbOfferNote(modelName(TIER_MODEL[out.offer]), modelName(got.model)))
    }
    return withContext(ran, notes)
  }).catch(($, e, next) => next(e))

  // A sub-agent's loop starts and ends: the band counts those at work.
  on('turn.start', async ($, e, next) => {
    const res = await next(e)
    const id = e.agentId
    if (id !== undefined) {
      await update($, running, ids => (ids.includes(id) ? ids : [...ids, id]))
      const now = await $.clock.now()
      await update($, seen, before => ({ ...before, [`agent:${id}`]: before[`agent:${id}`] ?? now }))
      // A sub-agent's first turn starts with the Agent call's prompt: one naming a ticket handed out takes it up.
      const flow = await flowOf($)
      const path = ticketIn(flow, e.text)
      const number = path ? ticketOf(flow, path) : null
      const handOff = number ? Object.entries(await read($, handed)).find(([, given]) => given.ticket === number) : undefined
      if (handOff) await takeUpTicket($, id, handOff[0])
    }
    return res
  }).catch(($, e, next) => next(e))

  // The main session's turn ended: its entry joins the project's history, kept in the store.
  on('turn.complete', async ($, e, next) => {
    const res = await next(e)
    const done = e.agentId
    if (done !== undefined) {
      await update($, running, ids => ids.filter(id => id !== done))
      await update($, seen, before => Object.fromEntries(Object.entries(before).filter(([key]) => key !== `agent:${done}`)))
      return res
    }
    const ended = await read($, task)
    const entry = entryOf(ended, await read($, turnLog), await $.clock.now())
    await update($, turnLog, () => EMPTY_TURN)
    const p = await read($, project)
    if (!entry || !p) return res
    // Appended to what the store holds now, not to what this session loaded: another session in the project, or a
    // merge, may have written since.
    const stored = historyFrom(await $.store.get(historyKey(p.root)))
    const list = appended(stored, entry)
    await update($, history, () => list)
    await $.store.set(historyKey(p.root), list)
    return res
  }).catch(($, e, next) => next(e))

  // /open-effort opens the pane; /open-effort on|off switches the mod for this project, a person's own command only;
  // /open-effort flow has Claude ask the person about their own flow and write the project's file.
  on('command.run', { command: 'open-effort' }, async ($, e) => {
    const words = wordsFor(await read($, language))
    const arg = e.args.trim().toLowerCase()
    if (arg === 'flow') {
      if (!isPerson(e.origin)) return { text: words.onlyPersonFlow }
      const skills = (await $.command.list()).filter(c => c.source !== 'builtin' && c.name !== 'open-effort').map(c => c.name)
      // A prompt may not be submitted while this hook holds the command: it goes in a moment after, as a turn of its own.
      const note = flowWriteNote(FLOW_FILE, skills)
      void $.clock.sleep(FLOW_PROMPT_DELAY_MS).then(() => $.prompt.submit({ text: note })).catch(() => $.ui.toast(words.flowFailed))
      return { text: words.flowWriting }
    }
    if (arg === 'on' || arg === 'off') {
      if (!isPerson(e.origin)) return { text: words.onlyPerson }
      // The project's switch, as the pane's main toggle: the machine's stays the default for other projects.
      await setSwitches($, s => ({ ...s, project: arg === 'on' }))
    } else {
      await openPane($)
    }
    return { text: words.status(await read($, isOn)) }
  }).catch(() => ({ text: 'open-effort: the command failed; the switch is unchanged.' }))

  // The band: on surfaces that draw pictures, a compact flow (why, then the effort in effect, and in the Main Flow
  // the stage track above it) sized to the band's width; on the terminal, the words alone. Then the pane's button.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await read($, isOn))) return next(e)
    const short = (text: string) => (text.length > 26 ? `${text.slice(0, 25)}…` : text)
    const table = $.ui.resolve(e)
    const { Box, Button, Text } = table
    const words = wordsFor(await read($, language))
    const t = await read($, task)
    const flow = await flowOf($)
    const model = taskModel(t, await read($, sessionModel))
    const own = await read($, sessionEffort)
    const wanted = rungOf(t, own, model)
    // The effort the next request will keep, on a model where changing it restarts the prompt cache.
    const kept = wanted && (await read($, isHoldingEffort)) ? keptEffort(await read($, heldEffort), wanted.effort, !!t.climbed, model, await $.clock.now(), Number.MAX_SAFE_INTEGER, await cacheRule($, model)) : null
    const isHeld = !!kept && kept !== wanted?.effort
    const rung = wanted && kept ? { ...wanted, effort: kept } : wanted
    // The flow as the band names it: Matt's as the Main Flow, a project's own by its name.
    const flowName = flow.source === 'matt' ? words.steps.stage : short(flow.name)
    const climbOffer = t.isClimbOffer && t.modelOffer ? t.modelOffer : null
    const why: Why =
      t.isAtLadderEnd ? { kind: 'ladderEnd' }
      : climbOffer ? { kind: 'climbOffer' }
      : isHeld ? { kind: 'held' }
      : t.climbed ? { kind: 'climbed' }
      : t.stage ? { kind: 'stage' }
      : t.score && t.effort ? { kind: 'scored', score: t.score }
      : { kind: 'own' }
    // The Fable model a climb reached is named; a session that runs on Fable from the start shows it as its model.
    const onFable = !!rung?.isFable && (!isFable(model) || isFable(t.climbModel))
    // The model requests go out on, by its name: the task's, or the Fable model once it reached it.
    const effortModel = modelName(rung?.isFable && !isFable(model) ? FABLE_MODEL : model)
    // A prompt held on Haiku: the band says so, or the wait would look like a freeze.
    const isReading = await read($, isScoring)
    const line = isReading ? `open-effort · ${words.steps.reading}` : words.band(rung?.effort ?? null, onFable ? effortModel : null, why, t.stage, flowName)
    // A newer version of the mod, or one installed and not yet loaded: a button of its own says what to do next.
    const up = await read($, updates)
    const nextLabel = up.step === 'updated' ? words.pane.bandReload : newerOf(up) ? words.pane.bandUpdate : null
    const updateButton = nextLabel ? <Button key="update" label={nextLabel} variant="primary" onPress={() => openPane($)} /> : null
    const pane = <Button key="pane" label="≡" onPress={() => togglePane($)} />
    if (e.surface === 'terminal' || !('Svg' in table)) {
      // Only the wider row may wrap, with no blank row between: a terminal's band stays low.
      return (
        <Box columnGap={1} {...(updateButton ? { flexWrap: 'wrap' as const } : {})}>
          <Text dimColor>{line}</Text>
          {updateButton}
          {pane}
        </Box>
      )
    }
    const { Svg } = table
    const picked = await read($, themeChoice)
    useTheme(picked)
    // The band's cells are about 8 CSS pixels wide on the desktop; leave room for the buttons.
    const room = Math.max(96, e.props.bodyColumns * 8 - (updateButton ? 176 : 64))
    // The rows with nothing beside them keep the band's whole width.
    const band = Math.max(160, e.props.bodyColumns * 8)
    const source = t.stage ? 'stage' : t.score && t.effort ? 'score' : 'own'
    const reason = t.score ? words.reason({ kind: 'scored', score: t.score }) : words.reason(why)
    // The task's flow, left to right: what Haiku read (or the stage), then the effort in use, which carries the
    // ladder's meter. Failing checks and climbs are not steps of their own: they loop back into the effort, which
    // changes in place, and the loop goes once the work is past it. Only the ladder's end adds a step, the stop.
    const meter = rung ? { at: EFFORTS.indexOf(rung.effort), isFable: onFable } : undefined
    const shown = await read($, seen)
    const now = await $.clock.now()
    const isFresh = (key: string) => shown[key] !== undefined && now - (shown[key] ?? 0) < FRESH_MS
    const climbKey = t.climbed ? `climb:${t.climbed.effort}:${t.climbed.isFable}` : ''
    const loop: Loop | undefined =
      t.fails > 0 && !t.isAtLadderEnd
        ? { label: `${words.steps.failed} ${t.fails}/${FAILS_TO_STALL}`, tone: 'alert', isNew: isFresh(`fail:${t.fails}`) }
        : t.climbed && isFresh(climbKey)
          ? { label: `${words.steps.climbed} ↑ ${t.climbed.effort}`, tone: onFable ? 'violet' : 'brand', isNew: true, isLeaving: true }
          : undefined
    const steps: Step[] = [
      source === 'stage'
        ? { title: flowName, value: `${t.stage ?? ''}${t.ticket ? ` · ${words.steps.ticket(t.ticket)}` : ''}`, state: 'done', rank: 1 }
        : t.skill
          ? { title: flow.source === 'matt' ? words.steps.skill : words.steps.flowSkill, value: `${t.skill}${t.score ? ` · ${short(reason)}` : ''}`, state: 'done', rank: 1 }
          : { title: words.steps.read, value: isReading ? words.steps.reading : source === 'score' ? short(reason) : words.steps.noScore, state: isReading ? 'active' : source === 'score' ? 'done' : 'idle', rank: 1 },
      {
        title: `${words.steps.effort} · ${effortModel}`,
        ...(t.climbed && t.effort ? { aside: words.steps.from(t.effort) } : {}),
        // What goes out: the effort fitted to the model, as the band's line says.
        value: rung ? `${rung.effort}${isHeld ? ` · ${words.steps.held}` : ''}` : words.steps.own,
        state: t.isAtLadderEnd ? 'done' : loop?.tone === 'alert' ? 'alert' : onFable ? 'violet' : rung ? 'active' : 'idle',
        meter,
        rank: 3,
        ...(loop ? { loop } : {}),
      },
      ...(t.isAtLadderEnd ? [{ title: words.steps.stopped, value: words.steps.atEnd, state: 'red', rank: 6 } as Step] : []),
      ...(climbOffer && !t.isAtLadderEnd ? [{ title: words.steps.asking, value: `↑ ${modelName(TIER_MODEL[climbOffer])}`, state: 'alert', rank: 6 } as Step] : []),
    ]
    const last = steps[steps.length - 1]
    if (last) steps[steps.length - 1] = { ...last, isWorking: true }
    // Only what just appeared animates in: a redraw that changes nothing else keeps the band still.
    const keys = bandKeys(t).filter(key => !key.startsWith('track') && !key.startsWith('stage:'))
    steps.forEach((st, i) => {
      steps[i] = { ...st, isNew: isFresh(keys[i] ?? '') }
    })
    const drawn = stepsSvg(steps, room, e.props.isWorking, room)
    const stages = t.stage ? stageSvg(flow.stages.map(s => s.name), t.stage, band - 64, { isTrackNew: isFresh('track'), isStageNew: isFresh(`stage:${t.stage}`) }) : null
    // Sub-agents at work hang off the step at work as one node saying how many; their names follow, wrapping to the
    // band's width: buttons that open each agent's transcript, or labels where the surface cannot open one.
    const ids = await read($, running)
    const atWork = ids.length > 0 ? (await $.agent.list()).filter(a => ids.includes(a.id)) : []
    const node = atWork.length > 0
      ? agentsSvg(drawn.anchor ?? 16, band - 8, `${words.steps.agents} · ${words.steps.agentsAt(atWork.length)}`, atWork.some(a => isFresh(`agent:${a.id}`)))
      : null
    const cut = (text: string, n: number) => (text.length > n ? `${text.slice(0, Math.max(1, n - 1))}…` : text)
    const openAgent = async (id: string) => {
      const res = await $.ui.view({ agentId: id })
      // A refusal is said, not swallowed: the person pressed and should know why nothing opened.
      if ('deny' in res && res.deny) {
        const reason = res.deny
        // A surface with no main view (the desktop app) never will: the agents show as labels from then on.
        const isNever = /main view/i.test(reason)
        if (isNever) await update($, canView, () => false)
        $.ui.toast(isNever ? words.steps.viewUnavailable : words.steps.viewDenied(reason))
        await update($, seenLast, last => ({ ...last, view: reason }))
      }
    }
    // The desktop app has no main view to put an agent in: its agents are labels from the start. Elsewhere they are
    // buttons until a press finds the surface cannot open one.
    const isPressable = e.surface !== 'desktop' && (await read($, canView))
    return (
      <Box flexDirection="column" gap={1}>
        {stages && <Svg source={stages.source} width={stages.width} height={stages.height} alt={`${flowName}: ${t.stage}`} />}
        <Box flexDirection="column">
          <Box justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
            <Svg source={drawn.source} width={drawn.width} height={drawn.height} alt={line} />
            <Box flexWrap="wrap" gap={1}>
              {updateButton}
              {pane}
            </Box>
          </Box>
          {node && <Svg source={node.source} width={node.width} height={node.height} alt={words.steps.agentsAt(atWork.length)} />}
          {node && (
            <Box flexWrap="wrap" gap={1} marginTop={1}>
              {atWork.map(a => {
                const label = [
                  <Text key="mark" color={THEMES[picked].accent}>{'⑂ '}</Text>,
                  <Text key="type" bold>{cut(a.type, 24)}</Text>,
                  <Text key="what" dimColor>{` · ${cut(a.description, 32)}`}</Text>,
                ]
                return isPressable ? (
                  <Button key={`agent-${a.id}`} onPress={() => openAgent(a.id)}>
                    {label}
                  </Button>
                ) : (
                  <Box key={`agent-${a.id}`} borderStyle="round" borderDimColor paddingX={1}>
                    {label}
                  </Box>
                )
              })}
            </Box>
          )}
        </Box>
      </Box>
    )
  })

  // The pane, a dark side panel as a workflow builder has: the mod's name and project, then sections with a small
  // caption over a rounded panel of rows. Rows that hold a choice put it on a line of its own, so nothing wraps.
  on('ui.render', { component: 'Pane', requestId: 'open-effort' }, async ($, e) => {
    const table = $.ui.resolve(e)
    const { Box, Button, Text } = table
    const words = wordsFor(await read($, language)).pane
    const s = await read($, switches)
    const p = await read($, project)
    const choice = await read($, languageChoice)
    const list = await read($, history)
    const lacking = await read($, missing)
    const used = await read($, flowState)
    const up = await read($, updates)
    const newer = newerOf(up)
    const holding = await read($, isHoldingEffort)
    // What the hold does on the session's model, and how much of this session's prompts the cache served.
    const own = await read($, sessionModel)
    const ownRule = await cacheRule($, own)
    const use = await read($, cache)
    const command = updateCommand(await $.env.get('CLAUDE_CODE_EXECPATH'))
    // Shown in the card and beside the button in Updates, so a failure is seen where the person pressed.
    const askedRows = (
      <Box flexDirection="column">
        <Text dimColor>{words.updateAsked}</Text>
        <Text>{MANUAL_COMMAND}</Text>
      </Box>
    )
    const failedRows = up.step === 'failed' ? (
      <Box flexDirection="column">
        <Text color="#ef4444">{words.updateFailed(up.reason ?? (up.detail ? `${words.cannotRun} (${up.detail})` : words.cannotRun))}</Text>
        <Text dimColor>{words.runThis}</Text>
        <Text>{command}</Text>
      </Box>
    ) : null
    const status =
      newer ? words.newerOut(newer)
      : up.latest && up.current ? words.upToDate(up.current)
      : words.notChecked
    const name = p?.name ?? '-'
    const pickedFlowModel = await read($, flowModel)
    const picked = await read($, themeChoice)
    useTheme(picked)
    const ACCENT = THEMES[picked].accent

    const section = (title: string, ...rows: RenderChildren[]) => (
      <Box flexDirection="column" marginTop={1}>
        <Box paddingX={1}>
          <Text dimColor bold>
            {title}
          </Text>
        </Box>
        <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1} gap={1}>
          {rows}
        </Box>
      </Box>
    )
    // Label left and control right; on a narrow pane the control drops below its label.
    const row = (label: string, control: RenderChildren) => (
      <Box justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
        <Text>{label}</Text>
        {control}
      </Box>
    )
    // A toggle: pressing it flips the value; its key says what pressing does.
    const toggle = (keyOn: string, keyOff: string, isOn: boolean, set: (value: boolean) => Promise<void>) => (
      <Button key={isOn ? keyOff : keyOn} variant={isOn ? 'primary' : 'secondary'} onPress={() => set(!isOn)}>
        {isOn ? `● ${words.on}` : `○ ${words.off}`}
      </Button>
    )
    const segmented = (options: readonly { key: string; label: string; isPicked: boolean; onPress: () => Promise<void> }[]) => (
      <Box flexWrap="wrap" gap={1}>
        {options.map(o => (
          <Button key={o.key} label={o.label} variant={o.isPicked ? 'primary' : 'secondary'} onPress={o.onPress} />
        ))}
      </Box>
    )
    const Svg = e.surface !== 'terminal' && 'Svg' in table ? table.Svg : null
    const chart =
      Svg && list.length > 0
        ? historySvg(list, Math.max(120, e.props.bodyColumns * 8 - 40), {
            ...words.chart,
            tooltip: entry => `${clockTime(entry.at)} · ${words.entryTitle(entry)} · ${words.entry(entry)}`,
          })
        : null

    return (
      <Box flexDirection="column">
        <Box justifyContent="space-between" alignItems="center" paddingX={1}>
          <Text bold>open-effort</Text>
          <Text color={(s.project ?? s.machine) ? ACCENT : undefined} dimColor={!(s.project ?? s.machine)}>
            {(s.project ?? s.machine) ? `● ${words.on}` : `○ ${words.off}`}
          </Text>
        </Box>
        {newer && up.current && (
          <Box flexDirection="column" gap={1} borderStyle="round" borderColor={ACCENT} paddingX={1} paddingY={e.surface === 'terminal' ? 0 : 1} marginTop={1}>
            <Text bold color={ACCENT}>
              {words.newVersion(newer, up.current)}
            </Text>
            {up.step === 'updated' ? (
              <Box flexDirection="column" gap={1}>
                <Text>{words.updated(newer)}</Text>
                <Box flexWrap="wrap" gap={1}>
                  <Button key="update-reload" label={words.reload} variant="primary" onPress={() => reloadPlugins($)} />
                </Box>
                <Text dimColor>{words.reloadNote}</Text>
              </Box>
            ) : up.step === 'asked' ? (
              askedRows
            ) : up.step === 'updating' ? (
              <Text dimColor>{words.updating}</Text>
            ) : (
              <Box flexWrap="wrap" gap={1}>
                <Button key="update-run" label={words.updateNow} variant="primary" onPress={() => runUpdate($)} />
              </Box>
            )}
            {failedRows}
            <Box flexWrap="wrap" columnGap={1}>
              <Text dimColor>{words.whatChanged}</Text>
              {'Link' in table ? <table.Link href={RELEASES_URL} label={words.releases} /> : <Text>{RELEASES_URL}</Text>}
            </Box>
          </Box>
        )}
        {section(
          words.switches,
          row(words.useHere(name), toggle('project-on', 'project-off', s.project ?? s.machine, value => setSwitches($, x => ({ ...x, project: value })))),
        )}
        {section(
          words.flow,
          // A file with a problem names no flow: the pane says what is wrong with it instead.
          used.problem !== null ? <Text color="#ef4444">{words.flowProblem(used.problem)}</Text> : <Text>{words.flowSource(used.flow.name, used.file)}</Text>,
          row(words.useHere(name), toggle('flow-project-on', 'flow-project-off', s.flowProject ?? s.flowMachine, value => setSwitches($, x => ({ ...x, flowProject: value })))),
          <Box flexDirection="column" gap={1}>
            <Text>{words.flowModel}</Text>
            {segmented(FLOW_MODELS.map(pick => ({ key: `flow-model-${pick}`, label: words.flowModels[pick], isPicked: pickedFlowModel === pick, onPress: () => setFlowModel($, pick) })))}
            <Text dimColor>{words.flowModelLimits[pickedFlowModel]}</Text>
          </Box>,
          ...(lacking.length > 0 && used.problem === null
            ? [
                <Box flexDirection="column">
                  <Text color="#ef4444">{words.missing(lacking)}</Text>
                  {used.flow.source === 'matt' && <Text dimColor>{words.install}</Text>}
                  {used.flow.source === 'matt' && INSTALL_COMMANDS.map(c => <Text key={c}>{c}</Text>)}
                </Box>,
              ]
            : []),
          <Text dimColor>{words.flowHint}</Text>,
        )}
        {section(
          words.language,
          segmented([
            { key: 'language-auto', label: words.auto, isPicked: choice === 'auto', onPress: () => setLanguage($, 'auto') },
            { key: 'language-th', label: 'ไทย', isPicked: choice === 'th', onPress: () => setLanguage($, 'th') },
            { key: 'language-en', label: 'English', isPicked: choice === 'en', onPress: () => setLanguage($, 'en') },
          ]),
        )}
        {section(
          words.theme,
          <Box flexWrap="wrap" gap={1}>
            {THEME_IDS.map(id => (
              <Button key={`theme-${id}`} variant={picked === id ? 'primary' : 'secondary'} onPress={() => setTheme($, id)}>
                <Text color={THEMES[id].accent}>{'● '}</Text>
                {words.themes[id]}
              </Button>
            ))}
          </Box>,
        )}
        {section(
          words.history(list.length),
          ...(list.length > 0 ? [<Text dimColor>{words.summary(list)}</Text>] : []),
          ...(chart && Svg ? [<Svg source={chart.source} width={chart.width} height={chart.height} alt={words.history(list.length)} isInteractive />] : []),
          ...(list.length === 0 ? [<Text dimColor>{words.noHistory}</Text>] : []),
          // The terminal draws no chart: its last few turns as lines instead.
          ...(!chart
            ? list
                .slice(-5)
                .reverse()
                .map(entry => <Text key={String(entry.at)} dimColor>{`${clockTime(entry.at)} · ${words.entryTitle(entry)} · ${words.entry(entry)}`}</Text>)
            : []),
        )}
        {section(
          words.updates,
          // Label on the left, its button on the right, in line with the switch below.
          row(
            words.installed(up.current ?? '-'),
            up.isChecking ? <Text dimColor>{words.checking}</Text> : <Button key="update-check" label={words.check} variant="secondary" onPress={() => checkForUpdate($, true)} />,
          ),
          newer
            ? row(
                status,
                up.step === 'asked' || up.step === 'updating' ? <Text dimColor>{words.updating}</Text>
                : up.step === 'updated' ? <Button key="update-reload-here" label={words.reload} variant="primary" onPress={() => reloadPlugins($)} />
                : <Button key="update-run-here" label={words.updateNow} variant="primary" onPress={() => runUpdate($)} />,
              )
            : <Text dimColor>{status}</Text>,
          ...(newer && failedRows ? [failedRows] : []),
          ...(newer && up.step === 'asked' ? [askedRows] : []),
          ...(up.isUnreached ? [<Text dimColor>{words.unreached}</Text>] : []),
          row(words.daily, toggle('updates-daily-on', 'updates-daily-off', up.isDaily, value => setDailyCheck($, value))),
          <Text dimColor>{words.dailyNote}</Text>,
        )}
        {section(
          words.advanced,
          <Text dimColor>{words.defaults}</Text>,
          row('open-effort', toggle('machine-on', 'machine-off', s.machine, value => setSwitches($, x => ({ ...x, machine: value })))),
          row(words.holdEffort, toggle('hold-effort-on', 'hold-effort-off', holding, async value => {
            await update($, isHoldingEffort, () => value)
            await $.store.set(STORE_HOLD_EFFORT, value)
          })),
          <Text dimColor>{words.holdEffortNote}</Text>,
          ...(own && supportedEfforts(own).length > 0 ? [<Text dimColor>{words.holdEffortOn(modelName(own), isEffortBound(own, ownRule), ownRule)}</Text>] : []),
          ...(use.requests > 0 ? [<Text dimColor>{words.cacheUse(use)}</Text>] : []),
          row(words.flow, toggle('flow-machine-on', 'flow-machine-off', s.flowMachine, value => setSwitches($, x => ({ ...x, flowMachine: value })))),
        )}
      </Box>
    )
  })
}
