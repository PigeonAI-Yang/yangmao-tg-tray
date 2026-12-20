![banner](assets/banner.png)

# yangmao-tg-tray

Telegram 多账号托盘管家（Windows 常驻）：QR 扫码登录 → 后台盯群巡扫 → 中文日报，一键复制给 AI。

A Windows system-tray companion that manages multiple Telegram accounts of your own: log in by scanning a QR code with your phone, sweep watched groups on a schedule, and generate a Chinese markdown daily digest.

---

## 架构（v0.3）

**Tauri v2 桌面壳 + Python sidecar**：前端 React + TypeScript + Tailwind 深色主题跑在 WebView2（Windows 自带，安装包体积小）；Rust 主机负责进程守护、托盘、JSON-RPC 转发；TG 核心仍是已验证的 telethon 管线，以 sidecar 子进程 `python -u -m yangmao_tg_tray.rpc` 跑，stdio 行分隔 JSON-RPC。安装包内置 PyInstaller 冻结的 `yangmao-tg-rpc.exe`，免装 Python。

## 功能

- **左侧栏账号列表**：头像占位圆 + 账号名 + username + 状态点；底部「+ 添加账号」。
- **主区账号详情**：登录时间 / 最新消息时间 / 今日新增 / 盯群列表在 UI 直接编辑保存。
- **QR 扫码登录**（自有管线，不依赖 Telegram Desktop）：弹窗大号 QR（前端渲染 login token URL），状态实时更新（等待扫码 / 过期自动刷新 / 需要 2FA 密码 / 成功）。session 落 `accounts/<user_id>.session`。
- **后台巡扫**：sidecar asyncio 循环增量抓取（`state.last_msg_id`），alert/spam 正则过滤；顶栏「立即巡扫」，间隔 5–60 分钟滑块调。
- **日报**：定时生成中文 markdown 落 `reports/`；顶栏「日报」立即生成并复制到剪贴板。
- **代理在 UI 设置**：无 / SOCKS5 / HTTP + 主机端口 + 「测试连接」（真实建连 TG API 测延迟），不用手写 json。
- **托盘**：左键唤出主窗口，右键菜单（显示窗口 / 立即巡扫 / 退出）；关窗收托盘不退出。
- **性能预算**：Tauri webview + Rust 内存极低，sidecar 客户端懒加载按需 connect/disconnect；总量 <150MB。

### v0.3 性能与功能地基

- **sqlite WAL + synchronous=NORMAL**（v0.2 已有，v0.3 固化）；`idx_msgs_ts` 重建为 `msgs(ts DESC)` 降序索引；**批量插入单事务**——watcher 攒够 100 条或每群/每轮 sweep 结束一次 commit，FTS 触发器同事务同步。
- **消息流虚拟滚动**：`@tanstack/react-virtual`，可视窗口 + overscan 8 条渲染，行高动态测量；数据量 2000 条时 DOM 消息节点保持在 ~30–45 条（<50 条）。
- **messages_recent 增量协议**：新增 `since_id` 参数。前端首次全量 200 条后以 `max_id` 为水位线，每 15s + sweep_batch/sweep_done 事件只拉 `id > since_id` 的增量（不按 hours 窗口过滤，补录旧 ts 消息也不丢），不再每次全量。
- **benchmark**：`python scripts/benchmark_feed.py`——插入 5000 条假消息后测 `messages_recent(hours=6, limit=200)`。实测（Windows, Python 3.11.9, sqlite 3.45.1）：

  | 指标 | 实测 |
  |---|---|
  | 5000 条批量插入 | ~316ms（约 15,800 条/秒） |
  | messages_recent avg | **0.51 ms**（目标 <50ms） |
  | messages_recent p95 | 0.65 ms |
  | messages_recent min/max | 0.45 / 1.03 ms |
  | 查询计划 | `SEARCH msgs USING INDEX idx_msgs_ts` ✓ |

  脚本报 FAIL 并以退出码 1 结束时说明性能回退。

- **全文搜索（FTS5 trigram）**：`msgs_fts` 虚拟表 + insert/delete/update 触发器镜像 `msgs.text`；trigram 分词保证中文子串可搜（unicode61 不切中文）。`messages_search(query, chat_filter, hours, limit)`——query ≥3 字走 FTS MATCH（短语引号包裹=子串语义），<3 字或 trigram 不可用时降级 instr() 扫描。前端消息流顶栏搜索框 300ms 防抖，结果关键词 `<mark>` 高亮，时间窗 24h/3天/7天/30天 可选。
- **多账号矩阵**：`account_stats` 返回每账号 盯群数 / 最近 1h 消息数 / 连接状态灯（绿=listener live 实时推送、黄=polling 轮询、红=listener error），侧栏账号卡实时展示；「批量加群」在设置页——群链接列表（t.me/xxx、@xxx、t.me/+邀请链接、joinchat）×勾选账号，`join_chats` 逐账号顺序执行，群间 1.5s 防风控，逐项回报 joined/already in/flood wait/错误。
- **AI 导出管线**：`export_digest_input(hours, chats)`——按群分组的结构化 markdown（告警置顶，每条含 ts/sender/text，群按消息量排序），落 `exports/digest-input-<ts>.md` 并返回全文；日报 tab「导出给 AI 分析」按钮一键生成 + 自动复制全文到剪贴板。

## 安装（用户）

Release 页下载 `yangmao-tg-tray_0.4.0_x64-setup.exe`（NSIS 安装包），装完直接运行。不需要装 Python 或 Node。**只发 NSIS 一个安装包**——MSI 已停发；升级直接运行新安装包覆盖安装即可，账号 session 和数据都在用户目录，不受影响。

## 开发

```bash
# python sidecar + 测试
pip install -e ".[dev]"
ruff check src tests && pytest

# 前端
cd frontend && npm ci && npm run tsc && npm run lint && npm run build

# 冻结 sidecar + 出安装包
python build.py rpc                  # dist/yangmao-tg-rpc.exe
cp dist/yangmao-tg-rpc.exe src-tauri/
npx tauri build                      # → src-tauri/target/release/bundle/

# 旧版 PyQt 托盘（保留可用）
python -m yangmao_tg_tray
python -m yangmao_tg_tray --once     # 无头单轮巡扫
python -m yangmao_tg_tray --report   # 立即生成日报
```

sidecar 解析顺序：应用 exe 旁的 `yangmao-tg-rpc.exe` → 系统 python `-m yangmao_tg_tray.rpc`（开发模式）。

## JSON-RPC 通道

一行一个 JSON 对象，stdin 进 stdout 出。请求 `{"id":N,"method":...,"params":{}}`，响应 `{"id":N,"ok":bool,"result"|"error"}`，通知 `{"event":...,"data":...}`（qr_login_state / sweep_state / sweep_done / report_ready / sidecar_ready）。方法表：`accounts_list, qr_login_start, qr_login_password, sweep_now, sweep_status, sweep_interval_set, report_generate, report_times_get/set, proxy_get/set, proxy_test, watch_get/set, config_get, shutdown, messages_recent(since_id), feed_retention_set, reports_list, report_read`；v0.3 新增：`messages_search, account_stats, join_chats, export_digest_input`。

## 配置 `watch.json`

放在数据目录（默认当前工作目录，可用 `--home` 或 `YANGMAO_TG_TRAY_HOME` 覆盖）：

```jsonc
{
  "watch": ["群名A", "群名B"],
  "alert_regex": "临期|号池|车位|额度重置",
  "spam_regex": "usdt|搬砖|资金盘",
  "max_per_chat": 300,
  "sweep_interval_min": 15,
  "report_times": ["08:00", "20:00"],
  "report_hours": 24,
  "proxy": ["socks5", "127.0.0.1", 17890],
  "accounts": {
    "alice": { "watch": ["另一个群"], "proxy": null }
  }
}
```

`accounts.<key>` 下的字段覆盖全局值；key 为账号的 username / phone / user_id。没有账号级 `watch` 的账号不参与巡扫。

## API 凭据说明

`config.py` 内置 `api_id=611335` / `api_hash=d524b41...`，这是 **Telegram Desktop（tdesktop）开源仓库公开的 API 凭据**，用于让你自己的账号通过官方 QR 登录管线（`ExportLoginToken` / `ImportLoginToken`）接入。机制就是「自有账号扫码登录」，等同于在手机端「链接设备」。

## ⚠️ 安全警告

**`accounts/*.session` 文件 = 账号钥匙。** 拿到 session 文件的人可以完整接管对应账号（读消息、发消息、踢设备）。因此：

- 不要把 session 文件提交到任何仓库（本仓库 `.gitignore` 已排除 `*.session` / `accounts/`）。
- 不要把数据目录放在同步盘（OneDrive / 网盘）里。
- 设备丢失或怀疑泄漏时，手机 Telegram「设置 → 设备」里终止对应会话。
- `watch.db` 里有抓到的群消息原文，同样按敏感数据处理。

## 开发

```bash
pip install -e ".[dev]"
ruff check src tests
pytest
```

单测全部 mock telethon，不连真实 TG 网络；GUI 测试在缺 PyQt6 时自动 skip。

---

## English

**Architecture (v0.2)**: Tauri v2 desktop shell (React + TypeScript + Tailwind in WebView2) driving a frozen Python sidecar (`yangmao-tg-rpc.exe`) over line-delimited JSON-RPC on stdio. The proven telethon pipeline stays in Python; only the shell changed. Installers ship the sidecar frozen — no Python or Node needed on the user machine.

**Features**: sidebar account list with per-account watch groups editable in the UI; QR-code login modal with live status and 2FA password entry; proxy configuration in Settings (none/SOCKS5/HTTP) with a real TG API ping test; sweep interval slider (5–60 min); Chinese markdown daily digest generated to `reports/` with one-click clipboard copy; tray icon with left-click window recall and a right-click menu.

**Login flow**: *Add account* → a QR code is generated via `client.qr_login()` → scan it from the Telegram mobile app (*Settings → Devices → Link Desktop Device*) → the session is stored at `accounts/<user_id>.session` and account metadata lands in SQLite. 2FA passwords are prompted when needed; expired QR tokens auto-refresh.

**Security**: **the `.session` file is the account key** — anyone who obtains it owns the account. Keep `accounts/` out of version control and out of sync folders; revoke the session from your phone's *Settings → Devices* if it ever leaks. `watch.db` also contains raw message text — treat it as sensitive.

**Dev**: `pip install -e ".[dev]"` → `ruff check` + `pytest`. Tests mock telethon; no real network needed. GUI tests skip automatically without PyQt6.
