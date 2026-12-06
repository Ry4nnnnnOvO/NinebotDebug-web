<script setup lang="ts">
/**
 * 风险操作二次确认弹窗
 * 用法：<RiskDialog :open="x" title="..." :items="[...]" check-text="..." @confirm="..." @cancel="..." />
 * 只有勾选确认项，确认按钮才可用。
 */

import { computed, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    /** 风险条目（逐条列出） */
    items?: string[]
    /** 勾选文案 */
    checkText?: string
    confirmText?: string
    cancelText?: string
    /** 危险操作：确认按钮红色 */
    danger?: boolean
  }>(),
  {
    items: () => [],
    checkText: '我已了解上述风险，自愿承担后果',
    confirmText: '确认',
    cancelText: '取消',
    danger: false,
  },
)

const emit = defineEmits<{ (e: 'confirm'): void; (e: 'cancel'): void }>()

const agree = ref(false)

watch(
  () => props.open,
  (v) => {
    if (v) agree.value = false
  },
)

const canConfirm = computed(() => agree.value)
</script>

<template>
  <div v-if="open" class="dlg-mask" @click.self="emit('cancel')">
    <div class="dlg">
      <h3 class="dlg-title">
        <span v-if="danger" class="dlg-warn">!</span>
        {{ title }}
      </h3>

      <div class="dlg-body">
        <slot />
        <ul v-if="items.length" class="dlg-list">
          <li v-for="it in items" :key="it">{{ it }}</li>
        </ul>
      </div>

      <label class="dlg-check">
        <input v-model="agree" type="checkbox" />
        <span>{{ checkText }}</span>
      </label>

      <div class="dlg-actions">
        <button class="btn" @click="emit('cancel')">{{ cancelText }}</button>
        <button
          class="btn"
          :class="danger ? 'danger' : 'primary'"
          :disabled="!canConfirm"
          @click="emit('confirm')"
        >
          {{ confirmText }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dlg-mask {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: flex-end;
  animation: dlg-fade 0.16s ease-out;
}
.dlg {
  width: 100%;
  max-width: 560px;
  margin: 0 auto;
  background: var(--surface);
  border-radius: 20px 20px 0 0;
  padding: 18px 14px calc(16px + env(safe-area-inset-bottom, 0px));
  animation: dlg-slide 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  max-height: 88vh;
  overflow: auto;
}
.dlg-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 12px;
  font-size: 16px;
}
.dlg-warn {
  width: 20px;
  height: 20px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 50%;
  font-size: 13px;
  font-weight: 700;
  color: var(--on-accent);
  background: var(--danger);
}
.dlg-body {
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-2);
}
.dlg-list {
  margin: 8px 0 0;
  padding-left: 18px;
}
.dlg-list li {
  margin: 3px 0;
}
.dlg-check {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin-top: 14px;
  padding: 11px 12px;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-2);
  cursor: pointer;
}
.dlg-check input {
  flex: none;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  accent-color: var(--danger);
}
.dlg-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-top: 14px;
}
@keyframes dlg-fade {
  from {
    opacity: 0;
  }
}
@keyframes dlg-slide {
  from {
    transform: translateY(14px);
    opacity: 0.7;
  }
}
</style>
