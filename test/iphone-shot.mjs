/**
 * iPhone 17 Pro 实机尺寸截图（402×874 pt @3x = 1206×2622 px）
 * 四张全是整屏，高度一致，不做局部裁剪。
 *   node test/iphone-shot.mjs [url] [outDir]
 */

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

const URL = process.argv[2] || 'https://localhost:5173/?nosw=1'
const OUT = process.argv[3] || 'docs/raw'
const PORT = 9944
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// iPhone 17 Pro：6.3" · 402 × 874 pt · @3x
const W = 402
const H = 874
const DSF = 3

const SHOTS = [
  { file: 'shot-1-connect', anchor: null },
  { file: 'shot-2-firmware', anchor: '固件方案' },
  { file: 'shot-3-battery', anchor: '电池容量' },
  { file: 'shot-4-about', anchor: '关于' },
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
    `--user-data-dir=${process.env.TEMP}\\nbiphone-${Date.now()}`,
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
    width: W,
    height: H,
    deviceScaleFactor: DSF,
    mobile: true,
  })
  await send('Page.navigate', { url: URL })
  await sleep(3500)

  await evalJs("(() => { const cb = document.querySelector('.risk-check input'); if (cb && !cb.checked) cb.click(); return 1 })()")
  await sleep(300)
  await evalJs("(() => { const b = [...document.querySelectorAll('.risk button')].find(x => x.textContent.includes('确认并进入')); if (b) b.click(); return 1 })()")
  await sleep(1800)

  for (const s of SHOTS) {
    if (!s.anchor) {
      await evalJs('window.scrollTo(0, 0); 1')
    } else {
      await evalJs(`(() => {
        const card = [...document.querySelectorAll('.card')].find(c => c.textContent.includes(${JSON.stringify(s.anchor)}));
        if (!card) return 0;
        const top = card.getBoundingClientRect().top + window.scrollY - 56;
        window.scrollTo(0, Math.max(0, top));
        return 1;
      })()`)
    }
    await sleep(700)

    const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    const buf = Buffer.from(shot.result.data, 'base64')
    writeFileSync(`${OUT}/${s.file}.png`, buf)
    console.log(`${s.file}.png  ${W * DSF}x${H * DSF}  ${(buf.length / 1024).toFixed(0)} KB`)
  }
} finally {
  proc.kill()
}
