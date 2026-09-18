// 寵物與寵物裝備：跟裝備、萌獸一樣是道具，三格寵物＋三格寵物裝備，每組 SET 各自一份。
//
// 寵物影響戰鬥力的有兩樣：寵物裝備上的攻擊力／魔力（吃 ％ 的固定值），
// 以及「帶幾隻」的套組攻擊力（0／8／18／36）。所以寵物本身沒有數值也要佔一格 ——
// 少帶一隻，套組那一段就掉一階。
//
// 同步來的不另外存，每次從快照的 sources.pets 推出來（鎖住）。
// 玩家從別隻角色複製來的、或自己改過的才存。

import type { PetInfo, PetOption, PetPotential } from '@/building/services/nexonApi'
import type { SlotMap } from './inventory'

export interface PetItem {
  id: string
  locked: boolean
  /** pet＝寵物本體，gear＝寵物裝備 */
  kind: 'pet' | 'gear'
  name: string
  icon: string
  /** 只有寵物裝備有 */
  options: PetOption[]
  /** 只有寵物本體有：牠自己的潛能（遊戲列在提示框「現金道具」那一行） */
  potentials?: PetPotential[]
  /** 從哪一隻角色複製來的 */
  from?: string
}

export const PET_SLOTS = ['pet0', 'pet1', 'pet2'] as const
export const PET_GEAR_SLOTS = ['petGear0', 'petGear1', 'petGear2'] as const

export const PET_SLOT_LABEL: Record<string, string> = {
  pet0: '寵物 1',
  pet1: '寵物 2',
  pet2: '寵物 3',
  petGear0: '寵物裝備 1',
  petGear1: '寵物裝備 2',
  petGear2: '寵物裝備 3',
}

export const isPetSlot = (slot: string): boolean => slot in PET_SLOT_LABEL
/** 這一格放的是寵物本體還是寵物裝備 */
export const petSlotKind = (slot: string): PetItem['kind'] =>
  slot.startsWith('petGear') ? 'gear' : 'pet'

export interface SyncedPets {
  items: PetItem[]
  worn: SlotMap
}

/** 從 API 的寵物資料推出道具與身上那一組 */
export function syncedPets(pets: readonly PetInfo[] | undefined): SyncedPets {
  const items: PetItem[] = []
  const worn: SlotMap = {}
  ;(pets ?? []).slice(0, PET_SLOTS.length).forEach((pet, index) => {
    const petId = `pet:${index}`
    items.push({
      id: petId,
      locked: true,
      kind: 'pet',
      name: pet.name,
      icon: pet.icon ?? '',
      options: [],
      potentials: pet.potentials ?? [],
    })
    worn[PET_SLOTS[index]] = petId
    if (pet.itemName) {
      const gearId = `petgear:${index}`
      items.push({
        id: gearId,
        locked: true,
        kind: 'gear',
        name: pet.itemName,
        icon: pet.itemIcon ?? '',
        options: pet.options ?? [],
      })
      worn[PET_GEAR_SLOTS[index]] = gearId
    }
  })
  return { items, worn }
}

/**
 * 一組格子 → 戰鬥力模型吃的 PetInfo[]。
 *
 * 寵物裝備要有寵物才穿得上：那一格沒有寵物的話，同一格的寵物裝備不算
 * （遊戲裡也是這樣 —— 收起寵物，牠身上的裝備就沒效果了）。
 */
export function petLoadout(map: SlotMap, items: readonly PetItem[]): PetInfo[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const out: PetInfo[] = []
  PET_SLOTS.forEach((slot, index) => {
    const pet = byId.get(map[slot] ?? '')
    if (!pet || pet.kind !== 'pet') return
    const gear = byId.get(map[PET_GEAR_SLOTS[index]] ?? '')
    const worn = gear?.kind === 'gear' ? gear : undefined
    out.push({
      name: pet.name,
      icon: pet.icon,
      itemName: worn?.name ?? '',
      itemIcon: worn?.icon ?? '',
      options: worn?.options ?? [],
      potentials: pet.potentials ?? [],
    })
  })
  return out
}

/** 穿著寵物裝備、卻沒有寵物的格子 —— 那件裝備不會生效，要讓玩家知道 */
export function orphanGearSlots(map: SlotMap): string[] {
  return PET_GEAR_SLOTS.filter((slot, index) => map[slot] && !map[PET_SLOTS[index]])
}

let copyCounter = 0

/** 複製一份：自己的、不鎖。from 有給就是從別隻角色拿來的 */
export function duplicatePet(item: PetItem, from?: string, now = Date.now()): PetItem {
  copyCounter += 1
  return {
    id: `petx:${now.toString(36)}${copyCounter.toString(36)}`,
    locked: false,
    kind: item.kind,
    name: item.name,
    icon: item.icon,
    options: item.options.map((option) => ({ ...option })),
    ...(item.potentials ? { potentials: item.potentials.map((entry) => ({ ...entry })) } : {}),
    ...(from ? { from } : {}),
  }
}

export function petOptionText(item: PetItem): string {
  const gear = item.options.map((option) => `${option.type} +${option.value}`)
  const own = (item.potentials ?? []).map((entry) => `套組效果：${entry.type}`)
  return [...gear, ...own].join('、')
}
