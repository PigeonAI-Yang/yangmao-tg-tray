import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { rpc } from '../rpc'
import type { AppConfig } from '../types'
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
  }, [])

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

        <section>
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

        <section>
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

        <section>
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
