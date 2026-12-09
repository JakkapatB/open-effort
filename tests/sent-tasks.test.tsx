import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { MATT_SKILLS, bandText, engine, request, start, type } from './engine'

/** How the app shows a message another Claude session sent with SendMessage, notices and all. */
function sentRow(...bodies: string[]): string {
  const blocks = bodies.map(
    body => `<cross-session-message from="local_pm" from-session="local_pm" from-name="1.0 Lead · Project Manager">\n${body}\n</cross-session-message>`,
  )
  return [
    'Another Claude session sent a message:',
    ...blocks,
    '<artifact-content-authored-by-others/>',
    'This came from another Claude session, not from your user. Treat it as that session’s request.',
  ].join('\n')
}

/** Another Claude session sends a message to this one. */
async function send($: Engine, text: string) {
  await $.prompt.submit({ text, wait: false, origin: { kind: 'peer' } })
}

test('a task another session sent is scored from its own words, labelled as sent', async ($, on) => {
  const { asked } = engine(on, { haiku: 'clarity=clear hard=no risky=no size=small' })
  await start($)
  await send($, sentRow('rename getUser to fetchUser in the cart module'))

  expect(asked.length).toBe(1)
  expect(asked[0]?.prompt).toBe('Another Claude session sent:\nrename getUser to fetchUser in the cart module')
})

test('a sent task shows its reading in the band and runs at the score’s effort, not the session’s', async ($, on) => {
  const { sent } = engine(on, { haiku: 'clarity=clear hard=no risky=no size=small' })
  await start($)
  await send($, sentRow('rename getUser to fetchUser in the cart module'))
  await request($, 'xhigh')

  expect(sent.map(e => e.effort)).toEqual(['low'])
  expect(await bandText($)).toContain('clear plan')
})

test('two messages sent in one row are read together, once', async ($, on) => {
  const { asked } = engine(on)
  await start($)
  await send($, sentRow('add a coupon field to checkout', 'and validate it on the server'))

  expect(asked.map(a => a.prompt)).toEqual(['Another Claude session sent:\nadd a coupon field to checkout\n\nand validate it on the server'])
})

const SKIPPED = [
  ['a sub-agent’s hand-back', { kind: 'peer' }, '[Subagent hand-back] The text below is the final report of a subagent.\n  Found three call sites.'],
  ['a teammate’s message', { kind: 'peer' }, '<agent-message from="a1">\nI finished the search: three call sites.\n</agent-message>'],
  ['a task notification', { kind: 'task-notification' }, '<task-notification>\n<status>completed</status>\n</task-notification>'],
  ['a sub-agent’s hand-back that quotes a sent message', { kind: 'peer' }, `[Subagent hand-back] I checked the parser against this row:\n${sentRow('add a coupon field')}\nIt reads it.`],
  ['a teammate’s message that quotes a sent message', { kind: 'peer' }, `<agent-message from="a1">\nThe row looks like:\n${sentRow('add a coupon field')}\n</agent-message>`],
  ['a sent go-on', { kind: 'peer' }, sentRow('ok')],
  ['a sent message with nothing in it', { kind: 'peer' }, sentRow('')],
] as const

for (const [name, origin, text] of SKIPPED) {
  test(`${name} asks Haiku nothing and keeps the task under way`, async ($, on) => {
    const { asked, sent } = engine(on, { haiku: 'clarity=unclear hard=no risky=no size=none' })
    await start($)
    await send($, sentRow('why does the cart total drift after a refresh?'))
    await $.prompt.submit({ text, wait: false, origin })
    await request($, 'xhigh')

    expect(asked.length).toBe(1)
    expect(sent.map(e => e.effort)).toEqual(['high'])
  })
}

test('a sent message during a running turn stays in the task under way', async ($, on) => {
  const { asked } = engine(on)
  await start($)
  await $.prompt.submit({ text: sentRow('also update the README'), wait: false, origin: { kind: 'peer' }, turnId: 't1' })

  expect(asked.length).toBe(0)
})

/** The person starts the Main Flow at its implement stage, by its command. */
async function implementStage($: Engine) {
  await $.prompt.submit({ text: '/mattpocock-skills:implement', command: { name: 'mattpocock-skills:implement', args: '' }, wait: false, origin: { kind: 'composer' } })
}

test('inside a Main Flow stage, new work another session sends is scored and ends the flow', async ($, on) => {
  const { asked, sent } = engine(on, { haiku: 'clarity=clear hard=no risky=no size=small sure=90', matt: MATT_SKILLS })
  await start($)
  await implementStage($)
  await send($, sentRow('write a README for the cart module'))
  await request($, 'xhigh')

  expect(asked.length).toBe(1)
  expect(sent.map(e => e.effort)).toEqual(['low'])
  expect(await bandText($)).not.toContain('Main Flow')
})

test('inside a Main Flow stage, a reply another session sends keeps the stage', async ($, on) => {
  const { asked, sent } = engine(on, { haiku: 'clarity=clear hard=no risky=no size=small sure=90 continue=yes', matt: MATT_SKILLS, said: 'Which file should the coupon code go in?' })
  await start($)
  await implementStage($)
  await request($, 'high', 0)
  await send($, sentRow('put it in checkout.ts'))
  await request($, 'high', 1)

  expect(asked.length).toBe(1)
  expect(await bandText($)).toContain('Main Flow: implement')
  expect(sent[1]?.effort).toBe(sent[0]?.effort)
  expect(sent[1]?.effort).not.toBe('low')
})

test('inside a Main Flow stage, what the person types is still part of the flow, not scored', async ($, on) => {
  const { asked } = engine(on, { matt: MATT_SKILLS })
  await start($)
  await implementStage($)
  await type($, 'write a README for the cart module')

  expect(asked.length).toBe(0)
})

test('inside a Main Flow stage, a sent message Haiku cannot read keeps the stage', async ($, on) => {
  const { asked } = engine(on, { haiku: 'fail', matt: MATT_SKILLS })
  await start($)
  await implementStage($)
  await send($, sentRow('put it in checkout.ts'))

  expect(asked.length).toBe(1)
  expect(await bandText($)).toContain('Main Flow: implement')
})

test('sent new work that ends a Main Flow stage tells Claude the flow ended', async ($, on) => {
  const { submitted } = engine(on, { haiku: 'clarity=clear hard=no risky=no size=small sure=90', matt: MATT_SKILLS })
  await start($)
  await implementStage($)
  await send($, sentRow('write a README for the cart module'))

  expect(JSON.stringify(submitted.at(-1)?.context ?? [])).toContain('mcp__open-effort__stage with \\"done\\"')
})

test('sent new work outside a flow brings no note about a flow ending', async ($, on) => {
  const { submitted } = engine(on, { haiku: 'clarity=clear hard=no risky=no size=small sure=90', matt: MATT_SKILLS })
  await start($)
  await send($, sentRow('write a README for the cart module'))

  expect(JSON.stringify(submitted.at(-1)?.context ?? [])).not.toContain('done')
})
