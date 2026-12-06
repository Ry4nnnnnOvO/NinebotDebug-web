/**
 * NinebotBleClient —— 协议引擎
 *
 * 职责：GATT 连接、握手（precomm / pair / login / auth）、寄存器读写、RGB、OTA。
 * 设计：视图层只调用语义方法；所有上报走 ClientEvents 回调；请求-响应用 pending 单槽 + 谓词匹配。
 */

import {
  type Bytes,
  asciiBytes,
  concat,
  equalBytes,
  fromHex,
  randomBytes,
  readU16LE,
  sleep,
  toHex,
  u32le,
} from '../core/bytes'
import {
  BFG_REG_CAPACITY,
  BFG_REG_PROFILE,
  BFG_REG_SOC,
  BOARD_DIS,
  BOARD_TFT,
  CMD_IAP_BEGIN,
  CMD_IAP_CRC,
  CMD_IAP_RESET,
  CMD_IAP_WRITE,
  CMD_WRITE_NR,
  DIS_REG_METER_VERSION,
  DIS_REG_VOLTAGE_CFG,
  HANDLE_RGB1,
  HANDLE_RGB2,
  IAP_PACKET,
  IAP_RESET_SETTLE_MS,
  MODULE_BFG,
  MODULE_DIS,
  RGB_GAP_MS,
  RGB_GATT_WAIT_MS,
  TFT_PACKET_GAP_MS,
  TIMEOUT_INITIAL,
  TIMEOUT_IAP,
  TIMEOUT_PAIR,
  TIMEOUT_READ,
  UUID_RX_NINEBOT,
  UUID_RX_NORDIC,
  UUID_SERVICE_NINEBOT,
  UUID_SERVICE_NORDIC,
  UUID_TX_NINEBOT,
  UUID_TX_NORDIC,
} from './constants'
import { Encryption2 } from './encryption2'
import {
  buildAuthenticate,
  buildBoardFrame,
  buildPairCommit,
  buildPairTemp,
  buildPrecomm,
  buildReadFrame,
  buildWriteFrame,
  splitFrames,
} from './frame'
import type { BfgState, ClientEvents, FramePredicate, OtaListener, VehicleIdentity } from './types'

interface PendingRequest {
  predicate: FramePredicate
  resolve: (plain: Bytes) => void
  reject: (error: Error) => void
  timer: number
  initial: boolean
  onInterim?: (plain: Bytes) => void
}

const SYSTEM_SEQ = 2 // 计数器起始值，与官方实现一致

export class NinebotBleClient {
  private readonly events: ClientEvents
  private device: BluetoothDevice | null = null
  private server: BluetoothDevice['gatt'] | null = null
  private tx: BluetoothRemoteGATTCharacteristic | null = null
  private rx: BluetoothRemoteGATTCharacteristic | null = null
  private encryption: Encryption2 | null = null
  /** 配对期间的备用会话：车端认下新密钥后会用 secret 会话回包 */
  /** 配对期间的候选会话（车端具体用哪种派生方式未知，逐个试探；label 用于日志） */
  private altSessions: Array<{ label: string; enc: Encryption2 }> = []
  /** 调试：把 BLE 原始收发字节打进日志（排查用，正常保持关闭） */
  public debugCaptureBle = false
  /** 串行化写入，避免多包连发时 BLE 栈交错（与参考实现一致） */
  private writeQueue: Promise<void> = Promise.resolve()
  private counter = SYSTEM_SEQ
  private highestReceived = -1
  private pending: PendingRequest | null = null
  private receiveBuffer: Uint8Array = new Uint8Array(0)
  private notificationQueue: Promise<void> = Promise.resolve()
  private disconnecting = false
  private deviceName = ''

  authenticated = false
  identity: VehicleIdentity | null = null
  otaInProgress = false

  constructor(events: ClientEvents = {}) {
    this.events = events
  }

  // ---------------------------------------------------------------- 日志
  private log(message: string): void {
    this.events.onLog?.(message)
  }

  private status(message: string): void {
    this.events.onStatus?.(message)
  }

  // ---------------------------------------------------------------- 连接
  /** 弹出系统设备选择器并连接（deviceName 必须与 BLE 广播名一致，它参与密钥派生） */
  async connect(deviceNameOverride = ''): Promise<VehicleIdentity> {
    if (!navigator.bluetooth) {
      throw new Error('此浏览器不支持 Web Bluetooth：请用桌面 Chrome/Edge、Android Chrome 或 iOS Bluefy')
    }
    this.status('正在打开蓝牙设备选择器…')
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: [UUID_SERVICE_NORDIC, UUID_SERVICE_NINEBOT],
    })
    return this.connectDevice(device, deviceNameOverride)
  }

  /** 直接连接某个已拿到的设备（来自 requestLEScan 的扫描结果） */
  async connectDevice(device: BluetoothDevice, deviceNameOverride = ''): Promise<VehicleIdentity> {
    this.device = device
    const override = String(deviceNameOverride || '').trim()
    this.deviceName = override || device.name || ''
    if (!this.deviceName) {
      throw new Error('没有拿到设备广播名；Encryption2 初始密钥由名字派生，无法继续。请在设备列表里手动填名字。')
    }
    this.log(`设备: ${device.name || '(null)'}  使用名字: ${this.deviceName}`)

    device.addEventListener?.('gattserverdisconnected', () => {
      if (this.disconnecting) return
      this.handleUnexpectedDisconnect('车辆蓝牙已断开')
    })

    this.status('正在建立 GATT 连接…')
    this.server = await device.gatt!.connect()

    const picked = await this.pickService()
    this.tx = picked.tx
    this.rx = picked.rx

    this.rx.addEventListener('characteristicvaluechanged', (event) => {
      const value = (event.target as BluetoothRemoteGATTCharacteristic).value
      if (!value) return
      const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      this.notificationQueue = this.notificationQueue
        .then(() => this.handleNotification(bytes))
        .catch((error: Error) => this.fail(`处理车辆通知失败：${error.message}`))
    })
    await this.rx.startNotifications()
    this.log('通知通道已启用')

    this.encryption = await Encryption2.create(this.deviceName)
    this.counter = SYSTEM_SEQ
    this.highestReceived = -1
    this.receiveBuffer = new Uint8Array(0)
    this.authenticated = false

    this.status('正在识别车辆…')
    const identity = await this.precomm()

    // 官方实现：有已保存密码就直接登录，否则等用户点配对
    if (identity.savedKey) {
      this.log('车辆已保存 BLE 密码；如需免按键登录，请调用 login(savedKeyBytes)')
    }
    return identity
  }

  private async pickService(): Promise<{
    tx: BluetoothRemoteGATTCharacteristic
    rx: BluetoothRemoteGATTCharacteristic
  }> {
    const server = this.server
    if (!server) throw new Error('GATT 未连接')
    const candidates: Array<[string, string, string]> = [
      [UUID_SERVICE_NORDIC, UUID_TX_NORDIC, UUID_RX_NORDIC],
      [UUID_SERVICE_NINEBOT, UUID_TX_NINEBOT, UUID_RX_NINEBOT],
    ]
    for (const [serviceId, txId, rxId] of candidates) {
      try {
        const service = await server.getPrimaryService(serviceId)
        const tx = await service.getCharacteristic(txId)
        const rx = await service.getCharacteristic(rxId)
        this.log(`匹配服务 ${serviceId}`)
        return { tx, rx }
      } catch {
        this.log(`未找到服务 ${serviceId}`)
      }
    }
    await this.logGattInventory()
    throw new Error('该设备没有 Ninebot GATT 服务；可能选错了 BLE 设备')
  }

  private async logGattInventory(): Promise<void> {
    const server = this.server
    if (!server) return
    const services = await server.getPrimaryServices()
    for (const service of services) {
      this.log(`GATT service ${service.uuid}`)
      try {
        for (const ch of await service.getCharacteristics()) {
          this.log(`  char ${ch.uuid} props=0x${ch.properties.write ? 4 : 0}${ch.properties.notify ? 16 : 0}`)
        }
      } catch (error) {
        this.log(`  (特征不可用: ${(error as Error).message})`)
      }
    }
  }

  disconnect(reason = '已断开车辆连接'): void {
    this.disconnecting = true
    this.authenticated = false
    this.rejectPending(new Error(reason))
    try {
      if (this.server?.connected) this.server.disconnect()
    } catch (error) {
      this.log(`disconnect: ${(error as Error).message}`)
    }
    this.server = null
    this.tx = null
    this.rx = null
    this.events.onDisconnected?.(reason)
    this.disconnecting = false
  }

  private handleUnexpectedDisconnect(reason: string): void {
    this.authenticated = false
    this.rejectPending(new Error(reason))
    this.events.onDisconnected?.(reason)
  }

  private fail(message: string): void {
    this.log(message)
    this.disconnect(message)
  }

  // ---------------------------------------------------------------- 收发
  private nextCounter(): number {
    const value = this.counter
    this.counter = (this.counter + 1) & 0xffff
    if (this.counter === 0) throw new Error('Encryption2 计数器已耗尽')
    return value
  }

  private async rawWrite(bytes: Bytes, preferNoResponse = false): Promise<void> {
    const tx = this.tx
    if (!tx) throw new Error('蓝牙写入通道不可用')

    const noResponse = preferNoResponse && tx.properties.writeWithoutResponse
    if (noResponse) {
      if (typeof tx.writeValueWithoutResponse === 'function') {
        await tx.writeValueWithoutResponse(bytes as unknown as BufferSource)
      } else {
        await tx.writeValue(bytes as unknown as BufferSource)
      }
      await sleep(8)
      return
    }

    if (bytes.length <= 180) {
      if (tx.properties.write) {
        if (typeof tx.writeValueWithResponse === 'function') {
          await tx.writeValueWithResponse(bytes as unknown as BufferSource)
        } else {
          await tx.writeValue(bytes as unknown as BufferSource)
        }
      } else if (tx.properties.writeWithoutResponse) {
        if (typeof tx.writeValueWithoutResponse === 'function') {
          await tx.writeValueWithoutResponse(bytes as unknown as BufferSource)
        } else {
          await tx.writeValue(bytes as unknown as BufferSource)
        }
        await sleep(4)
      } else {
        throw new Error('TX 特征不支持写入')
      }
      return
    }

    for (let offset = 0; offset < bytes.length; offset += 180) {
      const chunk = bytes.subarray(offset, Math.min(offset + 180, bytes.length))
      if (tx.properties.write) {
        if (typeof tx.writeValueWithResponse === 'function') {
          await tx.writeValueWithResponse(chunk as unknown as BufferSource)
        } else {
          await tx.writeValue(chunk as unknown as BufferSource)
        }
      } else if (typeof tx.writeValueWithoutResponse === 'function') {
        await tx.writeValueWithoutResponse(chunk as unknown as BufferSource)
      } else {
        await tx.writeValue(chunk as unknown as BufferSource)
      }
    }
  }

  private async writeWire(bytes: Bytes, preferNoResponse = false): Promise<void> {
    if (this.debugCaptureBle) this.log(`[tx] ${toHex(bytes)}`)
    const task = this.writeQueue.then(
      () => this.rawWrite(bytes, preferNoResponse),
      () => this.rawWrite(bytes, preferNoResponse),
    )
    this.writeQueue = task.catch(() => undefined)
    return task
  }

  private async sendInitial(plain: Bytes): Promise<void> {
    if (!this.encryption) throw new Error('加密层未初始化')
    await this.writeWire(this.encryption.encryptInitial(plain))
  }

  private async sendSession(plain: Bytes, preferNoResponse = false): Promise<void> {
    if (!this.encryption) throw new Error('加密层未初始化')
    const counter = this.nextCounter()
    await this.writeWire(this.encryption.encryptFrame(counter, plain), preferNoResponse)
  }

  private newPending(
    predicate: FramePredicate,
    timeoutMs: number,
    initial: boolean,
    onInterim?: (plain: Bytes) => void,
  ): Promise<Bytes> {
    if (this.pending) throw new Error('上一条 BLE 请求尚未完成')
    return new Promise<Bytes>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending = null
        reject(new Error('车辆响应超时；连接已停止以确保状态确定'))
      }, timeoutMs)
      this.pending = { predicate, resolve, reject, timer, initial, onInterim }
    })
  }

  private clearPending(): void {
    if (this.pending) {
      clearTimeout(this.pending.timer)
      this.pending = null
    }
  }

  private rejectPending(error: Error): void {
    const request = this.pending
    if (!request) return
    clearTimeout(request.timer)
    this.pending = null
    request.reject(error)
  }

  private async requestInitial(
    plain: Bytes,
    predicate: FramePredicate,
    timeoutMs = TIMEOUT_INITIAL,
  ): Promise<Bytes> {
    const promise = this.newPending(predicate, timeoutMs, true)
    try {
      await this.sendInitial(plain)
    } catch (error) {
      this.rejectPending(error as Error)
      void promise.catch(() => undefined)
      throw error
    }
    return promise
  }

  private async requestSession(
    plain: Bytes,
    predicate: FramePredicate,
    timeoutMs = TIMEOUT_INITIAL,
    onInterim?: (plain: Bytes) => void,
    preferNoResponse = false,
  ): Promise<Bytes> {
    const promise = this.newPending(predicate, timeoutMs, false, onInterim)
    try {
      await this.sendSession(plain, preferNoResponse)
    } catch (error) {
      this.rejectPending(error as Error)
      void promise.catch(() => undefined)
      throw error
    }
    return promise
  }

  // ---------------------------------------------------------------- 通知
  /** 抓包模式：对没有 pending 的帧，用主会话 + 候选会话各试一次并记录 */
  private probeUnsolicited(wire: Bytes): void {
    const hits: string[] = []
    if (this.encryption) {
      const d = this.encryption.decryptFrame(wire)
      if (d.macValid) hits.push(`主会话 cmd=0x${(d.plain[5] ?? 0).toString(16)} ctr=${d.counter}`)
    }
    for (const { label, enc } of this.altSessions) {
      const d = enc.decryptFrame(wire)
      if (d.macValid) hits.push(`【${label}】cmd=0x${(d.plain[5] ?? 0).toString(16)} ctr=${d.counter}`)
    }
    this.log(
      hits.length
        ? `[rx] ${wire.length}B 解出: ${hits.join(' | ')}`
        : `[rx] ${wire.length}B 无 pending，所有会话均解不开`,
    )
  }

  private async handleNotification(chunk: Bytes): Promise<void> {
    if (this.debugCaptureBle) this.log(`[rx] ${toHex(chunk)}`)
    this.receiveBuffer = concat(this.receiveBuffer, chunk)
    const { frames, rest } = splitFrames(this.receiveBuffer)
    this.receiveBuffer = rest
    for (const wire of frames) await this.dispatchFrame(wire)
  }

  private async dispatchFrame(wire: Bytes): Promise<void> {
    const request = this.pending
    if (!request) {
      // 没有等待中的请求时，抓包模式下也把能解开的帧记下来（配对排查用）
      if (this.debugCaptureBle) this.probeUnsolicited(wire)
      return
    }
    try {
      if (request.initial) {
        const plain = this.encryption!.decryptInitial(wire)
        if (plain.length < 7) return
        if (request.predicate(plain)) {
          this.clearPending()
          request.resolve(plain)
        }
        return
      }
      let decoded = this.encryption!.decryptFrame(wire)
      if (!decoded.macValid && this.altSessions.length) {
        for (const { label, enc } of this.altSessions) {
          const tryDecoded = enc.decryptFrame(wire)
          if (!tryDecoded.macValid) continue
          const p2 = tryDecoded.plain
          const lengthOk = p2.length >= 7 && p2.length === ((p2[2]! & 0xff) + 7)
          if (lengthOk && request.predicate(p2)) {
            this.log(`[pair] 会话命中【${label}】，已切换`)
            this.encryption = enc
            this.altSessions = []
            decoded = tryDecoded
            break
          }
          this.log(`[pair] 候选【${label}】解出 cmd=0x${(p2[5] ?? 0).toString(16)}，非当前请求`)
        }
      }
      if (!decoded.macValid) {
        this.log(
          `MAC 校验失败（候选 ${this.altSessions.length} 个均未命中）len=${wire.length} head=${toHex(
            wire.subarray(0, Math.min(wire.length, 16)),
          )}`,
        )
        return
      }
      if (decoded.counter <= this.highestReceived) return
      this.highestReceived = decoded.counter
      // 车辆侧计数器推进后，本地必须跟上，否则下一条下行帧会被车端当作重放丢弃
      this.counter = Math.max(this.counter, decoded.counter + 1)
      const plain = decoded.plain
      // 长度自校验：LEN 字段与实际长度不符说明切帧错位，直接丢弃
      if (plain.length < 7 || plain.length !== ((plain[2]! & 0xff) + 7)) {
        this.log(`丢弃长度异常的帧: len=${plain.length} LEN=${plain[2]}`)
        return
      }
      if (request.onInterim) request.onInterim(plain)
      if (request.predicate(plain)) {
        this.clearPending()
        request.resolve(plain)
      }
    } catch (error) {
      this.log(`解密失败: ${(error as Error).message}`)
    }
  }

  // ---------------------------------------------------------------- 握手
  async precomm(): Promise<VehicleIdentity> {
    const plain = await this.requestInitial(
      buildPrecomm(),
      (f) => f.length >= 37 && f[3] === 0x04 && f[5] === 0x5b,
    )
    const savedKey = plain[6] !== 0
    const authParam = plain.slice(7, 23)
    const serialRaw = plain.slice(23, 37)
    const serial = new TextDecoder('ascii')
      .decode(serialRaw)
      .replace(/\0/g, '')
      .trim()
      .toUpperCase()
    if (!/^[A-Z0-9]{14}$/.test(serial)) throw new Error('车辆未返回有效的 14 字节序列号')

    const identity: VehicleIdentity = { savedKey, authParam, serialBytes: serialRaw, serial }
    this.identity = identity
    this.log(`身份: SN=${serial} savedKey=${savedKey}`)
    this.events.onIdentity?.(identity)
    return identity
  }

  /** 用已保存的 secret 直接登录（免车端按键）；16 / 32 字节均接受，取前 16 字节做会话密钥 */
  async login(secret: Bytes): Promise<void> {
    const identity = this.identity
    if (!identity) throw new Error('尚未读取车辆身份')
    if (!identity.savedKey) throw new Error('车辆没有已保存的 BLE 密码，请先临时配对')
    if (secret.length !== 16 && secret.length !== 32) throw new Error('secret 必须是 16 或 32 字节')
    await this.encryption!.establish(secret.subarray(0, 16), identity.authParam)
    this.counter = SYSTEM_SEQ
    this.highestReceived = -1
    await this.authenticate(identity.serialBytes)
  }

  /** 手动用一段已知 secret 登录（配对失败时的兜底通道） */
  async loginWithSecretHex(hexText: string): Promise<void> {
    const clean = hexText.replace(/[^0-9a-fA-F]/g, '')
    if (clean.length !== 32 && clean.length !== 64) {
      throw new Error('secret 需要 16 或 32 字节（32 / 64 个 hex 字符）')
    }
    await this.login(fromHex(clean))
  }

  /** 临时配对：车端会要求按确认键（最长 60 秒），成功后返回 16 字节会话密钥 */
  async pair(): Promise<Bytes> {
    const identity = this.identity ?? (await this.precomm())
    const secret = randomBytes(32)
    const commit = buildPairCommit(secret)
    if (identity.savedKey) {
      this.log('注意：车辆已保存过 BLE 密钥，临时配对会覆盖它')
    }

    // 1) 用随机 secret 建立会话，连发 3 次临时配对帧（车端凭此进入配对模式）
    await this.encryption!.establish(secret.slice(0, 16), identity.authParam)
    this.counter = SYSTEM_SEQ
    this.highestReceived = -1
    this.status('正在准备临时配对…')
    for (let i = 0; i < 3; i++) {
      const counter = this.nextCounter()
      const wire = this.encryption!.encryptFrame(counter, buildPairTemp(identity.serialBytes))
      await this.writeWire(wire, false)
      this.log(`[pair] 0x5D #${i + 1} counter=${counter} wire=${wire.length}B`)
      if (i < 2) await sleep(510)
    }

    // 2) 切到「名字派生」的 fallback 密码，提交配对请求
    await this.encryption!.establishPairing(identity.authParam)
    this.highestReceived = -1
    // 车端用哪种 key material / auth 组合未知：把常见组合都准备好，逐帧试探
    this.altSessions = []
    const nameBytes = new TextEncoder().encode(this.deviceName)
    const nameFirst16 = new Uint8Array(16)
    nameFirst16.set(nameBytes.subarray(0, Math.min(16, nameBytes.length)))
    const nameLast16 = new Uint8Array(16)
    nameLast16.set(
      nameBytes.length > 16 ? nameBytes.subarray(nameBytes.length - 16) : nameFirst16,
    )
    const auth = identity.authParam
    const zero16 = new Uint8Array(16)

    const materials: Array<[string, Uint8Array]> = [
      ['secret[0:16]', secret.slice(0, 16)],
      ['secret[0:32]', secret.slice(0, 32)],
      ['secret[16:32]', secret.slice(16, 32)],
      ['name 前16', nameFirst16],
      ['name 后16', nameLast16],
    ]
    const auths: Array<[string, Uint8Array]> = [
      ['auth', auth],
      ['auth=0', zero16],
    ]

    for (const [mLabel, mat] of materials) {
      for (const [aLabel, aMat] of auths) {
        const cand = await Encryption2.create(this.deviceName)
        await cand.establishWithKeyMaterial(mat, aMat as Uint8Array)
        this.altSessions.push({ label: `${mLabel} + ${aLabel}`, enc: cand })
      }
    }
    this.log(`[pair] 已准备 ${this.altSessions.length} 个候选会话`)
    this.status('配对请求已发送，请在车辆按键上确认…')

    const promise = this.newPending(
      (f) => f.length >= 7 && f[3] === 0x04 && f[5] === 0x5c && f[6] !== 0,
      TIMEOUT_PAIR,
      false,
      (f) => {
        if (f[6] === 0) this.status('请在车辆按键上确认配对，最多等待 60 秒…')
      },
    )

    // 3) 先发一次，之后每 3 秒重发一次：部分车型会丢掉第一包，
    //    只发一次就会出现「按了车上的键没反应」。
    let attempt = 0
    const resend = window.setInterval(() => {
      if (!this.pending) return
      attempt += 1
      const counter = this.nextCounter()
      const wire = this.encryption!.encryptFrame(counter, commit)
      this.writeWire(wire, false)
        .then(() => this.log(`[pair] 0x5C 重发 #${attempt} counter=${counter}`))
        .catch((error: Error) => this.log(`[pair] 0x5C 重发失败: ${error.message}`))
    }, 3000)

    try {
      const counter = this.nextCounter()
      const wire = this.encryption!.encryptFrame(counter, commit)
      await this.writeWire(wire, false)
      this.log(`[pair] 0x5C counter=${counter} wire=${wire.length}B，等待车端按键确认`)

      const reply = await promise
      if (reply[6] !== 1) throw new Error('车辆拒绝临时配对')
    } finally {
      window.clearInterval(resend)
      this.altSessions = []
    }

    // 4) 用 secret 重新建立会话并认证
    await this.encryption!.establish(secret.slice(0, 16), identity.authParam)
    await this.authenticate(identity.serialBytes)
    return secret.slice(0, 16)
  }

  async authenticate(serialRaw: Bytes): Promise<void> {
    const reply = await this.requestSession(
      buildAuthenticate(serialRaw),
      (f) => f.length >= 7 && f[3] === 0x04 && f[5] === 0x5d,
    )
    if (reply[6] !== 1) throw new Error('车辆拒绝认证')
    this.authenticated = true
    this.log('Encryption2 认证通过')
    this.events.onAuthenticated?.()
  }

  // ---------------------------------------------------------------- 寄存器
  async readRegister(module: number, index: number, length = 2): Promise<Bytes> {
    const reply = await this.requestSession(
      buildReadFrame(module, index, length),
      (f) =>
        f.length >= 7 + length && f[3] === module && f[4] === 0x3e && f[5] === 0x04 && f[6] === (index & 0xff),
      TIMEOUT_READ,
      undefined,
      true, // 与官方/参考实现一致：无应答写，响应靠 notify 回来
    )
    return reply.slice(7, 7 + length)
  }

  async writeRegister(module: number, index: number, value: number): Promise<void> {
    await this.sendSession(buildWriteFrame(module, index, value))
  }

  // ---------------------------------------------------------------- BFG
  readBfg(index: number, length = 2): Promise<Bytes> {
    return this.readRegister(MODULE_BFG, index, length)
  }

  readDis(index: number, length = 2): Promise<Bytes> {
    return this.readRegister(MODULE_DIS, index, length)
  }

  /** 读电池计量状态（profile / SOC / 容量 + 仪表电压与计量版本） */
  async readBfgState(): Promise<BfgState> {
    const profile = (await this.readBfg(BFG_REG_PROFILE, 1))[0]!
    const soc = (await this.readBfg(BFG_REG_SOC, 1))[0]!
    const capacity = readU16LE(await this.readBfg(BFG_REG_CAPACITY, 2))

    let voltageConfig: number | null = null
    let meterVersion: number | null = null
    try {
      voltageConfig = readU16LE(await this.readDis(DIS_REG_VOLTAGE_CFG, 2))
    } catch (error) {
      this.log(`DIS 0x92 读取失败: ${(error as Error).message}`)
    }
    try {
      meterVersion = readU16LE(await this.readDis(DIS_REG_METER_VERSION, 2))
    } catch (error) {
      this.log(`DIS 0x3D 读取失败: ${(error as Error).message}`)
    }
    return { profile, soc, capacity, voltageConfig, meterVersion }
  }

  /** 写 profile 并回读校验（失败会抛错） */
  async writeBfgProfile(profile: number): Promise<number> {
    if (!this.authenticated) throw new Error('车辆尚未完成 Encryption2 认证')
    if (this.pending) throw new Error('上一条 BLE 请求尚未完成')
    // 与参考实现一致：无应答下发写入，等计量模块落盘后再回读校验
    await this.sendSession(buildWriteFrame(MODULE_BFG, BFG_REG_PROFILE, profile & 0xff), true)
    await sleep(2400)
    const readback = (await this.readBfg(BFG_REG_PROFILE, 1))[0]!
    if (readback !== (profile & 0xff)) {
      throw new Error(`回读不一致：写入 0x${profile.toString(16)}，读回 0x${readback.toString(16)}`)
    }
    return readback
  }

  // ---------------------------------------------------------------- RGB
  async setHandleRgbColors(rgb1: Bytes, rgb2: Bytes, options: { mode?: 'auto' | 'no-response' | 'with-response' } = {}): Promise<void> {
    if (!this.authenticated) throw new Error('车辆尚未完成 Encryption2 认证')
    if (this.otaInProgress) throw new Error('已有 OTA 或诊断操作正在执行')
    if (rgb1.length !== 4 || rgb2.length !== 4) throw new Error('灯条颜色必须是 4 字节 RGBA/RGBW')
    const preferNoResponse = (options.mode ?? 'auto') !== 'with-response'
    this.otaInProgress = true
    try {
      await this.sendSession(buildBoardFrame(BOARD_DIS, CMD_WRITE_NR, HANDLE_RGB1, rgb1), preferNoResponse)
      await sleep(RGB_GATT_WAIT_MS)
      await sleep(RGB_GAP_MS)
      await this.sendSession(buildBoardFrame(BOARD_DIS, CMD_WRITE_NR, HANDLE_RGB2, rgb2), preferNoResponse)
      await sleep(RGB_GATT_WAIT_MS)
    } finally {
      this.otaInProgress = false
    }
  }

  // ---------------------------------------------------------------- OTA
  private async iapWait(board: number, command: number, index: number, data: Bytes, stage: string): Promise<Bytes> {
    const reply = await this.requestSession(
      buildBoardFrame(board, command, index, data),
      (f) => f.length >= 7 && f[3] === board && f[5] === command,
      TIMEOUT_IAP,
    )
    const status = reply[6] ?? 0xff
    if (status !== 0) throw new Error(`${stage} 被设备拒绝，status=${status}`)
    return reply
  }

  private async iapSend(board: number, command: number, index: number, data: Bytes): Promise<void> {
    await this.sendSession(buildBoardFrame(board, command, index, data), true)
  }

  /** 刷 DIS（仪表/主控）固件 */
  async flash(board: 'DIS' | 'TFT', firmware: Bytes, listener: OtaListener = {}): Promise<void> {
    if (!this.authenticated) throw new Error('车辆尚未完成 Encryption2 认证')
    if (this.otaInProgress) throw new Error('已有 OTA 正在执行')
    if (!firmware.length) throw new Error('固件为空')
    const boardId = board === 'DIS' ? BOARD_DIS : BOARD_TFT
    const packetSize = IAP_PACKET
    const total = Math.ceil(firmware.length / packetSize)
    this.otaInProgress = true
    try {
      listener.onStage?.('发送 IAP BEGIN')
      await this.iapWait(boardId, CMD_IAP_BEGIN, 0, u32le(firmware.length), 'IAP BEGIN')

      let crc = 0
      for (let packet = 0; packet < total; packet++) {
        const start = packet * packetSize
        const data = firmware.subarray(start, start + packetSize)
        await this.iapWait(boardId, CMD_IAP_WRITE, packet & 0xff, data, `IAP WRITE #${packet}`)
        for (const byte of data) crc = (crc + byte) >>> 0
        listener.onProgress?.(Math.round(((packet + 1) / (total + 1)) * 100), packet + 1, total)
        if (board === 'TFT') await sleep(TFT_PACKET_GAP_MS)
      }

      const finalCrc = ~crc >>> 0
      listener.onStage?.('发送 IAP CRC')
      await this.iapWait(boardId, CMD_IAP_CRC, 0, u32le(finalCrc), 'IAP CRC')

      listener.onStage?.('发送 IAP RESET')
      await this.iapSend(boardId, CMD_IAP_RESET, 0, new Uint8Array(0))
      await sleep(IAP_RESET_SETTLE_MS)
      listener.onProgress?.(100, total, total)
      listener.onStage?.('刷写完成；若蓝牙断开，等待设备重启')
    } finally {
      this.otaInProgress = false
    }
  }

  /** 诊断用：把一帧明文发出去（不等待回复） */
  async sendRawPlain(plain: Bytes): Promise<void> {
    await this.sendSession(plain)
  }

  /** 诊断用：手工写一段 hex（明文帧） */
  async sendHex(hex: string): Promise<void> {
    await this.sendRawPlain(fromHex(hex))
  }

  /** 调试：当前计数器 / 是否可发 / 设备信息 */
  get debug(): {
    counter: number
    authenticated: boolean
    hasSession: boolean
    name: string
    deviceId: string
    deviceName: string
  } {
    return {
      counter: this.counter,
      authenticated: this.authenticated,
      hasSession: !!this.encryption?.hasSession,
      name: this.deviceName,
      deviceId: this.device?.id ?? '',
      deviceName: this.device?.name ?? '',
    }
  }

  /** 当前 identity 的 SN 字节（给上层拼帧用） */
  get serialBytes(): Bytes {
    return this.identity ? this.identity.serialBytes.slice() : asciiBytes('')
  }

  /** 拿 token 之类的小工具：SN 的 hex */
  get serialHex(): string {
    return toHex(this.serialBytes)
  }

  /** 便利方法：判断两段 secret 是否相同 */
  static sameSecret(a: Bytes, b: Bytes): boolean {
    return equalBytes(a, b)
  }
}
