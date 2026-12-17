import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

/* ── dev-only preview data ──────────────────────────────────────────
   vite dev server with ?preview=1 serves canned rpc responses so the
   UI can be screenshotted/inspected without a live sidecar. dev-only:
   import.meta.env.DEV is statically false in production builds, so
   vite drops the whole branch. */
const PREVIEW = import.meta.env.DEV && new URLSearchParams(window.location.search).has('preview')

function ts(minutesAgo: number) {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString().slice(0, 19).replace('T', ' ')
}

const previewReportMd = `# 羊毛团情报日报 · 2026-02-08

## 今日告警 3 条

### 1. 阿里百炼 2 月 10 日调价
**qwen-max 输入价降 50%**，输出价不变。已充值按旧价消费的账号不受影响。

- 影响：按量付费用户成本直接减半
- 操作：囤 token 的建议等新价再充
- 来源：LINUX DO Channel · 欧瑞寄

### 2. Railgun 补货（今晚 20:00）
信用卡通道已关，**只收虚拟卡**。老用户可直接领，新号需要养号 3 天。

> 建议提前登录，开售后 2 分钟内基本抢空。

### 3. Lloyds switch offer 涨到 £200
截止 2 月 18 日，需要换人名。流程：

1. 开户选 switch service
2. 转入旧账户并关闭
3. 7 个工作日内到账

## 其他值得关注

| 项目 | 变化 | 截止 |
| ---- | ---- | ---- |
| Curve cashback | 商户轮换，Tesco 保留 | 2 月底 |
| Amex 金卡推荐 | 22k 积分补货 | 名额有限 |
| 伦敦-曼城火车 | 售票机 bug 价 £8 | 随时修复 |

## 盯群活跃度

LINUX DO Channel 今日 47 条新消息，AI爱好者中文社区 23 条，羊毛党英区 19 条。
`

const PREVIEW_DATA: Record<string, unknown> = {
  accounts_list: {
    accounts: [
      {
        user_id: 7261004231,
        session_path: 'main.session',
        phone: '+44 7700 900123',
        username: 'pigeon_yang',
        first_name: 'Pigeon',
        login_at: '2026-01-12 09:32:10',
        last_msg_at: '2026-02-08 14:02:33',
        new_today: 47,
        ident: '@pigeon_yang',
        display_name: 'Pigeon Yang',
      },
      {
        user_id: 7388220145,
        session_path: 'alt.session',
        phone: '+44 7700 900456',
        username: null,
        first_name: '羊毛备用',
        login_at: '2026-01-20 21:15:02',
        last_msg_at: '2026-02-08 13:58:11',
        new_today: 12,
        ident: '+44 7700 900456',
        display_name: '羊毛备用号',
      },
    ],
  },
  config_get: {
    data_dir: 'C:\\Users\\yangda01\\AppData\\Roaming\\yangmao-tg-tray',
    interval_min: 15,
    report_times: ['08:00', '20:00'],
    proxy: { type: 'socks5', host: '127.0.0.1', port: 7890 },
    sweeping: false,
    feed_retention: 200,
  },
  sweep_status: { sweeping: false, interval_min: 15 },
  watch_get: { watch: ['LINUX DO Channel', '羊毛党英区', 'AI爱好者中文社区'] },
  reports_list: {
    reports: [
      { name: '2026-02-08-20.md', path: 'x', mtime: Date.now() / 1000 - 1200 },
      { name: '2026-02-08-08.md', path: 'x', mtime: Date.now() / 1000 - 43200 },
      { name: '2026-02-07-20.md', path: 'x', mtime: Date.now() / 1000 - 86400 },
      { name: '2026-02-07-08.md', path: 'x', mtime: Date.now() / 1000 - 129600 },
    ],
  },
  report_read: { markdown: previewReportMd },
  report_generate: { path: 'C:\\reports\\2026-02-08-20.md', markdown: previewReportMd },
}

function previewMessages() {
  const samples: [string, string, string, boolean, number][] = [
    ['LINUX DO Channel', '欧瑞寄', 'Railgun 新一轮 drop 开了，老用户直接领，新号要养 3 天', true, 3],
    ['羊毛党英区', '咩酱', 'Curve 这月 cashback 换商户了，Tesco 还在，抓紧刷', false, 15],
    ['AI爱好者中文社区', '低空飞行', 'Qwen3 的 30B-A3B 本地跑通了，8G 显存能扛，教程在楼内', false, 28],
    ['LINUX DO Channel', 'neo', '阿里百炼 2 月 10 号调价，qwen-max 输入价砍半，囤 token 的都亏了', true, 41],
    ['英国生活互助', '大伦敦租房侠', 'council tax 学生豁免材料清单我整理好了，私信发', false, 54],
    ['羊毛党英区', '薅秃噜皮', 'Amex 推荐链接又补货了，金卡 22k 积分，要的自己拿', false, 67],
    ['AI爱好者中文社区', '蒸馏师', 'GLM-5 的 agent 模式实测能连着调 40 步不断，比上一代稳多了', false, 80],
    ['LINUX DO Channel', '欧瑞寄', 'Railgun 补货通知：北京时间今晚 8 点，信用卡通道关，只收虚拟卡', true, 93],
    ['英国生活互助', '曼村小陈', '火车站售票机 bug 价重现，伦敦-曼城 8 镑，速查', false, 106],
    ['羊毛党英区', '咩酱', 'Lloyds switch offer 涨到 £200 了，18 号截止，需要换人名', false, 119],
  ]
  return samples.map(([chat_title, sender, text, alert, mins], i) => ({
    account: 'pigeon_yang',
    chat_id: -1000000000 - i,
    chat_title,
    msg_id: 9000 - i,
    sender,
    ts: ts(mins),
    text,
    alert: alert ? 1 : 0,
  }))
}

/** Call the python sidecar through the rust host. */
export async function rpc<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  if (PREVIEW) {
    await new Promise((r) => setTimeout(r, 60))
    if (method === 'messages_recent') {
      return { messages: previewMessages(), chat_titles: ['AI爱好者中文社区', 'LINUX DO Channel', '羊毛党英区', '英国生活互助'], feed_retention: 200 } as T
    }
    if (method in PREVIEW_DATA) return structuredClone(PREVIEW_DATA[method]) as T
    return {} as T
  }
  const res = await invoke<{ ok: boolean; result?: T; error?: string }>('rpc_call', { method, params })
  if (!res.ok) throw new Error(res.error ?? 'rpc error')
  return res.result as T
}

export interface SidecarEvent {
  event: string
  data: unknown
}

export function onSidecarEvent(handler: (ev: SidecarEvent) => void): Promise<UnlistenFn> {
  if (PREVIEW) {
    void handler
    return Promise.resolve(() => undefined)
  }
  return listen<SidecarEvent>('sidecar-event', (e) => handler(e.payload))
}
