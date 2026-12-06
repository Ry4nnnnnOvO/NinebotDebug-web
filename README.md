# Ninebot 工具箱（nb-app）

从零重写的工程：**Vue 3 + TypeScript + Vite**，协议层按规格自行实现（不是从网页版拷贝），
UI 与业务分层，新增功能只需要加一个文件夹 + 注册表里加一行。

```powershell
cd C:\DSH工作区\九号项目\work\web\nb-app
pnpm install      # 已完成
pnpm dev          # https://localhost:5173（自签证书）
pnpm test         # 协议层单测（10 项，无需浏览器/无需车）
pnpm build        # vue-tsc 类型检查 + 打包到 dist/
```

> 部署到线上（GitHub 私有仓库 + Netlify 自动构建）见 [docs/DEPLOY.md](docs/DEPLOY.md)。
>
> **自签 HTTPS**：`vite.config.ts` 用 `@vitejs/plugin-basic-ssl` 自动生成证书，
> 手机通过局域网访问时才被当成安全上下文（否则 `navigator.bluetooth` 直接不可用）。
> 首次打开浏览器会提示证书不受信任 →「高级 → 继续前往」即可。
>
> 手机访问：`https://192.168.1.89:5173`（换成你机器当前的局域网 IP）。

---

## 零、界面：单页 · 双主题（v0.4）

**所有功能在一屏内按顺序分区，没有 Tab、没有跳转**：

```
九号调试                        [☀/🌙 主题切换]
├─ ① 连接车辆    扫描 / 配对 / 认证 + 附近设备列表（rssi）+ SN 状态
├─ ② 刷写固件    [仪表|彩屏] 分段切换 + 中文固件列表 + 刷写按钮 + 进度
├─ ③ 电池容量    BFG profile 读写（电压 / 容量档 / 写入校验 / 备份恢复）
├─ ④ 调试台      折叠：读寄存器 + 手工发帧
└─ ⑤ 日志        协议收发与错误，带 ok/warn/error 分级
```

| 项 | 暗色 | 亮色 |
|---|---|---|
| 背景 | `#08090B` | `#F4F5F7` |
| 卡片 | `#12141A` | `#FFFFFF` |
| 强调色 | `#4F8CFF` | `#2563EB` |
| 成功/警告/危险 | `#34D399` / `#F5B544` / `#FF5F5F` | `#0F9D63` / `#B46B00` / `#DC2626` |
| 圆角 | 卡片 18 / 控件 12 | 同 |
| 触控 | 按钮 44px、输入 44px、列表行 ≥48px | 同 |

- 主题跟随系统首屏，点右上角图标切换，选择记在 `localStorage('nb.theme')`（首屏前内联脚本先上色，无闪白）
- 固件名已汉化：`仪表 · 原厂固件 v601`、`MZ3 30 · 解速`、`F2z 110 MAX · 救砖包`…文件名和体积放副标题
- 固件按类型打标：原厂（中性）/ 解速、解锁（黄）/ 救砖（红）

### v0.5 新增

| 项 | 说明 |
|---|---|
| **风险提示闸门** | 每次打开都先弹「风险提示」，必须原样输入 `我已阅读以上内容并同意继续使用` 才能进入；点「退出」显示退出页 |
| **车型筛选** | 固件不再全列：`仪表通用 / MZ3 30 / Mmax2 110P / MZ MIX 25 / F2z 110 MAX / 彩屏 TFT` 六个胶囊横向滚动筛选 |
| **已选固件提示** | 列表下方有「已选固件」块（车型 + 中文名 + 文件名），刷写按钮文案也是 `刷写 仪表 · 原厂固件 v601` |
| **灯条颜色** | 放在调试台之前：色轮预览 + 取色器 + 5 个快捷测试色（白/红/绿/蓝/关）+ 两个开关（第 4 字节固定 255、无应答写）+ 排障提示 |
| **关于** | 页面底部：外观（浅色/深色/系统）、协议自检（5 项，结果直接展示）、添加到桌面、免责声明、版本与上游说明 |
| **PWA** | `manifest.webmanifest` + `sw.js` + 192/512 图标，支持「添加到主屏幕」离线打开（BLE 仍需前台） |

截图：`docs/screenshot-dark.png`、`docs/screenshot-light.png`（390×844 @2x）。

> 「附近的设备」需要 `navigator.bluetooth.requestLEScan`（Chrome 需在
> `chrome://flags/#enable-experimental-web-platform-features` 打开）。
> 不支持时点「扫描」会自动退回系统设备选择器，功能不缺失。

---

## 一、为什么重写而不是改网页版

| | 网页版（单文件 SPA） | 本工程 |
|---|---|---|
| 结构 | 1 个 HTML + 105KB 内联 JS | 30+ 个模块，按 core / protocol / services / features 分层 |
| 类型 | 无 | 全量 TypeScript，`vue-tsc` 严格模式通过 |
| 扩展 | 在 3400 行里找位置改 | 加一个 `features/xxx/` + 注册表一行 |
| 构建 | 无 | Vite（dev 热更新 / 生产打包 141KB，gzip 54KB） |
| 测试 | 无 | Vitest，协议层可脱离浏览器验证 |

协议常量与帧格式**保持一致**（否则连不上车），但代码是重写的：类型化、可测试、可读。

---

## 二、目录与职责

```
nb-app/
├── index.html
├── vite.config.ts / tsconfig.json
├── test/protocol.test.ts       协议层单测
└── src/
    ├── main.ts                 入口
    ├── App.vue                 外壳：顶栏 / Tab / 日志抽屉 / toast
    ├── router.ts               路由：由 features/registry 自动生成
    ├── core/                   与业务无关
    │   ├── bytes.ts            Uint8Array 工具（hex / concat / u16 / u32 / random）
    │   ├── aes.ts              AES-128 单块加密（FIPS-197 已验证）
    │   └── hash.ts             SHA-1 / SHA-256（WebCrypto）
    ├── protocol/               Ninebot 协议
    │   ├── constants.ts        UUID / 板号 / 命令码 / 寄存器 / 超时
    │   ├── frame.ts            帧构造与切帧
    │   ├── encryption2.ts      初始 mask + 会话 CTR + 4 字节 MAC
    │   ├── client.ts           连接 / 握手 / 寄存器 / RGB / OTA
    │   ├── bfg.ts              电池计量档位编解码（16 档表）
    │   └── types.ts            共享类型
    ├── services/
    │   ├── firmware.ts         固件下载 + sha256 校验 + 镜像回退
    │   └── storage.ts          localStorage 类型化封装（secret / 备份）
    ├── composables/
    │   ├── useClient.ts        全局 client 单例 + 响应式状态 + 日志
    │   └── useToast.ts         轻提示
    ├── features/               ← 每个功能一个文件夹
    │   ├── registry.ts         功能注册表（唯一入口）
    │   ├── connect/            连接 / 配对 / 登录
    │   ├── battery/            电池容量档标定
    │   ├── firmware/           固件刷写
    │   ├── lights/             把手灯 RGB
    │   └── console/            调试台（读寄存器 / 手工发帧）
    └── styles/base.css         深色主题（CSS 变量）
```

数据流：

```
View → useClient() → client.method() → encryption2 → crypto → Web Bluetooth
                                                ↓
             store（reactive） ← onLog/onIdentity/onAuthenticated/onDisconnected
```

视图不碰字节；协议层不知道 Vue 存在。

---

## 三、加一个功能（3 步）

**1. 建文件夹**

```
src/features/diagnostics/DiagnosticsView.vue
```

```vue
<script setup lang="ts">
import { useClient } from '../../composables/useClient'
const { state, client } = useClient()
async function read() {
  const bytes = await client.readRegister(0x01, 0x3d, 2)  // DIS 0x3D = 计量版本
  console.log(bytes)
}
</script>

<template>
  <section class="card">
    <h2>诊断</h2>
    <button class="btn" :disabled="!state.authenticated" @click="read">读计量版本</button>
  </section>
</template>
```

**2. 注册**（唯一的必改文件）

```ts
// src/features/registry.ts
import DiagnosticsView from './diagnostics/DiagnosticsView.vue'

export const FEATURES: Feature[] = [
  ...,
  { path: '/diagnostics', title: '诊断', component: DiagnosticsView, requiresAuth: true, order: 5 },
]
```

**3. 完成**——Tab 与路由自动出现，不需要动 `router.ts` / `App.vue`。

> 需要新的协议命令？在 `protocol/client.ts` 加一个方法（照 `readRegister` 写，帧字节放 `frame.ts`）。

---

## 四、协议要点（自研/排查必看）

| 项 | 值 |
|---|---|
| 服务 UUID | `6e400001-b5a3-f393-e0a9-e50e24dcca9e`（Nordic）/ `6e400001-0000-0000-006e-696e65626f74`（Ninebot） |
| 写 / 通知 | `…0002` / `…0003` |
| 帧头 | `5A A5 LEN DST SRC CMD INDEX DATA_LEN DATA…` |
| 身份 | `5A A5 00 3E 04 5B 00` → savedKey / authParam(16) / SN(14) |
| 配对 | `5A A5 0E 3E 04 5D 00 + SN` ×3 → `5A A5 20 3E 04 5C 00 + secret(32)`（车端按键） |
| 认证 | `5A A5 0E 3E 04 5D 00 + SN` → `[6]==1` |
| 读寄存器 | `5A A5 01 3E <module> 01 <index> <len>` → 数据在 `[7:]` |
| 写寄存器 | `5A A5 01 3E <module> 02 <index> <value>` |
| 模块 | `0x01` DIS（仪表/主控）/ `0x10` BGF（电池计量） |
| BGF 寄存器 | `0x00` profile、`0x02` SOC、`0x1C` 容量 |
| profile | `(档位 << 4) \| 电压码`，电压码 0=72V 1=60V 2=48V |
| 加密 | 初始：`AES(SHA1(name‖APK_CONSTANT))[0:16]` 做 mask；会话：CTR + 4 字节 MAC |

容量档位表（16 档，mAh）：`20000 10500 18000 36000 10500 26000 14000 38000 13000 22000 39000 45000 46000 55000 52000 18000`，
特例 **档位 5 + 48V = 24500**。

---

## 五、已验证 / 未验证

| 项 | 状态 |
|---|---|
| TypeScript 严格模式 + 生产打包 | ✅ `pnpm build` 通过（141KB / gzip 54KB） |
| 协议单测 10 项 | ✅ `pnpm test` 全绿 |
| AES-128 FIPS-197 向量 | ✅ |
| 初始 mask（与已验证实现逐字节一致） | ✅ `3494a3b78ae30759a472e7b8887ad297` |
| 会话帧 MAC + 往返 | ✅ |
| BFG 档位表 / 帧构造 | ✅ |
| 真车连接、配对、写档位、刷固件 | ⚠️ 需实车验证 |

---

## 六、后续可做（按价值排序）

1. **演示模式**：`client` 加一个 mock 实现（同一接口），没车也能点通全流程。
2. **断线自动重连**：`onDisconnected` 里指数退避重连 + 用已存 secret 自动登录。
3. **多车管理**：`storage.ts` 已按 SN 存 secret/备份，可扩成车辆列表页。
4. **故障码字典**：把车端返回码（0x1A–0x1D 等）做成可检索表。
5. **i18n**：文案抽到 `src/i18n/zh-CN.ts`，加 `en-US.ts`。
6. **PWA**：加 manifest + service worker，手机可添加到主屏。
