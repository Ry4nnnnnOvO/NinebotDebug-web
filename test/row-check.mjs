/**
 * 检查「电池容量」那三个按钮是否在同一行、等宽。
 *   node test/row-check.mjs [url]
 */

import { spawn } from 'node:child_process'

const URL = process.argv[2] || 'https://ninebotdebug.netlify.app/?cb=row'
const PORT = 9888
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
    `--user-data-dir=${process.env.TEMP}\\nbrc-${Date.now()}`,
    '--window-size=390,844',
    '--disable-features=CalculateNativeWinOcclusion',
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
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  })
  await send('Page.navigate', { url: URL })
  await sleep(3000)

  await evalJs("(() => { const cb = document.querySelector('.risk-check input'); if (cb && !cb.checked) cb.click(); return 1 })()")
  await sleep(250)
  await evalJs("(() => { const b = [...document.querySelectorAll('.risk button')].find(x => x.textContent.includes('确认并进入')); if (b) b.click(); return 1 })()")
  await sleep(1500)

  const out = await evalJs(`(() => {
    const cards = [...document.querySelectorAll('.card')];
    const card = cards.find(c => c.textContent.includes('电池容量'));
    if (!card) return JSON.stringify({ error: 'no battery card' });
    const row = [...card.querySelectorAll('.row.btns')].pop();
    if (!row) return JSON.stringify({ error: 'no row' });
    const btns = [...row.querySelectorAll('button')].map(b => {
      const r = b.getBoundingClientRect();
      return { text: b.textContent.trim(), top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width) };
    });
    return JSON.stringify({
      count: btns.length,
      sameRow: new Set(btns.map(b => b.top)).size === 1,
      widths: btns.map(b => b.width),
      equalWidth: Math.max(...btns.map(b => b.width)) - Math.min(...btns.map(b => b.width)) <= 2,
      viewport: window.innerWidth,
      rowWidth: Math.round(row.getBoundingClientRect().width),
      btns,
    });
  })()`)
  console.log(out)
} finally {
  proc.kill()
}
