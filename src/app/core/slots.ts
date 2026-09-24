// 裝備格的排列：照遊戲裝備視窗，七欄，角色圖佔中間三欄 × 四排。
//
// 格子直接用 API 的 item_equipment_slot 當識別（戒指1~4、墜飾／墜飾2、圖騰1~3…），
// 不自己另外編號 —— 同步回來的道具本來就帶著這個欄位，對得上就是同一格。

import { SECONDARY_PARTS, isWeaponPart } from '@/building/data/equipSlots'
import type { EquipmentItem } from '@/building/services/nexonApi'

export type CellKind =
  | 'equip' // 一般裝備格，slot 是 API 的欄位名稱
  | 'avatar' // 角色圖（佔 3×4）
  | 'title' // 稱號：是道具、可以換，但沒有任何打造層
  | 'familiar' // 萌獸：slot 是 summon／bond1~3／bondVip，跟裝備一樣每組 SET 各自一份
  | 'soul' // 靈魂武器：同上，放在萌獸旁邊
  | 'pet'
  | 'petItem'
  | 'blank'

export interface GridCell {
  kind: CellKind
  /** kind 為 equip 時是 API 的 item_equipment_slot；pet／petItem 是 0~2 的索引 */
  slot: string
  label: string
  /** 唯讀：看得到但不能換（寶石影響小、基本上動不了） */
  readonly?: boolean
}

const equip = (slot: string, label = slot, readonly = false): GridCell => ({
  kind: 'equip',
  slot,
  label,
  readonly,
})
const blank: GridCell = { kind: 'blank', slot: '', label: '' }
const avatar: GridCell = { kind: 'avatar', slot: '', label: '' }

/** 七欄。avatar 只出現一次（第一排第三欄），由 CSS 撐成 3×4；被它蓋住的位置不列出來 */
export const GRID_ROWS: readonly GridCell[][] = [
  [equip('戒指1'), equip('臉飾'), avatar, equip('帽子'), equip('披風')],
  [equip('戒指2'), equip('眼飾'), equip('上衣'), equip('手套')],
  [equip('戒指3'), equip('耳環'), equip('褲/裙'), equip('鞋子')],
  [equip('戒指4'), equip('墜飾', '墜飾1'), equip('肩膀裝飾', '肩膀'), equip('勳章')],
  [
    equip('腰帶'),
    equip('墜飾2'),
    equip('武器'),
    equip('輔助武器', '副武器'),
    equip('徽章'),
    equip('機器人'),
    equip('機器心臟'),
  ],
  [
    equip('口袋道具', '口袋'),
    equip('輔助特殊技能戒指', '特殊戒指'),
    blank,
    { kind: 'title', slot: '稱號', label: '稱號' },
    blank,
    blank,
    equip('胸章'),
  ],
  [
    equip('圖騰1'),
    equip('圖騰2'),
    equip('圖騰3'),
    equip('寶石', '寶石', true),
    blank,
    blank,
    blank,
  ],
  [
    { kind: 'familiar', slot: 'summon', label: '萌獸' },
    { kind: 'familiar', slot: 'bond1', label: '羈絆 1' },
    { kind: 'familiar', slot: 'bond2', label: '羈絆 2' },
    { kind: 'familiar', slot: 'bond3', label: '羈絆 3' },
    // VIP 羈絆格：有開才顯示，沒開就是空位
    { kind: 'familiar', slot: 'bondVip', label: 'VIP 羈絆' },
    { kind: 'soul', slot: '靈魂', label: '靈魂' },
    blank,
  ],
  [
    blank,
    { kind: 'pet', slot: '0', label: '寵物 1' },
    { kind: 'pet', slot: '1', label: '寵物 2' },
    { kind: 'pet', slot: '2', label: '寵物 3' },
    { kind: 'petItem', slot: '0', label: '寵物裝備 1' },
    { kind: 'petItem', slot: '1', label: '寵物裝備 2' },
    { kind: 'petItem', slot: '2', label: '寵物裝備 3' },
  ],
]

/** 能換裝的格子（給「這一格可以放哪些道具」用） */
export const EQUIP_SLOTS: readonly string[] = GRID_ROWS.flat()
  .filter((cell) => cell.kind === 'equip')
  .map((cell) => cell.slot)

/** 戒指1 → 戒指、墜飾2 → 墜飾、圖騰3 → 圖騰 */
const slotFamily = (slot: string): string => slot.replace(/\d+$/, '')

/**
 * 這件道具能不能放進這一格。
 *
 * 武器與副武器的部位名稱隨職業而異（長杖、弓、盾牌、靈符…），所以用歸類判斷；
 * 其餘用部位名稱對欄位的「家族」（戒指1~4 都收「戒指」）。
 */
export function fitsSlot(item: EquipmentItem, slot: string): boolean {
  const part = item.item_equipment_part
  if (slot === '武器') return isWeaponPart(part)
  if (slot === '輔助武器') return SECONDARY_PARTS.has(part)
  // 套服沒有自己的格子：穿在上衣那一格，同時佔掉褲子那一格
  if (part === OVERALL_PART) return slot === OVERALL_SLOT
  return part === slotFamily(slot)
}

// ── 套服：一件佔兩格 ──
//
// 遊戲裡穿套服就不能再穿褲子。格子表沒有「套服」這一格，它就穿在上衣那一格 ——
// 所以**算戰鬥力時一定要把褲子那格拿掉**，不然一件套服會憑空多帶一條褲子的數值。
// 這在比價時差很多：滅龍騎士盔甲(套服) 換掉的是「上衣＋褲子」兩件，不是一件。

export const OVERALL_PART = '套服'
export const OVERALL_SLOT = '上衣'
export const OVERALL_BLOCKED_SLOT = '褲/裙'

/**
 * 套用套服規則：清單裡有套服穿在上衣，就把褲子那一格的道具拿掉。
 * 所有算戰鬥力的地方都要先過這一層（useColumns.compute 是唯一入口）。
 */
export function applyOverall(list: readonly EquipmentItem[]): EquipmentItem[] {
  const hasOverall = list.some(
    (item) =>
      item.item_equipment_slot === OVERALL_SLOT && item.item_equipment_part === OVERALL_PART,
  )
  if (!hasOverall) return [...list]
  return list.filter((item) => item.item_equipment_slot !== OVERALL_BLOCKED_SLOT)
}

export function slotLabel(slot: string): string {
  return GRID_ROWS.flat().find((cell) => cell.kind === 'equip' && cell.slot === slot)?.label ?? slot
}
