/**
 * 协议常量（全部来自已还原的实现，改这里就等于改协议，谨慎）
 */

export const UUID_SERVICE_NORDIC = '6e400001-b5a3-f393-e0a9-e50e24dcca9e'
export const UUID_TX_NORDIC = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'
export const UUID_RX_NORDIC = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'

export const UUID_SERVICE_NINEBOT = '6e400001-0000-0000-006e-696e65626f74'
export const UUID_TX_NINEBOT = '6e400002-0000-0000-006e-696e65626f74'
export const UUID_RX_NINEBOT = '6e400003-0000-0000-006e-696e65626f74'

/** 板卡 / 协议 ID */
export const BOARD_DIS = 0x01
export const BOARD_TFT = 0x23
export const BUS_BT = 0x3e

/** 命令码 */
export const CMD_READ = 0x01
export const CMD_WRITE = 0x02
export const CMD_WRITE_NR = 0x03
export const CMD_READ_REPLY = 0x04
export const CMD_IAP_BEGIN = 7
export const CMD_IAP_WRITE = 8
export const CMD_IAP_CRC = 9
export const CMD_IAP_RESET = 10

/** 模块号 */
export const MODULE_DIS = 0x01
export const MODULE_BFG = 0x10

/** BFG 寄存器 */
export const BFG_REG_PROFILE = 0x00
export const BFG_REG_SOC = 0x02
export const BFG_REG_CAPACITY = 0x1c

/** DIS 寄存器 */
export const DIS_REG_VOLTAGE_CFG = 0x92
export const DIS_REG_METER_VERSION = 0x3d

/** 句柄（DIS 内联 RGB） */
export const HANDLE_RGB1 = 142
export const HANDLE_RGB2 = 157

/** 分片与节奏 */
export const IAP_PACKET = 128
export const TFT_PACKET_GAP_MS = 10
export const RGB_GATT_WAIT_MS = 250
export const RGB_GAP_MS = 120
export const IAP_RESET_SETTLE_MS = 1500

/** 超时 */
export const TIMEOUT_INITIAL = 6000
export const TIMEOUT_PAIR = 60000
export const TIMEOUT_READ = 4000
export const TIMEOUT_IAP = 5000

/** 帧头 */
export const FRAME_HEADER = [0x5a, 0xa5] as const

/** Encryption2 的固件常量（官方 APK 内，libnbcrypto.so @0xd5008） */
export const APK_CONSTANT = '97cfb802844143de56002b3b34780a5d'
