/**
 * 线上页面结构检查：按钮文案 / 分区 / 提示
 *   node test/live-check.mjs [url] [outPng]
 */

import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const URL = process.argv[2] || 'https://ninebotdebug.netlify.app/'
const OUT = process.argv[3] || ''
const PORT = 9777
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const proc = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--ignore-certificate-errors',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.TEMP}\\nblc-${Date.now()}`,
    '--window-size=390,844',
    '--force-device-scale-factor=2',
    'about:blank',
  ],
  { stdio: 'ignore' },
)

async function wsUrl() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const p = list.find((t) => t.type === 'page')
      if (p) return p.webSocketDebuggerUrl
    } catch {
      /* wait */
    }
    await sleep(250)
  }
  throw new Error('CDP 未就绪')
}

const ws = new WebSocket(await wsUrl())
let id = 0
const pending = new Map()
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  }
})
await new Promise((r) => ws.addEventListener('open', r))
const send = (method, params = {}) =>
  new Promise((res) => {
    const myId = ++id
    pending.set(myId, res)
    ws.send(JSON.stringify({ id: myId, method, params }))
  })
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true })
  return r.result?.result?.value
}

try {
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.navigate', { url: URL })
  await sleep(3500)

  await evalJs("(() => { const cb = document.querySelector('.risk-check input'); if (cb && !cb.checked) cb.click(); return 1 })()")
  await sleep(300)
  await evalJs("(() => { const b = [...document.querySelectorAll('.risk button')].find(x => x.textContent.includes('确认并进入')); if (b) b.click(); return 1 })()")
  await sleep(2000)

  const info = await evalJs(`JSON.stringify({
    buttons: [...document.querySelectorAll('.card button.btn')].map(b => b.textContent.trim()).slice(0, 6),
    connHint: (document.querySelector('.conn-hint')?.innerText || '').trim(),
    sections: [...document.querySelectorAll('.sec-hd h2')].map(e => e.textContent),
    about: document.querySelectorAll('.opt-row').length,
    batteryRow: (() => {
      const card = [...document.querySelectorAll('.card')].find(c => c.textContent.includes('电池容量'));
      if (!card) return 'no-card';
      const row = [...card.querySelectorAll('.row.btns')].pop();
      if (!row) return 'no-row';
      const bs = [...row.querySelectorAll('button')].map(b => {
        const r = b.getBoundingClientRect();
        return { t: b.textContent.trim(), top: Math.round(r.top), w: Math.round(r.width) };
      });
      return {
        sameRow: new Set(bs.map(b => b.top)).size === 1,
        widths: bs.map(b => b.w),
        texts: bs.map(b => b.t),
        rowWidth: Math.round(row.getBoundingClientRect().width),
      };
    })(),
  })`)
  console.log(info)

  if (OUT) {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'))
    console.log('saved', OUT)
  }
} finally {
  proc.kill()
}
