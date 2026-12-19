export interface Account {
  user_id: number
  session_path: string
  phone: string | null
  username: string | null
  first_name: string | null
  login_at: string | null
  last_msg_at: string | null
  new_today: number
  ident: string
  display_name: string
}

export interface QrLoginState {
  login_id: string
  phase: 'qr' | 'expired' | 'password' | 'done' | 'error'
  url?: string
  message?: string
  account?: {
    user_id: number
    username: string | null
    phone: string | null
    first_name: string | null
  }
}

export interface SweepResult {
  account: string
  scanned?: number
  new?: number
  alerts?: number
  errors?: string[]
  error?: string
}

export interface ProxyConfig {
  type: 'none' | 'socks5' | 'http'
  host: string
  port: number
}

export interface AppConfig {
  data_dir: string
  interval_min: number
  report_times: string[]
  proxy: ProxyConfig
  sweeping: boolean
  feed_retention: number
}

export interface FeedMessage {
  id?: number
  account: string
  chat_id?: number
  chat_title: string
  msg_id?: number
  sender: string
  ts: string
  text: string
  alert: number
  media_type?: string
  media_path?: string
}

export interface Candidate {
  chat_id: number
  title: string
  username: string | null
  members: number | null
  first_seen: string
  status: 'pending' | 'watching' | 'ignored'
}

export interface AccountStat {
  user_id: number
  account: string
  watch_count: number
  msgs_1h: number
  light: 'green' | 'yellow' | 'red'
  listener_status: string
  listener_error: string
  last_event_ts: string
}
