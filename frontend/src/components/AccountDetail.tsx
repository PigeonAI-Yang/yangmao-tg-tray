import { useEffect, useState } from 'react'
import { rpc } from '../rpc'
import type { Account } from '../types'
import { useCountUp } from '../hooks/useCountUp'

function fmt(ts: string | null) {
  if (!ts) return '—'
  return ts.replace('T', ' ').slice(0, 19)
}

export default function AccountDetail({ account }: { account: Account }) {
  const key = account.username ?? account.phone ?? String(account.user_id)
  const [groups, setGroups] = useState<string[]>([])
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    rpc<{ watch: string[] }>('watch_get', { account: key })
      .then((r) => {
        setGroups(r.watch)
        setDraft(r.watch.join('\n'))
      })
      .catch(() => setGroups([]))
    setEditing(false)
    setSaved(false)
  }, [key])

  function save() {
    const list = draft
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    rpc('watch_set', { account: key, groups: list })
      .then(() => {
        setGroups(list)
        setEditing(false)
        setSaved(true)
        setTimeout(() => setSaved(false), 2500)
      })
      .catch(() => undefined)
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="card rise-in p-5">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight text-label-primary">
              {account.display_name}
            </h1>
            <div className="mt-0.5 text-[13px] text-label-secondary">{account.ident}</div>
          </div>
          <CountBadge value={account.new_today ?? 0} />
        </div>
        <div
          className="mt-5 grid grid-cols-3 gap-4 rounded-xl p-3.5"
          style={{ background: 'rgba(120,120,128,0.1)', boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.04)' }}
        >
          <div>
            <div className="label">登录时间</div>
            <div className="mt-1 font-mono text-[12.5px] text-label-primary/90">{fmt(account.login_at)}</div>
          </div>
          <div>
            <div className="label">最新消息</div>
            <div className="mt-1 font-mono text-[12.5px] text-label-primary/90">{fmt(account.last_msg_at)}</div>
          </div>
          <div>
            <div className="label">user_id</div>
            <div className="mt-1 font-mono text-[12.5px] text-label-tertiary">{account.user_id}</div>
          </div>
        </div>
      </div>

      <div className="card rise-in p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-label-primary">盯群列表</h2>
          <div className="flex items-center gap-2">
            {saved && (
              <span className="flex items-center gap-1 text-[12px] text-mac-green">
                <svg width="10" height="10" viewBox="0 0 10 8" fill="none" aria-hidden="true">
                  <path d="M1 4.2L3.8 7L9 1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                已保存
              </span>
            )}
            {!editing ? (
              <button className="btn-ghost focus-mac text-[12px]" onClick={() => setEditing(true)}>
                编辑
              </button>
            ) : (
              <>
                <button className="btn-ghost focus-mac text-[12px]" onClick={() => setEditing(false)}>
                  取消
                </button>
                <button className="btn btn-primary focus-mac px-3 py-1 text-[12px]" onClick={save}>
                  保存
                </button>
              </>
            )}
          </div>
        </div>
        {!editing ? (
          groups.length ? (
            <ul className="mt-3 space-y-1.5">
              {groups.map((g) => (
                <li key={g} className="flex items-center gap-2.5 text-[13px] text-label-primary/90">
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-[5px] bg-mac-blue">
                    <svg width="7" height="7" viewBox="0 0 20 20" fill="#fff" aria-hidden="true">
                      <path d="M10 2.5c-4.7 0-8.5 3.2-8.5 7.1 0 2.3 1.3 4.3 3.3 5.6-.1 1.2-.7 2.4-1.7 3.3 1.9-.2 3.5-.9 4.6-1.9.7.1 1.5.2 2.3.2 4.7 0 8.5-3.2 8.5-7.2s-3.8-7.1-8.5-7.1z" />
                    </svg>
                  </span>
                  {g}
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-3 text-[13px] leading-relaxed text-label-secondary">
              未配置盯群 — 点「编辑」按行填写群名（需与 Telegram 会话名完全一致）
            </div>
          )
        ) : (
          <textarea
            className="input focus-mac mt-3 h-40 w-full resize-none font-mono text-[12px] leading-relaxed"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={'每行一个群名\n例如：\nLINUX DO Channel\nAI爱好者中文社区'}
          />
        )}
      </div>
    </div>
  )
}

function CountBadge({ value }: { value: number }) {
  const shown = useCountUp(value)
  return (
    <span className="flex items-center gap-1 rounded-full bg-mac-green/15 px-2.5 py-1 text-[12px] font-medium text-mac-green">
      今日 +{shown}
    </span>
  )
}
