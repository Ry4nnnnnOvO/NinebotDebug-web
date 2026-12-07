/**
 * 验证刷写确认弹窗的 5 秒倒计时
 *   node test/countdown-check.mjs
 */

import { spawn } from 'node:child_process'

const URL = process.argv[2] || 'https://localhost:5173/?nosw=1'
const PORT = 9933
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
    `--user-data-dir=${process.env.TEMP}\\nbcnt-${Date.now()}`,
    '--window-size=390,844',
    'about:blank',
  ],
  { stdio: 'ignore' },
)

async function wsUrl() {
  for (let i = 0; i < 60; i++) {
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
    const n = ++id
    pending.set(n, res)
    ws.send(JSON.stringify({ id: n, method, params }))
  })
const evalJs = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true })
  return r.result?.result?.value
}

try {
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.navigate', { url: URL })
  await sleep(3500)

  await evalJs("(() => { const cb = document.querySelector('.risk-check input'); if (cb && !cb.checked) cb.click(); return 1 })()")
  await sleep(250)
  await evalJs("(() => { const b = [...document.querySelectorAll('.risk button')].find(x => x.textContent.includes('确认并进入')); if (b) b.click(); return 1 })()")
  await sleep(1500)

  // 打开刷写确认弹窗（dev 环境暴露的调试入口）
  const opened = await evalJs("(() => { const h = window.__nbDebug; if (!h) return 'no-hook'; h.flashConfirmOpen.value = true; return 'ok' })()")
  console.log('open:', opened)
  await sleep(300)

  const probe = async (label) => {
    const s = await evalJs(`(() => {
      const btn = [...document.querySelectorAll('.dlg-actions button')].pop();
      const check = document.querySelector('.dlg-check input');
      const wait = document.querySelector('.dlg-wait');
      return JSON.stringify({
        btn: btn ? btn.textContent.trim() : null,
        disabled: btn ? btn.disabled : null,
        wait: wait ? wait.textContent.trim() : null,
        checked: check ? check.checked : null,
      });
    })()`)
    console.log(label, s)
  }

  await probe('t=0  ')
  // 勾选确认项，倒计时未结束时仍应禁用
  await evalJs("(() => { const c = document.querySelector('.dlg-check input'); if (c && !c.checked) c.click(); return 1 })()")
  await sleep(200)
  await probe('勾选后')
  await sleep(2200)
  await probe('t≈2.5s')
  await sleep(3200)
  await probe('t≈6s ')
  await sleep(2500)
  await probe('t≈8.5s')
  await sleep(2500)
  await probe('t≈11s')
} finally {
  proc.kill()
}
