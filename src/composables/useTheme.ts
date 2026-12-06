/**
 * 主题：浅色 / 深色 / 跟随系统
 * 选择持久化到 localStorage，写到 <html data-theme>
 */

import { computed, ref } from 'vue'

export type ThemeMode = 'light' | 'dark' | 'system'
type Resolved = 'light' | 'dark'

const KEY = 'nb.theme'
const media = window.matchMedia?.('(prefers-color-scheme: light)')

const saved = ((): ThemeMode => {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'light' || v === 'dark' || v === 'system') return v
  } catch {
    /* ignore */
  }
  return 'system'
})()

const mode = ref<ThemeMode>(saved)

const resolve = (m: ThemeMode): Resolved =>
  m === 'system' ? (media?.matches ? 'light' : 'dark') : m

const resolved = ref<Resolved>(resolve(mode.value))

function apply(): void {
  resolved.value = resolve(mode.value)
  document.documentElement.dataset.theme = resolved.value
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', resolved.value === 'light' ? '#F4F5F7' : '#0A0B0D')
  try {
    localStorage.setItem(KEY, mode.value)
  } catch {
    /* ignore */
  }
}

media?.addEventListener?.('change', () => {
  if (mode.value === 'system') apply()
})

apply()

export function useTheme() {
  return {
    /** 当前模式（含 system） */
    mode,
    /** 实际生效的主题 */
    resolved: computed(() => resolved.value),
    setMode(value: ThemeMode) {
      mode.value = value
      apply()
    },
    /** 在两态之间快速切换（system 时按当前实际值取反） */
    toggle() {
      mode.value = resolved.value === 'dark' ? 'light' : 'dark'
      apply()
    },
  }
}
