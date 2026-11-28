// Little pixel teammates, 6 cells by 3 rows: a hat for the role, a face with
// eyes, a body. The body colour is seeded by the agent's id; while it works the
// eyes look around and it blinks, idle it sleeps.

export type Span = { t: string; fg?: string; bg?: string }

const INK = '#2B2B2B'
// The lead's own body colour, kept out of the teammates' pastel range.
export const LEAD_BODY = '#FFD166'
// The n-th teammate's body: hues spread by the golden angle, so neighbours
// never share a colour, kept light (pastel) so the eyes stay readable.
export function bodyColor(n: number): string {
  const h = (n * 137.508 + 20) % 360, s = 0.62, l = 0.76
  const f = (k: number) => {
    const a = (k + h / 30) % 12
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(a - 3, 9 - a, 1))
    return Math.round(c * 255).toString(16).padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

// Each hat is 5 cells; the 6th holds the sleeping z.
const HATS: { match: RegExp; hat: Span[]; eye?: string }[] = [
  { match: /^lead$/i, hat: [{ t: ' ' }, { t: '▙▟▙▟', fg: '#E0A800' }] },
  { match: /product owner/i, hat: [{ t: ' ' }, { t: '▗▲▲▖', fg: '#E0B400' }] },
  { match: /ux|designer/i, hat: [{ t: ' ' }, { t: '▄▄▄▖', fg: '#D6336C' }] },
  { match: /mobile/i, hat: [{ t: '  ' }, { t: '●', fg: '#2F8CFF' }, { t: '╻ ', fg: '#777' }] },
  { match: /backend/i, hat: [{ t: ' ' }, { t: '▗▄▄▖', fg: '#F2B705' }] },
  { match: /\bqa\b|tester/i, hat: [{ t: '   ' }, { t: '◯╲', fg: '#27AE60' }] },
  { match: /review/i, hat: [{ t: ' ' }, { t: '▗▀▀▖', fg: '#8E44AD' }], eye: '◘' },
  { match: /research|explore|architect/i, hat: [{ t: ' ' }, { t: '▀█▀▀', fg: '#34495E' }] },
]

// How a teammate looks: at work (eyes look around, waves), still (eyes open),
// asleep (closed eyes and a z), failed (⌃ ⌃) or stopped (× ×).
export type Mood = 'working' | 'still' | 'asleep' | 'failed' | 'killed'

export function mascot(role: string, body: string, frame: number, mood: Mood): Span[][] {
  const style = HATS.find(h => h.match.test(role))
  const hat = style?.hat ?? [{ t: '     ' }]
  const working = mood === 'working'
  const look = working ? frame % 5 : -1
  const eye = mood === 'asleep' ? '‿' : mood === 'failed' ? '⌃' : mood === 'killed' ? '×' : look === 4 ? '−' : (style?.eye ?? '●')
  const e: Span = { t: eye, fg: INK, bg: body }
  const gap = (n: number): Span => ({ t: ' '.repeat(n), bg: body })
  // Four cells inside the face: look left "●● ·", ahead "●  ●", right " ●●".
  const face = look === 0 ? [e, gap(1), e, gap(1)] : look === 2 ? [gap(1), e, gap(1), e] : [e, gap(2), e]
  const wave = working && frame % 2 === 1
  const z: Span = { t: mood !== 'asleep' ? ' ' : frame % 2 === 0 ? 'z' : 'ᶻ', fg: '#999' }

  return [
    [...hat, z],
    [{ t: '▐', fg: body }, ...face, { t: '▌', fg: body }],
    [{ t: wave ? '▝' : '▗', fg: body }, { t: '▀▀▀▀', fg: body }, { t: wave ? '▘' : '▖', fg: body }],
  ]
}
