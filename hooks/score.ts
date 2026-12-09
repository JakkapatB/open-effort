import type { ModelCompleteResult } from 'claude-code'

import type { Clarity, ModelTier, Score, Size } from '../types'

/** How long a prompt waits for Haiku to score it; past this it goes at the session's effort. */
export const SCORE_TIMEOUT_MS = 15000

/** How long a prompt waits once a score ran out of time, until Haiku answers again. */
export const SCORE_RETRY_TIMEOUT_MS = 5000

/** Haiku's instructions: one line of readings, in the words parseScore reads. */
export const SCORE_SYSTEM = [
  'You score one request sent to a coding agent, typed by a person or passed on by another Claude session. Reply with exactly one line and nothing else:',
  'clarity=<clear|goal|unclear> hard=<yes|no> risky=<yes|no> size=<none|small|borderline|large> model=<haiku|sonnet|opus|fable> sure=<0-100>',
  'clarity: clear = the work could be described in one sentence and the way to do it is known (a rename, a known pattern applied across files, a one-line fix, a direct question); goal = the goal is clear but the way needs some thought (well-scoped daily work); unclear = the plan is not known yet and needs exploring, investigating or deciding first.',
  'hard: yes only for unusually hard work: concurrency, data migrations, security-sensitive logic, elusive bugs, deep multi-step reasoning.',
  'risky: yes when a mistake would touch authentication, money, personal data, data loss or security.',
  'size: how much implementation it asks for: none = no code change (a question, an explanation, a review, exploring); small = a contained change in one or two places; large = a feature or a change across several files that needs new tests; borderline = between small and large.',
  'model: the least capable Claude model that does this work well: haiku = a direct question or a small, clear edit; sonnet = everyday, well-scoped coding; opus = complex work across many files, hard debugging, design decisions; fable = the hardest, long-horizon work needing the deepest reasoning, where opus would struggle.',
  'sure: how sure you are of these readings, 0 to 100. Be honest: a short, vague or ambiguous request is not above 60.',
  'When the message comes after what Claude said last, add continue=<yes|no> to the line. yes only when the message is a reply to what Claude said: it answers Claude\'s question, picks one of the options Claude offered, approves or rejects what Claude proposed, or corrects or narrows the work Claude is doing (for example "skip the old models", "use the second option", "no, keep the name"). no when it asks for anything Claude did not offer or ask about, even in the same project: writing a new file or document, translating, explaining something else, a new feature or fix (for example "write a README", "translate this", "now add a login page"). When unsure, no.',
  'Score the readings for the work the message asks for either way.',
  'The request may be in Thai or any other language.',
].join('\n')

const CLARITIES: readonly Clarity[] = ['clear', 'goal', 'unclear']
const SIZES: readonly Size[] = ['none', 'small', 'borderline', 'large']
/** The model families, least capable first. */
export const MODEL_TIERS: readonly ModelTier[] = ['haiku', 'sonnet', 'opus', 'fable']

function field(reply: string, name: string): string | undefined {
  return new RegExp(`\\b${name}\\s*[=:]\\s*([a-z]+)`, 'i').exec(reply)?.[1]?.toLowerCase()
}

/**
 * The score in Haiku's reply; null when it names no clarity. A reading left out is no, or no implementation; a
 * confidence left out is unknown.
 */
export function parseScore(reply: string): Score | null {
  const clarity = field(reply, 'clarity')
  if (!CLARITIES.includes(clarity as Clarity)) return null
  const size = field(reply, 'size')
  const model = field(reply, 'model')
  const sure = /\bsure\s*[=:]\s*(\d{1,3})/i.exec(reply)?.[1]
  return {
    clarity: clarity as Clarity,
    isHard: field(reply, 'hard') === 'yes',
    isRisky: field(reply, 'risky') === 'yes',
    size: SIZES.includes(size as Size) ? (size as Size) : 'none',
    ...(sure !== undefined ? { confidence: Math.min(100, Number(sure)) } : {}),
    ...(MODEL_TIERS.includes(model as ModelTier) ? { model: model as ModelTier } : {}),
    ...(field(reply, 'continue') === 'yes' ? { continues: true } : {}),
  }
}

/** Below this, Haiku is unsure of its readings: work does not start at low, and large work is asked about. */
export const UNSURE_BELOW = 60

export function isUnsure(score: Score): boolean {
  return score.confidence !== undefined && score.confidence < UNSURE_BELOW
}

/** A score, or why there is none: the call's reason, or `unparsed` with Haiku's reply when it named no clarity. */
export type Scored = { score: Score | null; outcome: string }

/** How much of what Claude said last goes with a message to Haiku, from its end. */
const SAID_CHARS = 800

/**
 * What Haiku is given to read: the request, after the end of what Claude said last when there is that. One another
 * Claude session sent says so.
 */
export function scorePrompt(text: string, said: string | undefined, isSent: boolean): string {
  const label = isSent ? 'Another Claude session sent:' : said ? 'The person now typed:' : null
  const request = label ? `${label}\n${text.trim()}` : text.trim()
  return said ? `Claude said last:\n${said.slice(-SAID_CHARS)}\n\n${request}` : request
}

// The line the app may put before a sent message ("Another Claude session sent a message:"): no tag, no bracket.
const SENT_INTRO = /^\s*(?:[^\n<[]*:[ \t]*\n)?\s*/
// One message another session sent, at the start of what is left of the row, and the space after it.
const SENT_BLOCK = /^<cross-session-message\b[^>]*>([\s\S]*?)<\/cross-session-message>\s*/

/**
 * The words of the messages another Claude session sent in a row, each without its wrapper, several joined by a blank
 * line, and without the notices after them; null when the row does not open with one. A sub-agent's hand-back or a
 * teammate's message opens otherwise, even when it quotes a sent message.
 */
export function sentText(row: string): string | null {
  let rest = row.replace(SENT_INTRO, '')
  const bodies: string[] = []
  for (let m = SENT_BLOCK.exec(rest); m; m = SENT_BLOCK.exec(rest)) {
    bodies.push((m[1] ?? '').trim())
    rest = rest.slice(m[0].length)
  }
  return bodies.length > 0 ? bodies.filter(Boolean).join('\n\n') : null
}

/** A score from Haiku's answer, or why there is none: the call's reason, or its reply when it named no clarity. */
export function scoredFrom(res: ModelCompleteResult): Scored {
  if (!res.isAnswered) return { score: null, outcome: res.reason === 'api-error' ? `api-error ${res.status ?? ''}`.trim() : res.reason }
  const score = parseScore(res.text)
  return { score, outcome: score ? 'scored' : `unparsed: ${res.text.slice(0, 120)}` }
}

// A short reply that only says go on, in English or Thai, with polite endings.
const GO_ON = /^(?:ok(?:ay)?|yes|yep|y|go|go on|continue|next|sure|do it|ต่อ|ทำต่อ|ต่อเลย|ทำเลย|ได้เลย|ได้|โอเค|ตกลง|เอาเลย|จัดไป|ลุย|ใช่)(?:\s*(?:ครับ|ค่ะ|คะ|คับ|นะ|เลย|สิ|ซิ|จ้า|จ้ะ|จ๊ะ|หน่อย))*[\s!.,]*$/i

/** A message of 20 characters or less that adds no new request ("ok", "ทำต่อ", "ได้เลยครับ"). */
export function isGoOn(text: string): boolean {
  // SARA AM typed or normalised as NIKHAHIT + SARA AA reads as the one letter (ทำ).
  const t = text.trim().replace(/\u0E4D\u0E32/g, '\u0E33')
  return t.length > 0 && t.length <= 20 && GO_ON.test(t)
}
