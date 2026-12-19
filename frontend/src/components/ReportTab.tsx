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

      {/* export row + rendered markdown */}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-center gap-3">
          <button className="btn focus-mac px-3 py-1 text-[12px]" onClick={exportForAi} disabled={exporting}>
            {exporting ? '导出中…' : '导出给 AI 分析'}
          </button>
          {exportInfo && (
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-label-tertiary" title={exportInfo.path}>
              {exportInfo.path}
              {exportInfo.copied && <span className="ml-2 text-mac-green">✓ 全文已复制到剪贴板</span>}
            </span>
          )}
        </div>
        <div className="card min-h-0 flex-1 overflow-y-auto p-6" style={{ background: 'rgba(255,255,255,0.04)' }}>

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
    </div>
  )
}
