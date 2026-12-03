// 物品欄裡的道具，以及「同步」對它做了什麼。純函式。
//
// 物品欄裝三種東西：
//   worn    同步當下身上穿的那一組。鎖定 —— 它是比對的基準，改了就對不上帳。
//           要動它，先複製一份。
//   preset  遊戲裡另外兩組 preset 的裝備。資料本來就跟著回來了，丟掉可惜；
//           但它們不是基準，所以當一般道具：不鎖、可刪。
//   made    玩家自己的：複製出來的、製作台做的。
//
// 重新同步只換掉 worn 與 preset 兩種，made 一律不動。

import type { EquipmentItem } from '@/building/services/nexonApi'
import { isWeaponPart } from '@/building/data/equipSlots'
import { BASES } from './bases'
import type { Recipe } from './recipe'
import { OVERALL_BLOCKED_SLOT, OVERALL_PART, OVERALL_SLOT } from './slots'

export type ItemKind = 'worn' | 'preset' | 'made'

export interface AppItem {
  id: string
  kind: ItemKind
  /** 唯讀：不能改、不能刪 */
  locked: boolean
  /** 來自遊戲的哪一組 preset（worn 是同步當下啟用的那組） */
  preset?: number
  /** 一律是 API 的形狀，核心函式才能不分來源一體適用 */
  api: EquipmentItem
  /** 玩家填的市價 */
  price?: { amount: number; unit: 'meso' | 'cash' }
  /**
   * 製作台的配方。自製的道具才有 —— 留著它，下次「修改這件」才能接著改
   * （星火挑了哪幾條、幾階，從成品的總數是拆不回來的）。
   */
  recipe?: Recipe
  /** 從哪一隻角色複製來的（別隻角色的裝備可以拿來試穿） */
  from?: string
}

/** SET 的內容：格子 → 道具 id */
export type SlotMap = Record<string, string>

/**
 * 存檔時保留官方回傳的**所有**欄位。
 *
 * 本來會剝掉 item_description／item_shape_icon／item_shape_name 來省空間
 * （一件 8KB → 2KB，七十幾件差 600KB 對 150KB，localStorage 只有 5MB）。
 * 現在不剝了，因為 **API 沒有任何欄位說得出「這件能不能上潛能」** ——
 * `potential_option_flag` 不是那個意思（實測連有傳說潛能的裝備也回 "false"），
 * 而 item_description 是唯一還有機會寫著「潛在能力：無法強化」的地方。
 * 判斷要能從「猜部位」升級成「讀道具自己說的」，就得先留著它。
 *
 * 存檔失敗（超過配額）不會弄壞資料：store 的 watch 有 try/catch，會顯示「存檔失敗」。
 * 真的塞不下就回頭只留 item_description，外觀那兩個欄位先砍。
 */
export function slimItem(item: EquipmentItem): EquipmentItem {
  return normalizePart({ ...item })
}

/**
 * API 認不得的部位補回來。
 *
 * 新職業上線時，NEXON 的 API 對新的副武器種類回 `item_equipment_part: "(Unknown)"`
 * （2026-12 蕾媞的「諾克斯魔法羽毛筆」實測）。部位名稱沒收錄的一律被當成**主武器**
 * （isWeaponPart 是用「不是武器的部位」反推的），於是副武器拿去算星力、潛能、武器校正，
 * 全部算錯。欄位（item_equipment_slot）倒是對的，所以照欄位補一個通用的部位名。
 *
 * 只補副武器：主武器欄位回 (Unknown) 的話，維持「當主武器」本來就對。
 */
export function normalizePart<T extends EquipmentItem>(item: T): T {
  const part = item.item_equipment_part
  if ((part === '(Unknown)' || !part) && item.item_equipment_slot === '輔助武器') {
    return { ...item, item_equipment_part: '輔助武器' }
  }
  // 蕾媞的武器：遊戲提示框寫「武器・單手・祕卷」，API 卻回「太刀」（劍豪的雙手武器）。
  // 不改的話卷軸會列雙手武器卷、挑基底會跟劍豪的太刀混在一起。
  if (item.item_equipment_slot === '武器' && item.item_name?.endsWith('祕卷') && part !== '祕卷') {
    return { ...item, item_equipment_part: '祕卷' }
  }
  // 主武器也會回 (Unknown)（「航海師記憶長杖」2026-12 開始這樣回）。照名稱結尾認武器種類，
  // 取最長的那個（「記憶長杖」優先於「長杖」）；認不出來就維持原樣 —— 當主武器本來就對。
  if ((part === '(Unknown)' || !part) && item.item_equipment_slot === '武器') {
    const hit = WEAPON_PARTS.filter((known) => item.item_name?.endsWith(known)).sort(
      (a, b) => b.length - a.length,
    )[0]
    if (hit) return { ...item, item_equipment_part: hit }
  }
  return item
}

/** 基底庫裡出現過的主武器部位名稱（拿來從道具名稱認出武器種類） */
const WEAPON_PARTS: readonly string[] = [
  ...new Set(
    BASES.map((base) => base.part).filter(
      (part) => part && part !== '(Unknown)' && isWeaponPart(part),
    ),
  ),
]

/**
 * 兩件道具是不是同一件。
 *
 * 三組 preset 大部分格子穿的是同一件（只換幾件掉寶裝），不去重的話物品欄會多出
 * 五十件一模一樣的東西。用名稱＋總數值＋潛能當指紋：數值全同就當同一件 ——
 * 就算真的是兩件不同的實體，對比較來說也沒有差別。
 */
export function itemSignature(item: EquipmentItem): string {
  return JSON.stringify([
    item.item_name,
    item.starforce,
    item.item_total_option,
    item.potential_option_1,
    item.potential_option_2,
    item.potential_option_3,
    item.additional_potential_option_1,
    item.additional_potential_option_2,
    item.additional_potential_option_3,
  ])
}

export interface SyncedEquipment {
  presetNo: number
  equipment: readonly EquipmentItem[]
  presets: Record<number, readonly EquipmentItem[]>
}

export interface MergeResult {
  items: AppItem[]
  /** 身上那一組：格子 → 道具 id */
  worn: SlotMap
  /** 遊戲的三組 preset 各自對應到哪些道具（去重後可能指向 worn 的那件） */
  presetMaps: Record<number, SlotMap>
}

export function mergeSync(existing: readonly AppItem[], synced: SyncedEquipment): MergeResult {
  const kept = existing.filter((item) => item.kind === 'made')
  const items: AppItem[] = []
  const bySignature = new Map<string, string>()
  const worn: SlotMap = {}

  for (const raw of synced.equipment) {
    const api = slimItem(raw)
    const id = `worn:${api.item_equipment_slot}`
    items.push({ id, kind: 'worn', locked: true, preset: synced.presetNo, api })
    bySignature.set(itemSignature(api), id)
    worn[api.item_equipment_slot] = id
  }

  const presetMaps: Record<number, SlotMap> = {}
  for (const no of [1, 2, 3]) {
    const map: SlotMap = {}
    for (const raw of synced.presets[no] ?? []) {
      const api = slimItem(raw)
      const signature = itemSignature(api)
      let id = bySignature.get(signature)
      if (!id) {
        id = `p${no}:${api.item_equipment_slot}`
        items.push({ id, kind: 'preset', locked: false, preset: no, api })
        bySignature.set(signature, id)
      }
      map[api.item_equipment_slot] = id
    }
    presetMaps[no] = map
  }

  return { items: [...items, ...kept], worn, presetMaps }
}

/**
 * 「載入遊戲 P3」要放進 SET 的內容。
 *
 * 遊戲的裝備 preset 只管 25 格 —— 圖騰 ×3 與寶石是三組共用的，不在 preset 裡
 * （實測三組 preset 都沒有這四格）。只拿 preset 的內容會把這四格清空，戰鬥力平白少一截。
 * 所以 preset 沒管到的格子沿用身上的。
 *
 * 「preset 管哪些格子」不寫死，用**現在啟用的那組**來判斷：身上有、而那組 preset 裡沒有的，
 * 就是共用格。遊戲之後要是把別的格子也改成共用，這裡不用改。
 */
export function presetLoadout(worn: SlotMap, activePreset: SlotMap, target: SlotMap): SlotMap {
  const shared = Object.fromEntries(
    Object.entries(worn).filter(([slot]) => !(slot in activePreset)),
  )
  return { ...shared, ...target }
}

/** SET 裡指到已經不存在的道具就拿掉（重新同步後，上一批 preset 道具可能不見了） */
export function pruneSlotMap(map: SlotMap, items: readonly AppItem[]): SlotMap {
  const alive = new Set(items.map((item) => item.id))
  return Object.fromEntries(Object.entries(map).filter(([, id]) => alive.has(id)))
}

/**
 * 把道具放進某一格。
 *
 * 那件道具如果已經戴在這一組的別格（同一顆戒指從戒指2 拿到戒指1），就是**兩格對調** ——
 * 一顆戒指只有一顆，不能同時出現在兩格。實際換裝與「換上去會差多少」的預估都走這裡，
 * 不然預估會把同一顆戒指算兩次（實際發生過：身上另一格的戒指顯示 +13%）。
 */
/**
 * 把一件道具放進某一格。原本穿在別格的同一件會搬過來（兩格互換）。
 *
 * 給了 items 的話還會套用**套服規則**：套服佔上衣＋褲子兩格，所以穿上套服就自動脫掉褲子、
 * 穿上褲子就自動脫掉套服 —— 跟遊戲一樣，不會兩件同時掛在身上。
 * （萌獸與寵物也走這支，它們沒有套服，給不給 items 都一樣。）
 */
export function assignSlot(
  map: SlotMap,
  slot: string,
  itemId: string,
  items?: readonly AppItem[],
): SlotMap {
  const next = { ...map }
  const from = Object.keys(next).find((key) => next[key] === itemId && key !== slot)
  const displaced = next[slot]
  next[slot] = itemId
  if (from) {
    if (displaced) next[from] = displaced
    else delete next[from]
  }
  if (!items) return next

  const partOf = (id: string | undefined) =>
    id ? items.find((item) => item.id === id)?.api.item_equipment_part : undefined
  if (slot === OVERALL_SLOT && partOf(itemId) === OVERALL_PART) {
    delete next[OVERALL_BLOCKED_SLOT]
  } else if (slot === OVERALL_BLOCKED_SLOT && partOf(next[OVERALL_SLOT]) === OVERALL_PART) {
    delete next[OVERALL_SLOT]
  }
  return next
}

let copyCounter = 0

/**
 * 複製一份：不鎖、歸玩家所有。鎖定的道具要改，就是先走這一步。
 * from：從別隻角色那邊拿來的，記下是誰的 —— 物品欄裡才認得出來。
 */
export function duplicateItem(item: AppItem, now = Date.now(), from?: string): AppItem {
  copyCounter += 1
  return {
    id: `made:${now.toString(36)}${copyCounter.toString(36)}`,
    kind: 'made',
    locked: false,
    api: JSON.parse(JSON.stringify(item.api)) as EquipmentItem,
    ...(item.recipe
      ? { recipe: JSON.parse(JSON.stringify(item.recipe)) as AppItem['recipe'] }
      : {}),
    ...(from ? { from } : {}),
  }
}

/** 把格子對照表攤成裝備清單；道具放進哪一格，就把它的欄位名稱改成那一格 */
export function equipmentOf(map: SlotMap, items: readonly AppItem[]): EquipmentItem[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const result: EquipmentItem[] = []
  for (const [slot, id] of Object.entries(map)) {
    const item = byId.get(id)
    // 同一顆戒指可以放進戒指1 或戒指3；武器校正是認「武器」那一格的，所以欄位要跟著格子走
    if (item) result.push({ ...item.api, item_equipment_slot: slot })
  }
  return result
}
