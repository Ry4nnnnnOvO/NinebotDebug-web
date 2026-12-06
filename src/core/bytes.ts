/**
 * 字节工具：全部基于 Uint8Array，不依赖 Buffer（浏览器 / Node 通吃）
 */

export type Bytes = Uint8Array

export const concat = (...parts: Bytes[]): Bytes => {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

/** "5aa50e3e" → Uint8Array */
export const fromHex = (text: string): Bytes => {
  const clean = text.replace(/[^0-9a-fA-F]/g, '')
  if (clean.length % 2) throw new Error(`hex 长度为奇数: ${text}`)
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

export const toHex = (bytes: Bytes): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

export const equalBytes = (a: Bytes | null, b: Bytes | null): boolean => {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export const readU16LE = (bytes: Bytes, offset = 0): number =>
  (bytes[offset]! | (bytes[offset + 1]! << 8)) >>> 0

export const writeU16LE = (bytes: Bytes, offset: number, value: number): void => {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >>> 8) & 0xff
}

export const u32le = (value: number): Bytes => {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value >>> 0, true)
  return out
}

export const asciiBytes = (text: string): Bytes => {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff
  return out
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

export const randomBytes = (length: number): Bytes => {
  const out = new Uint8Array(length)
  crypto.getRandomValues(out)
  return out
}

/** 定长切片（不足补 0） */
export const padTo = (source: Bytes, length: number): Bytes => {
  const out = new Uint8Array(length)
  out.set(source.subarray(0, Math.min(source.length, length)))
  return out
}

export const xorBytes = (a: Bytes, b: Bytes): Bytes => {
  const out = new Uint8Array(a.length)
  for (let i = 0; i < a.length; i++) out[i] = a[i]! ^ b[i % b.length]!
  return out
}
