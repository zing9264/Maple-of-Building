<script setup lang="ts">
// 主畫面：左邊看數字，右邊換裝備。
//
// 回答「我換了這件到底變強多少」。玩家在這頁待最久，所以所有動作都在原地完成：
// 點格子 → 物品欄跟著切到那個部位 → 拖上去（或雙擊、右鍵）→ 左邊的數字當場變。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { titleBaseline } from '@/building/core/baselineExtra'
import CompareTable from '../components/CompareTable.vue'
import ItemTile from '../components/ItemTile.vue'
import SoulBench from '../components/SoulBench.vue'
import FamiliarInventory from '../components/FamiliarInventory.vue'
import PetInventory from '../components/PetInventory.vue'
import {
  PET_SLOT_LABEL,
  isPetSlot,
  orphanGearSlots,
  petOptionText,
  petSlotKind,
} from '../core/pets'
import { draggingPet } from '../composables/usePetDrag'
import { FAM_SLOT_LABEL, familiarLineTexts, isFamSlot } from '../core/familiars'
import { draggingFamiliar } from '../composables/useFamiliarDrag'
import { resonanceAttack } from '../core/soul'
import type { AppItem } from '../core/inventory'
import { RANK_LABEL, formatPercent, formatPower, rankOf, totalSummary } from '../core/itemView'
import {
  GRID_ROWS,
  OVERALL_BLOCKED_SLOT,
  OVERALL_PART,
  OVERALL_SLOT,
  fitsSlot,
  slotLabel,
  type GridCell,
} from '../core/slots'
import { SET_IDS, useGameStore, type SetId } from '../stores/game'
import { useColumns } from '../composables/useColumns'
import { localPoint, localRect, localViewport } from '../composables/useUiScale'
import { BASES, basesFor } from '../core/bases'
import {
  buildItem,
  recipeFromBase,
  recipeFromItem,
  toAstra,
  toFortune,
  type ItemBase,
} from '../core/recipe'
import CubeDialog from '../components/CubeDialog.vue'
import SpecEfficiency from '../components/SpecEfficiency.vue'
import HyperOptimizer from '../components/HyperOptimizer.vue'
import { SECONDARY_PARTS } from '@/building/data/equipSlots'
import { useCraftStore } from '../stores/craft'

const game = useGameStore()
const columns = useColumns()
const craft = useCraftStore()

const SET_LABEL: Record<SetId, string> = { set1: 'SET 1', set2: 'SET 2', set3: 'SET 3' }
const VIEW_KEY = 'mb2.viewingSet'

const saved = localStorage.getItem(VIEW_KEY) as SetId | null
const viewing = ref<SetId>(saved && SET_IDS.includes(saved) ? saved : 'set1')
watch(viewing, (id) => localStorage.setItem(VIEW_KEY, id))

const record = computed(() => game.active)
const slots = computed(() => columns.worn.value?.slots ?? null)
const selectedSlot = ref('')

const itemsById = computed(() => new Map((record.value?.items ?? []).map((i) => [i.id, i])))
const currentMap = computed(() => record.value?.sets[viewing.value] ?? {})
/**
 * 穿了套服，褲子那一格就被佔走了 —— 格子要說出來，不要看起來只是空的。
 * 舊的 SET 裡可能兩件都還掛著（換裝規則是後來才加的），所以這裡也擋一次：
 * **畫面要跟戰鬥力算的是同一套**，不能格子上畫著褲子、數字卻沒算它。
 */
const blockedBy = (slot: string): string => {
  if (slot !== OVERALL_BLOCKED_SLOT) return ''
  const top = itemsById.value.get(currentMap.value[OVERALL_SLOT] ?? '')
  return top?.api.item_equipment_part === OVERALL_PART ? top.api.item_name : ''
}

const itemAt = (slot: string): AppItem | null =>
  blockedBy(slot) ? null : (itemsById.value.get(currentMap.value[slot] ?? '') ?? null)

// VIP 羈絆格沒開就不顯示（留空位，排版不跳）
const cells = computed(() =>
  GRID_ROWS.flat().map((cell) =>
    cell.kind === 'familiar' && cell.slot === 'bondVip' && !game.familiarVipOpen
      ? { kind: 'blank' as const, slot: '', label: '' }
      : cell,
  ),
)

// ── 萌獸格 ──
const famMap = computed(() => game.familiarMapFor(viewing.value))
const famById = computed(() => new Map(game.familiarItems.map((item) => [item.id, item])))
const familiarAt = (slot: string) => famById.value.get(famMap.value[slot] ?? '') ?? null
/** 格子上那一行小字：第一條會進面板的詞條 */
const familiarBrief = (slot: string): string => {
  const item = familiarAt(slot)
  if (!item) return '空'
  return familiarLineTexts(item).find((line) => line.useful)?.text ?? '（無加成）'
}
/** 這一格的萌獸跟身上那一格不一樣 —— 讓人一眼看出哪裡換過 */
const familiarChanged = (slot: string): boolean =>
  (famMap.value[slot] ?? '') !== (game.familiarWorn[slot] ?? '')

function onFamiliarDrop(slot: string): void {
  if (draggingFamiliar.value) {
    game.equipFamiliar(viewing.value, slot, draggingFamiliar.value.id)
    selectedSlot.value = slot
  }
  draggingFamiliar.value = null
}

// ── 裝備欄的第二頁：時裝，以及格子上沒有位置的部位 ──
// 這些不隨 SET 切換（時裝是角色層級的；拼圖這類新部位我們還沒有格子），
// 但都算進戰鬥力 —— 看不到就沒辦法對帳，所以至少要列得出來。
const gridView = ref<'gear' | 'cash'>('gear')
const cashItems = computed(() => record.value?.sources.cashItems ?? null)
const cashWithStats = computed(() =>
  (cashItems.value ?? []).filter((item) => item.cash_item_option?.length),
)
const gridSlots = computed(
  () => new Set(cells.value.filter((cell) => cell.kind === 'equip').map((cell) => cell.slot)),
)
const offGrid = computed(() =>
  game.equipmentFor(viewing.value).filter((item) => !gridSlots.value.has(item.item_equipment_slot)),
)

// ── 這一套生效中的套裝 ──
// 只列生效的階層，再加「下一階」—— 漆黑十階全列出來太長，而玩家想知道的就是
// 現在有什麼、再多一件會多什麼
const activeSets = computed(() =>
  (columns.column(viewing.value)?.breakdown.sets ?? []).map((set) => {
    const next = set.tiers.find((tier) => !tier.active)
    return { ...set, tiers: set.tiers.filter((tier) => tier.active || tier === next) }
  }),
)
/**
 * API 回報的件數講的是「身上那一套」。這一組 SET 換過裝之後件數本來就會不一樣，
 * 那不是問題 —— 所以只有內容跟身上一模一樣時才拿 API 來對。
 */
const sameAsWorn = computed(() => {
  const worn = record.value?.worn ?? {}
  const map = currentMap.value
  const slots = new Set([...Object.keys(worn), ...Object.keys(map)])
  return [...slots].every((slot) => worn[slot] === map[slot])
})
const suspectSetItems = computed(() =>
  sameAsWorn.value ? (columns.column(viewing.value)?.breakdown.suspectItems ?? []) : [],
)

// ── 物品欄 ──

type InvTab = 'all' | 'worn' | 'mine' | 'others' | 'base'
const invTab = ref<InvTab>('all')

const candidates = computed(() => {
  const slot = selectedSlot.value
  if (!slot || !record.value) return []
  return record.value.items.filter((item) => fitsSlot(item.api, slot))
})

/** 換上去之後這一組 SET 的戰鬥力會差多少（比例） */
const deltas = computed(() => {
  const base = columns.sets.value[viewing.value]?.power
  const slot = selectedSlot.value
  const out = new Map<string, number>()
  if (!base || !slot) return out
  for (const item of candidates.value) {
    const next = columns.powerIfEquipped(viewing.value, slot, item)
    if (next !== null) out.set(item.id, next / base - 1)
  }
  return out
})

const inventory = computed(() => {
  const list = candidates.value.filter((item) => {
    if (invTab.value === 'worn') return item.kind === 'worn'
    if (invTab.value === 'mine') return item.kind !== 'worn'
    return true
  })
  return [...list].sort((a, b) => (deltas.value.get(b.id) ?? 0) - (deltas.value.get(a.id) ?? 0))
})

// ── 其他角色分頁：別隻同步過的角色身上的裝備，可以拿來試穿 ──
// 看得到、比得出差多少，但不能直接引用（那是別人的存檔）：要穿就複製一份進自己的物品欄。

const foreign = computed(() => {
  const slot = selectedSlot.value
  const base = columns.sets.value[viewing.value]?.power
  if (!slot || isFamSlot(slot) || isPetSlot(slot)) return []
  return game.otherCharacterItems
    .filter((entry) => fitsSlot(entry.item.api, slot))
    .map((entry) => {
      const next = base ? columns.powerIfApi(viewing.value, slot, entry.item.api) : null
      return {
        ...entry,
        key: `${entry.owner}|${entry.item.id}`,
        delta: next && base ? next / base - 1 : 0,
      }
    })
    .sort((a, b) => b.delta - a.delta)
})

const foreignDelta = (ratio: number): string =>
  Math.abs(ratio) < 0.00005 ? '' : formatPercent(ratio, 1)

/** 複製進自己的物品欄；wear＝順便穿上 */
function adopt(owner: string, item: AppItem, wear: boolean): void {
  const copy = game.adoptItem(owner, item.id)
  if (copy && wear && selectedSlot.value) game.equip(viewing.value, selectedSlot.value, copy.id)
  if (copy && !wear) invTab.value = 'mine'
}

// ── 基底分頁：六百件不能整片攤開，部位已經選了，再用職業跟等級切 ──

const baseSearch = ref('')
const baseAllLevels = ref(false)

/** 現在那一格穿的是幾等的；基底預設只列這個等級以上的 */
const wornLevel = computed(() => {
  const worn = itemsById.value.get(record.value?.worn[selectedSlot.value] ?? '')
  const base = worn?.api.item_base_option as { base_equipment_level?: number } | undefined
  return Number(base?.base_equipment_level) || 0
})

const bases = computed<ItemBase[]>(() => {
  const slot = selectedSlot.value
  if (!slot) return []
  const worn = itemsById.value.get(record.value?.worn[slot] ?? '')
  const isWeaponSlot = slot === '武器' || slot === '輔助武器'
  return basesFor({
    slot,
    job: craft.jobCategory,
    minLevel: baseAllLevels.value ? 0 : wornLevel.value,
    samePart: isWeaponSlot ? worn?.api.item_equipment_part : undefined,
    search: baseSearch.value,
  })
})

const counts = computed(() => ({
  all: candidates.value.length,
  worn: candidates.value.filter((i) => i.kind === 'worn').length,
  mine: candidates.value.filter((i) => i.kind !== 'worn').length,
  others: foreign.value.length,
  base: bases.value.length,
}))

function deltaText(item: AppItem): string {
  const ratio = deltas.value.get(item.id)
  if (ratio === undefined || Math.abs(ratio) < 0.00005) return ''
  return formatPercent(ratio, 1)
}

function equip(item: AppItem, slot = selectedSlot.value): void {
  if (slot && fitsSlot(item.api, slot)) game.equip(viewing.value, slot, item.id)
}

// ── 拖拉 ──

const dragging = ref<AppItem | null>(null)

function onDragStart(item: AppItem, event: DragEvent): void {
  dragging.value = item
  hover.value = null
  event.dataTransfer?.setData('text/plain', item.id)
}

const canDrop = (cell: GridCell): boolean =>
  cell.kind === 'equip' &&
  !cell.readonly &&
  !!dragging.value &&
  fitsSlot(dragging.value.api, cell.slot)

function onDrop(cell: GridCell): void {
  if (dragging.value && canDrop(cell)) {
    game.equip(viewing.value, cell.slot, dragging.value.id)
    selectedSlot.value = cell.slot
  }
  dragging.value = null
}

// ── 右鍵選單、下拉、市價 ──

type Menu =
  | { kind: 'item'; x: number; y: number; item: AppItem }
  | { kind: 'cell'; x: number; y: number; slot: string; item: AppItem }
  | { kind: 'set'; x: number; y: number; setId: SetId }
  | { kind: 'price'; x: number; y: number; item: AppItem }
  | { kind: 'foreign'; x: number; y: number; owner: string; item: AppItem }

const menu = ref<Menu | null>(null)
const priceAmount = ref('')
const priceUnit = ref<'meso' | 'cash'>('meso')

function openItemMenu(item: AppItem, event: MouseEvent): void {
  hover.value = null
  menu.value = { kind: 'item', ...localPoint(event), item }
}

function openCellMenu(cell: GridCell, event: MouseEvent): void {
  const item = itemAt(cell.slot)
  if (cell.kind !== 'equip' || cell.readonly || !item) return
  hover.value = null
  menu.value = { kind: 'cell', ...localPoint(event), slot: cell.slot, item }
}

function openSetMenu(setId: SetId, event: MouseEvent): void {
  const rect = localRect(event.currentTarget as HTMLElement)
  menu.value = { kind: 'set', x: rect.right - 190, y: rect.bottom + 4, setId }
}

function openPrice(item: AppItem): void {
  if (!menu.value) return
  priceAmount.value = item.price ? String(item.price.amount) : ''
  priceUnit.value = item.price?.unit ?? 'meso'
  menu.value = { kind: 'price', x: menu.value.x, y: menu.value.y, item }
}

function savePrice(): void {
  if (menu.value?.kind !== 'price') return
  const amount = Number(priceAmount.value)
  game.setPrice(menu.value.item.id, amount > 0 ? { amount, unit: priceUnit.value } : undefined)
  menu.value = null
}

// ── 右鍵選單的轉換：都是「產生一件新道具」，之後照常比較 ──

/** 正在用方塊的那件 */
const cubeItem = ref<AppItem | null>(null)

const isEventItem = (item: AppItem): boolean => game.isEventName(item.api.item_name)

/** 創世武器 → 同一種武器的命運基底；不是創世的、或基底庫沒有那種命運武器＝null */
function fortuneBaseFor(item: AppItem): ItemBase | null {
  if (!item.api.item_name.startsWith('創世')) return null
  return (
    BASES.find(
      (base) => base.part === item.api.item_equipment_part && base.name.startsWith('命運'),
    ) ?? null
  )
}

function saveConverted(item: AppItem, recipe: ReturnType<typeof recipeFromItem>): void {
  const api = buildItem(recipe, craft.jobCategory, item.api.item_equipment_slot)
  game.upsertMade(null, api, recipe, undefined)
}

function makeFortune(item: AppItem): void {
  const base = fortuneBaseFor(item)
  if (!base) return
  const source = item.recipe ?? recipeFromItem(item.api)
  saveConverted(item, toFortune(source, recipeFromBase(base)))
}

const canAstra = (item: AppItem): boolean =>
  SECONDARY_PARTS.has(item.api.item_equipment_part) && !item.api.item_name.startsWith('阿斯特拉')

function makeAstra(item: AppItem): void {
  saveConverted(item, toAstra(item.recipe ?? recipeFromItem(item.api)))
}

const closeMenu = (): void => {
  menu.value = null
}

function run(action: () => void): void {
  action()
  closeMenu()
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') closeMenu()
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

/** 遊戲的三組 preset 裡，不是身上那一組的另外兩組 */
const otherPresets = computed(() =>
  ([1, 2, 3] as const).filter((no) => no !== record.value?.presetNo),
)

// ── 懸停卡 ──

const hover = ref<{ item: AppItem; x: number; y: number; slot: string } | null>(null)

function onHover(item: AppItem | null, event: MouseEvent, slot = ''): void {
  if (!item || menu.value || dragging.value) return
  const rect = localRect(event.currentTarget as HTMLElement)
  const width = 270
  const x = rect.right + 8 + width > localViewport().width ? rect.left - width - 8 : rect.right + 8
  const target = slot || (fitsSlot(item.api, selectedSlot.value) ? selectedSlot.value : '')
  hover.value = {
    item,
    x,
    y: Math.max(8, Math.min(rect.top, localViewport().height - 330)),
    slot: target,
  }
}

const hoverDelta = computed(() => {
  const state = hover.value
  const base = columns.sets.value[viewing.value]?.power
  if (!state?.slot || !base) return null
  if (currentMap.value[state.slot] === state.item.id) return null
  const next = columns.powerIfEquipped(viewing.value, state.slot, state.item)
  // 對調兩顆戒指這類動作戰鬥力不變，整行不顯示 —— 「+0」不是資訊
  if (next === null || Math.round(next) === Math.round(base)) return null
  return { absolute: next - base, ratio: next / base - 1 }
})

const hoverLines = computed(() => {
  const api = hover.value?.item.api
  if (!api) return null
  const pick = (values: Array<string | null>) => values.filter((v): v is string => Boolean(v))
  return {
    summary: totalSummary(api),
    rank: rankOf(api.potential_option_grade),
    main: pick([api.potential_option_1, api.potential_option_2, api.potential_option_3]),
    bonusRank: rankOf(api.additional_potential_option_grade),
    bonus: pick([
      api.additional_potential_option_1,
      api.additional_potential_option_2,
      api.additional_potential_option_3,
    ]),
  }
})

const kindLabel = (item: AppItem): string =>
  item.from
    ? `我的（從 ${item.from} 複製來的）`
    : item.kind === 'worn'
      ? `身上的（遊戲 P${item.preset}，唯讀）`
      : item.kind === 'preset'
        ? `來自遊戲 P${item.preset}`
        : '我的'

// ── 寵物格：三格寵物＋三格寵物裝備，每組 SET 各自一份 ──
const petMap = computed(() => game.petMapFor(viewing.value))
const petById = computed(() => new Map(game.petItems.map((item) => [item.id, item])))
const petAt = (slot: string) => petById.value.get(petMap.value[slot] ?? '') ?? null
const petChanged = (slot: string): boolean =>
  (petMap.value[slot] ?? '') !== (game.petWorn[slot] ?? '')
/** 穿著寵物裝備、那一格卻沒有寵物 —— 不會生效 */
const orphanGear = computed(() => new Set(orphanGearSlots(petMap.value)))
const petSlotOf = (cell: GridCell): string =>
  cell.kind === 'pet' ? `pet${cell.slot}` : `petGear${cell.slot}`

const canDropPet = (slot: string): boolean =>
  !!draggingPet.value && draggingPet.value.kind === petSlotKind(slot)

function onPetDrop(slot: string): void {
  if (draggingPet.value && canDropPet(slot)) {
    game.equipPet(viewing.value, slot, draggingPet.value.id)
    selectedSlot.value = slot
  }
  draggingPet.value = null
}

// ── 稱號／萌獸／寵物的懸停卡 ──
// 這幾格不是一般裝備（沒有四層數值與潛能），但一樣有數值，滑鼠指上去要看得到。

interface InfoCard {
  name: string
  sub: string
  lines: string[]
  /** 我們實際算進基準的部分 —— 讓人確認「這個有沒有被算到」 */
  counted?: string
  x: number
  y: number
}

const info = ref<InfoCard | null>(null)

const STAT_NAMES: Record<string, string> = {
  str: 'STR',
  dex: 'DEX',
  int: 'INT',
  luk: 'LUK',
  attackPower: '攻擊力',
  magicPower: '魔法攻擊力',
  damage: '傷害%',
  bossDamage: 'BOSS 傷害%',
  critDamage: '爆擊傷害%',
}

// ── 稱號格：跟萌獸、寵物同一套，點格子下面列候選 ──
const TITLE_SLOT = 'title'
const viewingTitle = computed(() => game.titleFor(viewing.value))
const titleChanged = computed(
  () => (viewingTitle.value?.title_name ?? '') !== (record.value?.sources.title?.title_name ?? ''),
)
const titleRows = computed(() => {
  const setId = viewing.value
  const base = columns.sets.value[setId]?.power ?? 0
  const rows = game.titleChoices.map(({ owner, title }) => {
    const next = columns.powerIfTitle(setId, owner)
    return {
      owner,
      title,
      here: viewingTitle.value?.title_name === title.title_name,
      mine: owner === record.value?.name,
      delta: next !== null && base ? next / base - 1 : 0,
      lines: String(title.title_description ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /[+＋]\s*\d/.test(line)),
    }
  })
  return rows.sort((a, b) => b.delta - a.delta)
})

function titleCard(): Omit<InfoCard, 'x' | 'y'> | null {
  const title = viewingTitle.value
  if (!title) return { name: '稱號', sub: '沒穿', lines: [] }
  // 只有帶「+數字」的行才是效果，其餘是說明文字
  const lines = String(title.title_description ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /[+＋]\s*\d/.test(line))
  const source = titleBaseline(title)
  const counted = Object.entries({ ...source.flat, ...source.percent })
    .filter(([key]) => key in STAT_NAMES)
    .map(([key, value]) => `${STAT_NAMES[key]} +${value}`)
  return {
    name: title.title_name,
    sub: title.date_option_expire
      ? `稱號 · 效果到期 ${title.date_option_expire.slice(0, 10)}`
      : '稱號',
    lines,
    counted: counted.length ? counted.join('　') : '沒有進戰鬥力的數值',
  }
}

function familiarCard(slot: string): Omit<InfoCard, 'x' | 'y'> {
  const item = familiarAt(slot)
  if (!item) {
    return {
      name: FAM_SLOT_LABEL[slot],
      sub: '這一格是空的。點一下，從下面的物品欄挑一隻放進來',
      lines: [],
    }
  }
  const lines = familiarLineTexts(item)
  return {
    name: item.name,
    sub: `${FAM_SLOT_LABEL[slot]} · ${item.locked ? '同步來的' : '自己做的'}${familiarChanged(slot) ? ' · 跟身上不同' : ''}`,
    lines: lines.map((line) => line.text),
    counted:
      lines
        .filter((line) => line.useful)
        .map((line) => line.text)
        .join('、') || '（沒有會進面板的詞條 —— 固定值是萌獸自己的，不是角色的）',
  }
}

function petCard(slot: string): Omit<InfoCard, 'x' | 'y'> {
  const item = petAt(slot)
  const gear = petSlotKind(slot) === 'gear'
  if (!item) {
    return {
      name: PET_SLOT_LABEL[slot],
      sub: '這一格是空的。點一下，從下面的物品欄挑（也可以拿別隻角色的）',
      lines: [],
    }
  }
  const origin = item.from ? `從 ${item.from} 複製來的` : item.locked ? '同步來的' : '自己的'
  return {
    name: item.name,
    sub: `${PET_SLOT_LABEL[slot]} · ${origin}${petChanged(slot) ? ' · 跟身上不同' : ''}`,
    lines: gear ? item.options.map((option) => `${option.type} +${option.value}`) : [],
    counted: gear
      ? orphanGear.value.has(slot)
        ? '不算 —— 這一格沒有寵物，寵物裝備穿不上'
        : petOptionText(item) || '（沒有數值）'
      : '帶幾隻決定套組攻擊力（1／2／3 隻＝8／18／36）',
  }
}

// ── 萌獸與靈魂：角色層級的道具，各有自己的製作台 ──
const bench = ref<'soul' | null>(null)
const soul = computed(() => columns.soul.value)

function soulCard(): Omit<InfoCard, 'x' | 'y'> {
  const current = soul.value
  if (!current) {
    return {
      name: '靈魂武器',
      sub: '沒有啟用。點一下可以自己做一件來比',
      lines: [],
    }
  }
  return {
    name: current.name,
    sub: `靈魂武器 · 階 ${current.grade} · Lv.${current.level}${current.locked ? ' · 同步來的' : ' · 自己做的'}`,
    lines: [
      current.option ? `烙印：${current.option}` : '沒有烙印',
      `共鳴：攻擊力／魔力 +${resonanceAttack(current.level)}（遊戲列在「技能」那行，不在這裡算）`,
      '點一下開製作台：換別件、試別的烙印',
    ],
    counted: current.option || '（沒有烙印，沒有東西可算）',
  }
}

function onInfo(card: Omit<InfoCard, 'x' | 'y'> | null, event: MouseEvent): void {
  if (!card || menu.value || dragging.value) return
  const rect = localRect(event.currentTarget as HTMLElement)
  const width = 270
  const x = rect.right + 8 + width > localViewport().width ? rect.left - width - 8 : rect.right + 8
  info.value = { ...card, x, y: Math.max(8, Math.min(rect.top, localViewport().height - 260)) }
}
</script>

<template>
  <div v-if="!record" class="card">
    <p class="empty">還沒同步過角色。先到「同步」頁撈一次資料。</p>
  </div>

  <div v-else class="gear" @click="closeMenu">
    <div class="gear-left">
      <CompareTable :viewing="viewing" @view="viewing = $event" />

      <!-- 規格效率表：挑詞用的換算 -->
      <SpecEfficiency :set-id="viewing" />

      <!-- 極限屬性最佳化：同樣的點數換最好的配法 -->
      <HyperOptimizer :set-id="viewing" />

      <!-- 生效中的套裝 -->
      <section class="card sets">
        <div class="row">
          <h3 class="card-title gear-title">{{ SET_LABEL[viewing] }} 生效中的套裝</h3>
          <span class="hint gear-inline">件數是從這一套的道具數出來的，換裝會跟著變</span>
        </div>
        <p v-if="!activeSets.length" class="hint">這一套沒有湊到任何套裝。</p>
        <div v-for="set in activeSets" :key="set.name" class="sets-item">
          <div class="sets-name">
            <b>{{ set.name }}</b>
            <span class="tag tag--accent">{{ set.count }} 件</span>
            <span
              v-if="set.countFrom === 'api'"
              class="tag"
              title="對照表沒收錄這組，件數只能照 API 回報的"
            >
              件數照 API
            </span>
            <span
              v-else-if="sameAsWorn && set.apiCount !== null && set.apiCount !== set.count"
              class="tag sets-mismatch"
              title="API 回報的件數本來就常錯（幸運道具、創世武器它不會算）。但如果對帳對不上，先從這裡查"
            >
              API 說 {{ set.apiCount }} 件
            </span>
          </div>
          <div
            v-for="tier in set.tiers"
            :key="tier.count"
            class="sets-tier"
            :class="{ off: !tier.active }"
          >
            <span class="num">{{ tier.count }}</span>
            <span>{{ tier.active ? '' : '（下一階）' }}{{ tier.text }}</span>
          </div>
        </div>
        <p v-if="suspectSetItems.length" class="warn">
          上面有套裝我們數到的件數比 API 少。少的那幾件可能在這些沒收錄的道具裡：{{
            suspectSetItems.join('、')
          }}
        </p>
      </section>
    </div>

    <div class="gear-right">
      <!-- 裝備欄 -->
      <section class="card">
        <div class="row">
          <h3 class="card-title gear-title">裝備欄</h3>
          <button
            type="button"
            class="chip"
            :class="{ on: gridView === 'gear' }"
            @click="gridView = 'gear'"
          >
            裝備
          </button>
          <button
            type="button"
            class="chip"
            :class="{ on: gridView === 'cash' }"
            @click="gridView = 'cash'"
          >
            時裝・其他 {{ cashWithStats.length + offGrid.length || '' }}
          </button>
          <span class="grow"></span>
          <!-- 分割按鈕：點名字切換，點 ▾ 開選單 -->
          <span v-for="id in SET_IDS" :key="id" class="split" :class="{ on: id === viewing }">
            <button type="button" class="split-main" @click="viewing = id">
              {{ SET_LABEL[id] }}<small v-if="id === 'set1'">＝身上</small>
            </button>
            <button
              type="button"
              class="split-caret"
              :aria-label="`${SET_LABEL[id]} 要放什麼`"
              @click.stop="openSetMenu(id, $event)"
            >
              <svg
                width="9"
                height="9"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="3"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
          </span>
        </div>

        <!-- 時裝・其他：三套 SET 共用 -->
        <div v-if="gridView === 'cash'" class="shared">
          <p class="hint"><b>這一頁的東西三套 SET 共用</b>，切 SET 1／2／3 都照樣算進去。</p>
          <div class="shared-head">時裝</div>
          <p v-if="cashItems === null" class="warn">
            這份同步紀錄是舊的，沒有時裝資料 —— 到「同步」頁重新同步一次。
          </p>
          <p v-else-if="!cashItems.length" class="hint">沒有穿時裝。</p>
          <div v-else class="shared-list">
            <div
              v-for="item in cashItems"
              :key="item.cash_item_equipment_slot"
              class="shared-row"
              :class="{ dim: !item.cash_item_option?.length }"
            >
              <img :src="item.cash_item_icon" alt="" />
              <span class="shared-name">
                {{ item.cash_item_name }}<small>{{ item.cash_item_equipment_slot }}</small>
              </span>
              <span class="shared-stats">
                {{
                  item.cash_item_option?.length
                    ? item.cash_item_option
                        .map((option) => `${option.option_type} +${option.option_value}`)
                        .join('、')
                    : '只有外觀'
                }}
              </span>
            </div>
          </div>

          <template v-if="offGrid.length">
            <div class="shared-head">格子上沒有位置的部位</div>
            <div class="shared-list">
              <div v-for="item in offGrid" :key="item.item_equipment_slot" class="shared-row">
                <img :src="item.item_icon" alt="" />
                <span class="shared-name">
                  {{ item.item_name }}<small>{{ item.item_equipment_slot }}</small>
                </span>
                <span class="shared-stats">{{ totalSummary(item).join('、') || '—' }}</span>
              </div>
            </div>
          </template>
        </div>

        <div v-else class="grid">
          <template v-for="(cell, index) in cells" :key="index">
            <div v-if="cell.kind === 'avatar'" class="grid-avatar">
              <img v-if="record.image" :src="record.image" alt="" />
            </div>
            <div v-else-if="cell.kind === 'blank'"></div>

            <ItemTile
              v-else-if="cell.kind === 'equip'"
              :item="itemAt(cell.slot)"
              :label="cell.label"
              :blocked-by="blockedBy(cell.slot)"
              :slots="slots"
              :selected="selectedSlot === cell.slot"
              :readonly="cell.readonly"
              :class="{ 'grid-drop': canDrop(cell) }"
              @click.stop="cell.readonly || (selectedSlot = cell.slot)"
              @contextmenu.prevent.stop="openCellMenu(cell, $event)"
              @mouseenter="onHover(itemAt(cell.slot), $event, cell.slot)"
              @mouseleave="hover = null"
              @dragover="canDrop(cell) && $event.preventDefault()"
              @drop.prevent="onDrop(cell)"
            />

            <div
              v-else-if="cell.kind === 'title'"
              class="grid-special grid-special--open"
              :class="{ on: selectedSlot === TITLE_SLOT, changed: titleChanged }"
              @mouseenter="onInfo(titleCard(), $event)"
              @mouseleave="info = null"
              @click.stop="((info = null), (selectedSlot = TITLE_SLOT))"
            >
              <span>稱號</span>
              <small>{{ viewingTitle?.title_name ?? '沒戴' }}</small>
            </div>
            <div
              v-else-if="cell.kind === 'familiar'"
              class="grid-special grid-special--fam grid-special--open"
              :class="{
                on: selectedSlot === cell.slot,
                changed: familiarChanged(cell.slot),
                empty: !familiarAt(cell.slot),
                'grid-drop': !!draggingFamiliar,
              }"
              @mouseenter="onInfo(familiarCard(cell.slot), $event)"
              @mouseleave="info = null"
              @click.stop="((info = null), (selectedSlot = cell.slot))"
              @contextmenu.prevent.stop="game.unequipFamiliar(viewing, cell.slot)"
              @dragover="draggingFamiliar && $event.preventDefault()"
              @drop.prevent="onFamiliarDrop(cell.slot)"
            >
              <span>{{ familiarAt(cell.slot)?.name ?? cell.label }}</span>
              <small>{{ familiarAt(cell.slot) ? familiarBrief(cell.slot) : cell.label }}</small>
            </div>
            <div
              v-else-if="cell.kind === 'soul'"
              class="grid-special grid-special--soul grid-special--open"
              @mouseenter="onInfo(soulCard(), $event)"
              @mouseleave="info = null"
              @click.stop="((info = null), (bench = 'soul'))"
            >
              <span>靈魂</span>
              <small v-if="soul">階{{ soul.grade }} Lv{{ soul.level }}</small>
              <small v-else>沒啟用</small>
            </div>
            <div
              v-else-if="cell.kind === 'pet' || cell.kind === 'petItem'"
              class="grid-special grid-special--pet grid-special--open"
              :class="{
                on: selectedSlot === petSlotOf(cell),
                changed: petChanged(petSlotOf(cell)),
                empty: !petAt(petSlotOf(cell)),
                orphan: orphanGear.has(petSlotOf(cell)),
                'grid-drop': canDropPet(petSlotOf(cell)),
              }"
              @mouseenter="onInfo(petCard(petSlotOf(cell)), $event)"
              @mouseleave="info = null"
              @click.stop="((info = null), (selectedSlot = petSlotOf(cell)))"
              @contextmenu.prevent.stop="game.unequipPet(viewing, petSlotOf(cell))"
              @dragover="canDropPet(petSlotOf(cell)) && $event.preventDefault()"
              @drop.prevent="onPetDrop(petSlotOf(cell))"
            >
              <img v-if="petAt(petSlotOf(cell))?.icon" :src="petAt(petSlotOf(cell))!.icon" alt="" />
              <span v-else>{{ petAt(petSlotOf(cell))?.name ?? cell.label }}</span>
            </div>
          </template>
        </div>

        <p class="hint gear-legend">
          右上磁條：上排潛能、下排附加，<b>實心＝對戰鬥力有用的詞、空心＝雜項</b>
          <span class="legend-dot rank-legendary"></span>傳說
          <span class="legend-dot rank-unique"></span>罕見
          <span class="legend-dot rank-epic"></span>稀有
          <span class="legend-dot rank-rare"></span>特殊
        </p>
        <p class="hint">
          <b>SET1 每次同步會重設成身上那套；SET2／3 是你的。</b>
          沒換過的格子指的就是身上那件，重新同步會跟著更新。萌獸、寵物、稱號每組 SET
          各記各的；靈魂武器是角色層級的，不隨 SET 切換。
        </p>
      </section>

      <!-- 物品欄 -->
      <section class="card">
        <div class="row">
          <h3 class="card-title gear-title">物品欄</h3>
          <span v-if="selectedSlot" class="tag tag--accent">{{
            selectedSlot === TITLE_SLOT
              ? '稱號'
              : isFamSlot(selectedSlot)
                ? FAM_SLOT_LABEL[selectedSlot]
                : isPetSlot(selectedSlot)
                  ? PET_SLOT_LABEL[selectedSlot]
                  : slotLabel(selectedSlot)
          }}</span>
          <span class="hint gear-inline">跟著上面選的格子走</span>
          <span class="grow"></span>
          <button
            v-for="tab in isFamSlot(selectedSlot) ||
            isPetSlot(selectedSlot) ||
            selectedSlot === TITLE_SLOT
              ? []
              : ([
                  { id: 'all', label: '全部' },
                  { id: 'worn', label: '身上' },
                  { id: 'mine', label: '我的' },
                  { id: 'others', label: '其他角色' },
                  { id: 'base', label: '基底' },
                ] as const)"
            :key="tab.id"
            type="button"
            class="chip"
            :class="{ on: invTab === tab.id }"
            @click.stop="invTab = tab.id"
          >
            {{ tab.label }} {{ counts[tab.id] }}
          </button>
        </div>

        <p v-if="!selectedSlot" class="empty">先點上面一個格子，這裡會列出能放進去的道具。</p>

        <!-- 稱號格：列每隻同步過的角色身上的稱號 -->
        <div v-else-if="selectedSlot === TITLE_SLOT" class="titles">
          <div
            v-for="row in titleRows"
            :key="row.title.title_name"
            class="title-row"
            :class="{ here: row.here }"
          >
            <div>
              <b>{{ row.title.title_name }}</b>
              <span v-if="row.mine" class="tag">身上</span>
              <span v-else class="tag">{{ row.owner }} 的</span>
              <span v-if="row.here" class="tag tag--accent">在這一組</span>
              <div class="hint">{{ row.lines.join('　') || '（沒有數值）' }}</div>
            </div>
            <b class="num" :class="{ bad: row.delta < 0 }">{{
              Math.abs(row.delta) < 0.00005 ? '' : formatPercent(row.delta, 2)
            }}</b>
            <button
              v-if="!row.here"
              type="button"
              class="btn btn--sm"
              @click="game.setTitle(viewing, row.mine ? undefined : row.owner)"
            >
              戴這個
            </button>
          </div>
          <div class="row">
            <span class="grow"></span>
            <button type="button" class="btn btn--sm" @click="game.setTitle(viewing, '')">
              這一組不戴稱號
            </button>
          </div>
          <p class="hint">
            稱號是道具、可以換，但沒有打造要素。候選是每隻同步過的角色身上的那個；差值是跟這一組 SET
            現在比。 有期限的稱號過期就不算。
          </p>
        </div>

        <!-- 萌獸格：列萌獸，不是裝備 -->
        <FamiliarInventory
          v-else-if="isFamSlot(selectedSlot)"
          :set-id="viewing"
          :fam-slot="selectedSlot"
        />

        <!-- 寵物格：列寵物／寵物裝備，含別隻角色的 -->
        <PetInventory
          v-else-if="isPetSlot(selectedSlot)"
          :set-id="viewing"
          :pet-slot="selectedSlot"
        />

        <!-- 基底：模板，沒有數值，不能直接穿 —— 只有一個動作：用這個做一件 -->
        <template v-else-if="invTab === 'base'">
          <div class="row base-filter">
            <input
              v-model="baseSearch"
              class="input grow"
              placeholder="搜名字…（搜尋時不管職業與等級）"
            />
            <button
              type="button"
              class="chip"
              :class="{ on: !baseAllLevels }"
              @click.stop="baseAllLevels = false"
            >
              Lv{{ wornLevel }} 以上
            </button>
            <button
              type="button"
              class="chip"
              :class="{ on: baseAllLevels }"
              @click.stop="baseAllLevels = true"
            >
              全部等級
            </button>
          </div>
          <p v-if="!bases.length" class="empty">沒有符合的基底。試試「全部等級」或搜名字。</p>
          <div v-else class="bases">
            <button
              v-for="base in bases"
              :key="base.name"
              type="button"
              class="base"
              :title="`用「${base.name}」做一件`"
              @click.stop="craft.openBase(base, selectedSlot)"
            >
              <img v-if="base.icon" :src="base.icon" alt="" />
              <span class="base-name">{{ base.name }}</span>
              <small>Lv{{ base.level }}</small>
            </button>
          </div>
          <p class="hint">
            基底是模板：只有名字跟等級，沒有數值，所以不能直接穿。點一件就是<b>用它做一件新的</b> ——
            各層全空，送到製作台從零開始。已經依你的職業跟這一格現在穿的等級篩過了。
          </p>
        </template>

        <!-- 其他角色：看得到、比得出來，要用就複製一份 -->
        <template v-else-if="invTab === 'others'">
          <p v-if="!foreign.length" class="empty">其他同步過的角色身上，沒有能放進這一格的道具。</p>
          <div v-else class="inv">
            <div v-for="entry in foreign" :key="entry.key" class="foreign">
              <ItemTile
                :item="entry.item"
                :slots="slots"
                :delta="foreignDelta(entry.delta)"
                @dblclick="adopt(entry.owner, entry.item, true)"
                @contextmenu.prevent.stop="
                  menu = {
                    kind: 'foreign',
                    ...localPoint($event),
                    owner: entry.owner,
                    item: entry.item,
                  }
                "
                @mouseenter="onHover(entry.item, $event)"
                @mouseleave="hover = null"
              />
              <small :title="entry.owner">{{ entry.owner }}</small>
            </div>
          </div>
          <p class="hint">
            這些是<b>別隻角色身上的裝備</b>（含他們自己做的）。雙擊＝複製一份到你的物品欄並穿進
            {{ SET_LABEL[viewing] }}；按右鍵可以只複製不穿。複製過來的是你的，怎麼改都不會動到原主。
          </p>
        </template>

        <p v-else-if="!inventory.length" class="empty">這個部位沒有別的道具。</p>
        <div v-else class="inv">
          <ItemTile
            v-for="item in inventory"
            :key="item.id"
            :item="item"
            :slots="slots"
            :equipped="currentMap[selectedSlot] === item.id"
            :delta="deltaText(item)"
            origin
            draggable
            @dblclick="equip(item)"
            @contextmenu.prevent.stop="openItemMenu(item, $event)"
            @mouseenter="onHover(item, $event)"
            @mouseleave="hover = null"
            @dragstart="onDragStart(item, $event)"
            @dragend="dragging = null"
          />
        </div>
        <p
          v-if="
            selectedSlot &&
            invTab !== 'base' &&
            invTab !== 'others' &&
            !isFamSlot(selectedSlot) &&
            selectedSlot !== TITLE_SLOT &&
            !isPetSlot(selectedSlot)
          "
          class="hint"
        >
          拖到格子上、雙擊、或按右鍵。右下角是換上去之後
          {{ SET_LABEL[viewing] }} 的戰鬥力變化，已經照這個排好了。 綠框＝現在穿的那件。
        </p>
      </section>
    </div>

    <!-- 萌獸與靈魂的製作台 -->
    <SoulBench v-if="bench === 'soul'" @close="bench = null" />
    <CubeDialog v-if="cubeItem" :item="cubeItem" :set-id="viewing" @close="cubeItem = null" />

    <!-- 稱號／萌獸／寵物的懸停卡 -->
    <div v-if="info" class="pop tip" :style="{ left: `${info.x}px`, top: `${info.y}px` }">
      <div class="tip-name">{{ info.name }}</div>
      <div class="hint tip-sub">{{ info.sub }}</div>
      <template v-if="info.lines.length">
        <div class="tip-sep"></div>
        <div v-for="(line, i) in info.lines" :key="i" class="tip-info-line">{{ line }}</div>
      </template>
      <template v-if="info.counted">
        <div class="tip-sep"></div>
        <div class="row tip-delta">
          <span class="muted">算進基準</span>
          <span class="grow"></span>
          <span class="num">{{ info.counted }}</span>
        </div>
      </template>
    </div>

    <!-- 懸停卡 -->
    <div
      v-if="hover && hoverLines"
      class="pop tip"
      :style="{ left: `${hover.x}px`, top: `${hover.y}px` }"
    >
      <div class="tip-name">{{ hover.item.api.item_name }}</div>
      <div class="hint tip-sub">
        {{ kindLabel(hover.item) }} · {{ hover.item.api.item_equipment_part }}
        <template v-if="Number(hover.item.api.starforce)">
          · {{ hover.item.api.starforce }} 星</template
        >
      </div>
      <div class="tip-sep"></div>
      <div class="tip-summary">{{ hoverLines.summary.join('　') || '（沒有數值）' }}</div>
      <template v-if="hoverLines.main.length">
        <div class="tip-rank" :class="hoverLines.rank ? `rank-text-${hoverLines.rank}` : ''">
          潛能{{ hoverLines.rank ? `（${RANK_LABEL[hoverLines.rank]}）` : '' }}
        </div>
        <div v-for="(line, i) in hoverLines.main" :key="`m${i}`" class="tip-line">{{ line }}</div>
      </template>
      <template v-if="hoverLines.bonus.length">
        <div
          class="tip-rank"
          :class="hoverLines.bonusRank ? `rank-text-${hoverLines.bonusRank}` : ''"
        >
          附加潛能{{ hoverLines.bonusRank ? `（${RANK_LABEL[hoverLines.bonusRank]}）` : '' }}
        </div>
        <div v-for="(line, i) in hoverLines.bonus" :key="`b${i}`" class="tip-line">{{ line }}</div>
      </template>
      <template v-if="hoverDelta">
        <div class="tip-sep"></div>
        <div class="row tip-delta">
          <span class="muted">換到{{ slotLabel(hover.slot) }}</span>
          <span class="grow"></span>
          <b class="num" :class="hoverDelta.absolute >= 0 ? 'good' : 'bad'">
            {{ hoverDelta.absolute >= 0 ? '+' : '' }}{{ formatPower(hoverDelta.absolute) }}　{{
              formatPercent(hoverDelta.ratio)
            }}
          </b>
        </div>
      </template>
      <div v-if="hover.item.price" class="row tip-delta">
        <span class="muted">市價</span><span class="grow"></span>
        <span class="num"
          >{{ hover.item.price.amount
          }}{{ hover.item.price.unit === 'meso' ? ' 億楓幣' : ' 元' }}</span
        >
      </div>
    </div>

    <!-- 物品欄道具的右鍵選單 -->
    <div
      v-if="menu?.kind === 'item'"
      class="pop menu"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
      @click.stop
    >
      <button
        type="button"
        class="menu-item"
        :disabled="!selectedSlot || !fitsSlot(menu.item.api, selectedSlot)"
        @click="run(() => menu?.kind === 'item' && equip(menu.item))"
      >
        裝備上去
      </button>
      <button
        type="button"
        class="menu-item"
        @click="run(() => menu?.kind === 'item' && game.duplicate(menu.item.id))"
      >
        複製一份
      </button>
      <button
        type="button"
        class="menu-item"
        @click="run(() => menu?.kind === 'item' && craft.openItem(menu.item))"
      >
        {{ menu.item.locked ? '複製一份來改' : '修改這件' }}
      </button>
      <div class="menu-sep"></div>
      <button
        type="button"
        class="menu-item"
        :disabled="isEventItem(menu.item)"
        @click="run(() => menu?.kind === 'item' && (cubeItem = menu.item))"
      >
        使用方塊…
      </button>
      <button
        type="button"
        class="menu-item"
        :disabled="!fortuneBaseFor(menu.item)"
        @click="run(() => menu?.kind === 'item' && makeFortune(menu.item))"
      >
        建立命運武器
      </button>
      <button
        type="button"
        class="menu-item"
        :disabled="!canAstra(menu.item)"
        @click="run(() => menu?.kind === 'item' && makeAstra(menu.item))"
      >
        打造成阿斯特拉
      </button>
      <button
        type="button"
        class="menu-item"
        @click="run(() => menu?.kind === 'item' && game.toggleEventLock(menu.item.id))"
      >
        {{ isEventItem(menu.item) ? '取消「不可改造」' : '標記為不可改造（活動裝）' }}
      </button>
      <div class="menu-sep"></div>
      <button
        type="button"
        class="menu-item"
        :disabled="menu.item.locked"
        @click="openPrice(menu.item)"
      >
        填市場價…
      </button>
      <button
        type="button"
        class="menu-item menu-item--danger"
        :disabled="menu.item.locked"
        @click="run(() => menu?.kind === 'item' && game.removeItem(menu.item.id))"
      >
        刪除
      </button>
      <div class="menu-note">
        <template v-if="menu.item.locked"
          >身上的那件是比對的基準，不能改也不能刪；「複製一份來改」會另存成你自己的一件。</template
        >
        <template v-else-if="isEventItem(menu.item)"
          >活動裝：數值固定，製作台每一層都鎖住；可以換上換下、跟別的比。</template
        >
        <template v-else>劃掉的是這件用不了的（命運只能從創世武器轉、阿斯特拉只對副手）。</template>
      </div>
    </div>

    <!-- 別隻角色道具的右鍵選單 -->
    <div
      v-if="menu?.kind === 'foreign'"
      class="pop menu"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
      @click.stop
    >
      <button
        type="button"
        class="menu-item"
        @click="run(() => menu?.kind === 'foreign' && adopt(menu.owner, menu.item, true))"
      >
        複製一份並穿上
      </button>
      <button
        type="button"
        class="menu-item"
        @click="run(() => menu?.kind === 'foreign' && adopt(menu.owner, menu.item, false))"
      >
        只複製到我的物品欄
      </button>
    </div>

    <!-- 格子上的右鍵選單 -->
    <div
      v-if="menu?.kind === 'cell'"
      class="pop menu"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
      @click.stop
    >
      <button
        type="button"
        class="menu-item"
        @click="run(() => menu?.kind === 'cell' && game.unequip(viewing, menu.slot))"
      >
        卸下
      </button>
      <button
        type="button"
        class="menu-item"
        @click="run(() => menu?.kind === 'cell' && game.duplicate(menu.item.id))"
      >
        複製一份到物品欄
      </button>
    </div>

    <!-- SET 的下拉 -->
    <div
      v-if="menu?.kind === 'set'"
      class="pop menu"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
      @click.stop
    >
      <div class="menu-note">{{ SET_LABEL[menu.setId] }} 要放什麼</div>
      <button
        type="button"
        class="menu-item"
        @click="run(() => menu?.kind === 'set' && game.loadSet(menu.setId, 'worn'))"
      >
        載入身上的（遊戲 P{{ record.presetNo }}）
      </button>
      <button
        v-for="no in otherPresets"
        :key="no"
        type="button"
        class="menu-item"
        :disabled="!Object.keys(record.presetMaps[no] ?? {}).length"
        @click="run(() => menu?.kind === 'set' && game.loadSet(menu.setId, no))"
      >
        載入遊戲 P{{ no }}
      </button>
      <div class="menu-sep"></div>
      <button
        type="button"
        class="menu-item menu-item--danger"
        @click="run(() => menu?.kind === 'set' && game.clearSet(menu.setId))"
      >
        清空
      </button>
      <div v-if="menu.setId === 'set1'" class="menu-note">SET 1 每次同步都會重設成身上那套。</div>
    </div>

    <!-- 市價：一個欄位＋單位切換。同一件東西不會有兩個價，變的是你在哪看到它 -->
    <div
      v-if="menu?.kind === 'price'"
      class="pop menu price"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
      @click.stop
    >
      <div class="menu-note">市場看到的價格</div>
      <div class="row price-row">
        <button
          type="button"
          class="chip"
          :class="{ on: priceUnit === 'meso' }"
          @click="priceUnit = 'meso'"
        >
          楓幣
        </button>
        <button
          type="button"
          class="chip"
          :class="{ on: priceUnit === 'cash' }"
          @click="priceUnit = 'cash'"
        >
          現金
        </button>
      </div>
      <div class="row price-row">
        <input
          v-model="priceAmount"
          class="input grow"
          inputmode="decimal"
          placeholder="留空＝清掉"
          @keyup.enter="savePrice"
        />
        <span class="muted">{{ priceUnit === 'meso' ? '億楓幣' : '元' }}</span>
      </div>
      <div class="row price-row">
        <span class="grow"></span>
        <button type="button" class="btn btn--sm" @click="closeMenu">取消</button>
        <button type="button" class="btn btn--sm btn--primary" @click="savePrice">確定</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.gear {
  display: grid;
  grid-template-columns: minmax(420px, 0.9fr) minmax(520px, 1fr);
  gap: var(--space-5);
  align-items: start;
}

@media (max-width: 1320px) {
  .gear {
    grid-template-columns: minmax(0, 1fr);
  }
}

.gear-right {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  min-width: 0;
}

.gear-title {
  margin: 0;
}

.gear-inline {
  margin: 0;
}

.split {
  display: inline-flex;
  align-items: stretch;
  margin-left: 3px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  overflow: hidden;
  font-size: var(--fs-sm);
  font-weight: 600;
}

.split button {
  border: 0;
  background: none;
  cursor: pointer;
}

.split-main {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 3px 11px;
}

.split-main small {
  font-size: 9px;
  opacity: 0.75;
}

.split-caret {
  display: flex;
  align-items: center;
  padding: 0 7px;
  border-left: 1px solid var(--border-color) !important;
}

.split-caret:hover {
  background: rgba(220, 232, 255, 0.1);
}

.split.on {
  border-color: var(--accent-color);
  background: var(--accent-color);
  color: var(--accent-ink);
  font-weight: 700;
}

.split.on .split-caret {
  border-left-color: rgba(27, 37, 66, 0.35) !important;
}

.grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 60px));
  gap: 5px;
  justify-content: center;
  margin-top: 10px;
}

.grid-avatar {
  grid-column: 3 / span 3;
  grid-row: 1 / span 4;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background: linear-gradient(180deg, rgba(255, 240, 248, 0.16), rgba(127, 183, 236, 0.08));
  overflow: hidden;
}

.grid-avatar img {
  width: 150px;
  height: 150px;
  margin-bottom: 18px;
  image-rendering: pixelated;
}

.grid-drop {
  border-color: var(--accent-color) !important;
  border-style: dashed !important;
  background: rgba(127, 183, 236, 0.22) !important;
}

.grid-special {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  aspect-ratio: 1;
  min-width: 0;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-soft);
  background: rgba(66, 72, 109, 0.34);
  font-size: 10px;
  color: var(--muted-color);
  text-align: center;
  overflow: hidden;
}

.grid-special small {
  font-size: 9px;
  color: #c8d4e8;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0 2px;
}

.grid-special img {
  width: 62%;
  height: 62%;
  object-fit: contain;
  image-rendering: pixelated;
}

.grid-special--open {
  cursor: pointer;
}

.grid-special--open:hover {
  filter: brightness(1.25);
}

.grid-special--soul {
  border-color: rgba(226, 140, 190, 0.6);
  background: rgba(226, 140, 190, 0.16);
  color: #e6a3c8;
}

.fam-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(10, 12, 24, 0.6);
}

.fam-bench {
  width: min(1100px, 100%);
  max-height: 100%;
  overflow: auto;
}

.grid-special--pet.on {
  border-color: var(--accent-color);
  box-shadow: 0 0 0 1px var(--accent-color);
}

.grid-special--pet.empty {
  border-style: dashed;
  opacity: 0.7;
}

.grid-special--pet.orphan {
  opacity: 0.45;
  border-color: var(--warn-color);
}

.grid-special--pet.changed {
  position: relative;
}

.grid-special--pet.changed::after {
  content: '';
  position: absolute;
  top: 3px;
  right: 3px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--good-color);
}

.grid-special--fam.on {
  border-color: var(--accent-color);
  box-shadow: 0 0 0 1px var(--accent-color);
}

.grid-special--fam.empty {
  border-style: dashed;
  opacity: 0.7;
}

/* 跟身上那一格不同：右上角一個點 */
.grid-special--fam.changed {
  position: relative;
}

.grid-special--fam.changed::after {
  content: '';
  position: absolute;
  top: 3px;
  right: 3px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--good-color);
}

.grid-special--fam {
  border-color: rgba(157, 124, 216, 0.6);
  background: rgba(157, 124, 216, 0.18);
  color: #b79ae0;
}

.foreign {
  display: grid;
  gap: 1px;
  min-width: 0;
}

.foreign > small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
  font-size: 9px;
  color: var(--muted-color);
}

.shared-head {
  margin: 8px 0 4px;
  color: var(--accent-color);
  font-size: var(--fs-sm);
}

.shared-list {
  display: grid;
  gap: 2px;
}

.shared-row {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) minmax(0, 1.4fr);
  align-items: center;
  gap: 8px;
  padding: 2px 4px;
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  font-size: var(--fs-sm);
}

.shared-row.dim {
  opacity: 0.55;
}

.shared-row > img {
  width: 24px;
  height: 24px;
  object-fit: contain;
}

.shared-name > small {
  margin-left: 6px;
  color: var(--muted-color);
}

.shared-stats {
  color: var(--good-color);
}

.shared-row.dim .shared-stats {
  color: var(--muted-color);
}

.gear-left {
  display: grid;
  gap: var(--space-5);
  min-width: 0;
}

.sets {
  font-size: var(--fs-sm);
}

.sets-item {
  margin-top: 6px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  background: var(--input-bg);
}

.sets-name {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 2px;
}

.sets-mismatch {
  color: var(--warn-color);
}

.sets-tier {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  gap: 6px;
  line-height: 1.55;
}

.sets-tier.off {
  opacity: 0.4;
}

.gear-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 4px 6px;
  margin-top: 10px;
}

.legend-dot {
  width: 10px;
  height: 4px;
  border-radius: 2px;
  margin-left: 6px;
}

.rank-legendary {
  background: var(--rank-legendary);
}
.rank-unique {
  background: var(--rank-unique);
}
.rank-epic {
  background: var(--rank-epic);
}
.rank-rare {
  background: var(--rank-rare);
}

.rank-text-legendary {
  color: var(--rank-legendary);
}
.rank-text-unique {
  color: var(--rank-unique);
}
.rank-text-epic {
  color: var(--rank-epic);
}
.rank-text-rare {
  color: var(--rank-rare);
}

.base-filter {
  margin-top: 10px;
  gap: 6px;
}

.bases {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: 6px;
  margin-top: 10px;
}

.base {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 7px 4px;
  border-radius: var(--radius-sm);
  border: 1px dashed rgba(220, 232, 255, 0.3);
  background: rgba(66, 72, 109, 0.22);
  cursor: pointer;
}

.base:hover {
  border-color: var(--accent-color);
  background: rgba(127, 183, 236, 0.14);
}

.base img {
  width: 28px;
  height: 28px;
  object-fit: contain;
  image-rendering: pixelated;
}

.base-name {
  font-size: 10px;
  line-height: 1.25;
  text-align: center;
  color: #c8d4e8;
}

.base small {
  font-size: 9px;
  color: var(--faint-color);
}

.inv {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(54px, 1fr));
  gap: 6px;
  margin-top: 10px;
}

.tip {
  width: 270px;
  padding: 10px;
  font-size: var(--fs-sm);
  pointer-events: none;
}

.tip-name {
  font-size: var(--fs-md);
  font-weight: 700;
  color: #e6c766;
}

.tip-sub {
  margin: 2px 0 0;
}

.tip-sep {
  height: 1px;
  margin: 7px 0;
  background: rgba(220, 232, 255, 0.18);
}

.tip-summary {
  line-height: 1.6;
}

.tip-rank {
  margin-top: 5px;
  font-weight: 700;
}

.tip-line {
  padding-left: 8px;
  line-height: 1.55;
}

.tip-info-line {
  line-height: 1.6;
  white-space: pre-wrap;
}

.tip-delta {
  font-size: var(--fs-sm);
}

.price {
  width: 220px;
}

.price-row {
  padding: 4px 6px;
  gap: 6px;
}
.titles {
  display: grid;
  gap: 4px;
}

.title-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  padding: 5px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--input-bg);
}

.title-row.here {
  border-color: var(--accent-color);
  background: rgba(127, 183, 236, 0.16);
}
</style>
