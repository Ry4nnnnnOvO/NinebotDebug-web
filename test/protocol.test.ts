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

  it('splits two concatenated frames', () => {
    const read = buildReadFrame(MODULE_BFG, 0x00, 2)
    const merged = new Uint8Array([...read, ...read])
    expect(splitFrames(merged).frames).toHaveLength(2)
  })
})
