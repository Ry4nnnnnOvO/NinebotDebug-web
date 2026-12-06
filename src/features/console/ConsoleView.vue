<script setup lang="ts">
import { computed, ref } from 'vue'
import { useClient } from '../../composables/useClient'
import { useToast } from '../../composables/useToast'
import { fromHex, toHex } from '../../core/bytes'
import { MODULE_BFG, MODULE_DIS } from '../../protocol/constants'

const { state, client, pushLog } = useClient()
const { pushToast } = useToast()

/** 寄存器读：模块 + 索引 + 长度 */
const module = ref(MODULE_DIS)
const indexHex = ref('0x00')
const length = ref(2)
const readResult = ref('')

/** 手工发帧（明文十六进制，会自动走 Encryption2） */
const plainHex = ref('')
const busy = ref(false)

const parsedIndex = computed(() => {
  const n = Number(indexHex.value.startsWith('0x') ? indexHex.value : `0x${indexHex.value}`)
  return Number.isFinite(n) ? n : 0
})

async function readRegister(): Promise<void> {
  busy.value = true
  try {
    const bytes = await client.readRegister(module.value, parsedIndex.value, length.value)
    readResult.value = `${bytes.length} 字节: ${toHex(bytes)}`
    pushLog(`读 reg[0x${parsedIndex.value.toString(16)}] = ${toHex(bytes)}`)
  } catch (error) {
    pushToast(`读取失败：${(error as Error).message}`, 'error', 6000)
  } finally {
    busy.value = false
  }
}

async function sendPlain(): Promise<void> {
  const clean = plainHex.value.replace(/[^0-9a-fA-F]/g, '')
  if (!clean || clean.length % 2) return pushToast('请输入偶数长度的 hex', 'warn')
  busy.value = true
  try {
    await client.sendRawPlain(fromHex(clean))
    pushLog(`[raw] ${clean.toLowerCase()}`)
    pushToast('已发送', 'ok')
  } catch (error) {
    pushToast(`发送失败：${(error as Error).message}`, 'error', 6000)
  } finally {
    busy.value = false
  }
}

function fillExample(): void {
  // 读 BGF profile（0x10 模块 0x00 寄存器 1 字节）
  plainHex.value = '5a a5 01 3e 10 01 00 01'
}
</script>

<template>
  <section class="card">
    <h2>调试台</h2>
    <p class="muted">直接读寄存器或手工发帧。帧会自动经过 Encryption2 加密，不需要自己算 MAC。</p>

    <div class="row two">
      <label class="field">
        <span>模块</span>
        <select v-model.number="module" class="input">
          <option :value="MODULE_DIS">0x01 DIS（仪表 / 主控）</option>
          <option :value="MODULE_BFG">0x10 BGF（电池计量）</option>
        </select>
      </label>
      <label class="field"><span>索引</span><input v-model="indexHex" class="input" placeholder="0x00" /></label>
      <label class="field"><span>长度</span><input v-model.number="length" type="number" min="1" max="64" class="input" /></label>
      <button class="btn" :disabled="!state.authenticated || busy" @click="readRegister">读取</button>
    </div>
    <p v-if="readResult" class="mono">{{ readResult }}</p>

    <hr />

    <label class="field">
      <span>手工帧（明文 hex，帧头 5A A5）</span>
      <input v-model="plainHex" class="input mono" placeholder="5a a5 01 3e 10 01 00 01" />
    </label>
    <div class="row">
      <button class="btn" @click="fillExample">填示例</button>
      <button class="btn primary" :disabled="!state.authenticated || busy" @click="sendPlain">发送</button>
    </div>
  </section>
</template>
