// What kind of teammate an agent is, which decides its hat.
//
// 1. Its type: the built-in Explore, Plan and claude-code-guide, or a custom
//    agent's name ("code-reviewer", "security-auditor") scored like a brief.
// 2. A role line its brief opens with ("You are a senior iOS engineer…",
//    "Act as a security auditor", "Role: QA") is the main scope: it decides
//    when it names a known kind, and becomes the card's title.
// 3. Otherwise keywords in its short description and the brief's first three
//    sentences. Words for the kind of work weigh 2, words for where it
//    happens (iOS, API) 1, and generic build words 1, so "fix the crash in
//    the iOS app" is a Debugger's job. A tie goes to the kind named first.
// 4. Nothing matched: General, no hat.

export const KINDS = [
  'General', 'Explorer', 'Planner', 'Code reviewer', 'QA', 'Debugger', 'Developer', 'Prototyper',
  'DevOps', 'UX designer', 'Mobile', 'Backend', 'Security', 'Data', 'Writer', 'Guide',
] as const
export type Kind = (typeof KINDS)[number]

const RULES: [Kind, number, RegExp][] = [
  ['Debugger', 2, /\b(debug\w*|bugs?|crash\w*|broken|failing|fails|flaky|exceptions?|stack ?traces?|regressions?|root cause|diagnos\w+|not working|doesn'?t work|stopped working|errors?)\b/gi],
  ['Code reviewer', 2, /\b(review\w*|pull request|PR #?\d*|diff|second pair of eyes|look over the changes)\b/gi],
  ['QA', 2, /\b(tests?|testing|tester|unit tests?|e2e|end-to-end|coverage|qa|test plan|regression suite|verify|reproduce)\b/gi],
  ['Security', 2, /\b(security|secure|vulnerab\w+|secrets?|credentials?|injection|xss|csrf|cve|owasp|pentest\w*|leak\w*|auditor)\b/gi],
  ['Explorer', 2, /\b(find|locate|where (is|are|do|does)|which files?|search(ing)? (for|through|the code\w*)|look for|map out|explore\w*|research\w*|list (all|every)|how does .{1,40}? work|get familiar|understand)\b/gi],
  ['Planner', 2, /\b(plan|planner|planning|architect\w*|approach|strategy|break (it|this) down|roadmap|spec|trade-?offs?|options for|propose|design doc|migration plan)\b/gi],
  ['Developer', 1, /\b(implement\w*|add (a|an|the|support)|build|create|refactor\w*|rewrite|migrate|feature|wire up|hook up|port|rename|clean up|write (a|the) (function|class|module|component|script))\b/gi],
  ['Prototyper', 2, /\b(prototyp\w*|spike|poc|proof of concept|experiment\w*|try out|quick hack|throwaway|see if .{1,40}? (works|is possible))\b/gi],
  ['DevOps', 2, /\b(devops|sre|deploy\w*|ci|cd|pipelines?|github actions|workflows? file|docker\w*|kubernetes|k8s|helm|terraform|infra\w*|release|staging|production|build server)\b/gi],
  ['UX designer', 2, /\b(ux|ui|designer|mockups?|wireframes?|layout|accessibility|a11y|figma|onboarding flow|user flow|visual design|screen design)\b/gi],
  ['Data', 2, /\b(data(set)?|sql|quer(y|ies)|analytics|metrics|pandas|notebook|dashboard|analy[sz]\w*|analyst|report on)\b/gi],
  ['Writer', 2, /\b(docs|documentation|readme|changelog|release notes|write[- ]up|blog post|copy|copywriter|writer|tutorial|guide|summari[sz]e)\b/gi],
  ['Mobile', 1, /\b(ios|android|iphone|ipad|swiftui|swift|uikit|kotlin|jetpack compose|react native|flutter|mobile|app store|xcode|testflight)\b/gi],
  ['Backend', 1, /\b(backend|back-end|server|api|endpoints?|rest|graphql|database|postgres|mysql|redis|queue|microservices?)\b/gi],
  // "Product owner" and "Lead" were roles of their own; they read as a plan's owner now.
  ['Planner', 1, /\b(product owner|product manager|pm|tech lead)\b/gi],
]

// Job titles that say nothing of the work: in a role line they decide only when the rest of the brief names nothing either.
const GENERIC = /\b(developer|engineer|programmer|coder|dev)\b/i

const BY_TYPE: Record<string, Kind> = { Explore: 'Explorer', Plan: 'Planner', 'claude-code-guide': 'Guide' }

/** The kind with the most weight in `text`, a tie going to the one named first; undefined when none. */
export function score(text: string): Kind | undefined {
  const all: { kind: Kind; weight: number; at: number; end: number; len: number }[] = []
  for (const [kind, weight, re] of RULES) {
    for (const m of text.matchAll(re)) all.push({ kind, weight, at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, len: m[0].length })
  }
  // Where phrases overlap the longest one counts: "release notes" is not a release.
  const kept = all.filter(a => !all.some(b => b !== a && b.at <= a.at && b.end >= a.end && b.len > a.len))
  const tally = new Map<Kind, { score: number; first: number }>()
  for (const k of kept) {
    const t = tally.get(k.kind) ?? { score: 0, first: Infinity }
    tally.set(k.kind, { score: t.score + k.weight, first: Math.min(t.first, k.at) })
  }
  return [...tally.entries()].sort((a, b) => b[1].score - a[1].score || a[1].first - b[1].first)[0]?.[0]
}

const firstSentences = (text: string, n = 3) =>
  text.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean).slice(0, n).join(' ')

/**
 * The role a brief opens with, as written: "You are the **mobile developer** on…",
 * "You're a senior iOS engineer.", "Act as a security auditor", "As a QA engineer, …",
 * "Role: Data analyst". Undefined when its first line has none.
 */
export function roleLine(prompt: string): string | undefined {
  const first = prompt.replace(/\*\*/g, '').trim().split(/\n/)[0] ?? ''
  const m =
    /^(?:(?:you are|you're|act as|acting as)\s+(?:the |a |an |our |my )?|as (?:the |a |an |our |my ))(.{2,80}?)\s*(?=[.,;:!?(—–…]| (?:on|in|for|of|at|who|with|working|responsible|tasked|helping)\b|$)/i.exec(first) ??
    /^(?:your )?role\s*[:—-]\s*(.{2,80}?)\s*(?=[.,;(…]|$)/i.exec(first)
  const role = m?.[1]?.trim()
  // "You are going to…", "You are now…": a sentence, not a role.
  if (!role || /^(helpful|an? (ai|assistant)|assistant|claude|going|about|now|here|to|tasked|asked|working|helping|responsible|in|on|being|not|free|allowed|able)\b/i.test(role)) return undefined
  return role
}

/** "mobile developer and backend engineer" → "Mobile developer & backend engineer". */
const asTitle = (role: string) => {
  const r = role.replace(/\s+and\s+/i, ' & ')
  return r.charAt(0).toUpperCase() + r.slice(1)
}

export type Guess = {
  kind: Kind
  /** The card's title: the brief's own role when it has one, else the kind. */
  title: string
  /** What a model would classify: the role line, else the description and first sentences. */
  scope: string
}

export function guessRole(a: { type?: string; description?: string; prompt?: string }): Guess {
  const type = a.type ?? 'general-purpose'
  const description = a.description ?? ''
  const prompt = a.prompt ?? ''
  const named = roleLine(prompt)
  const rest = `${description}. ${firstSentences(prompt)}`.replace(/^\.\s*/, '').trim()
  const scope = named ?? rest
  const title = named ? asTitle(named) : undefined
  const byType = BY_TYPE[type] ?? (type !== 'general-purpose' ? score(type.replace(/[-_]/g, ' ')) : undefined)
  // A role line that names no known kind leaves it to the rest of the brief.
  const kind = byType ?? (named ? score(named) : undefined) ?? score(rest) ?? (named && GENERIC.test(named) ? 'Developer' : undefined) ?? 'General'
  return { kind, title: title ?? kind, scope }
}
