<script setup lang="ts">
import { computed, ref } from 'vue'
import { useClient } from '../../composables/useClient'
import { useToast } from '../../composables/useToast'
import { fromHex, toHex } from '../../core/bytes'
import { loadSecrets } from '../../services/storage'

const { state, client, connect, pair, disconnect, setDeviceName } = useClient()
const { pushToast } = useToast()

const nameInput = ref(state.deviceName)
const working = ref(false)

const secretLoaded = computed(() => {
  const serial = state.identity?.serial
  return !!(serial && loadSecrets()[serial])
})

async function onConnect(): Promise<void> {
  if (!nameInput.value.trim()) {
    pushToast('必须填写车辆的 BLE 广播名（它参与密钥派生）', 'warn', 4000)
    return
  }
  setDeviceName(nameInput.value.trim())
  working.value = true
  try {
    await connect()
    pushToast(state.authenticated ? '已连接并认证' : '已连接，等待配对', 'ok')
  } catch (error) {
    pushToast(`连接失败：${(error as Error).message}`, 'error', 6000)
  } finally {
    working.value = false
  }
}

async function onPair(): Promise<void> {
  working.value = true
  try {
    await pair()
    pushToast('配对成功', 'ok')
  } catch (error) {
    pushToast(`配对失败：${(error as Error).message}`, 'error', 6000)
  } finally {
    working.value = false
  }
}

async function onLogin(): Promise<void> {
  const serial = state.identity?.serial
  if (!serial) return
  const hex = loadSecrets()[serial]
  if (!hex) return pushToast('本机没有保存这台车的 secret', 'warn')
  working.value = true
  try {
    await client.login(fromHex(hex))
    pushToast('登录成功（免按键）', 'ok')
  } catch (error) {
    pushToast(`登录失败：${(error as Error).message}`, 'error', 6000)
  } finally {
    working.value = false
  }
}
</script>

<template>
  <section class="card">
    <h2>连接车辆</h2>
    <p class="muted">
      BLE 广播名就是 Encryption2 的初始密钥来源，必须和车机显示的一致（通常是 SN 那串）。
    </p>

    <div class="row">
      <input v-model="nameInput" class="input" placeholder="BLE 广播名，例如 N4BCD21A0B123456" />
      <button class="btn primary" :disabled="working" @click="onConnect">扫描并连接</button>
      <button class="btn" :disabled="!state.connected" @click="disconnect">断开</button>
    </div>

    <div v-if="state.identity" class="kv">
      <div class="k">SN</div><div class="v mono">{{ state.identity.serial }}</div>
      <div class="k">已保存密码</div><div class="v">{{ state.identity.savedKey ? '是（可免按键登录）' : '否（需配对一次）' }}</div>
      <div class="k">本机 secret</div><div class="v">{{ secretLoaded ? '已保存' : '无' }}</div>
      <div class="k">authParam</div><div class="v mono">{{ toHex(state.identity.authParam) }}</div>
    </div>

    <div class="row">
      <button class="btn" :disabled="!state.connected || state.authenticated || working" @click="onPair">
        临时配对（需车上按确认键）
      </button>
      <button class="btn" :disabled="!state.connected || state.authenticated || !state.identity?.savedKey || working" @click="onLogin">
        用已保存 secret 登录
      </button>
    </div>

    <p class="muted">状态：{{ state.connected ? (state.authenticated ? '已认证' : '已连接 / 未认证') : '未连接' }}</p>
  </section>
</template>
