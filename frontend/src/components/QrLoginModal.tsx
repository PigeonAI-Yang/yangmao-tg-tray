import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { rpc } from '../rpc'
import type { QrLoginState } from '../types'
import { GlyphClose } from './ui/glyphs'

const PHASE_TEXT: Record<string, string> = {
  qr: '用手机 Telegram「设置 → 设备 → 链接设备」扫码',
  expired: '二维码已过期，正在刷新…',
  password: '已开启两步验证，请输入密码',
  done: '登录成功',
  error: '登录出错',
}

export default function QrLoginModal({
  state,
  onClose,
}: {
  state: QrLoginState | null
  onClose: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [password, setPassword] = useState('')
  const [loginId, setLoginId] = useState<string | null>(null)
  const [inlineState, setInlineState] = useState<QrLoginState | null>(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    rpc<{ login_id: string; state?: QrLoginState | null }>('qr_login_start')
      .then((r) => {
        setLoginId(r.login_id)
        // backend v0.2.1+ replies with the first qr state inline — this
        // closes the race where the login_state event fired before the
        // modal's listener was attached. older backends emit the event
        // instead, which the App-level listener still picks up.
        if (r.state && r.state.url) {
          setInlineState(r.state)
        }
      })
      .catch(() => undefined)
  }, [])

  const effective = state ?? inlineState

  useEffect(() => {
    if (effective?.phase === 'qr' && effective.url && canvasRef.current) {
      QRCode.toCanvas(canvasRef.current, effective.url, {
        width: 260,
        margin: 1,
        color: { dark: '#1d1d22', light: '#ffffff' },
      }).catch(() => undefined)
    }
  }, [effective?.phase, effective?.url, effective])

  const phase = effective?.phase ?? 'qr'
  const done = phase === 'done'

  function submitPassword() {
    if (!loginId || !password.trim()) return
    rpc('qr_login_password', { login_id: loginId, password: password.trim() }).catch(() => undefined)
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/45 backdrop-blur-sm">
      <div className="alert-panel w-[380px] rounded-[13px] p-6" style={{ animation: 'mac-pop 180ms cubic-bezier(0.34,1.4,0.44,1) backwards' }}>
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold tracking-tight text-label-primary">扫码登录 Telegram</h2>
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

        <div className="mt-5 flex justify-center">
          <div className="rounded-xl bg-white p-3 shadow-lg">
            <canvas ref={canvasRef} width={260} height={260} className={phase === 'qr' ? '' : 'opacity-20'} />
          </div>
        </div>

        <div className="mt-4 text-center text-[13px] text-label-secondary">
          {effective?.message || PHASE_TEXT[phase]}
        </div>

        {phase === 'password' && (
          <div className="mt-4 space-y-2.5">
            <input
              type="password"
              className="input focus-mac w-full"
              placeholder="两步验证密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submitPassword()}
              autoFocus
            />
            <button className="btn btn-primary focus-mac w-full" onClick={submitPassword}>
              提交密码
            </button>
          </div>
        )}

        {done && (
          <button className="btn btn-primary focus-mac mt-4 w-full" onClick={onClose}>
            完成
          </button>
        )}
      </div>
    </div>
  )
}
