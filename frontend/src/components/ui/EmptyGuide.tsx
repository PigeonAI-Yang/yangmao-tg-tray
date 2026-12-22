import { GlyphBubble } from './glyphs'

/**
 * macOS-style empty state: one glyph, one line of title, optional numbered
 * steps or a hint line. No meta-explanation, no slogans.
 */
export default function EmptyGuide({
  title,
  steps,
  hint,
}: {
  title: string
  steps?: string[]
  hint?: string
}) {
  return (
    <div className="px-6 text-center">
      <svg width="44" height="44" viewBox="0 0 20 20" className="mx-auto text-[#55555f]" fill="currentColor" aria-hidden="true">
        <GlyphBubble />
      </svg>
      <div className="mt-3 text-[14px] font-semibold text-label-primary">{title}</div>
      {steps && steps.length > 0 ? (
        <ol className="mx-auto mt-3 max-w-[300px] space-y-1.5 text-left">
          {steps.map((s, i) => (
            <li key={i} className="flex items-baseline gap-2.5 text-[12.5px] text-label-secondary">
              <span className="w-4 shrink-0 text-right font-mono text-[11px] tabular-nums text-label-tertiary">
                {i + 1}
              </span>
              {s}
            </li>
          ))}
        </ol>
      ) : hint ? (
        <div className="mt-1.5 text-[12.5px] text-label-secondary">{hint}</div>
      ) : null}
    </div>
  )
}
