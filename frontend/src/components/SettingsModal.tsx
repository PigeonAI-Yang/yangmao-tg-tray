import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { rpc } from '../rpc'
import type { Account, AppConfig, Candidate } from '../types'
import { GlyphClose, GlyphGear } from './ui/glyphs'

function sliderFill(min: number, max: number, v: number) {
  return { '--fill': `${((v - min) / (max - min)) * 100}%` } as React.CSSProperties
}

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
  // autodiscovery candidates: groups the accounts sit in but nobody watches
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [candBusy, setCandBusy] = useState<number | null>(null)

  function refreshCandidates() {
    rpc<{ candidates: Candidate[] }>('candidates_list')
      .then((r) => setCandidates(r.candidates))
      .catch(() => undefined)
  }

  async function decideCandidate(chatId: number, action: 'candidates_approve' | 'candidates_ignore') {
    setCandBusy(chatId)
    try {
      await rpc(action, { chat_id: chatId })
      setCandidates((prev) => prev.filter((c) => c.chat_id !== chatId))
    } catch {
      /* row stays — next refresh retries */
    }
    setCandBusy(null)
  }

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
    refreshCandidates()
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
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/45 backdrop-blur-sm">
      <div className="alert-panel max-h-[90vh] w-[480px] overflow-y-auto rounded-[13px] p-6" style={{ animation: 'mac-pop 180ms cubic-bezier(0.34,1.4,0.44,1) backwards' }}>
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-label-primary">
            <svg width="14" height="14" viewBox="0 0 20 20" className="text-label-secondary" fill="currentColor" aria-hidden="true">
              <GlyphGear />
            </svg>
            设置
          </h2>
          <button
            className="focus-mac grid h-6 w-6 place-items-center rounded-full text-label-tertiary transition-colors hover:bg-white/10 hover:text-label-primary"
            onClick={onClose}
            aria-label="关闭"
          >
            <svg width="9" height="9" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <GlyphClose />
            </svg>
          </button>
        </div>

        <div className="mt-5 text-[11px] font-semibold tracking-wide text-label-tertiary">网络</div>
        <section className="mt-2">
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
          <div className="mt-2.5 flex items-center gap-3">
            <button className="btn focus-mac px-3 py-1 text-[12px]" onClick={testProxy} disabled={testing}>
              {testing ? '测试中…' : '测试连接'}
            </button>
            {testResult && (
              <span className={`text-[12px] ${testResult.startsWith('连接成功') ? 'text-mac-green' : 'text-mac-redtext'}`}>
                {testResult}
              </span>
            )}
          </div>
        </section>

        <div className="my-5 h-px" style={{ background: 'rgba(255,255,255,0.07)' }} />

        <div className="text-[11px] font-semibold tracking-wide text-label-tertiary">巡扫与日报</div>
        <section className="mt-2">
          <div className="label">巡扫间隔 — <span className="text-label-primary">{intervalMin}</span> 分钟</div>
          <input
            type="range"
            min={5}
            max={60}
            step={5}
            value={intervalMin}
            onChange={(e) => setIntervalMin(Number(e.target.value))}
            className="mac-slider mt-3 w-full"
            style={sliderFill(5, 60, intervalMin)}
          />
          <div className="mt-1 flex justify-between text-[10px] text-label-tertiary">
            <span>5</span>
            <span>15</span>
            <span>30</span>
            <span>60</span>
          </div>
        </section>

        <div className="my-5 h-px" style={{ background: 'rgba(255,255,255,0.07)' }} />

        <section>
          <div className="label">日报时间</div>
          <div className="mt-2 flex items-center gap-3">
            <input type="time" className="input" value={time1} onChange={(e) => setTime1(e.target.value)} />
            <input type="time" className="input" value={time2} onChange={(e) => setTime2(e.target.value)} />
          </div>
        </section>

        <div className="my-5 h-px" style={{ background: 'rgba(255,255,255,0.07)' }} />

        <div className="text-[11px] font-semibold tracking-wide text-label-tertiary">消息流</div>
        <section className="mt-2">
          <div className="label">消息流保留条数 — <span className="text-label-primary">{feedRetention}</span></div>
          <input
            type="range"
            min={50}
            max={500}
            step={50}
            value={feedRetention}
            onChange={(e) => setFeedRetention(Number(e.target.value))}
            className="mac-slider mt-3 w-full"
            style={sliderFill(50, 500, feedRetention)}
          />
        </section>

        <div className="my-5 h-px" style={{ background: 'rgba(255,255,255,0.07)' }} />

        <div className="text-[11px] font-semibold tracking-wide text-label-tertiary">群组</div>
        <section className="mt-2">
          <div className="flex items-center justify-between">
            <div className="label">群自动发现 — 候选{candidates.length ? `（${candidates.length}）` : ''}</div>
            <button
              className="focus-mac rounded px-2 py-0.5 text-[11px] text-label-tertiary transition-colors hover:bg-white/10 hover:text-label-primary"
              onClick={refreshCandidates}
            >
              刷新
            </button>
          </div>
          <div className="mt-1 text-[11px] leading-relaxed text-label-tertiary">
            巡扫时自动对比账号所在群组与盯群名单，成员数 ≥ 20 的新群在此待审。
          </div>
          {candidates.length === 0 ? (
            <div className="mt-2 text-[12px] text-label-tertiary">暂无待审群组</div>
          ) : (
            <ul className="mt-2 max-h-44 space-y-1.5 overflow-y-auto">
              {candidates.map((c) => (
                <li
                  key={c.chat_id}
                  className="rounded-lg px-3 py-2"
                  style={{ background: 'rgba(255,255,255,0.06)', boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.06)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium text-label-primary">
                        {c.title || `@${c.username}` || c.chat_id}
                        {c.username ? <span className="ml-1.5 text-label-tertiary">@{c.username}</span> : null}
                      </div>
                      <div className="mt-0.5 text-[10px] text-label-tertiary">
                        {c.members ?? '?'} 成员 · 首次发现 {(c.first_seen || '').replace('T', ' ').slice(0, 19)}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <button
                        className="btn btn-primary focus-mac px-2.5 py-1 text-[11px]"
                        disabled={candBusy === c.chat_id}
                        onClick={() => decideCandidate(c.chat_id, 'candidates_approve')}
                      >
                        纳入监控
                      </button>
                      <button
                        className="btn focus-mac px-2.5 py-1 text-[11px]"
                        disabled={candBusy === c.chat_id}
                        onClick={() => decideCandidate(c.chat_id, 'candidates_ignore')}
                      >
                        忽略
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="my-5 h-px" style={{ background: 'rgba(255,255,255,0.07)' }} />

        <section>
          <div className="label">批量加群</div>
          <textarea
            className="input mt-2 h-24 w-full resize-none font-mono text-xs leading-relaxed"
            value={joinLinks}
            onChange={(e) => setJoinLinks(e.target.value)}
            placeholder={'每行一个群链接\nhttps://t.me/linuxdo\nhttps://t.me/+AbCdEfGh  （邀请链接也支持）\n@somechannel'}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {accounts.length === 0 && <span className="text-[12px] text-label-tertiary">暂无账号</span>}
            {accounts.map((a) => (
              <label
                key={a.user_id}
                className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                  joinSelected.has(a.user_id)
                    ? 'border-mac-blue/70 bg-mac-blue/20 text-mac-bluebright'
                    : 'border-white/10 text-label-secondary'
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
              className="btn focus-mac px-3 py-1 text-[12px]"
              onClick={runBatchJoin}
              disabled={joinBusy || joinSelected.size === 0 || !joinLinks.trim()}
            >
              {joinBusy ? '加入中…（每群间隔 1.5s 防风控）' : `对 ${joinSelected.size} 个账号执行加入`}
            </button>
          </div>
          {joinResults && (
            <div className="mt-2 max-h-36 overflow-y-auto rounded-lg p-2.5 font-mono text-[11px] leading-relaxed" style={{ background: 'rgba(255,255,255,0.06)', boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.06)' }}>
              {Object.entries(joinResults).map(([acc, res]) => (
                <div key={acc}>
                  <span className="text-mac-bluebright">[{acc}]</span>{' '}
                  {'error' in res ? (
                    <span className="text-mac-redtext">{String(res.error)}</span>
                  ) : (
                    Object.entries(res as Record<string, string>).map(([link, status]) => (
                      <div key={link} className="pl-3">
                        <span className="text-label-tertiary">{link.slice(0, 42)}</span>{' '}
                        <span className={status === 'joined' || status === 'already in' ? 'text-mac-green' : 'text-mac-redtext'}>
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

        
        <div className="my-5 h-px" style={{ background: 'rgba(255,255,255,0.07)' }} />

        <div className="text-[11px] font-semibold tracking-wide text-label-tertiary">数据</div>
        <section className="mt-2">

          <div className="label">数据目录</div>
          <div className="mt-2 flex items-center gap-2">
            <code
              className="min-w-0 flex-1 truncate rounded-lg px-3 py-1.5 font-mono text-[11px] text-label-secondary"
              style={{ background: 'rgba(255,255,255,0.06)', boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.06)' }}
            >
              {cfg?.data_dir ?? '…'}
            </code>
            <button
              className="btn focus-mac shrink-0 px-3 py-1 text-[12px]"
              onClick={() => cfg && invoke('open_data_dir').catch(() => undefined)}
            >
              打开
            </button>
          </div>
        </section>

        <div className="mt-7 flex justify-end gap-2.5">
          <button className="btn focus-mac" onClick={onClose}>
            取消
          </button>
          <button className="btn btn-primary focus-mac" onClick={save}>
            保存
          </button>
        </div>
      </div>
    </div>
  )
}
