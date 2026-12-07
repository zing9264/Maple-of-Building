// 比對表的四欄：身上／SET1／SET2／SET3，各算一次戰鬥力。
//
// 做成 composable 而不是各頁自己算：同步頁的對帳、主畫面的比對表、物品欄格子上的差值
// 必須是同一份計算。各算一次遲早會分岔。
//
// 每一欄有自己的裝備**與萌獸**：身上那一欄兩者都是同步來的事實，SET1~3 各自可以換 ——
// 所以換萌獸跟換裝備一樣，會在比對表上顯示差多少，而不是悄悄改掉基準。
// 靈魂武器是角色層級的，四欄共用。

import { computed } from 'vue'
import type { EquipmentItem } from '@/building/services/nexonApi'
import { jobStatsOf, toManualInput } from '../core/calibration'
import { familiarSummary } from '../core/familiars'
import { petLoadout, type PetItem } from '../core/pets'
import { assignSlot, equipmentOf, type AppItem, type SlotMap } from '../core/inventory'
import { computeLoadout, type FamiliarSummary, type LoadoutResult } from '../core/model'
import { applyOverall } from '../core/slots'
import type { SoulItem } from '../core/soul'
import { SET_IDS, useGameStore, type CharacterRecord, type SetId } from '../stores/game'

export type ColumnId = 'worn' | SetId

export function useColumns() {
  const game = useGameStore()

  const record = computed(() => game.active)
  const manual = computed(() =>
    record.value
      ? toManualInput(record.value.calibration, new Date(), jobStatsOf(record.value.sources.job))
      : {},
  )

  const familiarOf = (map: SlotMap): FamiliarSummary => familiarSummary(map, game.familiarItems)

  /** 身上那一組萌獸（同步來的） */
  const familiar = computed<FamiliarSummary>(() => familiarOf(game.familiarWorn))

  /** 裝著的那件靈魂；角色層級，四欄共用 */
  const soul = computed(
    () => record.value?.souls.find((entry) => entry.id === record.value?.soulId) ?? null,
  )

  function compute(
    equipment: readonly EquipmentItem[],
    withFamiliar: FamiliarSummary,
    withSoul: SoulItem | null = soul.value,
    /** 這一欄的寵物；不給＝身上那一組（同步來的） */
    petMap?: SlotMap,
    /** 這一欄的稱號；不給＝身上那個 */
    title?: CharacterRecord['sources']['title'],
  ): LoadoutResult | null {
    if (!record.value) return null
    // 套服佔上衣＋褲子兩格 —— 在唯一的入口把褲子那格拿掉，所有欄位、所有試算都吃得到
    equipment = applyOverall(equipment)
    let sources = petMap
      ? { ...record.value.sources, pets: petLoadout(petMap, game.petItems) }
      : record.value.sources
    if (title !== undefined) sources = { ...sources, title }
    return computeLoadout(sources, equipment, manual.value, withFamiliar, withSoul)
  }

  const worn = computed(() => compute(game.equipmentFor('worn'), familiar.value))

  const sets = computed(
    () =>
      Object.fromEntries(
        SET_IDS.map((id) => [
          id,
          compute(
            game.equipmentFor(id),
            familiarOf(game.familiarMapFor(id)),
            soul.value,
            game.petMapFor(id),
            game.titleFor(id),
          ),
        ]),
      ) as Record<SetId, LoadoutResult | null>,
  )

  const column = (id: ColumnId): LoadoutResult | null =>
    id === 'worn' ? worn.value : sets.value[id]

  /**
   * 任意一組「格子 → 道具」的戰鬥力，萌獸與寵物用身上那一組。
   * 規劃頁拿來一步一步疊：換上一件之後，其他候選的差值要重算（套裝件數會變）。
   */
  function powerOfMap(map: SlotMap): number | null {
    const current = record.value
    if (!current) return null
    return compute(equipmentOf(map, current.items), familiar.value)?.power ?? null
  }

  /**
   * 一組「格子 → 道具」再蓋上幾件**還不在物品欄裡**的道具之後的戰鬥力。
   * 推薦規劃器拿來試算升級階段 —— 那些階段還沒做出來，沒有 id 可以指。
   */
  function powerOfOverlay(
    map: SlotMap,
    overlay: Readonly<Record<string, EquipmentItem>>,
  ): number | null {
    const current = record.value
    if (!current) return null
    const slots = new Set(Object.keys(overlay))
    const base = equipmentOf(map, current.items).filter(
      (entry) => !slots.has(entry.item_equipment_slot),
    )
    const extra = Object.entries(overlay).map(([slot, api]) => ({
      ...api,
      item_equipment_slot: slot,
    }))
    return compute([...base, ...extra], familiar.value)?.power ?? null
  }

  /** 把某件道具放進某一格之後，那一組 SET 的戰鬥力 */
  function powerIfEquipped(setId: SetId, slot: string, item: AppItem): number | null {
    const current = record.value
    if (!current) return null
    const map = assignSlot(current.sets[setId], slot, item.id, current.items)
    return (
      compute(
        equipmentOf(map, current.items),
        familiarOf(game.familiarMapFor(setId)),
        soul.value,
        game.petMapFor(setId),
        game.titleFor(setId),
      )?.power ?? null
    )
  }

  /** 這一組改戴某隻角色的稱號（''＝不戴）之後的戰鬥力 */
  function powerIfTitle(setId: SetId, owner: string): number | null {
    const title = owner === '' ? null : (game.characters[owner]?.sources.title ?? null)
    return (
      compute(
        game.equipmentFor(setId),
        familiarOf(game.familiarMapFor(setId)),
        soul.value,
        game.petMapFor(setId),
        title,
      )?.power ?? null
    )
  }

  /**
   * 把一件**還不在物品欄裡**的道具放進某一格之後，那一組 SET 的戰鬥力。
   * 別隻角色的裝備試穿用 —— 那件道具不是這隻角色的，沒有 id 可以指。
   */
  function powerIfApi(setId: SetId, slot: string, api: EquipmentItem): number | null {
    const rest = game.equipmentFor(setId).filter((entry) => entry.item_equipment_slot !== slot)
    return (
      compute(
        [...rest, { ...api, item_equipment_slot: slot }],
        familiarOf(game.familiarMapFor(setId)),
        soul.value,
        game.petMapFor(setId),
      )?.power ?? null
    )
  }

  /** 把某隻萌獸放進某一格之後，那一組 SET 的戰鬥力 */
  function powerIfFamiliar(setId: SetId, slot: string, familiarId: string): number | null {
    const map = assignSlot(game.familiarMapFor(setId), slot, familiarId)
    return (
      compute(game.equipmentFor(setId), familiarOf(map), soul.value, game.petMapFor(setId))
        ?.power ?? null
    )
  }

  /**
   * 這一組 SET 的寵物格換成另一份配置之後的戰鬥力。
   * items 可以帶「還不在自己清單裡」的（別隻角色的寵物試放）。
   */
  function powerIfPets(setId: SetId, map: SlotMap, extra: readonly PetItem[] = []): number | null {
    if (!record.value) return null
    const sources = {
      ...record.value.sources,
      pets: petLoadout(map, [...game.petItems, ...extra]),
    }
    return (
      computeLoadout(
        sources,
        game.equipmentFor(setId),
        manual.value,
        familiarOf(game.familiarMapFor(setId)),
        soul.value,
      )?.power ?? null
    )
  }

  /**
   * 身上那一套，把某一格換成指定的道具之後的結果。
   * 製作台右邊「跟身上那件比」用的 —— 那件道具還沒存進物品欄，所以不能走 id。
   */
  function wornWithItem(slot: string, api: EquipmentItem): LoadoutResult | null {
    const rest = game.equipmentFor('worn').filter((entry) => entry.item_equipment_slot !== slot)
    return compute([...rest, { ...api, item_equipment_slot: slot }], familiar.value)
  }

  /** 身上那一套，換成另一件靈魂之後的戰鬥力。靈魂製作台用 */
  function powerWithSoul(candidate: SoulItem | null): number | null {
    return compute(game.equipmentFor('worn'), familiar.value, candidate)?.power ?? null
  }

  return {
    record,
    worn,
    sets,
    column,
    familiar,
    soul,
    powerIfEquipped,
    powerOfMap,
    powerOfOverlay,
    powerIfTitle,
    powerIfApi,
    powerIfFamiliar,
    powerIfPets,
    wornWithItem,
    powerWithSoul,
  }
}
