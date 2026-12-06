<script setup lang="ts">
import { computed, ref } from 'vue'
import { useClient } from '../../composables/useClient'
import { useToast } from '../../composables/useToast'
import {
  capacityChoices,
  decodeCapacity,
  disVoltageLabel,
  encodeProfile,
  formatCapacity,
  nominalVoltage,
} from '../../protocol/bfg'
import type { BfgState } from '../../protocol/types'
import { loadBackups, saveBackup } from '../../services/storage'

const { state, client, pushLog } = useClient()
const { pushToast } = useToast()

const current = ref<BfgState | null>(null)
const voltageCode = ref(0)
const index = ref(0)
const confirmOpen = ref(false)
const confirmText = ref('')
const busy = ref(false)

const choices = computed(() => capacityChoices(voltageCode.value))
const targetProfile = computed(() => encodeProfile(index.value, voltageCode.value))
const targetCapacity = computed(() => decodeCapacity(targetProfile.value))
const dirty = computed(() => !!current.value && current.value.profile !== targetProfile.value)

const currentRows = computed(() => {
  const c = current.value
  if (!c) return []
  return [
    ['Profile', `0x${c.profile.toString(16).toUpperCase().padStart(2, '0')}`],
    ['档位 / 电压码', `${(c.profile >> 4) & 0x0f} / ${c.profile & 0x0f}`],
    ['标称电压', `${nominalVoltage(c.profile)}V`],
    ['理论容量', formatCapacity(decodeCapacity(c.profile))],
    ['实测容量 0x1C', `${c.capacity} mAh`],
    ['SOC 0x02', `${c.soc}%`],
    ['仪表电压 0x92', disVoltageLabel(c.voltageConfig)],
    ['计量版本 0x3D', c.meterVersion === null ? '读取失败' : `0x${c.meterVersion.toString(16)}`],
  ]
})

async function read(): Promise<void> {
  busy.value = true
  try {
    pushLog('读取 BGF 0x00 / 0x02 / 0x1C …')
    const st = await client.readBfgState()
    current.value = st
    voltageCode.value = st.profile & 0x0f
    index.value = (st.profile >> 4) & 0x0f
    const serial = state.identity?.serial ?? 'unknown'
    saveBackup(serial, st.profile)
    pushToast('读取成功', 'ok')
  } catch (error) {
    pushToast(`读取失败：${(error as Error).message}`, 'error', 6000)
  } finally {
    busy.value = false
  }
}

function openConfirm(): void {
  if (!current.value) return pushToast('先读取当前状态', 'warn')
  if (!dirty.value) return pushToast('目标与当前相同，无需写入', 'warn')
  if (current.value.capacity < 5000 || current.value.capacity > 100000) {
    return pushToast('回读容量异常，已禁止写入；请重新读取', 'error', 5000)
  }
  confirmText.value = ''
  confirmOpen.value = true
}

async function doWrite(): Promise<void> {
  if (!current.value) return
  if (confirmText.value.trim() !== '写入') return
  const target = targetProfile.value
  confirmOpen.value = false
  busy.value = true
  try {
    const readback = await client.writeBfgProfile(target)
    current.value = { ...current.value, profile: readback, capacity: decodeCapacity(readback) }
    pushToast(readback === target ? '写入成功，回读一致' : `回读不一致（0x${readback.toString(16)}）`, readback === target ? 'ok' : 'error', 5000)
    pushLog(`写入 profile 0x${target.toString(16)} → 回读 0x${readback.toString(16)}`)
  } catch (error) {
    pushToast(`写入失败：${(error as Error).message}`, 'error', 6000)
  } finally {
    busy.value = false
  }
}

function restoreBackup(): void {
  const serial = state.identity?.serial ?? 'unknown'
  const original = loadBackups()[serial]
  if (original === undefined) return pushToast('没有找到备份', 'warn')
  voltageCode.value = original & 0x0f
  index.value = (original >> 4) & 0x0f
  pushToast('已填回备份值，点「写入」生效', 'info', 3500)
}
</script>

<template>
  <section class="card">
    <h2>电池容量档标定（BFG）</h2>
    <p class="muted">
      换装不同容量电池后，把计量模块 profile 改成对应档位，否则 SOC / 续航会算错。
      profile = (档位 &lt;&lt; 4) | 电压码（0=72V 1=60V 2=48V）。
    </p>

    <div class="row two">
      <button class="btn" :disabled="!state.authenticated || busy" @click="read">读取当前状态</button>
      <button class="btn" :disabled="!current" @click="restoreBackup">恢复备份值</button>
    </div>

    <div v-if="current" class="kv">
      <template v-for="[k, v] in currentRows" :key="k">
        <div class="k">{{ k }}</div>
        <div class="v mono">{{ v }}</div>
      </template>
    </div>
    <p v-else class="muted">尚未读取</p>

    <hr />

    <div class="row two">
      <label class="field">
        <span>电压</span>
        <select v-model.number="voltageCode" class="input">
          <option :value="0">72V</option>
          <option :value="1">60V</option>
          <option :value="2">48V</option>
        </select>
      </label>
      <label class="field">
        <span>容量档</span>
        <select v-model.number="index" class="input">
          <option v-for="c in choices" :key="c.index" :value="c.index">
            {{ formatCapacity(c.mah) }} · {{ c.mah }} mAh
          </option>
        </select>
      </label>
    </div>

    <p class="muted">
      目标：<b>0x{{ targetProfile.toString(16).toUpperCase().padStart(2, '0') }}</b> ·
      {{ formatCapacity(targetCapacity) }} · {{ nominalVoltage(targetProfile) }}V
      <span v-if="dirty" class="badge-warn">与当前不同</span>
    </p>

    <div class="row">
      <button class="btn danger" :disabled="!state.authenticated || busy || !dirty" @click="openConfirm">
        写入并回读
      </button>
    </div>
  </section>

  <div v-if="confirmOpen" class="modal-mask" @click.self="confirmOpen = false">
    <div class="modal">
      <h3>确认写入 BGF 档位</h3>
      <p>
        当前：<b>0x{{ current?.profile.toString(16).toUpperCase() }}</b> ·
        {{ formatCapacity(decodeCapacity(current?.profile ?? 0)) }} ·
        {{ nominalVoltage(current?.profile ?? 0) }}V
      </p>
      <p>
        目标：<b>0x{{ targetProfile.toString(16).toUpperCase() }}</b> ·
        {{ formatCapacity(targetCapacity) }} · {{ nominalVoltage(targetProfile) }}V
      </p>
      <p class="muted">写错容量或电压会导致电量、续航显示异常；原值已备份，可恢复。</p>
      <input v-model="confirmText" class="input" placeholder="输入「写入」确认" />
      <div class="row end">
        <button class="btn" @click="confirmOpen = false">取消</button>
        <button class="btn danger" :disabled="confirmText.trim() !== '写入'" @click="doWrite">写入并回读</button>
      </div>
    </div>
  </div>
</template>
