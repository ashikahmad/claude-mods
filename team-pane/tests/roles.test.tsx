import { expect, test } from 'claude-code/testing'

import { guessRole, roleLine } from '../hooks/roles'

// Briefs the way people usually write them, and the kind each should get.
const BRIEFS: [string, { type?: string; description: string; prompt: string }][] = [
  ['Debugger', { description: 'Fix login crash', prompt: 'The app crashes right after login on iOS 18. Here is the stack trace from TestFlight. Find the root cause and fix it.' }],
  ['Debugger', { description: 'Investigate flaky checkout', prompt: 'Checkout fails about 1 in 10 times with a 500 from the payments endpoint. Figure out why before changing anything.' }],
  ['Debugger', { description: 'Why is search slow', prompt: "Search stopped working properly since yesterday's deploy: results come back empty for some users. Diagnose it." }],
  ['Code reviewer', { description: 'Review PR 412', prompt: 'Review the changes in PR #412 for correctness. Report findings, do not edit files.' }],
  ['Code reviewer', { type: 'code-reviewer', description: 'Review step 3', prompt: 'Look over the diff since main and list problems by severity.' }],
  ['QA', { description: 'Write tests for parser', prompt: 'Write unit tests for the date parser. Cover leap years and invalid input. Aim for full branch coverage.' }],
  ['QA', { description: 'Test the signup flow', prompt: 'Go through the signup flow end-to-end on the simulator and verify each step works, including the error states.' }],
  ['Security', { description: 'Security audit of auth', prompt: 'Audit the auth module for security issues: token storage, injection, secrets in the repo.' }],
  ['Explorer', { type: 'Explore', description: 'Find payment code', prompt: 'Find everywhere we call the Stripe API.' }],
  ['Explorer', { description: 'Where is caching done', prompt: 'Where do we cache API responses? I need a map of every cache layer and which files own them.' }],
  ['Planner', { type: 'Plan', description: 'Plan dark mode', prompt: 'Plan how to add dark mode.' }],
  ['Planner', { description: 'Migration plan to Postgres', prompt: 'We want to move from MySQL to Postgres. Propose an approach with trade-offs and a step-by-step migration plan.' }],
  ['Developer', { description: 'Add CSV export', prompt: 'Add a CSV export button to the reports page.' }],
  ['Developer', { description: 'Implement rate limiting', prompt: 'Implement rate limiting on the public API: 100 requests per minute per key.' }],
  ['Prototyper', { description: 'Spike: on-device OCR', prompt: 'Quick spike: see if Vision can read the dosage from a photo. Throwaway code is fine.' }],
  ['Prototyper', { description: 'Try WebSockets', prompt: "Build a proof of concept that replaces polling with WebSockets. Don't worry about tests." }],
  ['DevOps', { description: 'Fix CI pipeline', prompt: 'Set up a GitHub Actions workflow that runs the tests and deploys to staging on every merge.' }],
  ['UX designer', { description: 'Redesign onboarding', prompt: 'Redesign the onboarding flow and check accessibility. Give me two mockups.' }],
  ['Data', { description: 'Weekly active users query', prompt: 'Write a SQL query for weekly active users over the last 6 months.' }],
  ['Writer', { description: 'Release notes 2.3', prompt: 'Write release notes for 2.3 from the merged PRs since the last tag.' }],
  ['Guide', { type: 'claude-code-guide', description: 'Hooks question', prompt: 'How do I make a hook that runs after every edit?' }],
  ['Mobile', { description: 'iOS widget', prompt: 'Make a home screen widget for iOS that shows the next dose.' }],
  ['Backend', { description: 'Orders endpoint', prompt: 'The orders endpoint should also return the shipping status from the database.' }],
  ['General', { description: 'Help with task', prompt: 'Take care of the TODOs I left in the notes file.' }],
]

for (const [kind, brief] of BRIEFS) {
  test(`"${brief.description}" is a ${kind}`, () => {
    expect(guessRole(brief).kind).toBe(kind)
  })
}

test('a role line opening the brief decides, and is the title', () => {
  expect(guessRole({ description: 'Sync engine', prompt: 'You are the **mobile developer and backend engineer** on this team. Task — finish the conflict handling.' }))
    .toMatchObject({ kind: 'Mobile', title: 'Mobile developer & backend engineer' })
  expect(guessRole({ description: 'Audit', prompt: 'Act as a security auditor. Look at the login code.' })).toMatchObject({ kind: 'Security', title: 'Security auditor' })
  expect(guessRole({ description: 'Tests', prompt: 'You are **QA** …' })).toMatchObject({ kind: 'QA', title: 'QA' })
  expect(guessRole({ description: 'x', prompt: "You're a senior iOS engineer with ten years of SwiftUI." })).toMatchObject({ kind: 'Mobile', title: 'Senior iOS engineer' })
})

test('a role line naming no known kind leaves it to the rest of the brief', () => {
  expect(guessRole({ description: 'Fix login crash', prompt: 'You are Nova. The app crashes on login; find the root cause.' }))
    .toMatchObject({ kind: 'Debugger', title: 'Nova' })
  expect(roleLine('You are a helpful assistant. Fix it.')).toBeUndefined()
  expect(roleLine('Fix the crash.')).toBeUndefined()
  expect(roleLine('Role: Data analyst. Pull the numbers.')).toBe('Data analyst')
})

test('a bare "As …" or "You are going to …" is a sentence, not a role; a job title alone defers to the brief', () => {
  expect(roleLine('As requested, review the diff.')).toBeUndefined()
  expect(roleLine('You are going to review the diff.')).toBeUndefined()
  expect(roleLine('As a QA engineer, check the signup flow.')).toBe('QA engineer')
  expect(guessRole({ description: 'Login crash', prompt: 'You are a senior engineer. Fix the crash in login.' }).kind).toBe('Debugger')
  expect(guessRole({ description: 'x', prompt: 'You are a senior engineer. Take the next ticket.' }).kind).toBe('Developer')
})
