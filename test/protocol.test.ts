/**
 * Protocol unit tests (no browser, no vehicle required).
 *   pnpm test
 */

import { describe, expect, it } from 'vitest'
import { fromHex, toHex } from '../src/core/bytes'
import { encryptBlock, expandKey } from '../src/core/aes'
import { Encryption2 } from '../src/protocol/encryption2'
import { capacityChoices, decodeCapacity, encodeProfile, nominalVoltage } from '../src/protocol/bfg'
import { buildReadFrame, splitFrames } from '../src/protocol/frame'
import { MODULE_BFG } from '../src/protocol/constants'

describe('AES-128', () => {
  it('passes the FIPS-197 C.1 vector', () => {
    const key = fromHex('000102030405060708090a0b0c0d0e0f')
    const plain = fromHex('00112233445566778899aabbccddeeff')
    expect(toHex(encryptBlock(expandKey(key), plain))).toBe('69c4e0d86a7b0430d8cdb78070b4c55a')
  })
})

describe('Encryption2', () => {
  it('derives the same initial mask as the verified implementation', async () => {
    const enc = await Encryption2.create('N4BCD21A0B123456')
    expect(toHex(enc.debugInitialMask)).toBe('3494a3b78ae30759a472e7b8887ad297')
  })

  it('round-trips a session frame with a valid MAC', async () => {
    const enc = await Encryption2.create('N4BCD21A0B123456')
    await enc.establish(new Uint8Array(16), new Uint8Array(16).fill(7))
    const plain = new Uint8Array([0x5a, 0xa5, 0x0e, 0x3e, 0x04, 0x5d, 0x00])
    const wire = enc.encryptFrame(3, plain)
    const back = enc.decryptFrame(wire)
    expect(back.macValid).toBe(true)
    expect(back.counter).toBe(3)
    expect(toHex(back.plain)).toBe(toHex(plain))
  })

  it('detects tampered ciphertext', async () => {
    const enc = await Encryption2.create('N4BCD21A0B123456')
    await enc.establish(new Uint8Array(16), new Uint8Array(16).fill(7))
    const plain = new Uint8Array([0x5a, 0xa5, 0x0e, 0x3e, 0x04, 0x5d, 0x00])
    const wire = enc.encryptFrame(4, plain)
    wire[5] = (wire[5] ?? 0) ^ 0xff
    expect(enc.decryptFrame(wire).macValid).toBe(false)
  })
})

describe('BFG capacity table', () => {
  it('handles the 48V / index 5 special case (24.5Ah)', () => {
    expect(decodeCapacity(encodeProfile(5, 2))).toBe(24500)
  })

  it('maps 72V / index 3 to 36Ah', () => {
    expect(decodeCapacity(encodeProfile(3, 0))).toBe(36000)
  })

  it('maps voltage code to nominal voltage', () => {
    expect(nominalVoltage(encodeProfile(0, 1))).toBe(60)
  })

  it('exposes 16 choices per voltage', () => {
    expect(capacityChoices(0)).toHaveLength(16)
    expect(capacityChoices(2)[5]?.mah).toBe(24500)
  })
})

describe('frame building', () => {
  it('builds the BFG profile read frame', () => {
    expect(toHex(buildReadFrame(MODULE_BFG, 0x00, 2))).toBe('5aa5013e10010002')
  })

  it('splits two concatenated wire frames (LEN + 13)', () => {
    const read = buildReadFrame(MODULE_BFG, 0x00, 2)
    // 链路帧 = 明文 + 4 字节 MAC + 2 字节计数器
    const wire = (plain: Uint8Array): Uint8Array =>
      new Uint8Array([...plain, 0xaa, 0xbb, 0xcc, 0xdd, 0x00, 0x07])
    const merged = new Uint8Array([...wire(read), ...wire(read)])
    const { frames, rest } = splitFrames(merged)
    expect(frames).toHaveLength(2)
    expect(frames[0]!.length).toBe(read.length + 6)
    expect(rest.length).toBe(0)
  })

  it('waits for the remaining bytes of a partial frame', () => {
    const read = buildReadFrame(MODULE_BFG, 0x00, 2)
    const wire = new Uint8Array([...read, 0xaa, 0xbb, 0xcc, 0xdd, 0x00, 0x07])
    const partial = wire.subarray(0, wire.length - 2)
    const { frames, rest } = splitFrames(partial)
    expect(frames).toHaveLength(0)
    expect(rest.length).toBe(partial.length)
  })

  it('round-trips a real 0x5B identity reply through split → decryptInitial', async () => {
    // 车端 0x5B 应答：LEN=30 → 明文 37 字节，链路 43 字节
    const plain = new Uint8Array(37)
    plain.set([0x5a, 0xa5, 0x1e, 0x04, 0x3e, 0x5b, 0x00], 0)
    plain.set(new Uint8Array(16).fill(0x11), 7) // authParam
    plain.set(new TextEncoder().encode('2PDEL2531J1285'), 23) // SN（14 字节）

    const enc = await Encryption2.create('2PDEL2531J1285')
    const wire = enc.encryptInitial(plain)
    expect(wire.length).toBe(43)

    const { frames, rest } = splitFrames(new Uint8Array([...wire, 0x00]))
    expect(frames).toHaveLength(1)
    expect(frames[0]!.length).toBe(43)

    const decoded = enc.decryptInitial(frames[0]!)
    expect(decoded.length).toBe(37)
    // precomm 的判定条件
    expect(decoded[3]).toBe(0x04)
    expect(decoded[5]).toBe(0x5b)
    expect(new TextDecoder().decode(decoded.slice(23, 37))).toBe('2PDEL2531J1285')
    expect(rest.length).toBe(1)
  })
})
