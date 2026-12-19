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
  const [exporting, setExporting] = useState(false)
  const [exportInfo, setExportInfo] = useState<{ path: string; copied: boolean } | null>(null)

  async function exportForAi() {
    setExporting(true)
    setExportInfo(null)
    try {
      const r = await rpc<{ path: string; markdown: string; chars: number }>('export_digest_input', {
        hours: 24,
      })
      let copied = false
      try {
        await navigator.clipboard.writeText(r.markdown)
        copied = true
      } catch {
        // clipboard API unavailable in some webview contexts — path is shown anyway
      }
      setExportInfo({ path: r.path, copied })
    } catch (e) {
      setExportInfo({ path: `导出失败：${(e as Error).message}`, copied: false })
    }
    setExporting(false)
  }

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
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-center gap-3">
          <button className="btn text-xs" onClick={exportForAi} disabled={exporting}>
            {exporting ? '导出中…' : '导出给 AI 分析'}
          </button>
          {exportInfo && (
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500" title={exportInfo.path}>
              {exportInfo.path}
              {exportInfo.copied && <span className="ml-2 text-ok">✓ 全文已复制到剪贴板</span>}
            </span>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-ink-700/50 bg-ink-900 p-5">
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
    </div>
  )
}
