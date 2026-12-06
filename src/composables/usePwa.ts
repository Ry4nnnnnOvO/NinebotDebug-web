/**
 * PWA：注册 Service Worker + 捕获「添加到主屏幕」安装事件
 */

import { onBeforeUnmount, onMounted, ref } from 'vue'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const deferred = ref<BeforeInstallPromptEvent | null>(null)
const installed = ref(false)
const offlineReady = ref(false)

let bound = false

function bind(): void {
  if (bound) return
  bound = true

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferred.value = event as BeforeInstallPromptEvent
  })
  window.addEventListener('appinstalled', () => {
    installed.value = true
    deferred.value = null
  })

  if (window.matchMedia('(display-mode: standalone)').matches) installed.value = true

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => {
        offlineReady.value = true
      })
      .catch(() => {
        /* 本地未启用 SW 时忽略 */
      })
  }
}

export function usePwa() {
  onMounted(bind)
  onBeforeUnmount(() => {
    /* 事件绑定常驻，无需解绑 */
  })

  return {
    canInstall: () => !!deferred.value,
    installed,
    offlineReady,
    async install(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
      const evt = deferred.value
      if (!evt) return 'unavailable'
      await evt.prompt()
      const { outcome } = await evt.userChoice
      if (outcome === 'accepted') {
        installed.value = true
        deferred.value = null
      }
      return outcome
    },
  }
}
