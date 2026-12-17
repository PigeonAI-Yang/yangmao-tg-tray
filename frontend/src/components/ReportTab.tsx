import { useEffect, useState } from 'react'
import { marked } from 'marked'
import { rpc } from '../rpc'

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

  const html = markdown ? marked.parse(markdown, { async: false }) as string : ''

  return (
    <div className="flex h-full min-h-0 gap-4">
      {/* list */}
      <div className="w-56 shrink-0 space-y-1 overflow-y-auto">
        {reports.length === 0 && (
          <div className="text-sm text-zinc-600">还没有日报 — 等定时生成或点顶栏「日报」</div>
        )}
        {reports.map((r) => (
          <button
            key={r.name}
            onClick={() => setSelected(r.name)}
            className={`block w-full rounded-lg px-3 py-2 text-left text-sm transition-colors ${
              selected === r.name ? 'bg-accent/20 text-accent-bright' : 'text-zinc-400 hover:bg-ink-800'
            }`}
          >
            <div className="truncate font-mono text-xs">{r.name}</div>
            <div className="mt-0.5 text-[10px] text-zinc-600">{fmtTime(r.mtime)}</div>
          </button>
        ))}
      </div>

      {/* rendered markdown */}
      <div className="min-w-0 flex-1 overflow-y-auto rounded-xl border border-ink-700/50 bg-ink-900 p-5">
        {loading ? (
          <div className="text-sm text-zinc-500">加载中…</div>
        ) : html ? (
          <article
            className="prose prose-invert prose-sm max-w-none
              prose-headings:text-zinc-100 prose-p:text-zinc-300 prose-li:text-zinc-300
              prose-strong:text-zinc-100 prose-code:text-accent-bright prose-pre:bg-ink-850"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <div className="text-sm text-zinc-600">选择左侧一篇日报查看</div>
        )}
      </div>
    </div>
  )
}
