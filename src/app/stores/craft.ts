// 製作台正在做的那一件，以及頁面切換。
//
// 製作台沒有入口畫面 —— 東西一律是從物品欄「送」過來的：右鍵「修改這件」，
// 或在基底分頁挑一件「用這個做一件」。所以這支 store 的工作就是接住送來的東西。
//
// 頁面切換也放這裡：物品欄要能把人帶到製作台，兩邊在元件樹上沒有父子關係。

import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { getJobStatLabelsByName } from '@/data/jobs'
import { jobCategoryFromMainStat } from '@/building/core/starforce'
import type { AppItem } from '../core/inventory'
import {
  buildItem,
  defaultSlot,
  recipeFromBase,
  recipeFromItem,
  type ItemBase,
  type Recipe,
} from '../core/recipe'
import { useGameStore } from './game'

export type PageId = 'sync' | 'gear' | 'craft' | 'plan' | 'debug'

const PAGE_KEY = 'mb2.page'

export interface CraftDraft {
  recipe: Recipe
  /** 正在改的那件（不鎖的）；null＝存的時候會是一件新的 */
  editingId: string | null
  /** 成品預設放哪一格，也是右邊「跟身上那件比」的對象 */
  slot: string
  /** 這件是從哪來的，給標題列顯示 */
  origin: string
  price: AppItem['price']
}

export const useCraftStore = defineStore('app.craft', () => {
  const game = useGameStore()

  const saved = localStorage.getItem(PAGE_KEY) as PageId | null
  // 還沒同步過的人，開起來一定是同步頁 —— 其他頁沒資料可看。
  // 製作台的草稿不存檔，重開就沒了，所以也不會一開就停在製作台
  const page = ref<PageId>(game.active && (saved === 'gear' || saved === 'plan') ? saved : 'sync')
  watch(page, (id) => localStorage.setItem(PAGE_KEY, id))

  const draft = ref<CraftDraft | null>(null)

  /** 星力要知道這件裝備算哪個職業的主屬 */
  const jobCategory = computed(() =>
    jobCategoryFromMainStat(getJobStatLabelsByName(game.active?.sources.job ?? '').main),
  )

  /** 送一件現有的道具過來。鎖定的（身上那件）不能改，所以存的時候會另存一件新的 */
  function openItem(item: AppItem): void {
    draft.value = {
      recipe: item.recipe
        ? (JSON.parse(JSON.stringify(item.recipe)) as Recipe)
        : recipeFromItem(item.api),
      editingId: item.locked ? null : item.id,
      slot: item.api.item_equipment_slot || defaultSlot(item.api.item_equipment_part),
      origin: item.locked ? '複製自身上那件' : '從物品欄送過來的',
      price: item.price,
    }
    page.value = 'craft'
  }

  /** 從基底庫挑一件，從零開始做 */
  function openBase(base: ItemBase, slot = defaultSlot(base.part)): void {
    draft.value = {
      recipe: recipeFromBase(base),
      editingId: null,
      slot,
      origin: '從基底庫挑的，各層全空',
      price: undefined,
    }
    page.value = 'craft'
  }

  /** 現在這份配方做出來的成品 */
  const built = computed(() =>
    draft.value ? buildItem(draft.value.recipe, jobCategory.value, draft.value.slot) : null,
  )

  /** 存進物品欄。回傳道具 id */
  function save(): string | null {
    const current = draft.value
    const api = built.value
    if (!current || !api) return null
    const id = game.upsertMade(current.editingId, api, current.recipe, current.price)
    // 存過一次之後就是在改那一件，再按存不會又多一件
    if (id) current.editingId = id
    return id
  }

  function close(): void {
    draft.value = null
    page.value = 'gear'
  }

  return { page, draft, built, jobCategory, openItem, openBase, save, close }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useCraftStore, import.meta.hot))
}
