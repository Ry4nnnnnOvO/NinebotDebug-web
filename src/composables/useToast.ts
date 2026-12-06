import { reactive } from 'vue'

export interface ToastItem {
  id: number
  text: string
  kind: 'info' | 'ok' | 'warn' | 'error'
}

const state = reactive<{ items: ToastItem[] }>({ items: [] })
let seq = 0

export const pushToast = (text: string, kind: ToastItem['kind'] = 'info', ms = 2600): void => {
  const item: ToastItem = { id: ++seq, text, kind }
  state.items.push(item)
  setTimeout(() => {
    const i = state.items.findIndex((t) => t.id === item.id)
    if (i >= 0) state.items.splice(i, 1)
  }, ms)
}

export const useToast = () => ({ toasts: state.items, pushToast })