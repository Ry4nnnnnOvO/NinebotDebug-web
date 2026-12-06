/**
 * 哈希：统一走 WebCrypto（浏览器与 Node 18+ 都提供 globalThis.crypto）
 */

import type { Bytes } from './bytes'

const assertCrypto = (): SubtleCrypto => {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('当前环境没有 WebCrypto：请用 https / localhost 打开，或升级 Node')
  return subtle
}

const digest = async (alg: 'SHA-1' | 'SHA-256', data: Bytes): Promise<Bytes> => {
  const buf = await assertCrypto().digest(alg, data as unknown as BufferSource)
  return new Uint8Array(buf)
}

export const sha1 = (data: Bytes): Promise<Bytes> => digest('SHA-1', data)
export const sha256 = (data: Bytes): Promise<Bytes> => digest('SHA-256', data)
