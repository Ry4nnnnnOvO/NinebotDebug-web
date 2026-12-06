/**
 * 通过 SN 前缀识别车型
 *
 * 前缀来自上游实现的车型映射表（AUTO_PROFILE）：
 *   0WDA → 未测试固件, 4LDA/4LDB → MZ3 30, 2PDE → MZ MIX 25,
 *   0KDK → F2z 110 MAX, 1RDA/1RDF → Mmax2 110P
 * 命中后自动切到对应车型的固件方案，并显示车型名。
 */

import { modelById, type ModelInfo } from './models'

export interface SnMatch {
  /** 前缀（4 位） */
  prefix: string
  /** 对应车型 id（没有对应固件时为 null） */
  modelId: string | null
  /** 展示名（可比固件方案名更口语化） */
  displayName: string
  /** 备注 */
  note?: string
}

/** 前缀表：越靠前越优先（这里都是互斥 4 位前缀） */
const PREFIX_TABLE: SnMatch[] = [
  { prefix: '2PDE', modelId: 'mzmix25', displayName: 'MzMIX 2025' },
  { prefix: '4LDA', modelId: 'mz3', displayName: 'MZ3 30' },
  { prefix: '4LDB', modelId: 'mz3', displayName: 'MZ3 30' },
  { prefix: '0KDK', modelId: 'f2z', displayName: 'F2z 110 MAX' },
  { prefix: '1RDA', modelId: 'mmax2', displayName: 'Mmax2 110P' },
  { prefix: '1RDF', modelId: 'mmax2', displayName: 'Mmax2 110P' },
  { prefix: '0WDA', modelId: null, displayName: 'MZ MIX 2024', note: '仅有电压源固件，未完整测试' },
]

/** SN → 车型 */
export function detectModel(serial: string | null | undefined): SnMatch | null {
  if (!serial) return null
  const sn = serial.toUpperCase()
  return PREFIX_TABLE.find((row) => sn.startsWith(row.prefix)) ?? null
}

/** 展示用的车型名（识别不出来就回落到「未知车型」） */
export const modelLabel = (match: SnMatch | null): string =>
  match?.displayName ?? '未知车型'

/** SN 打码显示：2PDE****81285 */
export function maskSerial(serial: string | null | undefined): string {
  if (!serial) return '------'
  if (serial.length <= 8) return serial
  return `${serial.slice(0, 4)}****${serial.slice(-5)}`
}

/** 车型对应的固件方案信息（给 UI 显示） */
export function firmwareModelFor(match: SnMatch | null): ModelInfo | undefined {
  return match?.modelId ? modelById(match.modelId) : undefined
}
