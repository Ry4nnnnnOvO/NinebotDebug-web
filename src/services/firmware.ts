/** 固件下载 + sha256 校验（多镜像回退） */

import { ASSETS, MIRRORS, type FirmwareAsset } from '../data/assets'
import { toHex } from '../core/bytes'
import { sha256 } from '../core/hash'

const cache = new Map<string, Uint8Array>()

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return toHex(await sha256(bytes))
}

export async function fetchWithTimeout(url: string, timeoutMs = 90000): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { mode: 'cors', cache: 'default', signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export interface LoadHooks {
  log?: (message: string) => void
  onDetail?: (message: string) => void
}

/** 从网络加载并校验固件 */
export async function loadFirmware(asset: FirmwareAsset, hooks: LoadHooks = {}): Promise<Uint8Array> {
  const { log = () => {}, onDetail = () => {} } = hooks
  const hit = cache.get(asset.file)
  if (hit) return hit

  const errors: string[] = []
  for (const mirror of MIRRORS) {
    const url = mirror(asset.file)
    const host = url.split('/')[2] ?? 'mirror'
    try {
      log(`下载固件：${asset.file}`)
      onDetail(`正在下载 ${asset.label}…`)
      const response = await fetchWithTimeout(url)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.length !== asset.size) throw new Error(`大小不匹配（${bytes.length} != ${asset.size}）`)
      const hash = await sha256Hex(bytes)
      if (hash.toLowerCase() !== asset.sha.toLowerCase()) {
        throw new Error(`SHA-256 不匹配（${hash.slice(0, 16)}…）`)
      }
      cache.set(asset.file, bytes)
      log(`固件校验通过：${asset.file} · ${(bytes.length / 1024).toFixed(0)} KB`)
      return bytes
    } catch (error) {
      errors.push(`${host}: ${(error as Error).message}`)
      log(`镜像失败：${host} · ${(error as Error).message}`)
    }
  }
  throw new Error(`固件下载或校验失败。\n${errors.join('\n')}`)
}

/** 本地文件（不做 sha 校验，但会记录大小） */
export async function readLocalFirmware(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer())
}

/** 按板卡分组列出固件 */
export function assetsByBoard(board: 'DIS' | 'TFT'): Array<{ key: string; asset: FirmwareAsset }> {
  return Object.entries(ASSETS)
    .filter(([key]) => (board === 'DIS' ? key.startsWith('DIS') : key.startsWith('TFT')))
    .map(([key, asset]) => ({ key, asset: asset as FirmwareAsset }))
}
