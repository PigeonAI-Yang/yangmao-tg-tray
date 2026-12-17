import { useEffect, useState } from 'react'
import { rpc } from '../rpc'
import type { Account } from '../types'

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
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="card p-5">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-xl font-semibold text-zinc-50">{account.display_name}</h1>
            <div className="mt-0.5 text-sm text-zinc-500">{account.ident}</div>
          </div>
          <span className="rounded-full bg-ok/15 px-2.5 py-1 text-xs font-medium text-ok">
            今日 +{account.new_today ?? 0}
          </span>
        </div>
        <div className="mt-5 grid grid-cols-3 gap-4">
          <div>
            <div className="label">登录时间</div>
            <div className="mt-1 font-mono text-sm text-zinc-300">{fmt(account.login_at)}</div>
          </div>
          <div>
            <div className="label">最新消息</div>
            <div className="mt-1 font-mono text-sm text-zinc-300">{fmt(account.last_msg_at)}</div>
          </div>
          <div>
            <div className="label">user_id</div>
            <div className="mt-1 font-mono text-sm text-zinc-500">{account.user_id}</div>
          </div>
        </div>
      </div>

      <div className="card p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-200">盯群列表</h2>
          <div className="flex items-center gap-2">
            {saved && <span className="text-xs text-ok">已保存</span>}
            {!editing ? (
              <button className="btn-ghost text-xs" onClick={() => setEditing(true)}>
                编辑
              </button>
            ) : (
              <>
                <button className="btn-ghost text-xs" onClick={() => setEditing(false)}>
                  取消
                </button>
                <button className="btn-primary px-2.5 py-1 text-xs" onClick={save}>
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
                <li key={g} className="flex items-center gap-2 text-sm text-zinc-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                  {g}
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-3 text-sm text-zinc-500">
              未配置盯群 — 点「编辑」按行填写群名（需与 Telegram 会话名完全一致）
            </div>
          )
        ) : (
          <textarea
            className="input mt-3 h-40 w-full resize-none font-mono text-xs leading-relaxed"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={'每行一个群名\n例如：\nLINUX DO Channel\nAI爱好者中文社区'}
          />
        )}
      </div>
    </div>
  )
}
