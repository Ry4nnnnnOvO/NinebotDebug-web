/**
 * BFG（电池计量模块）profile 编解码
 *
 * profile 字节 = (容量档位 index << 4) | 电压码 code
 * 电压码：0=72V 1=60V 2=48V
 */

export const CAPACITY_TABLE = [
  20000, 10500, 18000, 36000,
  10500, 26000, 14000, 38000,
  13000, 22000, 39000, 45000,
  46000, 55000, 52000, 18000,
] as const

export const VOLTAGE_BY_CODE: Record<number, number> = { 0: 72, 1: 60, 2: 48 }
export const CODE_BY_VOLTAGE: Record<number, number> = { 72: 0, 60: 1, 48: 2 }

/** 档位 + 电压码 → profile 字节 */
export const encodeProfile = (index: number, voltageCode: number): number =>
  ((index & 0x0f) << 4) | (voltageCode & 0x0f)

/** profile 字节 → 该档位的标称容量（mAh），非法返回 -1 */
export const decodeCapacity = (profile: number): number => {
  const value = profile & 0xff
  const code = value & 0x0f
  const index = (value >> 4) & 0x0f
  if (code > 2) return -1
  // 固件特例：档位 5 + 48V = 24.5Ah
  if (index === 5 && code === 2) return 24500
  return CAPACITY_TABLE[index] ?? -1
}

export const nominalVoltage = (profile: number): number =>
  VOLTAGE_BY_CODE[profile & 0x0f] ?? -1

export const voltageLabel = (code: number): string => {
  const v = VOLTAGE_BY_CODE[code]
  return v ? `${v}V` : '未知'
}

/** 仪表侧电压配置（DIS 0x92 低 4 位）→ 文案 */
export const disVoltageLabel = (raw: number | null): string => {
  if (raw === null) return '读取失败'
  const low = raw & 0x0f
  if (low === 1) return '72V'
  if (low === 2) return '60V'
  if (low === 3) return '48V'
  return '未知'
}

export const formatCapacity = (mah: number): string =>
  mah < 0 ? '—' : `${(mah / 1000).toFixed(1)} Ah`

export interface CapacityChoice {
  index: number
  mah: number
  voltage: number
  profile: number
}

/** 某电压下的全部档位选项 */
export const capacityChoices = (voltageCode: number): CapacityChoice[] =>
  CAPACITY_TABLE.map((_, index) => {
    const profile = encodeProfile(index, voltageCode)
    return {
      index,
      profile,
      mah: decodeCapacity(profile),
      voltage: VOLTAGE_BY_CODE[voltageCode] ?? -1,
    }
  })
