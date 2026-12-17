![banner](assets/banner.png)

# yangmao-tg-tray

Telegram 多账号托盘管家（Windows 常驻）：QR 扫码登录 → 后台盯群巡扫 → 中文日报，一键复制给 AI。

A Windows system-tray companion that manages multiple Telegram accounts of your own: log in by scanning a QR code with your phone, sweep watched groups on a schedule, and generate a Chinese markdown daily digest.

---

## 功能

- **托盘常驻**：PyQt6 `QSystemTrayIcon`，点开看板列出所有已登录账号（账号名 / 手机号或 username / 登录时间 / 最新消息时间 / 今日新增条数）。
- **QR 扫码登录**（自有管线，不依赖 Telegram Desktop）：「添加账号」→ 生成二维码 → 手机 Telegram「设置 → 设备 → 链接设备」扫码 → session 落到 `accounts/<user_id>.session`，元数据入 SQLite。支持两步验证密码输入，二维码约 30 秒过期自动刷新。
- **后台巡扫**：asyncio 后台任务按 `watch.json` 配置盯群，`iter_messages` 分批增量抓取，`state` 表记录每个群的 `last_msg_id`，不重复入库。默认 15 分钟一轮，托盘菜单可切 5/15/30/60。
- **日报**：默认 08:00 / 20:00 生成中文 markdown 日报落 `reports/`，托盘「查看最新日报」用默认编辑器打开，「复制日报到剪贴板」方便直接粘给 AI。
- **告警过滤**：`alert_regex` 命中且不含 `spam_regex` 的消息标 `alert=1`，进日报「告警命中」段。
- **性能预算**：客户端懒加载，每轮巡扫 connect → 抓完 → disconnect，不常驻连接；SQLite WAL；单账号单协程串行扫群；托盘空闲 <100MB 内存。

## 安装与运行

```bash
pip install -e .
python -m yangmao_tg_tray          # 托盘模式
python -m yangmao_tg_tray --once   # 无头单轮巡扫
python -m yangmao_tg_tray --report # 立即生成日报并打印路径
```

打包单文件 exe（本机执行，不走 CI）：

```bash
python build.py    # PyInstaller --onefile --windowed → dist/yangmao-tg-tray.exe
```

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

**Features**: system-tray multi-account manager; QR-code login using Telegram's official link-device flow (tdesktop's public API credentials, embedded in `config.py`); scheduled incremental group sweeps into SQLite (WAL); Chinese markdown daily digest at configurable times; tray menu adjusts sweep interval (5/15/30/60 min) and copies the digest to the clipboard.

**Login flow**: *Add account* → a QR code is generated via `client.qr_login()` → scan it from the Telegram mobile app (*Settings → Devices → Link Desktop Device*) → the session is stored at `accounts/<user_id>.session` and account metadata lands in SQLite. 2FA passwords are prompted when needed; expired QR tokens auto-refresh.

**Security**: **the `.session` file is the account key** — anyone who obtains it owns the account. Keep `accounts/` out of version control and out of sync folders; revoke the session from your phone's *Settings → Devices* if it ever leaks. `watch.db` also contains raw message text — treat it as sensitive.

**Dev**: `pip install -e ".[dev]"` → `ruff check` + `pytest`. Tests mock telethon; no real network needed. GUI tests skip automatically without PyQt6.
