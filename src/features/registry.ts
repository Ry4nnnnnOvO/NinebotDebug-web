/**
 * 功能注册表 —— 这是整个工程的扩展点
 *
 * 加一个新功能只要：
 *   1. 在 src/features/<name>/ 下写一个 .vue（或复用已有组件）
 *   2. 在下面的 FEATURES 里加一条
 * 路由与顶部导航都由本表自动生成，不需要改 router.ts / App.vue。
 */

import type { Component } from 'vue'

export interface Feature {
  /** 路由路径（唯一） */
  path: string
  /** 导航显示名 */
  title: string
  /** 简短说明（导航 hover / 页面标题） */
  description?: string
  /** 页面组件 */
  component: Component
  /** 需要已认证才能操作（仅做 UI 提示，不拦截路由） */
  requiresAuth?: boolean
  /** 导航顺序（小的在前） */
  order?: number
}

import ConnectView from './connect/ConnectView.vue'
import BatteryView from './battery/BatteryView.vue'
import FirmwareView from './firmware/FirmwareView.vue'
import LightsView from './lights/LightsView.vue'
import ConsoleView from './console/ConsoleView.vue'

export const FEATURES: Feature[] = [
  { path: '/connect', title: '连接', description: '蓝牙扫描、身份读取、配对与登录', component: ConnectView, order: 1 },
  { path: '/battery', title: '电池标定', description: 'BFG 容量档 / 电压码读写与校验', component: BatteryView, requiresAuth: true, order: 2 },
  { path: '/firmware', title: '固件', description: 'DIS / TFT 固件下载与刷写', component: FirmwareView, requiresAuth: true, order: 3 },
  { path: '/lights', title: '灯光', description: '把手灯 RGB（句柄 142/157）', component: LightsView, requiresAuth: true, order: 4 },
  { path: '/console', title: '调试台', description: '手工发帧 / 收发日志', component: ConsoleView, requiresAuth: true, order: 9 },
]

export const defaultPath = FEATURES[0]!.path