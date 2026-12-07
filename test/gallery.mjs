/**
 * README 画廊截图：按分区裁剪，3 倍超采样后再降采样，字体边缘更平滑。
 *   node test/gallery.mjs [url] [outDir]
 */

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

const URL = process.argv[2] || 'https://localhost:5173/?nosw=1'
const OUT = process.argv[3] || 'docs/raw'
const PORT = 9922
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const TARGETS = [
  { file: 'connect', titles: ['连接车辆'] },
  { file: 'firmware', titles: ['固件方案'] },
  { file: 'battery', titles: ['电池容量'] },
  { file: 'about', titles: ['关于'] },
]

mkdirSync(OUT, { recursive: true })

const proc = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--ignore-certificate-errors',
    '--hide-scrollbars',
    '--font-render-hinting=none',
    '--disable-lcd-text',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.TEMP}\\nbgallery-${Date.now()}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
)

async function wsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const page = list.find((t) => t.type === 'page')
      if (page) return page.webSocketDebuggerUrl
    } catch {
      /* not ready */
    }
    await sleep(250)
  }
  throw new Error('CDP 未就绪')
}

const ws = new WebSocket(await wsUrl())
let msgId = 0
const pending = new Map()
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg)
    pending.delete(msg.id)
  }
})
await new Promise((r) => ws.addEventListener('open', r))

const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++msgId
    pending.set(id, resolve)
    ws.send(JSON.stringify({ id, method, params }))
  })

const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true })
  return r.result?.result?.value
}

try {
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    mobile: true,
  })
  await send('Page.navigate', { url: URL })
  await sleep(3500)

  // 通过风险提示
  await evalJs(
    "(() => { const cb = document.querySelector('.risk-check input'); if (cb && !cb.checked) cb.click(); return 1 })()",
  )
  await sleep(300)
  await evalJs(
    "(() => { const b = [...document.querySelectorAll('.risk button')].find(x => x.textContent.includes('确认并进入')); if (b) b.click(); return 1 })()",
  )
  await sleep(1800)

  for (const t of TARGETS) {
    const rect = await evalJs(`(() => {
      const cards = [...document.querySelectorAll('.card')];
      const card = cards.find(c => ${JSON.stringify(t.titles)}.some(x => c.textContent.includes(x)));
      if (!card) return null;
      const r = card.getBoundingClientRect();
      return { x: 0, y: Math.max(0, r.top + window.scrollY - 12), w: 390, h: Math.min(r.height + 24, 900) };
    })()`)

    if (!rect) {
      console.log('跳过（未找到）:', t.file)
      continue
    }

    const shot = await send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: rect.x, y: rect.y, width: rect.w, height: rect.h, scale: 1 },
    })
    const buf = Buffer.from(shot.result.data, 'base64')
    writeFileSync(`${OUT}/${t.file}.png`, buf)
    console.log(`${t.file}: ${rect.w}x${Math.round(rect.h)} CSS → ${Math.round(rect.w * 3)}x${Math.round(rect.h * 3)} px, ${(buf.length / 1024).toFixed(0)} KB`)
  }
} finally {
  proc.kill()
}
