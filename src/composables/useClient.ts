/**
 * 全局 client 状态（单例）
 *
 * 视图通过 useClient() 拿到响应式状态和方法；不直接 new NinebotBleClient。
 */

import { computed, reactive, readonly } from 'vue'
import { NinebotBleClient } from '../protocol/client'
import type { VehicleIdentity } from '../protocol/types'
import { loadSecrets, saveSecret } from '../services/storage'
import { fromHex } from '../core/bytes'

export interface LogItem {
  id: number
  time: string
  text: string
  level: 'info' | 'ok' | 'warn' | 'error'
}

interface ClientState {
  connected: boolean
  authenticated: boolean
  busy: boolean
  deviceName: string
  identity: VehicleIdentity | null
  logs: LogItem[]
}

const state = reactive<ClientState>({
  connected: false,
  authenticated: false,
  busy: false,
  deviceName: localStorage.getItem('nb.deviceName') ?? '',
  identity: null,
  logs: [],
})

let seq = 0
const pushLog = (text: string, level: LogItem['level'] = 'info'): void => {
  const d = new Date()
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
  state.logs.push({ id: ++seq, time, text, level })
  if (state.logs.length > 1000) state.logs.splice(0, state.logs.length - 1000)
}

export const client = new NinebotBleClient({
  onLog: (m) => pushLog(m, 'info'),
  onStatus: (m) => pushLog(`[status] ${m}`, 'info'),
  onIdentity: (identity) => {
    state.identity = identity
    pushLog(`身份读取成功：SN=${identity.serial} savedKey=${identity.savedKey}`, 'ok')
  },
  onAuthenticated: () => {
    state.authenticated = true
    pushLog('Encryption2 认证通过', 'ok')
  },
  onDisconnected: (reason) => {
    state.connected = false
    state.authenticated = false
    pushLog(`已断开：${reason}`, 'warn')
  },
})

pushLog('Ninebot 工具箱已启动（协议层 TypeScript 重写版）', 'ok')
if (typeof navigator !== 'undefined' && !navigator.bluetooth) {
  pushLog('当前浏览器没有 Web Bluetooth：请用桌面 Chrome/Edge、Android Chrome，或 iOS Bluefy 打开', 'warn')
}

/** 连接：优先用已保存的 secret 免按键登录，否则交给用户决定是否配对 */
export async function connect(): Promise<void> {
  state.busy = true
  try {
    const identity = await client.connect(state.deviceName)
    state.connected = true
    const secretHex = loadSecrets()[identity.serial]
    if (identity.savedKey && secretHex) {
      pushLog('尝试用本机保存的 secret 免按键登录…')
      await client.login(fromHex(secretHex))
    }
  } finally {
    state.busy = false
  }
}

/** 临时配对（需要车端按键），成功后持久化 secret */
export async function pair(): Promise<void> {
  state.busy = true
  try {
    const secret16 = await client.pair()
    const serial = state.identity?.serial ?? 'unknown'
    saveSecret(serial, Array.from(secret16, (b) => b.toString(16).padStart(2, '0')).join(''))
    pushLog(`配对成功，secret 已保存（SN ${serial}）`, 'ok')
  } finally {
    state.busy = false
  }
}

export function disconnect(): void {
  client.disconnect('用户主动断开')
  state.connected = false
  state.authenticated = false
}

export function clearLogs(): void {
  state.logs.splice(0, state.logs.length)
}

export function useClient() {
  return {
    state: readonly(state) as Readonly<ClientState>,
    client,
    connect,
    pair,
    disconnect,
    clearLogs,
    pushLog,
    canOperate: computed(() => state.connected && state.authenticated),
    setDeviceName(name: string) {
      state.deviceName = name
      localStorage.setItem('nb.deviceName', name)
    },
  }
}
