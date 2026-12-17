import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { rpc } from '../rpc'
import type { Account, AppConfig } from '../types'

export default function SettingsModal({
  onClose,
  onSaved,
}: {
  onClose: () => void
  onSaved: () => void
}) {
  const [cfg, setCfg] = useState<AppConfig | null>(null)
  const [proxyType, setProxyType] = useState<'none' | 'socks5' | 'http'>('none')
  const [host, setHost] = useState('')
  const [port, setPort] = useState('')
  const [testResult, setTestResult] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [intervalMin, setIntervalMin] = useState(15)
  const [time1, setTime1] = useState('08:00')
  const [time2, setTime2] = useState('20:00')
  const [feedRetention, setFeedRetention] = useState(200)
  // batch join: group links x selected accounts
  const [accounts, setAccounts] = useState<Account[]>([])
  const [joinLinks, setJoinLinks] = useState('')
  const [joinSelected, setJoinSelected] = useState<Set<number>>(new Set())
  const [joinBusy, setJoinBusy] = useState(false)
  const [joinResults, setJoinResults] = useState<Record<string, Record<string, string> | { error: string }> | null>(null)

  useEffect(() => {
    rpc<AppConfig>('config_get')
      .then((c) => {
        setCfg(c)
        setProxyType(c.proxy.type)
        setHost(c.proxy.host)
        setPort(c.proxy.port ? String(c.proxy.port) : '')
        setIntervalMin(c.interval_min)
        setTime1(c.report_times[0] ?? '08:00')
        setTime2(c.report_times[1] ?? '20:00')
        setFeedRetention(c.feed_retention ?? 200)
      })
      .catch(() => undefined)
    rpc<{ accounts: Account[] }>('accounts_list')
      .then((r) => setAccounts(r.accounts))
      .catch(() => undefined)
  }, [])

  function toggleJoinAccount(uid: number) {
    setJoinSelected((prev) => {
      const next = new Set(prev)
      if (next.has(uid)) next.delete(uid)
      else next.add(uid)
      return next
    })
  }

  async function runBatchJoin() {
    const links = joinLinks
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    if (!links.length || joinSelected.size === 0) return
    setJoinBusy(true)
    setJoinResults(null)
    try {
      const r = await rpc<{ results: Record<string, Record<string, string>> }>('join_chats', {
        links,
        user_ids: [...joinSelected],
      })
      setJoinResults(r.results)
    } catch (e) {
      setJoinResults({ 错误: { error: (e as Error).message } })
    }
    setJoinBusy(false)
  }

  async function testProxy() {
    setTesting(true)
    setTestResult(null)
    // apply first so the probe uses the values in the form
    await rpc('proxy_set', {
      type: proxyType,
      host,
      port: Number(port) || 0,
    }).catch(() => undefined)
    try {
      const r = await rpc<{ ok: boolean; ms?: number; dc?: number; error?: string }>('proxy_test')
      setTestResult(r.ok ? `连接成功 · ${r.ms}ms${r.dc ? ` · DC${r.dc}` : ''}` : `失败：${r.error}`)
    } catch (e) {
      setTestResult(`失败：${(e as Error).message}`)
    }
    setTesting(false)
  }

  async function save() {
    await Promise.all([
      rpc('proxy_set', { type: proxyType, host, port: Number(port) || 0 }),
      rpc('sweep_interval_set', { minutes: intervalMin }),
      rpc('report_times_set', { times: [time1, time2] }),
      rpc('feed_retention_set', { count: feedRetention }),
    ]).catch(() => undefined)
    onSaved()
    onClose()
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="card max-h-[90vh] w-[480px] overflow-y-auto p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">设置</h2>
          <button className="btn-ghost px-2 py-1 text-lg leading-none" onClick={onClose}>
            ×
          </button>
        </div>

        <section className="mt-5">
          <div className="label">代理</div>
          <div className="mt-2 flex gap-2">
            <select
              className="input w-28"
              value={proxyType}
              onChange={(e) => setProxyType(e.target.value as 'none' | 'socks5' | 'http')}
            >
              <option value="none">无</option>
              <option value="socks5">SOCKS5</option>
              <option value="http">HTTP</option>
            </select>
            <input
              className="input flex-1"
              placeholder="主机，例如 127.0.0.1"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              disabled={proxyType === 'none'}
            />
            <input
              className="input w-20"
              placeholder="端口"
              value={port}
              onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
              disabled={proxyType === 'none'}
            />
          </div>
          <div className="mt-2 flex items-center gap-3">
            <button className="btn text-xs" onClick={testProxy} disabled={testing}>
              {testing ? '测试中…' : '测试连接'}
            </button>
            {testResult && (
              <span className={`text-xs ${testResult.startsWith('连接成功') ? 'text-ok' : 'text-bad'}`}>
                {testResult}
              </span>
            )}
          </div>
        </section>

        <section className="mt-6">
          <div className="label">巡扫间隔 — {intervalMin} 分钟</div>
          <input
            type="range"
            min={5}
            max={60}
            step={5}
            value={intervalMin}
            onChange={(e) => setIntervalMin(Number(e.target.value))}
            className="mt-2 w-full accent-accent"
          />
          <div className="flex justify-between text-[10px] text-zinc-600">
            <span>5</span>
            <span>15</span>
            <span>30</span>
            <span>60</span>
          </div>
        </section>

        <section className="mt-6">
          <div className="label">日报时间</div>
          <div className="mt-2 flex items-center gap-3">
            <input type="time" className="input" value={time1} onChange={(e) => setTime1(e.target.value)} />
            <input type="time" className="input" value={time2} onChange={(e) => setTime2(e.target.value)} />
          </div>
        </section>

        <section className="mt-6">
          <div className="label">消息流保留条数 — {feedRetention}</div>
          <input
            type="range"
            min={50}
            max={500}
            step={50}
            value={feedRetention}
            onChange={(e) => setFeedRetention(Number(e.target.value))}
            className="mt-2 w-full accent-accent"
          />
        </section>

        <section className="mt-6">
          <div className="label">批量加群</div>
          <textarea
            className="input mt-2 h-24 w-full resize-none font-mono text-xs leading-relaxed"
            value={joinLinks}
            onChange={(e) => setJoinLinks(e.target.value)}
            placeholder={'每行一个群链接\nhttps://t.me/linuxdo\nhttps://t.me/+AbCdEfGh  （邀请链接也支持）\n@somechannel'}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {accounts.length === 0 && <span className="text-xs text-zinc-600">暂无账号</span>}
            {accounts.map((a) => (
              <label
                key={a.user_id}
                className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                  joinSelected.has(a.user_id)
                    ? 'border-accent bg-accent/20 text-accent-bright'
                    : 'border-ink-600 text-zinc-400'
                }`}
              >
                <input
                  type="checkbox"
                  className="hidden"
                  checked={joinSelected.has(a.user_id)}
                  onChange={() => toggleJoinAccount(a.user_id)}
                />
                {a.display_name}
              </label>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-3">
            <button
              className="btn text-xs"
              onClick={runBatchJoin}
              disabled={joinBusy || joinSelected.size === 0 || !joinLinks.trim()}
            >
              {joinBusy ? '加入中…（每群间隔 1.5s 防风控）' : `对 ${joinSelected.size} 个账号执行加入`}
            </button>
          </div>
          {joinResults && (
            <div className="mt-2 max-h-36 overflow-y-auto rounded-lg bg-ink-800 p-2.5 font-mono text-[11px] leading-relaxed">
              {Object.entries(joinResults).map(([acc, res]) => (
                <div key={acc}>
                  <span className="text-accent-bright">[{acc}]</span>{' '}
                  {'error' in res ? (
                    <span className="text-bad">{String(res.error)}</span>
                  ) : (
                    Object.entries(res as Record<string, string>).map(([link, status]) => (
                      <div key={link} className="pl-3">
                        <span className="text-zinc-500">{link.slice(0, 42)}</span>{' '}
                        <span className={status === 'joined' || status === 'already in' ? 'text-ok' : 'text-bad'}>
                          {status}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="mt-6">
          <div className="label">数据目录</div>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-ink-800 px-3 py-1.5 font-mono text-xs text-zinc-400">
              {cfg?.data_dir ?? '…'}
            </code>
            <button
              className="btn shrink-0 text-xs"
              onClick={() => cfg && invoke('open_data_dir').catch(() => undefined)}
            >
              打开
            </button>
          </div>
        </section>

        <div className="mt-7 flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn-primary" onClick={save}>
            保存
          </button>
        </div>
      </div>
    </div>
  )
}
