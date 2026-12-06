/**
 * Ninebot Encryption2：BLE 链路加解密
 *
 * 两个阶段：
 *  1) initial（握手前）：帧体与 AES(SHA1(name||APK)) 生成的 mask 循环异或，尾部补 16 位反码和
 *  2) session（配对后）：CTR 模式（AES 加密 nonce 块流）+ 4 字节 MAC + 2 字节计数器
 */

import { APK_CONSTANT } from './constants'
import {
  type Bytes,
  asciiBytes,
  concat,
  fromHex,
  padTo,
  xorBytes,
} from '../core/bytes'
import { type KeySchedule, encryptBlock, expandKey } from '../core/aes'
import { sha1 } from '../core/hash'

const APK = fromHex(APK_CONSTANT)

export interface DecryptedFrame {
  counter: number
  macValid: boolean
  plain: Bytes
}

export class Encryption2 {
  private readonly initialMask: Bytes
  private readonly fallbackPassword: Bytes
  private sessionSchedule: KeySchedule | null = null
  private authParameter: Bytes | null = null

  private constructor(initialMask: Bytes, fallbackPassword: Bytes) {
    this.initialMask = initialMask
    this.fallbackPassword = fallbackPassword
  }

  /** 由 BLE 广播名派生初始 mask（名字就是密钥来源） */
  static async create(deviceName: string): Promise<Encryption2> {
    const ascii = asciiBytes(deviceName)
    const first16 = padTo(ascii, 16)
    const fallback = ascii.length > 16 ? ascii.slice(ascii.length - 16) : first16
    const digest = await sha1(concat(first16, APK))
    const mask = encryptBlock(expandKey(digest.subarray(0, 16)), APK)
    return new Encryption2(mask, fallback.slice())
  }

  /** 建立会话：sessionKey = SHA1(password || authParam)[:16] */
  async establish(password16: Bytes, auth16: Bytes): Promise<void> {
    if (password16.length !== 16) throw new Error('password 必须 16 字节')
    if (auth16.length !== 16) throw new Error('authParam 必须 16 字节')
    const digest = await sha1(concat(password16, auth16))
    this.sessionSchedule = expandKey(digest.subarray(0, 16))
    this.authParameter = auth16.slice()
  }

  /** 临时配对阶段用「名字派生的 fallback 密码」 */
  async establishPairing(auth16: Bytes): Promise<void> {
    await this.establish(this.fallbackPassword, auth16)
  }

  /**
   * 用任意长度的密钥材料派生会话密钥：sessionKey = SHA1(material || auth16)[:16]
   * 用于试探车端到底用哪种 key material（16 / 32 字节）建立会话。
   */
  async establishWithKeyMaterial(material: Bytes, auth16: Bytes): Promise<void> {
    if (material.length < 16) throw new Error('key material 至少 16 字节')
    if (auth16.length !== 16) throw new Error('authParam 必须 16 字节')
    const digest = await sha1(concat(material, auth16))
    this.sessionSchedule = expandKey(digest.subarray(0, 16))
    this.authParameter = auth16.slice()
  }

  /** 会话是否已建立 */
  get hasSession(): boolean {
    return this.sessionSchedule !== null && this.authParameter !== null
  }

  /** 当前 authParam（调试 / 上层需要时） */
  get authParam(): Bytes | null {
    return this.authParameter ? this.authParameter.slice() : null
  }

  // ---------------------------------------------------------------- initial
  encryptInitial(plain: Bytes): Bytes {
    if (plain.length < 3) throw new Error('帧过短')
    const bodyLength = plain.length - 3
    const out = new Uint8Array(plain.length + 6)
    out.set(plain.subarray(0, 3), 0)
    let sum = 0
    for (let i = 3; i < plain.length; i++) {
      const v = plain[i]!
      out[i] = v ^ this.initialMask[(i - 3) & 15]!
      sum = (sum + v) & 0xffff
    }
    const complement = ~sum & 0xffff
    out[3 + bodyLength] = 0
    out[4 + bodyLength] = 0
    out[5 + bodyLength] = complement & 0xff
    out[6 + bodyLength] = (complement >>> 8) & 0xff
    out[7 + bodyLength] = 0
    out[8 + bodyLength] = 0
    return out
  }

  decryptInitial(wire: Bytes): Bytes {
    if (wire.length < 9) throw new Error('initial 帧过短')
    const plain = wire.slice(0, wire.length - 6)
    for (let i = 3; i < plain.length; i++) {
      plain[i] = plain[i]! ^ this.initialMask[(i - 3) & 15]!
    }
    return plain
  }

  // ---------------------------------------------------------------- session
  private requireSession(): { schedule: KeySchedule; auth: Bytes } {
    if (!this.sessionSchedule || !this.authParameter) throw new Error('Encryption2 会话尚未建立')
    return { schedule: this.sessionSchedule, auth: this.authParameter }
  }

  private nonce(counter: number): Bytes {
    const { auth } = this.requireSession()
    const nonce = new Uint8Array(13)
    nonce[2] = (counter >>> 8) & 0xff
    nonce[3] = counter & 0xff
    nonce.set(auth.subarray(0, 8), 4)
    return nonce
  }

  private counterXor(counter: number, body: Bytes): Bytes {
    const { schedule } = this.requireSession()
    const nonce = this.nonce(counter)
    const out = new Uint8Array(body.length)
    let blockIndex = 1
    for (let offset = 0; offset < body.length; offset += 16, blockIndex++) {
      const block = new Uint8Array(16)
      block[0] = 1
      block.set(nonce, 1)
      block[15] = blockIndex & 0xff
      const mask = encryptBlock(schedule, block)
      const count = Math.min(16, body.length - offset)
      for (let i = 0; i < count; i++) out[offset + i] = body[offset + i]! ^ mask[i]!
    }
    return out
  }

  private mac(counter: number, plain: Bytes): Bytes {
    const { schedule } = this.requireSession()
    const nonce = this.nonce(counter)
    const block = new Uint8Array(16)
    block[0] = 0x59
    block.set(nonce, 1)
    block[15] = (plain.length - 3) & 0xff

    let state = encryptBlock(schedule, block)
    state = encryptBlock(schedule, xorBytes(state, padTo(plain.subarray(0, 3), 16)))
    for (let offset = 3; offset < plain.length; offset += 16) {
      state = encryptBlock(schedule, xorBytes(state, padTo(plain.subarray(offset, offset + 16), 16)))
    }
    const counterBlock = new Uint8Array(16)
    counterBlock[0] = 1
    const mask = encryptBlock(schedule, counterBlock)
    return state.slice(0, 4).map((b, i) => b ^ mask[i]!)
  }

  encryptFrame(counter: number, plain: Bytes): Bytes {
    if (plain.length < 3) throw new Error('帧过短')
    if (counter < 1 || counter > 0xffff) throw new Error('计数器越界')
    const body = this.counterXor(counter, plain.subarray(3))
    const tag = this.mac(counter, plain)
    return concat(plain.subarray(0, 3), body, tag, new Uint8Array([(counter >>> 8) & 0xff, counter & 0xff]))
  }

  decryptFrame(wire: Bytes): DecryptedFrame {
    if (wire.length < 9) throw new Error('会话帧过短')
    const counter = ((wire[wire.length - 2]! & 0xff) << 8) | (wire[wire.length - 1]! & 0xff)
    const body = this.counterXor(counter, wire.subarray(3, wire.length - 6))
    const plain = concat(wire.subarray(0, 3), body)
    const expected = this.mac(counter, plain)
    const actual = wire.subarray(wire.length - 6, wire.length - 2)
    let macValid = true
    for (let i = 0; i < 4; i++) if (expected[i] !== actual[i]) macValid = false
    return { counter, macValid, plain }
  }

  /** 供测试/诊断：当前初始 mask */
  get debugInitialMask(): Bytes {
    return this.initialMask.slice()
  }
}
