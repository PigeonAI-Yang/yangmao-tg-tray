import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

/** Call the python sidecar through the rust host. */
export async function rpc<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const res = await invoke<{ ok: boolean; result?: T; error?: string }>('rpc_call', { method, params })
  if (!res.ok) throw new Error(res.error ?? 'rpc error')
  return res.result as T
}

export interface SidecarEvent {
  event: string
  data: unknown
}

export function onSidecarEvent(handler: (ev: SidecarEvent) => void): Promise<UnlistenFn> {
  return listen<SidecarEvent>('sidecar-event', (e) => handler(e.payload))
}
