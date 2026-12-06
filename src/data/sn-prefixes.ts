/**
 * 九号支持机型的序列号前缀（取自上游 NinebotDebug 的 AUTO_PROFILE）：
 *   0WDA → MZ MIX 2024（未完整测试）
 *   4LDA / 4LDB → MZ3 30
 *   2PDE → MZ MIX 25（MzMIX 2025）
 *   0KDK → F2z 110 MAX
 *   1RDA / 1RDF → Mmax2 110P
 *
 * 用途：Web Bluetooth 的 requestDevice 只支持 namePrefix / name / 服务 UUID 过滤，
 * 用这些前缀能把系统选择器里几十个 BLE 设备收窄到目标车辆。
 */

export interface SnPrefixInfo {
  prefix: string
  model: string
}

export const SN_PREFIXES: SnPrefixInfo[] = [
  { prefix: '0WDA', model: 'MZ MIX 2024' },
  { prefix: '4LDA', model: 'MZ3 30' },
  { prefix: '4LDB', model: 'MZ3 30' },
  { prefix: '2PDE', model: 'MzMIX 2025' },
  { prefix: '0KDK', model: 'F2z 110 MAX' },
  { prefix: '1RDA', model: 'Mmax2 110P' },
  { prefix: '1RDF', model: 'Mmax2 110P' },
]

/** 供 UI 展示的一行说明 */
export const SN_PREFIX_LABEL = SN_PREFIXES.map((p) => p.prefix).join(' / ')

/** 名字是否像九号的序列号（前缀命中即认为像） */
export function looksLikeNinebot(name: string | null | undefined): boolean {
  if (!name) return false
  const upper = name.trim().toUpperCase()
  return SN_PREFIXES.some((p) => upper.startsWith(p.prefix))
}

/** Web Bluetooth 的 filters 参数 */
export function snFilters(): Array<{ namePrefix: string }> {
  return SN_PREFIXES.map((p) => ({ namePrefix: p.prefix }))
}
