import { useCallback, useEffect, useState } from 'react'
import { onSidecarEvent, rpc } from './rpc'
import type { Account, QrLoginState, SweepResult } from './types'
import Sidebar from './components/Sidebar'
import AccountDetail from './components/AccountDetail'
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

  const refreshAccounts = useCallback(async () => {
    const res = await rpc<{ accounts: Account[] }>('accounts_list')
    setAccounts(res.accounts)
    setSelected((cur) => cur ?? res.accounts[0]?.user_id ?? null)
  }, [])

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
      } else if (ev.event === 'sweep_done') {
        const results = (ev.data as { results: SweepResult[] }).results
        const total = results.reduce((n, r) => n + (r.new ?? 0), 0)
        const alerts = results.reduce((n, r) => n + (r.alerts ?? 0), 0)
        flash(`巡扫完成：新增 ${total} 条，告警 ${alerts} 条`)
        refreshAccounts().catch(() => undefined)
      } else if (ev.event === 'report_ready') {
        flash('日报已生成')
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
          rpc('sweep_now').catch(() => undefined)
        }}
        onReport={() => {
          rpc<{ markdown: string }>('report_generate')
            .then((r) => {
              navigator.clipboard.writeText(r.markdown).catch(() => undefined)
              flash('日报已生成并复制到剪贴板')
            })
            .catch((e) => flash(`日报失败：${e.message}`))
        }}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="flex min-h-0 flex-1">
        <Sidebar
          accounts={accounts}
          selected={selected}
          onSelect={setSelected}
          onAdd={() => {
            setQrState(null)
            setQrOpen(true)
          }}
        />
        <main className="min-w-0 flex-1 overflow-y-auto p-6">
          {account ? (
            <AccountDetail account={account} />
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
