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

// Each hat is 5 cells, the 6th holding the sleeping z; QA's is 6, its z in the 7th. Keyed by kind (see roles.ts);
// General wears none. Every hat has colour enough to show on a dark background.
const HATS: Record<string, { hat: Span[]; eye?: string }> = {
  Lead: { hat: [{ t: ' ' }, { t: '▙▟▙▟', fg: '#E0A800' }] },
  Explorer: { hat: [{ t: ' ' }, { t: '▂▅▅▂', fg: '#BA7517' }] },
  Planner: { hat: [{ t: ' ' }, { t: '▀█▀▀', fg: '#7A93AD' }] },
  'Code reviewer': { hat: [{ t: ' ' }, { t: '▗▀▀▖', fg: '#9B59B6' }], eye: '◘' },
  // A magnifier between two raised arms: 6 cells, as wide as the face, its z one past.
  QA: { hat: [{ t: '╲', fg: '#5C8F5C' }, { t: ' ◔╼ ', fg: '#27AE60' }, { t: '╱', fg: '#5C8F5C' }] },
  Debugger: { hat: [{ t: ' ' }, { t: '▚  ▞', fg: '#5FA83A' }] },
  Developer: { hat: [{ t: '▄██▄▄', fg: '#2F8CFF' }] },
  Prototyper: { hat: [{ t: ' ' }, { t: '─╋─', fg: '#E24B4A' }, { t: ' ' }] },
  DevOps: { hat: [{ t: '▄▟█▙▄', fg: '#A0522D' }] },
  'UX designer': { hat: [{ t: ' ' }, { t: '▄▄▄▖', fg: '#D6336C' }] },
  Mobile: { hat: [{ t: '  ' }, { t: '●', fg: '#2F8CFF' }, { t: '╻ ', fg: '#999' }] },
  Backend: { hat: [{ t: ' ' }, { t: '▗▄▄▖', fg: '#F2B705' }] },
  Security: { hat: [{ t: ' ' }, { t: '▄██▄', fg: '#D9534F' }], eye: '▪' },
  Data: { hat: [{ t: ' ' }, { t: '▁▃▅▇', fg: '#1D9E75' }] },
  Writer: { hat: [{ t: ' ' }, { t: '━━━', fg: '#EF9F27' }, { t: '▸', fg: '#888' }] },
  Guide: { hat: [{ t: '▀▀█▀▀', fg: '#8E7CDD' }] },
}

// How a teammate looks: at work (eyes look around, waves), still (eyes open),
// asleep (closed eyes and a z), failed (⌃ ⌃) or stopped (× ×).
export type Mood = 'working' | 'still' | 'asleep' | 'failed' | 'killed'

export function mascot(kind: string, body: string, frame: number, mood: Mood): Span[][] {
  const style = HATS[kind]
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
