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
import SegmentedControl from './components/ui/SegmentedControl'

type Tab = 'feed' | 'detail' | 'report'

export default function App() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [sweeping, setSweeping] = useState(false)
  const [intervalMin, setIntervalMin] = useState(15)
  const [qrOpen, setQrOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [qrState, setQrState] = useState<QrLoginState | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('feed')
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
    <div className="flex h-screen overflow-hidden">
      <Sidebar
        accounts={accounts}
        stats={accountStats}
        selected={selected}
        onSelect={(id) => {
          setSelected(id)
          if (tab === 'feed') setTab('detail')
        }}
        onAdd={() => {
          setQrState(null)
          setQrOpen(true)
        }}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          sweeping={sweeping}
          intervalMin={intervalMin}
          onSweepNow={() => {
            setSweeping(true) // optimistic — cleared by sweep_state/sweep_done events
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

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-4 pt-3">
          <div className="mb-3">
            <SegmentedControl<Tab>
              items={[
                { key: 'feed', label: '消息流' },
                { key: 'detail', label: '账号详情' },
                { key: 'report', label: '日报' },
              ]}
              value={tab}
              onChange={setTab}
            />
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
            <div className="flex h-full items-center justify-center">
              <div className="rise-in text-center">
                <svg width="52" height="52" viewBox="0 0 20 20" className="mx-auto text-[#55555f]" fill="currentColor" aria-hidden="true">
                  <path d="M10 2a8 8 0 1 0 7.7 10.3c.2-.8-.4-1.5-1.2-1.5-.6 0-1.1.4-1.3 1A5.5 5.5 0 1 1 10 4.5c1.7 0 3.2.8 4.2 2H13a1.3 1.3 0 0 0 0 2.6h4.9c.7 0 1.3-.6 1.3-1.3V3a1.3 1.3 0 0 0-2.6 0v1.3A8 8 0 0 0 10 2z" />
                </svg>
                <div className="mt-3 text-[15px] font-semibold text-label-primary">还没有账号</div>
                <div className="mt-1 text-[13px] text-label-secondary">点侧栏底部「添加账号」扫码登录</div>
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
        <div
          className="vibrancy fixed bottom-5 right-5 z-50 rounded-full border hairline px-4 py-2 text-[13px] text-label-primary"
          style={{
            background: 'rgba(44,44,52,0.8)',
            boxShadow: '0 12px 32px rgba(0,0,0,0.45), 0 0 0 0.5px rgba(255,255,255,0.08)',
            animation: 'mac-rise 220ms cubic-bezier(0.25,0.1,0.25,1) backwards',
          }}
        >
          {toast}
        </div>
      )}
    </div>
  )
}
