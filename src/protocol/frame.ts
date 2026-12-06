/**
 * 帧构造与解析
 *
 * 布局： 5A A5 | LEN | DST | SRC | CMD | INDEX | DATA_LEN | DATA...
 * 说明：LEN 的实际语义在不同固件里不统一，这里保留原实现的写法（逐字节一致）。
 */

import { type Bytes, asciiBytes, concat, fromHex } from '../core/bytes'
import { BOARD_DIS, BOARD_TFT, BUS_BT, CMD_READ, CMD_WRITE } from './constants'

export interface Frame {
  dst: number
  src: number
  cmd: number
  index: number
  data: Bytes
}

export const buildReadFrame = (module: number, index: number, length: number): Bytes =>
  new Uint8Array([0x5a, 0xa5, 0x01, BUS_BT, module, CMD_READ, index & 0xff, length & 0xff])

export const buildWriteFrame = (module: number, index: number, value: number): Bytes =>
  new Uint8Array([0x5a, 0xa5, 0x01, BUS_BT, module, CMD_WRITE, index & 0xff, value & 0xff])

/** 板卡通用帧（IAP / 内联句柄写） */
export const buildBoardFrame = (board: number, command: number, index: number, data: Bytes): Bytes => {
  if (data.length > 255) throw new Error('单帧数据超过 255 字节')
  return concat(new Uint8Array([0x5a, 0xa5, data.length & 0xff, board, command, index & 0xff]), data)
}

/** 读取车辆身份 */
export const buildPrecomm = (): Bytes => fromHex('5AA5003E045B00')

/** 临时配对（携带 14 字节 SN） */
export const buildPairTemp = (serial: Bytes): Bytes => concat(fromHex('5AA50E3E045D00'), serial)

/** 提交配对（携带 32 字节 secret） */
export const buildPairCommit = (secret: Bytes): Bytes => concat(fromHex('5AA5203E045C00'), secret)

/** 认证（携带 14 字节 SN） */
export const buildAuthenticate = (serial: Bytes): Bytes => concat(fromHex('5AA50E3E045D00'), serial)

/** 从字节流里切出完整帧（容忍粘包 / 断包） */
export function splitFrames(buffer: Bytes): { frames: Bytes[]; rest: Bytes } {
  const frames: Bytes[] = []
  let offset = 0
  while (buffer.length - offset >= 3) {
    if (buffer[offset] !== 0x5a || buffer[offset + 1] !== 0xa5) {
      offset++
      continue
    }
    // 明文帧长度 = LEN + 7；链路上还带 4 字节 MAC + 2 字节计数器，所以实际长度 = LEN + 13
    const wireLength = (buffer[offset + 2]! & 0xff) + WIRE_OVERHEAD
    if (buffer.length - offset < wireLength) break
    frames.push(buffer.subarray(offset, offset + wireLength))
    offset += wireLength
  }
  return { frames, rest: buffer.subarray(offset) }
}

/** 明文长度 = LEN + 7 */
export const PLAIN_OVERHEAD = 7
/** 链路长度 = 明文 + 4 字节 MAC + 2 字节计数器 = LEN + 13 */
export const WIRE_OVERHEAD = 13

/** 解析明文帧（用于日志 / 调试展示） */
export function parseFrame(plain: Bytes): Frame | null {
  if (plain.length < 8) return null
  if (plain[0] !== 0x5a || plain[1] !== 0xa5) return null
  return {
    dst: plain[3]!,
    src: plain[4]!,
    cmd: plain[5]!,
    index: plain[6]!,
    data: plain.subarray(7),
  }
}

export const isBoard = (frame: Frame, board: number): boolean => frame.dst === board
export const isTft = (frame: Frame): boolean => frame.dst === BOARD_TFT
export const isDis = (frame: Frame): boolean => frame.dst === BOARD_DIS

export const serialBytes = (serial: string): Bytes => asciiBytes(serial.padEnd(14, '\0').slice(0, 14))
