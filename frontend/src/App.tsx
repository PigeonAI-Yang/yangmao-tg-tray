import { useCallback, useEffect, useRef, useState } from 'react'
import { onSidecarEvent, rpc } from './rpc'
import type { Account, AccountStat, FeedMessage, QrLoginState, SweepResult } from './types'
import Sidebar from './components/Sidebar'
import AccountDetail from './components/AccountDetail'
import FeedTab from './components/FeedTab'
import ReportTab from './components/ReportTab'
import QrLoginModal from './components/QrLoginModal'
import SettingsModal from './components/SettingsModal'
import TopBar from './components/TopBar'

export default function App() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [sweeping, setSweeping] = useState(false)
  const [intervalMin, setIntervalMin] = useState(15)
  const [qrOpen, setQrOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [qrState, setQrState] = useState<QrLoginState | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [tab, setTab] = useState<'feed' | 'detail' | 'report'>('feed')
  const [reportFocus, setReportFocus] = useState<string | null>(null)
  const [feed, setFeed] = useState<FeedMessage[]>([])
  const [feedRetention, setFeedRetention] = useState(200)
  const [accountStats, setAccountStats] = useState<AccountStat[]>([])
  // incremental watermark — after the initial full load only rows with
  // id > sinceId are ever pulled; live push events carry no row id and
  // merge through the dedupe key instead
  const sinceIdRef = useRef(0)
  const retentionRef = useRef(feedRetention)
  retentionRef.current = feedRetention

  const refreshAccounts = useCallback(async () => {
    const res = await rpc<{ accounts: Account[] }>('accounts_list')
    setAccounts(res.accounts)
    setSelected((cur) => cur ?? res.accounts[0]?.user_id ?? null)
  }, [])

  const feedKey = (m: FeedMessage) => `${m.account}-${m.chat_id}-${m.msg_id}`

  const mergeFeed = useCallback((incoming: FeedMessage[]) => {
    if (!incoming.length) return
    setFeed((prev) => {
      const seen = new Set(prev.map(feedKey))
      const fresh = incoming.filter((m) => !seen.has(feedKey(m)))
      if (!fresh.length) return prev
      return [...fresh, ...prev]
        .sort((a, b) => (b.ts || '').localeCompare(a.ts || ''))
        .slice(0, retentionRef.current)
    })
  }, [])

  // incremental pull — server returns oldest-first rows with id > watermark
  const pullIncremental = useCallback(async () => {
    try {
      const r = await rpc<{ messages: FeedMessage[]; max_id: number }>('messages_recent', {
        hours: 1,
        limit: 1000,
        since_id: sinceIdRef.current,
      })
      sinceIdRef.current = Math.max(sinceIdRef.current, r.max_id ?? 0)
      mergeFeed(r.messages)
    } catch {
      /* sidecar not up yet — next tick retries */
    }
  }, [mergeFeed])

  // seed the stream with recent history once, then hand over to incremental
  useEffect(() => {
    rpc<{ messages: FeedMessage[]; max_id?: number }>('messages_recent', {
      hours: 6,
      limit: 200,
    })
      .then((r) => {
        // backend returns newest-first; feed shows newest at top
        setFeed(r.messages.slice(0, 200))
        sinceIdRef.current = r.max_id ?? 0
      })
      .catch(() => undefined)
    rpc<{ feed_retention: number }>('config_get')
      .then((c) => setFeedRetention(c.feed_retention))
      .catch(() => undefined)
    const timer = setInterval(() => {
      pullIncremental()
      rpc<{ stats: AccountStat[] }>('account_stats')
        .then((r) => setAccountStats(r.stats))
        .catch(() => undefined)
    }, 15000)
    // first stats paint does not wait a full interval
    rpc<{ stats: AccountStat[] }>('account_stats')
      .then((r) => setAccountStats(r.stats))
      .catch(() => undefined)
    return () => clearInterval(timer)
  }, [pullIncremental])

  function pushFeed(m: FeedMessage) {
    mergeFeed([m])
  }

  useEffect(() => {
    refreshAccounts().catch(() => undefined)
    rpc<{ sweeping: boolean; interval_min: number }>('sweep_status')
      .then((s) => {
        setSweeping(s.sweeping)
        setIntervalMin(s.interval_min)
      })
      .catch(() => undefined)

    const unlisten = onSidecarEvent((ev) => {
      if (ev.event === 'qr_login_state') {
        const st = ev.data as QrLoginState
        setQrState(st)
        if (st.phase === 'done') {
          refreshAccounts().catch(() => undefined)
          flash('账号已登录')
        }
      } else if (ev.event === 'sweep_state') {
        setSweeping((ev.data as { sweeping: boolean }).sweeping)
      } else if (ev.event === 'new_message') {
        pushFeed(ev.data as FeedMessage)
      } else if (ev.event === 'sweep_batch') {
        const b = ev.data as { total: number; alerts: number }
        flash(`批量入库 ${b.total} 条（告警 ${b.alerts}）`)
        pullIncremental()
      } else if (ev.event === 'sweep_done') {
        const results = (ev.data as { results: SweepResult[] }).results
        const total = results.reduce((n, r) => n + (r.new ?? 0), 0)
        const alerts = results.reduce((n, r) => n + (r.alerts ?? 0), 0)
        flash(`巡扫完成：新增 ${total} 条，告警 ${alerts} 条`)
        refreshAccounts().catch(() => undefined)
        pullIncremental()
        rpc<{ stats: AccountStat[] }>('account_stats')
          .then((r) => setAccountStats(r.stats))
          .catch(() => undefined)
      } else if (ev.event === 'report_ready') {
        flash('日报已生成')
        // jump to the report tab so the user sees it without digging
        setTab('report')
        setReportFocus(null)
      }
    })
    return () => {
      unlisten.then((u) => u())
    }
  }, [refreshAccounts])

  function flash(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(null), 4000)
  }

  const account = accounts.find((a) => a.user_id === selected) ?? null

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <TopBar
        sweeping={sweeping}
        intervalMin={intervalMin}
        onSweepNow={() => {
          setSweeping(true)  // optimistic — cleared by sweep_state/sweep_done events
          rpc('sweep_now').catch(() => setSweeping(false))
        }}
        onReport={() => {
          // generate + land on the report tab showing the fresh file
          rpc<{ path: string; markdown: string }>('report_generate')
            .then((r) => {
              const name = r.path.split(/[\\/]/).pop() ?? 'latest.md'
              setTab('report')
              setReportFocus(name)
              flash('日报已生成')
            })
            .catch((e) => flash(`日报失败：${e.message}`))
        }}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="flex min-h-0 flex-1">
        <Sidebar
          accounts={accounts}
          stats={accountStats}
          selected={selected}
          onSelect={setSelected}
          onAdd={() => {
            setQrState(null)
            setQrOpen(true)
          }}
        />
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden p-4">
          <div className="mb-3 flex gap-1">
            <button
              onClick={() => setTab('feed')}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                tab === 'feed' ? 'bg-accent/20 text-accent-bright' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              消息流
            </button>
            <button
              onClick={() => setTab('detail')}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                tab === 'detail' ? 'bg-accent/20 text-accent-bright' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              账号详情
            </button>
            <button
              onClick={() => setTab('report')}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                tab === 'report' ? 'bg-accent/20 text-accent-bright' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              日报
            </button>
          </div>
          {tab === 'feed' ? (
            <FeedTab messages={feed} onClear={() => setFeed([])} retention={feedRetention} />
          ) : tab === 'report' ? (
            <ReportTab focusName={reportFocus} />
          ) : account ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <AccountDetail account={account} />
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-zinc-500">
              <div className="text-center">
                <div className="text-lg">还没有账号</div>
                <div className="mt-1 text-sm">点左下角「+ 添加账号」扫码登录</div>
              </div>
            </div>
          )}
        </main>
      </div>

      {qrOpen && (
        <QrLoginModal
          state={qrState}
          onClose={() => setQrOpen(false)}
        />
      )}
      {settingsOpen && (
        <SettingsModal
          onClose={() => setSettingsOpen(false)}
          onSaved={() => {
            rpc<{ sweeping: boolean; interval_min: number }>('sweep_status')
              .then((s) => setIntervalMin(s.interval_min))
              .catch(() => undefined)
            flash('设置已保存')
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-5 right-5 rounded-lg border border-ink-600 bg-ink-800 px-4 py-2.5 text-sm shadow-xl">
          {toast}
        </div>
      )}
    </div>
  )
}
