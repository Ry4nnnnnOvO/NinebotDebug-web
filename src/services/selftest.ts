/**
 * 协议自检：不连车也能验证密码学与帧构造是否正常
 * 在「关于」里点一下就能跑，结果直接展示。
 */

import { fromHex, toHex } from '../core/bytes'
import { encryptBlock, expandKey } from '../core/aes'
import { Encryption2 } from '../protocol/encryption2'
import { buildReadFrame, splitFrames } from '../protocol/frame'
import { MODULE_BFG } from '../protocol/constants'
import { decodeCapacity, encodeProfile } from '../protocol/bfg'
import { detectModel } from '../data/sn-models'

export interface TestLine {
  label: string
  ok: boolean
  detail: string
}

export interface TestResult {
  ok: boolean
  lines: TestLine[]
  at: string
}

export async function runSelfTest(): Promise<TestResult> {
  const lines: TestLine[] = []

  // 1) AES-128 FIPS-197
  const ct = toHex(
    encryptBlock(
      expandKey(fromHex('000102030405060708090a0b0c0d0e0f')),
      fromHex('00112233445566778899aabbccddeeff'),
    ),
  )
  lines.push({
    label: 'AES-128',
    ok: ct === '69c4e0d86a7b0430d8cdb78070b4c55a',
    detail: ct,
  })

  // 2) Encryption2 初始 mask
  const enc = await Encryption2.create('N4BCD21A0B123456')
  const mask = toHex(enc.debugInitialMask)
  lines.push({
    label: 'Encryption2 初始',
    ok: mask === '3494a3b78ae30759a472e7b8887ad297',
    detail: mask,
  })

  // 3) 会话帧往返
  await enc.establish(new Uint8Array(16), new Uint8Array(16).fill(7))
  const plain = new Uint8Array([0x5a, 0xa5, 0x0e, 0x3e, 0x04, 0x5d, 0x00])
  const wire = enc.encryptFrame(3, plain)
  const back = enc.decryptFrame(wire)
  lines.push({
    label: 'Encryption2 会话',
    ok: back.macValid && toHex(back.plain) === toHex(plain),
    detail: `${wire.length} 字节 · MAC ${back.macValid ? '有效' : '无效'}`,
  })

  // 4) 帧构造 + 切帧（链路长度 = LEN + 13）（链路帧 = 明文 + 4 字节 MAC + 2 字节计数器）
  const read = buildReadFrame(MODULE_BFG, 0x00, 2)
  const wireFrames = new Uint8Array([...read, 0xaa, 0xbb, 0xcc, 0xdd, 0x00, 0x07])
  const frames = splitFrames(new Uint8Array([...wireFrames, ...wireFrames])).frames.length
  lines.push({
    label: '帧构造',
    ok: toHex(read) === '5aa5013e10010002' && frames === 2,
    detail: `${toHex(read)} · 粘包切分 ${frames} 帧`,
  })

  // 5) 容量档表
  const cap = decodeCapacity(encodeProfile(5, 2))
  lines.push({
    label: '容量档表',
    ok: cap === 24500,
    detail: `48V/档位5 = ${cap} mAh`,
  })

  // 6) SN 车型识别
  const sn = detectModel('2PDEL2531J1285')
  lines.push({
    label: 'SN 识别',
    ok: sn?.displayName === 'MzMIX 2025',
    detail: sn ? `${sn.prefix} → ${sn.displayName}` : '未命中',
  })

  const at = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  return { ok: lines.every((l) => l.ok), lines, at }
}
