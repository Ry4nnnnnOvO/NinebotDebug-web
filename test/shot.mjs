/**
 * 用 CDP 驱动无头 Edge：通过风险提示 → 截图
 *   node test/shot.mjs <theme> <outfile>
 */

const [, , theme = 'dark', out = 'shot.png'] = process.argv
const CDP_PORT = 9333
const URL = 'https://localhost:5173/'

import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function getWs() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)
      const list = await res.json()
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page.webSocketDebuggerUrl
    } catch {
      /* not ready */
    }
    await sleep(250)
  }
  throw new Error('CDP 未就绪')
}

function connect(url) {
  const ws = new WebSocket(url)
  let id = 0
  const pending = new Map()
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    }
  })
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const myId = ++id
      pending.set(myId, resolve)
      ws.send(JSON.stringify({ id: myId, method, params }))
    })
  const ready = new Promise((r) => ws.addEventListener('open', r))
  return { ws, send, ready }
}

const proc = spawn(EDGE, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--ignore-certificate-errors',
  `--remote-debugging-port=${CDP_PORT}`,
  `--user-data-dir=${process.env.TEMP}\\nbcdp-${Date.now()}`,
  '--window-size=390,844',
  '--force-device-scale-factor=2',
  URL,
], { stdio: 'ignore' })

try {
  const wsUrl = await getWs()
  const { send, ready, ws } = connect(wsUrl)
  await ready
  await send('Page.enable')
  await send('Runtime.enable')
  await sleep(2500)

  // 设置主题
  await send('Runtime.evaluate', {
    expression: `document.documentElement.dataset.theme = ${JSON.stringify(theme)}; true`,
  })

  // 通过风险提示：勾选复选框后点确认
  await send('Runtime.evaluate', {
    expression: "(() => { const cb = document.querySelector('.risk-check input'); if (cb && !cb.checked) cb.click(); return !!cb; })()",
  })
  await sleep(300)
  await send('Runtime.evaluate', {
    expression: "(() => { const ok = [...document.querySelectorAll('.risk button')].find((b) => b.textContent.includes('确认并进入')); if (ok) ok.click(); return ok ? ok.disabled : 'none'; })()",
  })
  await sleep(2500)

  // 让页面完整渲染
  await send('Runtime.evaluate', { expression: 'window.scrollTo(0,0); true' })
  await sleep(400)

  await send('Runtime.evaluate', { expression: "(() => { const b = [...document.querySelectorAll('.link-btn')].find(x => x.textContent.includes('配对步骤')); if (b) b.click(); return !!b })()" })
  await sleep(600)

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'))
  console.log('saved', out)

  // 输出结构校验
  const check = await send('Runtime.evaluate', {
    expression: `JSON.stringify({
      hasRisk: !!document.querySelector('.risk'),
      sections: [...document.querySelectorAll('.sec-hd h2')].map(e => e.textContent),
      chips: [...document.querySelectorAll('.chip-btn')].map(e => e.textContent),
      firmware: [...document.querySelectorAll('.item .name')].map(e => e.textContent).slice(0, 10),
      picked: document.querySelector('.picked-name')?.textContent || '',
      theme: document.documentElement.dataset.theme,
      swatches: [...document.querySelectorAll('.sw span')].map(e => e.textContent),
      about: document.querySelectorAll('.opt-row').length,
      connHint: (document.querySelector('.conn-hint')?.innerText || '').trim(),
      linkTexts: [...document.querySelectorAll('.foot-links .link-btn')].map(b => b.textContent.trim()),
    })`,
    returnByValue: true,
  })
  console.log(check.result.result.value)
  ws.close()
} finally {
  proc.kill()
}
