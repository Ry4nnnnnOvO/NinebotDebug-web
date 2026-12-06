<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useClient } from '../../composables/useClient'
import { useToast } from '../../composables/useToast'
import { assetsByBoard, loadFirmware, readLocalFirmware } from '../../services/firmware'

const { state, client, pushLog } = useClient()
const { pushToast } = useToast()

const board = ref<'DIS' | 'TFT'>('DIS')
const assetKey = ref('')
const localFile = ref<File | null>(null)
const percent = ref(0)
const stage = ref('未开始')
const busy = ref(false)
const confirmText = ref('')
const confirmOpen = ref(false)

const options = computed(() => assetsByBoard(board.value))
const selected = computed(() => options.value.find((o) => o.key === assetKey.value))

watch(board, () => { assetKey.value = options.value[0]?.key ?? '' }, { immediate: true })

function onFile(event: Event): void {
  const input = event.target as HTMLInputElement
  localFile.value = input.files?.[0] ?? null
}

async function start(): Promise<void> {
  if (confirmText.value.trim() !== '刷写') return
  confirmOpen.value = false
  const asset = selected.value?.asset
  if (!asset && !localFile.value) return pushToast('没有可用固件', 'warn')

  busy.value = true
  percent.value = 0
  try {
    const firmware = localFile.value
      ? await readLocalFirmware(localFile.value)
      : await loadFirmware(asset!, { log: pushLog, onDetail: (m) => { stage.value = m } })
    await client.flash(board.value, firmware, {
      onStage: (s: string) => { stage.value = s; pushLog(`[ota] ${s}`) },
      onProgress: (p: number) => { percent.value = p },
    })
    pushToast('刷写完成', 'ok', 5000)
  } catch (error) {
    pushToast(`刷写失败：${(error as Error).message}`, 'error', 8000)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="card">
    <h2>固件刷写</h2>
    <p class="muted">内置固件从上游 MIT 仓库下载并做 sha256 校验；也可以直接选本地 .bin。</p>

    <div class="row">
      <label class="field">
        <span>板卡</span>
        <select v-model="board" class="input">
          <option value="DIS">DIS（仪表 / 主控）</option>
          <option value="TFT">TFT（彩屏）</option>
        </select>
      </label>
      <label class="field">
        <span>固件包</span>
        <select v-model="assetKey" class="input">
          <option v-for="o in options" :key="o.key" :value="o.key">
            {{ o.asset.label }}（{{ (o.asset.size / 1024).toFixed(0) }} KB）
          </option>
        </select>
      </label>
      <label class="field">
        <span>本地文件（可选）</span>
        <input class="input" type="file" accept=".bin" @change="onFile" />
      </label>
    </div>

    <div class="row">
      <button class="btn danger" :disabled="!state.authenticated || busy" @click="confirmOpen = true; confirmText = ''">
        开始刷写
      </button>
    </div>

    <div class="progress"><div class="bar" :style="{ width: percent + '%' }"></div></div>
    <p class="muted">{{ stage }} <span v-if="percent">· {{ percent }}%</span></p>
  </section>

  <div v-if="confirmOpen" class="modal-mask" @click.self="confirmOpen = false">
    <div class="modal">
      <h3>确认刷写 {{ board }}</h3>
      <p>目标：<b>{{ localFile?.name || selected?.asset.label }}</b></p>
      <p class="muted">刷写过程中不要断开蓝牙、不要关电。</p>
      <input v-model="confirmText" class="input" placeholder="输入「刷写」确认" />
      <div class="row end">
        <button class="btn" @click="confirmOpen = false">取消</button>
        <button class="btn danger" :disabled="confirmText.trim() !== '刷写'" @click="start">开始</button>
      </div>
    </div>
  </div>
</template>