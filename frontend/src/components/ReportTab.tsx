import { useEffect, useState } from 'react'
import { marked } from 'marked'
import { rpc } from '../rpc'
import SFTile from './ui/SFTile'
import { GlyphDoc } from './ui/glyphs'

interface ReportItem {
  name: string
  path: string
  mtime: number
}

marked.setOptions({ breaks: true, gfm: true })

function fmtTime(ts: number) {
  return new Date(ts * 1000).toLocaleString('zh-CN', { hour12: false })
}

export default function ReportTab({ focusName }: { focusName: string | null }) {
  const [reports, setReports] = useState<ReportItem[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [markdown, setMarkdown] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    rpc<{ reports: ReportItem[] }>('reports_list')
      .then((r) => {
        setReports(r.reports)
        // auto-select: explicit focus (topbar click) or newest
        const pick = focusName && r.reports.some((x) => x.name === focusName)
          ? focusName
          : r.reports[0]?.name ?? null
        setSelected(pick)
      })
      .catch(() => undefined)
  }, [focusName])

  useEffect(() => {
    if (!selected) return
    setLoading(true)
    rpc<{ markdown: string }>('report_read', { name: selected })
      .then((r) => setMarkdown(r.markdown ?? ''))
      .catch(() => setMarkdown(''))
      .finally(() => setLoading(false))
  }, [selected])

  const html = markdown ? (marked.parse(markdown, { async: false }) as string) : ''

  return (
    <div className="flex h-full min-h-0 gap-3.5">
      {/* list — grouped column with SF tiles */}
      <div className="w-52 shrink-0 space-y-0.5 overflow-y-auto pr-0.5">
        {reports.length === 0 && (
          <div className="px-1 py-2 text-[12px] leading-relaxed text-label-tertiary">
            还没有日报 — 等定时生成或点工具栏「日报」
          </div>
        )}
        {reports.map((r) => {
          const on = selected === r.name
          return (
            <button
              key={r.name}
              onClick={() => setSelected(r.name)}
              className={`focus-mac flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 ease-mac-out ${
                on ? 'bg-mac-selectblue' : 'hover:bg-white/[0.06]'
              }`}
            >
              <SFTile color={on ? 'gray' : 'indigo'} size={26}>
                <GlyphDoc />
              </SFTile>
              <div className="min-w-0 flex-1">
                <div className={`truncate font-mono text-[11px] ${on ? 'text-white' : 'text-label-primary'}`}>
                  {r.name}
                </div>
                <div className={`mt-0.5 text-[10px] ${on ? 'text-white/90' : 'text-label-tertiary'}`}>
                  {fmtTime(r.mtime)}
                </div>
              </div>
            </button>
          )
        })}
      </div>

      {/* rendered markdown — glass sheet */}
      <div className="card min-w-0 flex-1 overflow-y-auto p-6" style={{ background: 'rgba(255,255,255,0.04)' }}>
        {loading ? (
          <div className="text-[13px] text-label-secondary">加载中…</div>
        ) : html ? (
          <article className="md-body rise-in max-w-none" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <div className="flex h-full items-center justify-center">
            <div className="rise-in text-center">
              <svg width="48" height="48" viewBox="0 0 20 20" className="mx-auto text-[#55555f]" fill="currentColor" aria-hidden="true">
                <GlyphDoc />
              </svg>
              <div className="mt-3 text-[15px] font-semibold text-label-primary">选择一篇日报</div>
              <div className="mt-1 text-[13px] text-label-secondary">从左侧列表挑选</div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
