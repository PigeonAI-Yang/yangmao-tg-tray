import type { CSSProperties, ReactNode } from 'react'

export type TileColor = 'blue' | 'green' | 'orange' | 'purple' | 'pink' | 'teal' | 'indigo' | 'red' | 'gray' | 'yellow'

const TILE: Record<TileColor, string> = {
  blue: '#0A84FF',
  green: '#30D158',
  orange: '#FF9F0A',
  purple: '#BF5AF2',
  pink: '#FF375F',
  teal: '#64D2FF',
  indigo: '#7D7AFF',
  red: '#FF453A',
  gray: '#63636C',
  yellow: '#FFD60A',
}

/**
 * SF-Symbols-style tile: white filled glyph centered on a saturated
 * rounded-square (continuous corner approximated at 26% radius).
 */
export default function SFTile({
  color,
  size = 28,
  children,
}: {
  color: TileColor
  size?: number
  children: ReactNode
}) {
  const style: CSSProperties = {
    width: size,
    height: size,
    borderRadius: Math.max(5, size * 0.26),
    background: TILE[color],
    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.22), inset 0 -1px 0 rgba(0,0,0,0.12)',
  }
  return (
    <div style={style} className="flex shrink-0 items-center justify-center">
      <svg
        width={size * 0.62}
        height={size * 0.62}
        viewBox="0 0 20 20"
        fill="#fff"
        aria-hidden="true"
      >
        {children}
      </svg>
    </div>
  )
}
