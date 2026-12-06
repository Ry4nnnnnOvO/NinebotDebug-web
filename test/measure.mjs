/**
 * 量一下风险弹窗/页面的实际宽度，定位横向溢出
 *   node test/measure.mjs [url]
 */

import { spawn } from 'node:child_process'

const URL = process.argv[2] || 'https://ninebotdebug.netlify.app/'
const PORT = 9666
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
    `--user-data-dir=${process.env.TEMP}\\nbms-${Date.now()}`,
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

  const info = await evalJs(`(() => {
    const mask = document.querySelector('.risk-mask');
    const card = document.querySelector('.risk');
    const doc = document.documentElement;
    const r = (el) => el ? { w: el.offsetWidth, sw: el.scrollWidth, left: el.getBoundingClientRect().left } : null;
    // 找出所有比视口宽的元素
    const wide = [...document.querySelectorAll('body *')]
      .filter(el => el.getBoundingClientRect().right > window.innerWidth + 1)
      .slice(0, 8)
      .map(el => el.tagName + (el.className ? '.' + String(el.className).split(' ').join('.') : '') + ' w=' + Math.round(el.getBoundingClientRect().width));
    return JSON.stringify({
      viewport: window.innerWidth,
      docScrollWidth: doc.scrollWidth,
      mask: r(mask),
      card: r(card),
      wide,
      hasHud: !!document.querySelector('#nl-badge-frame, #nl-hud-frame'),
    });
  })()`)

  console.log(info)
} finally {
  proc.kill()
}
