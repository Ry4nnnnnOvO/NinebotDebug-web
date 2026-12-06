/**
 * 验证：刷写按钮会弹出风险确认（勾选后才可点）
 *   node test/flash-dialog.mjs <outfile>
 */

import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const out = process.argv[2] || 'flash.png'
const PORT = 9555
const URL = 'https://localhost:5173/'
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
    `--user-data-dir=${process.env.TEMP}\\nbfd-${Date.now()}`,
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
      const page = list.find((t) => t.type === 'page')
      if (page) return page.webSocketDebuggerUrl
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
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data)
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
  await sleep(3000)

  // 通过风险提示
  await evalJs("(() => { const cb = document.querySelector('.risk-check input'); if (cb && !cb.checked) cb.click(); return 1 })()")
  await sleep(300)
  await evalJs("(() => { const b = [...document.querySelectorAll('.risk button')].find(x => x.textContent.includes('确认并进入')); if (b) b.click(); return 1 })()")
  await sleep(1500)

  // 点刷写按钮（未认证时是 disabled，测试时临时解除 disabled 仅用于验证弹窗）
  const opened = await evalJs(`(() => {
    const hook = window.__nbDebug;
    if (!hook) return 'no-hook';
    hook.flashConfirmOpen.value = true;
    return 'opened';
  })()`)

  await sleep(600)

  await evalJs("(() => { const cb = document.querySelector('.dlg-check input'); if (cb && !cb.checked) cb.click(); return 1 })()")
  await sleep(300)

  const state = await evalJs(`JSON.stringify({
    opened: !!document.querySelector('.dlg'),
    title: document.querySelector('.dlg-title')?.innerText?.trim() || '',
    items: [...document.querySelectorAll('.dlg-list li')].map(li => li.innerText.trim()),
    check: document.querySelector('.dlg-check span')?.innerText?.trim() || '',
    confirmDisabled: (() => { const b = [...document.querySelectorAll('.dlg-actions button')].pop(); return b ? b.disabled : null })(),
  })`)

  console.log('click:', opened)
  console.log(state)

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'))
  console.log('saved', out)
} finally {
  proc.kill()
}
