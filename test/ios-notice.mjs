/**
 * 用 CDP 模拟 iOS Safari（无 bluetooth）验证提示卡片：
 *   node test/ios-notice.mjs <outfile>
 */

import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const out = process.argv[2] || 'ios.png'
const PORT = 9444
const URL = 'https://localhost:5173/'
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const proc = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--ignore-certificate-errors',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.TEMP}\\nbios-${Date.now()}`,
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

try {
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setUserAgentOverride', { userAgent: UA, platform: 'iPhone' })
  // 在页面脚本执行前抹掉 navigator.bluetooth，模拟 iOS 真实情况
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: "try { delete Navigator.prototype.bluetooth } catch (e) {} try { delete navigator.bluetooth } catch (e) {}",
  })
  await send('Page.navigate', { url: URL })
  await sleep(3500)

  // 通过风险提示
  await send('Runtime.evaluate', {
    expression:
      "(() => { const cb = document.querySelector('.risk-check input'); if (cb && !cb.checked) cb.click(); return true })()",
  })
  await sleep(300)
  await send('Runtime.evaluate', {
    expression:
      "(() => { const ok = [...document.querySelectorAll('.risk button')].find(b => b.textContent.includes('确认并进入')); if (ok) ok.click(); return true })()",
  })
  await sleep(2000)

  const check = await send('Runtime.evaluate', {
    expression: `JSON.stringify({
      notice: !!document.querySelector('.notice'),
      text: document.querySelector('.notice')?.innerText?.replace(/\\s+/g, ' ').slice(0, 160) || '',
      links: [...document.querySelectorAll('.store-link')].map(a => a.textContent.trim() + ' -> ' + a.href),
      hasSwiftUI: document.body.innerText.includes('SwiftUI'),
    })`,
    returnByValue: true,
  })
  console.log(check.result.result.value)

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'))
  console.log('saved', out)
} finally {
  proc.kill()
}
