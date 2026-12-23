import { useId } from 'react'

export type VoMood = 'idle' | 'listening' | 'thinking' | 'happy' | 'worried'

/** Voca's microphone mascot, sitting in its V-shaped stand. */
export function Vo({ mood, size = 32 }: { mood: VoMood; size?: number }): React.JSX.Element {
  const gold = `vo-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const line = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  return (
    <svg className={`vo vo-${mood}`} viewBox="10 4 80 112" height={size} aria-hidden="true">
      <defs><linearGradient id={gold} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffe0a0" /><stop offset=".5" stopColor="#e8bc68" /><stop offset="1" stopColor="#c08a36" /></linearGradient></defs>
      <g className="vo-all">
        <path d="M19 50L50 99L81 50" {...line} stroke={`url(#${gold})`} strokeWidth="8.5" />
        <path d="M50 99V109M35 111H65" {...line} stroke="#c9943f" strokeWidth="7" />
        <g className="vo-body">
          <rect x="28" y="8" width="44" height="68" rx="22" fill={`url(#${gold})`} />
          <path d="M41 17.5H59M38 24.5H62M38 66.5H62" {...line} stroke="#a87527" strokeWidth="2.6" />
          <rect x="32" y="31" width="36" height="28" rx="13" fill="#151416" />
          <g className="vo-face" fill="#fff3d6">
            {mood === 'happy'
              ? <path d="M38 47q4.5-7 9 0M53 47q4.5-7 9 0" {...line} stroke="#fff3d6" strokeWidth="3.4" />
              : mood === 'worried'
                ? <><path d="M38 42.5l7-3.5M62 42.5l-7-3.5" {...line} stroke="#fff3d6" strokeWidth="2.8" /><circle cx="43" cy="48" r="2.8" /><circle cx="57" cy="48" r="2.8" /></>
                : <g className="vo-eyes"><rect x="39.5" y="39" width="6.4" height="11" rx="3.2" /><rect x="54.1" y="39" width="6.4" height="11" rx="3.2" /></g>}
          </g>
        </g>
      </g>
    </svg>
  )
}
