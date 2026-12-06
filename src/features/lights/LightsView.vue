<script setup lang="ts">
import { ref } from 'vue'
import { useClient } from '../../composables/useClient'
import { useToast } from '../../composables/useToast'

const { state, client, pushLog } = useClient()
const { pushToast } = useToast()

const left = ref('#00d0ff')
const right = ref('#00d0ff')
const forceWhite = ref(false)
const mode = ref<'auto' | 'no-response' | 'with-response'>('auto')
const busy = ref(false)

const hexToRgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]

async function send(): Promise<void> {
  if (!state.authenticated) return pushToast('先连接并认证', 'warn')
  const [r, g, b] = hexToRgb(left.value)
  const [r2, g2, b2] = hexToRgb(right.value)
  const white = forceWhite.value || (r === 255 && g === 255 && b === 255) ? 255 : 0
  busy.value = true
  try {
    await client.setHandleRgbColors(
      new Uint8Array([r, g, b, white]),
      new Uint8Array([r2, g2, b2, white]),
      { mode: mode.value },
    )
    pushLog(`[rgb] 142=[${r},${g},${b},${white}] 157=[${r2},${g2},${b2},${white}] mode=${mode.value}`)
    pushToast('RGB 指令已发送', 'ok')
  } catch (error) {
    pushToast(`失败：${(error as Error).message}`, 'error', 6000)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="card">
    <h2>把手灯 RGB</h2>
    <p class="muted">写 DIS 板 142 / 157 两个句柄；若灯条无变化，说明当前仪表固件未开放这两个属性。</p>

    <div class="row two">
      <label class="field"><span>左</span><input v-model="left" type="color" class="color" /></label>
      <label class="field"><span>右</span><input v-model="right" type="color" class="color" /></label>
      <label class="field inline"><input v-model="forceWhite" type="checkbox" /><span>白光通道强制 255</span></label>
      <label class="field">
        <span>写入模式</span>
        <select v-model="mode" class="input">
          <option value="auto">auto</option>
          <option value="no-response">no-response</option>
          <option value="with-response">with-response</option>
        </select>
      </label>
    </div>

    <div class="row">
      <button class="btn primary" :disabled="!state.authenticated || busy" @click="send">发送颜色</button>
    </div>
  </section>
</template>