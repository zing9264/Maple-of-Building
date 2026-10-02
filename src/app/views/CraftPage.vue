<script setup lang="ts">
// 製作台：道具式操作 —— 點材料、點裝備上要放的位置。沒有下拉選單，也沒有入口畫面
// （東西一律是從物品欄送過來的）。
//
// 每一層能不能改，由這件裝備決定：一般裝備五層、創世命運三層、稱號圖騰零層。
// 同一個製作台、同一條規則，沒有為特殊道具另開介面。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { maxStarFor, type NumericOption } from '@/building/core/starforce'
import { MAX_FLAME_LINES, type FlameGrade, type FlameType } from '@/building/core/flame'
import type { PotentialRank, PotentialSlot } from '@/building/data/potentials'
import { RANK_LABEL, formatPercent, formatPower, group } from '../core/itemView'
import { flameChoices, flameText, linePool, validLines } from '../core/materials'
import { eventRules, flameOption, layerRules, starOption, withStars } from '../core/recipe'
import { useGameStore } from '../stores/game'
import { selfFullTwd, valuate } from '../core/valuation'
import { cheapestWithin, scoreContextOf } from '../core/targets'
import { cubeBreakdown } from '../core/cube'
import { HAMMER_ID, HAMMER_MAX, expectedHammers, nextHammerOdds } from '../core/hammer'
import { slotLabel } from '../core/slots'
import {
  PRICE_DATE,
  addPick,
  blockedReason,
  expectedRoll,
  formatMeso,
  formatTwd,
  removePick,
  rollOptions,
  scrollById,
  scrollCost,
  scrollTargetsFor,
  scrollsFor,
  setPickRoll,
  type ScrollDef,
} from '../core/scrolls'
import { useCraftStore } from '../stores/craft'
import { usePriceStore } from '../stores/prices'
import { useColumns } from '../composables/useColumns'
import { localPoint } from '../composables/useUiScale'

const craft = useCraftStore()
const prices = usePriceStore()
const columns = useColumns()

const draft = computed(() => craft.draft)
const recipe = computed(() => craft.draft?.recipe ?? null)
const game = useGameStore()
const rules = computed(() => {
  if (!recipe.value) return null
  const base = layerRules(recipe.value)
  // 活動裝：玩家標記「不可改造」的，每一層都鎖住
  return game.isEventName(recipe.value.name) ? eventRules(base) : base
})
const statSlots = computed(() => columns.worn.value?.slots ?? null)
/** 換算分數要知道主屬與攻擊力是哪個字（法師 INT／魔攻） */
const scoreContext = computed(() => scoreContextOf(statSlots.value))

// ── 手上拿著的材料 ──

type Held =
  | { kind: 'line'; slot: PotentialSlot; text: string; rank: PotentialRank }
  | { kind: 'flame'; type: FlameType; grade: FlameGrade; label: string }

const held = ref<Held | null>(null)

// ── 拖拉 ──
// 「先點再放」之外也可以直接拖：材料拖到格子上＝放進去；格子裡的詞條拖到同一層的另一格＝對調
// （潛能第幾排是有意義的 —— 玩家會刻意把好詞卡在二三排）。
// 拖拉就是「拿起來」＋「放下」，所以沿用 held；差別只在放下之後手上要清空。

/** 現在手上這個是拖起來的（不是點起來的）—— 放開沒放到格子上要清掉 */
const dragHeld = ref(false)
const dragFrom = ref<{ slot: PotentialSlot; index: number } | null>(null)

function onDragMaterial(next: Held, event: DragEvent): void {
  held.value = next
  dragHeld.value = true
  dragFrom.value = null
  event.dataTransfer?.setData('text/plain', next.kind)
}

function onDragSlot(slot: PotentialSlot, index: number, event: DragEvent): void {
  dragFrom.value = { slot, index }
  held.value = null
  event.dataTransfer?.setData('text/plain', 'slot')
}

function onDragEnd(): void {
  if (dragHeld.value) held.value = null
  dragHeld.value = false
  dragFrom.value = null
}

const canDropLine = (slot: PotentialSlot): boolean =>
  (held.value?.kind === 'line' && held.value.slot === slot) || dragFrom.value?.slot === slot

function onDropLine(slot: PotentialSlot, index: number): void {
  const from = dragFrom.value
  if (from && from.slot === slot) {
    const pick = pickOf(slot)
    const lines = [...pick.lines]
    const target = Math.min(index, lines.length - 1)
    if (target !== from.index && lines[from.index]) {
      ;[lines[from.index], lines[target]] = [lines[target], lines[from.index]]
      pick.lines = lines
    }
  } else if (held.value?.kind === 'line' && held.value.slot === slot) {
    onLine(slot, index)
  }
  onDragEnd()
}

function onDropFlame(index: number): void {
  if (held.value?.kind === 'flame') onFlame(index)
  onDragEnd()
}
const onKey = (event: KeyboardEvent): void => {
  if (event.key === 'Escape') {
    held.value = null
    priceMenu.value = null
  }
}
const closePriceMenu = (): void => {
  priceMenu.value = null
}
onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('click', closePriceMenu)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('click', closePriceMenu)
})

// ── 材料區 ──

type Tab = 'scroll' | 'main' | 'additional' | 'flame'

/** 這件能上哪些卷軸（勳章不能、心臟全部都能） */
const scrollTargets = computed(() =>
  recipe.value ? scrollTargetsFor(recipe.value.part) : { targets: [], note: '' },
)
const tab = ref<Tab>('main')
const showOthers = ref(false)

const tabs = computed(() => {
  const r = rules.value
  if (!r) return []
  return [
    {
      id: 'scroll' as const,
      label: '卷軸',
      on: r.scroll === 'edit' && scrollTargets.value.targets.length > 0,
    },
    { id: 'main' as const, label: '潛能', on: r.potential === 'edit' },
    { id: 'additional' as const, label: '附加潛能', on: r.additional === 'edit' },
    { id: 'flame' as const, label: '星火', on: r.flame === 'edit' },
  ].filter((entry) => entry.on)
})

watch(
  tabs,
  (list) => {
    if (list.length && !list.some((entry) => entry.id === tab.value)) tab.value = list[0].id
  },
  { immediate: true },
)

const RANKS: PotentialRank[] = ['rare', 'epic', 'unique', 'legendary']
const pickOf = (slot: PotentialSlot) =>
  slot === 'main' ? recipe.value!.potential : recipe.value!.additional

const pool = computed(() => {
  if (!recipe.value || !statSlots.value || tab.value === 'flame' || tab.value === 'scroll')
    return null
  return linePool(recipe.value, pickOf(tab.value).rank, tab.value, statSlots.value)
})

function setRank(slot: PotentialSlot, rank: PotentialRank): void {
  if (!recipe.value || !statSlots.value) return
  const pick = pickOf(slot)
  pick.rank = rank
  // 換了階級，原本的詞條可能不合法了（傳說裝不會出現稀有階的詞）
  pick.lines = validLines(linePool(recipe.value, rank, slot, statSlots.value), pick.lines)
  if (held.value?.kind === 'line' && held.value.slot === slot) held.value = null
}

function onLine(slot: PotentialSlot, index: number): void {
  const mode = slot === 'main' ? rules.value?.potential : rules.value?.additional
  if (mode !== 'edit') return
  const pick = pickOf(slot)
  const current = held.value
  if (current?.kind === 'line' && current.slot === slot) {
    const lines = [...pick.lines]
    lines[Math.min(index, lines.length)] = current.text
    pick.lines = lines.slice(0, 3)
    return
  }
  // 手上沒拿東西：點已經有的詞條＝拿掉
  if (pick.lines[index]) pick.lines = pick.lines.filter((_, i) => i !== index)
}

// ── 星火 ──

const flameGrade = ref<FlameGrade>(7)
const GRADES: FlameGrade[] = [1, 2, 3, 4, 5, 6, 7]

const flames = computed(() =>
  recipe.value && statSlots.value
    ? flameChoices(recipe.value, flameGrade.value, statSlots.value)
    : [],
)

/** 每一條星火各自的數值（帶單位） */
const flameLines = computed(() => {
  const r = recipe.value
  if (!r) return []
  return r.flame.lines.map((line) => {
    const option = flameOption({ ...r, flame: { ...r.flame, manual: null, lines: [line] } })
    const value = Object.values(option)[0] ?? 0
    const label = flames.value.find((choice) => choice.type === line.type)?.label ?? line.type
    return { ...line, label, text: flameText(line.type, Number(value)) }
  })
})

function useOwnFlames(): void {
  if (!recipe.value) return
  recipe.value.flame.manual = null
  recipe.value.flame.lines = []
  tab.value = 'flame'
}

function onFlame(index: number): void {
  const r = recipe.value
  if (!r || r.flame.manual || rules.value?.flame !== 'edit') return
  const current = held.value
  if (current?.kind === 'flame') {
    const lines = [...r.flame.lines]
    lines[Math.min(index, lines.length)] = { type: current.type, grade: current.grade }
    r.flame.lines = lines.slice(0, MAX_FLAME_LINES)
    return
  }
  if (r.flame.lines[index]) r.flame.lines = r.flame.lines.filter((_, i) => i !== index)
}

// ── 卷軸：「這層總共加了什麼」可以直接填；從下面材料挑卷軸也是加進這裡 ──

const SCROLL_STATS: ReadonlyArray<[keyof NumericOption, string]> = [
  ['str', 'STR'],
  ['dex', 'DEX'],
  ['int', 'INT'],
  ['luk', 'LUK'],
  ['attackPower', '攻擊力'],
  ['magicPower', '魔法攻擊力'],
  ['maxHp', 'MaxHP'],
  ['armor', '防禦力'],
]

const scrollFilled = computed(() =>
  SCROLL_STATS.filter(([key]) => recipe.value?.scroll.stats[key] !== undefined),
)
const scrollCandidates = computed(() =>
  SCROLL_STATS.filter(([key]) => recipe.value?.scroll.stats[key] === undefined),
)

function setScrollStat(key: keyof NumericOption, text: string | null): void {
  if (!recipe.value) return
  const stats = { ...recipe.value.scroll.stats }
  if (text === null) delete stats[key]
  else stats[key] = Number(text) || 0
  recipe.value.scroll.stats = stats
  onLayerChanged()
}

function setScrollUsed(count: number): void {
  if (!recipe.value) return
  recipe.value.scroll.used = Math.max(0, Math.min(count, recipe.value.scroll.total))
}

// ── 白金鎚子：多開卷軸格 ──
//
// 按一下＝多開一格，最多五格。真的去敲不一定會成功（第五格只有 2.5%），但製作台是在
// 規劃「我要做成什麼樣」，不是在賭 —— 所以直接開，支數照機率算期望，算進花費。
const hammered = computed(() => recipe.value?.scroll.hammer ?? 0)

function hammerUp(): void {
  if (!recipe.value || hammered.value >= HAMMER_MAX) return
  recipe.value.scroll.hammer = hammered.value + 1
  recipe.value.scroll.total += 1
}

/** 收回一格。那一格已經點了卷軸就不能收 —— 卷軸的數值已經加進去了，收了會對不起來 */
function hammerDown(): void {
  if (!recipe.value || !hammered.value) return
  if (recipe.value.scroll.used >= recipe.value.scroll.total) return
  recipe.value.scroll.hammer = hammered.value - 1
  recipe.value.scroll.total -= 1
}

/** 卷軸動了，星力那層要跟著重算（星力的加成吃卷軸的數值） */
function onLayerChanged(): void {
  if (recipe.value?.star.fixed) recipe.value.star.fixed = null
}

// ── 卷軸材料：點一張＝用掉一格、效果加進上面的總數 ──

const attackKind = computed(() => (statSlots.value?.attack === 'magicPower' ? 'magic' : 'attack'))
const showOtherKind = ref(false)

const KIND_TEXT = { magic: '魔攻', attack: '攻擊力' } as const

function effectText(scroll: ScrollDef): string {
  const options = rollOptions(scroll)
  const attack =
    options.length > 1
      ? `+${options[0][0]}～+${options[options.length - 1][0]}（期望 ${expectedRoll(scroll).toFixed(2)}）`
      : `+${scroll.attack}`
  const parts = [`${KIND_TEXT[scroll.kind]} ${attack}`]
  if (scroll.roll && (scroll.target === 'weapon1h' || scroll.target === 'weapon2h'))
    parts[0] = `四屬＋${parts[0]}`
  else if (scroll.stat) parts.push(`四屬 +${scroll.stat}`)
  if (scroll.defense) parts.push(`防禦 +${scroll.defense}`)
  return parts.join('、')
}

const scrollChoices = computed(() => {
  const r = recipe.value
  if (!r) return []
  return scrollsFor(r.part, attackKind.value).map((scroll) => {
    const price = prices.scrollPrice(scroll.id)
    return {
      scroll,
      effect: effectText(scroll),
      blocked: blockedReason(scroll, r.level),
      price,
      own: scroll.kind === attackKind.value,
    }
  })
})

const shownScrolls = computed(() =>
  scrollChoices.value.filter((choice) => choice.own || showOtherKind.value),
)
const otherKindCount = computed(() => scrollChoices.value.filter((c) => !c.own).length)

function useScroll(scroll: ScrollDef): void {
  if (!recipe.value) return
  recipe.value.scroll = addPick(recipe.value.scroll, scroll)
  onLayerChanged()
}

function unuseScroll(index: number): void {
  if (!recipe.value) return
  recipe.value.scroll = removePick(recipe.value.scroll, index)
  onLayerChanged()
}

function setRoll(index: number, value: string): void {
  if (!recipe.value) return
  recipe.value.scroll = setPickRoll(recipe.value.scroll, index, Number(value))
  onLayerChanged()
}

const pickedScrolls = computed(() =>
  (recipe.value?.scroll.picks ?? []).map((pick) => {
    const scroll = scrollById(pick.id)
    return { pick, scroll, options: scroll ? rollOptions(scroll) : [] }
  }),
)

/**
 * 同一種卷軸、同一個骰值的合成一塊（「命運雙手武器魔力卷軸 ×15」）。
 * 敲滿白金鎚之後一張一塊會列成八行，把下面的東西全部推走。
 */
const scrollGroups = computed(() => {
  const groups: Array<{ entry: (typeof pickedScrolls.value)[number]; indices: number[] }> = []
  pickedScrolls.value.forEach((entry, index) => {
    const hit = groups.find(
      (g) => g.entry.pick.id === entry.pick.id && g.entry.pick.roll === entry.pick.roll,
    )
    if (hit) hit.indices.push(index)
    else groups.push({ entry, indices: [index] })
  })
  return groups
})

/** 整組一起改骰值 */
function setGroupRoll(indices: readonly number[], value: string): void {
  for (const index of indices) setRoll(index, value)
}

// ── 版面：材料盤釘在底部，上面的裝備區與結果區各自捲 ──
//
// 以前材料卡排在裝備卡下面，卷軸一多、成本明細一長就被推出畫面，
// 玩家每加工一步都要往下捲去找材料。現在整頁剛好一個視窗高，誰長都推不動材料盤。
const TRAY_KEY = 'mb2.craft.trayTall'
const COST_KEY = 'mb2.craft.showCost'
const flag = (key: string): boolean => {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}
/** 材料盤拉高（半個畫面）還是兩排 */
const trayTall = ref(flag(TRAY_KEY))
/** 成本明細要不要攤開。預設收著：做裝的時候看的是結論，比價的時候才看步驟 */
const showCost = ref(flag(COST_KEY))
watch(trayTall, (value) => localStorage.setItem(TRAY_KEY, value ? '1' : '0'))
watch(showCost, (value) => localStorage.setItem(COST_KEY, value ? '1' : '0'))

const valuation = computed(() =>
  craft.draft
    ? valuate(
        { recipe: craft.draft.recipe, price: craft.draft.price },
        {
          scrollMeso: (id) => prices.scrollPrice(id).meso,
          cubeTwd: (id) => prices.cubeTwd(id),
          cubeUnit: (id) => prices.cubeUnit(id),
          hammerMeso: () => prices.mesoPrice(HAMMER_ID, null).meso,
        },
        scoreContext.value,
      )
    : null,
)

/**
 * 最省的洗法常常是「一直鎖第三排」—— 便宜但要卡幾十週（氣息一週只有 4 次）。
 * 所以另外挑一條一週內做得完的，兩個都給玩家看。
 */
const fastRoute = computed(() => {
  const routes = valuation.value?.self?.routes ?? []
  const best = routes[0]
  if (!best || best.weeks <= 1) return null
  const fast = cheapestWithin(routes, 1)
  return fast && fast !== best ? fast : null
})

const scrollSpend = computed(() =>
  scrollCost(recipe.value?.scroll.picks, (id) => prices.scrollPrice(id).meso),
)

// ── 右鍵改價：沒設定就用預設價 ──

const priceMenu = ref<{ x: number; y: number; scroll: ScrollDef; text: string } | null>(null)

function openScrollPrice(scroll: ScrollDef, event: MouseEvent): void {
  const current = prices.scrollPrice(scroll.id)
  priceMenu.value = {
    ...localPoint(event),
    scroll,
    text: current.mine && current.meso !== null ? String(current.meso / 100_000_000) : '',
  }
}

function saveScrollPrice(): void {
  const menu = priceMenu.value
  if (!menu) return
  const amount = Number(menu.text)
  prices.setPrice(menu.scroll.id, menu.text.trim() && amount >= 0 ? amount * 100_000_000 : null)
  priceMenu.value = null
}

function resetScrollPrice(): void {
  if (!priceMenu.value) return
  prices.setPrice(priceMenu.value.scroll.id, null)
  priceMenu.value = null
}

const priceMenuDefault = computed(() => {
  const menu = priceMenu.value
  if (!menu) return ''
  const fallback = prices.scrollPrice(menu.scroll.id).fallback
  if (fallback !== null)
    return `預設 ${formatMeso(fallback)}（${menu.scroll.avg7d !== null ? '7 日平均' : '當時最低'}，${PRICE_DATE}）`
  return menu.scroll.listed
    ? `沒有預設價（${PRICE_DATE} 沒有成交資訊，${menu.scroll.listed}）`
    : `沒有預設價（${PRICE_DATE} 沒有成交資訊）`
})

// ── 星力：五顆一組，點到第幾顆前面全亮 ──

const maxStar = computed(() => (recipe.value ? maxStarFor(recipe.value.level) : 0))
const starGroups = computed(() => {
  const groups: number[][] = []
  for (let n = 1; n <= maxStar.value; n += 5) {
    groups.push(Array.from({ length: Math.min(5, maxStar.value - n + 1) }, (_, k) => n + k))
  }
  return groups
})

function onStar(n: number): void {
  if (!craft.draft || rules.value?.star !== 'edit') return
  const current = craft.draft.recipe.star.count
  // 點現在那一顆＝少一顆，不然永遠回不到 0 星
  craft.draft.recipe = withStars(craft.draft.recipe, n === current ? n - 1 : n)
}

// ── 各層的小計 ──

const summary = (option: NumericOption): string => {
  const names: Array<[keyof NumericOption, string, string]> = [
    ['str', 'STR', ''],
    ['dex', 'DEX', ''],
    ['int', 'INT', ''],
    ['luk', 'LUK', ''],
    ['attackPower', '攻擊力', ''],
    ['magicPower', '魔攻', ''],
    ['allStat', '全屬性', '%'],
    ['bossDamage', 'BOSS', '%'],
    ['damage', '傷害', '%'],
  ]
  return names
    .filter(([key]) => option[key])
    .map(([key, label, suffix]) => `${label} +${option[key]}${suffix}`)
    .join('　')
}

const starSummary = computed(() =>
  recipe.value ? summary(starOption(recipe.value, craft.jobCategory)) : '',
)
const flameSummary = computed(() => (recipe.value ? summary(flameOption(recipe.value)) : ''))
const baseSummary = computed(() => (recipe.value ? summary(recipe.value.base) : ''))

// ── 右邊：跟身上那件比 ──

const compare = computed(() => {
  const worn = columns.worn.value
  const api = craft.built
  if (!worn || !api || !craft.draft) return null
  const next = columns.wornWithItem(craft.draft.slot, api)
  if (!next) return null
  return {
    absolute: next.power - worn.power,
    ratio: worn.power ? next.power / worn.power - 1 : 0,
    from: worn.power,
    to: next.power,
    rows: [
      [worn.labels.main, next.stats.main - worn.stats.main, ''],
      [worn.labels.sub, next.stats.sub - worn.stats.sub, ''],
      [worn.labels.attack, next.stats.attack - worn.stats.attack, ''],
      ['傷害', next.stats.damage - worn.stats.damage, '%'],
      ['BOSS 傷害', next.stats.bossDamage - worn.stats.bossDamage, '%'],
      ['爆擊傷害', next.stats.critDamage - worn.stats.critDamage, '%'],
    ].filter(([, diff]) => Math.abs(Number(diff)) > 0.001) as Array<[string, number, string]>,
  }
})

const wornName = computed(() => {
  const record = columns.record.value
  const slot = craft.draft?.slot
  if (!record || !slot) return ''
  return (
    record.items.find((item) => item.id === record.worn[slot])?.api.item_name ?? '（那一格是空的）'
  )
})

// ── 市價：一個欄位＋單位切換 ──

const priceAmount = computed({
  get: () => (craft.draft?.price ? String(craft.draft.price.amount) : ''),
  set: (text: string) => {
    if (!craft.draft) return
    const amount = Number(text)
    craft.draft.price = amount > 0 ? { amount, unit: craft.draft.price?.unit ?? 'meso' } : undefined
  },
})
const priceUnit = computed(() => craft.draft?.price?.unit ?? 'meso')

function setUnit(unit: 'meso' | 'cash'): void {
  if (craft.draft?.price) craft.draft.price = { ...craft.draft.price, unit }
  else if (craft.draft) craft.draft.price = { amount: 0, unit }
}

/** 1000 台幣 : 250 億楓幣 */
const priceInTwd = computed(() => {
  const price = craft.draft?.price
  if (!price?.amount) return null
  return price.unit === 'cash' ? price.amount : Math.round((price.amount / 250) * 1000)
})

const savedNote = ref('')
function onSave(back: boolean): void {
  const id = craft.save()
  if (!id) return
  savedNote.value = '已存入物品欄'
  setTimeout(() => (savedNote.value = ''), 2000)
  if (back) craft.close()
}

const heldText = computed(() => {
  const current = held.value
  if (!current) return ''
  return current.kind === 'line'
    ? `${current.text}　${RANK_LABEL[current.rank]}階`
    : `${current.label}　${current.grade} 階`
})
</script>

<template>
  <div v-if="!draft || !recipe || !rules" class="card">
    <p class="empty">
      製作台沒有入口畫面 —— 東西是從物品欄送過來的。<br />
      到「裝備」頁，對物品欄裡的道具按右鍵選<b>「修改這件」</b>，或切到<b>「基底」</b>分頁挑一件從零開始做。
    </p>
  </div>

  <div v-else class="craft">
    <section class="card craft-top">
      <!-- 標題列 -->
      <div class="row craft-head">
        <div class="craft-icon">
          <img v-if="recipe.icon" :src="recipe.icon" alt="" />
        </div>
        <div>
          <div class="craft-name">{{ recipe.name }}</div>
          <div class="hint craft-sub">
            {{ recipe.part }}<template v-if="recipe.level"> · Lv{{ recipe.level }}</template> ·
            放在{{ slotLabel(draft.slot) }}
          </div>
        </div>
        <span class="grow"></span>
        <span class="hint craft-sub">{{ draft.origin }}</span>
        <span v-if="savedNote" class="tag tag--good">{{ savedNote }}</span>
        <button type="button" class="btn" @click="onSave(false)">
          {{ draft.editingId ? '存回物品欄' : '存入物品欄' }}
        </button>
        <button type="button" class="btn btn--primary" @click="onSave(true)">存好，回裝備頁</button>
      </div>
      <p v-if="rules.note" class="hint">{{ rules.note }}</p>

      <div class="craft-body">
        <!-- 各層 -->
        <div class="layers">
          <div class="lay">
            <span class="lay-name c-base">基底</span>
            <span class="lay-main muted">{{ baseSummary || '（沒有數值）' }}</span>
            <span class="lay-sum"></span>
          </div>

          <!-- 卷軸 -->
          <div v-if="rules.scroll !== 'none'" class="lay lay--top">
            <span class="lay-name c-etc">卷軸</span>
            <span class="lay-main">
              <span class="row lay-wrap">
                <template v-if="rules.scroll === 'edit'">
                  <button
                    type="button"
                    class="btn btn--sm hammer"
                    :disabled="hammered >= HAMMER_MAX"
                    @click="hammerUp"
                    @contextmenu.prevent="hammerDown"
                  >
                    🔨 白金鎚 {{ hammered }} / {{ HAMMER_MAX }}
                  </button>
                  <button
                    v-if="hammered"
                    type="button"
                    class="btn btn--sm"
                    :disabled="recipe.scroll.used >= recipe.scroll.total"
                    aria-label="收回一格"
                    @click="hammerDown"
                  >
                    −
                  </button>
                </template>
                <span class="pips">
                  <button
                    v-for="n in recipe.scroll.total"
                    :key="n"
                    type="button"
                    class="pip"
                    :class="{
                      on: n <= recipe.scroll.used,
                      'pip--hammer': n > recipe.scroll.total - hammered,
                    }"
                    :disabled="rules.scroll === 'locked'"
                    :aria-label="`用掉 ${n} 格`"
                    @click="setScrollUsed(n === recipe.scroll.used ? n - 1 : n)"
                  ></button>
                </span>
                <span class="num">{{ recipe.scroll.used }} / {{ recipe.scroll.total }} 格</span>
                <button
                  v-if="rules.scroll === 'edit'"
                  type="button"
                  class="btn btn--sm"
                  @click="setScrollUsed(recipe.scroll.total)"
                >
                  全部用掉
                </button>
                <span v-else class="tag">鎖定</span>
              </span>
              <span v-if="hammered" class="hint lay-note">
                白金鎚多開 {{ hammered }} 格：期望
                <b class="num">{{ expectedHammers(hammered).toFixed(1) }}</b> 支{{
                  valuation?.self?.hammer?.twd != null
                    ? `（NT$ ${valuation.self.hammer.twd.toLocaleString()}）`
                    : '（價目表沒填鎚子的價，只列支數）'
                }}<template v-if="nextHammerOdds(hammered) !== null"
                  >；下一格成功率 {{ (nextHammerOdds(hammered)! * 100).toFixed(1) }}%，要再
                  {{ expectedHammers(hammered + 1, hammered).toFixed(0) }} 支</template
                >。機率是玩家實測，不是官方公告。
              </span>
              <span v-if="pickedScrolls.length" class="row lay-wrap">
                <span class="muted lay-note">用了</span>
                <span
                  v-for="{ entry, indices } in scrollGroups"
                  :key="`${entry.pick.id}|${entry.pick.roll}`"
                  class="stat-chip"
                >
                  {{ entry.scroll?.name ?? `（認不得的卷軸 ${entry.pick.id}）`
                  }}<b v-if="indices.length > 1" class="num"> ×{{ indices.length }}</b>
                  <select
                    v-if="entry.options.length > 1"
                    class="roll-select num"
                    :value="entry.pick.roll"
                    @change="setGroupRoll(indices, ($event.target as HTMLSelectElement).value)"
                  >
                    <option v-for="[value, p] in entry.options" :key="value" :value="value">
                      +{{ value }}（{{ p }}%）
                    </option>
                  </select>
                  <button
                    v-if="rules.scroll === 'edit'"
                    type="button"
                    class="stat-x"
                    aria-label="拿掉一張"
                    @click="unuseScroll(indices[indices.length - 1])"
                  >
                    ×
                  </button>
                </span>
              </span>
              <span class="row lay-wrap">
                <span class="muted lay-note">這層總共加了</span>
                <label v-for="[key, label] in scrollFilled" :key="key" class="stat-chip">
                  {{ label }} +
                  <input
                    class="stat-input num"
                    inputmode="decimal"
                    :disabled="rules.scroll === 'locked'"
                    :value="recipe.scroll.stats[key]"
                    @input="setScrollStat(key, ($event.target as HTMLInputElement).value)"
                  />
                  <button
                    v-if="rules.scroll === 'edit'"
                    type="button"
                    class="stat-x"
                    aria-label="拿掉"
                    @click="setScrollStat(key, null)"
                  >
                    ×
                  </button>
                </label>
                <template v-if="rules.scroll === 'edit'">
                  <button
                    v-for="[key, label] in scrollCandidates"
                    :key="key"
                    type="button"
                    class="stat-add"
                    @click="setScrollStat(key, '0')"
                  >
                    ＋{{ label }}
                  </button>
                </template>
              </span>
            </span>
            <span class="lay-sum">
              <template v-if="pickedScrolls.length">
                {{ scrollSpend.meso ? formatMeso(scrollSpend.meso) : '' }}
                <span v-if="scrollSpend.unpriced" class="warn-text">
                  {{ scrollSpend.unpriced }} 張沒有價</span
                >
              </template>
              <template v-else>自行輸入</template>
            </span>
          </div>

          <!-- 星力 -->
          <div v-if="rules.star !== 'none'" class="lay">
            <span class="lay-name c-star">星力</span>
            <span class="lay-main row lay-wrap">
              <span v-for="(members, g) in starGroups" :key="g" class="star-group">
                <button
                  v-for="n in members"
                  :key="n"
                  type="button"
                  class="star"
                  :class="{ on: n <= recipe.star.count }"
                  :disabled="rules.star === 'locked'"
                  :aria-label="`${n} 星`"
                  @click="onStar(n)"
                >
                  ★
                </button>
              </span>
              <b class="star-count num">{{ recipe.star.count }} 星</b>
              <span v-if="rules.star === 'locked'" class="tag">鎖定</span>
              <span v-else class="muted lay-note">/ {{ maxStar }}　點第幾顆就是幾星</span>
            </span>
            <span class="lay-sum">{{ starSummary }}</span>
          </div>

          <!-- 星火 -->
          <div v-if="rules.flame !== 'none'" class="lay lay--top">
            <span class="lay-name c-add">星火</span>
            <span class="lay-main">
              <template v-if="recipe.flame.manual">
                <span class="row lay-wrap">
                  <span class="muted lay-note">同步來的總數</span>
                  <span class="line">{{ flameSummary || '沒有星火' }}</span>
                  <button type="button" class="btn btn--sm" @click="useOwnFlames">
                    改成自己挑
                  </button>
                </span>
                <span class="hint lay-hint">
                  從總數拆不回「哪幾條、各幾階」，所以沿用原本的數字。按「改成自己挑」會清掉它，改用下面的星火材料重排。
                </span>
              </template>
              <span v-else class="slots">
                <button
                  v-for="index in MAX_FLAME_LINES"
                  :key="index"
                  type="button"
                  class="slot"
                  :class="{
                    filled: !!flameLines[index - 1],
                    target: held?.kind === 'flame' && index - 1 <= flameLines.length,
                  }"
                  @click="onFlame(index - 1)"
                  @dragover="held?.kind === 'flame' && $event.preventDefault()"
                  @drop.prevent="onDropFlame(index - 1)"
                >
                  <template v-if="flameLines[index - 1]">
                    <span>{{ flameLines[index - 1].label }}</span>
                    <span class="grade">
                      <i
                        v-for="g in 7"
                        :key="g"
                        :class="{ on: g <= flameLines[index - 1].grade }"
                      ></i>
                    </span>
                    <b class="num" :class="{ good: flameLines[index - 1].text.endsWith('%') }">{{
                      flameLines[index - 1].text
                    }}</b>
                  </template>
                  <span v-else class="muted">{{ held?.kind === 'flame' ? '放這裡' : '空' }}</span>
                </button>
              </span>
            </span>
            <span class="lay-sum">{{ recipe.flame.manual ? '' : flameSummary }}</span>
          </div>

          <!-- 潛能／附加潛能：介面完全一樣，只是詞條庫不同 -->
          <template
            v-for="entry in [
              { slot: 'main' as const, label: '潛能', mode: rules.potential },
              { slot: 'additional' as const, label: '附加潛能', mode: rules.additional },
            ]"
            :key="entry.slot"
          >
            <div v-if="entry.mode !== 'none'" class="lay lay--top">
              <span class="lay-name">{{ entry.label }}</span>
              <span class="lay-main slots">
                <button
                  v-for="index in 3"
                  :key="index"
                  type="button"
                  class="slot"
                  :class="{
                    filled: !!pickOf(entry.slot).lines[index - 1],
                    target:
                      (held?.kind === 'line' &&
                        held.slot === entry.slot &&
                        index - 1 <= pickOf(entry.slot).lines.length) ||
                      (dragFrom?.slot === entry.slot && dragFrom.index !== index - 1),
                  }"
                  :draggable="!!pickOf(entry.slot).lines[index - 1]"
                  @click="onLine(entry.slot, index - 1)"
                  @dragstart="onDragSlot(entry.slot, index - 1, $event)"
                  @dragend="onDragEnd"
                  @dragover="canDropLine(entry.slot) && $event.preventDefault()"
                  @drop.prevent="onDropLine(entry.slot, index - 1)"
                >
                  <span v-if="pickOf(entry.slot).lines[index - 1]">{{
                    pickOf(entry.slot).lines[index - 1]
                  }}</span>
                  <span v-else class="muted">{{
                    held?.kind === 'line' && held.slot === entry.slot ? '放這裡' : '空'
                  }}</span>
                </button>
              </span>
              <span
                class="lay-sum lay-rank"
                :class="pickOf(entry.slot).rank ? `rank-text-${pickOf(entry.slot).rank}` : 'muted'"
              >
                {{ pickOf(entry.slot).rank ? RANK_LABEL[pickOf(entry.slot).rank!] : '未設定' }}
              </span>
            </div>
          </template>

          <p
            v-if="
              [rules.scroll, rules.star, rules.flame, rules.potential, rules.additional].every(
                (mode) => mode === 'none',
              )
            "
            class="hint"
          >
            這類道具（稱號、圖騰…）是道具、可以換來比，但<b>沒有任何打造要素</b> ——
            數值就是基底那一列。
          </p>
        </div>

        <!-- 右邊：值不值得 -->
        <aside class="side">
          <div class="side-title">跟身上那件比</div>
          <div class="hint side-sub">{{ slotLabel(draft.slot) }}：{{ wornName }}</div>
          <template v-if="compare">
            <p v-if="Math.round(compare.absolute) === 0" class="hint side-sub">
              跟身上那件一樣，戰鬥力沒有差別。改幾項看看。
            </p>
            <template v-else>
              <div class="side-power num" :class="compare.absolute >= 0 ? 'good' : 'bad'">
                {{ compare.absolute >= 0 ? '+' : '' }}{{ formatPower(compare.absolute) || '0' }}
                <small>{{ formatPercent(compare.ratio) }}</small>
              </div>
              <div class="hint side-sub num">
                {{ formatPower(compare.from) }} → <b>{{ formatPower(compare.to) }}</b>
              </div>
            </template>
            <div class="side-rows">
              <div v-for="[label, diff, suffix] in compare.rows" :key="label" class="side-row">
                <span class="muted">{{ label }}</span>
                <span class="num" :class="diff >= 0 ? 'good' : 'bad'"
                  >{{ diff >= 0 ? '+' : '−' }}{{ group(Math.abs(diff)) }}{{ suffix }}</span
                >
              </div>
            </div>
          </template>
          <p v-else class="hint">認不得這個職業，沒辦法算。</p>

          <div class="side-sep"></div>
          <div class="side-title">這件的三個價</div>
          <div v-if="valuation" class="price3">
            <div class="price3-card" :class="{ on: valuation.choice === 'self' }">
              <small class="muted">自製期望</small>
              <b v-if="valuation.self?.layers.length" class="num">
                {{
                  selfFullTwd(valuation.self) !== null
                    ? `NT$ ${selfFullTwd(valuation.self)!.toLocaleString()}`
                    : valuation.self.layers.map((layer) => cubeBreakdown(layer.best)).join('・')
                }}
              </b>
              <b v-else class="num">{{
                valuation.self?.twd ? `NT$ ${valuation.self.twd.toLocaleString()}` : '—'
              }}</b>
              <small class="muted">{{
                valuation.self?.layers.length
                  ? valuation.self.layers.map((layer) => layer.label).join('＋') +
                    (valuation.self.scrollTwd ? '＋卷軸' : '') +
                    (valuation.self.hammer ? '＋白金鎚' : '')
                  : valuation.self
                    ? '潛能沒設定'
                    : ''
              }}</small>
            </div>
            <div class="price3-card">
              <small class="muted">親手模擬</small>
              <b v-if="valuation.sim" class="num">
                {{
                  valuation.sim.cubes
                    .map((c) => `${c.name.replace('方塊', '')} ${c.count}`)
                    .join('・')
                }}
              </b>
              <b v-else class="num">—</b>
              <small class="muted">{{
                valuation.sim ? '「使用方塊」實際點的' : '還沒點過方塊'
              }}</small>
            </div>
            <div class="price3-card" :class="{ on: valuation.choice === 'market' }">
              <small class="muted">市價</small>
              <b class="num">{{
                valuation.market !== null ? `NT$ ${valuation.market.toLocaleString()}` : '—'
              }}</b>
              <small class="muted">下面填</small>
            </div>
          </div>
          <p v-if="valuation?.choice" class="hint side-sub">
            <span class="tag tag--good">{{
              valuation.choice === 'self' ? '自己做較省' : '買現成較省'
            }}</span>
            規劃頁預設用這個價。
          </p>
          <button type="button" class="side-fold" @click="showCost = !showCost">
            {{ showCost ? '▾' : '▸' }} 成本明細
            <small class="muted">方塊顆數、步驟、其他洗法</small>
          </button>
          <p v-if="!showCost && fastRoute" class="hint side-sub warn-text">
            最省那條要 {{ Math.ceil(valuation!.self!.potential!.weeks) }} 週的氣息 ——
            展開看一週內做得完的洗法。
          </p>
          <div v-show="showCost" class="side-rows">
            <!-- 主潛能與附加潛能各查各的表：分數 → 那一檔 → 那一檔的耗量 -->
            <template v-for="layer in valuation?.self?.layers ?? []" :key="layer.slot">
              <div class="side-row">
                <span class="muted">{{ layer.label }}・查表</span>
                <span class="num">
                  {{ layer.tier.min }} 分那一檔
                  <small class="muted">
                    {{ layer.tier.name ? `（${layer.tier.name}）` : '' }}這件
                    {{ layer.tier.score }} 分
                  </small>
                </span>
              </div>
              <!-- 耗量：哪一種方塊各幾顆，不是總顆數 -->
              <div v-for="entry in layer.best.byCube" :key="entry.cube.id" class="side-row">
                <span class="muted">{{ entry.cube.name }}</span>
                <span class="num">
                  {{ Math.ceil(entry.mean) }} 顆
                  <small class="muted">{{
                    entry.twd !== null ? `NT$ ${entry.twd.toLocaleString()}` : '沒有價'
                  }}</small>
                </span>
              </div>
              <div v-if="layer.best.essence" class="side-row">
                <span class="muted">神祕的氣息（鎖詞）</span>
                <span class="num">
                  {{ layer.best.essence.toLocaleString() }}
                  <small class="muted">{{ layer.best.weeks }} 週</small>
                </span>
              </div>
              <div v-for="(step, i) in layer.best.steps" :key="i" class="side-row">
                <span class="muted">步驟 {{ i + 1 }}</span>
                <span class="muted step-what">
                  {{ step.cube.name.replace('方塊', '') }} {{ Math.ceil(step.mean) }} 顆 ·
                  {{ step.what }}
                </span>
              </div>
            </template>
            <div v-if="!valuation?.self?.layers.length" class="side-row">
              <span class="muted">潛能</span><span class="num">—</span>
            </div>
            <div class="side-row">
              <span class="muted">卷軸 {{ pickedScrolls.length }} 張</span>
              <span class="num">
                {{
                  scrollSpend.meso
                    ? `${formatMeso(scrollSpend.meso)}（${formatTwd(scrollSpend.meso)}）`
                    : '—'
                }}
              </span>
            </div>
            <div class="side-row">
              <span class="muted">星力</span><span class="muted">之後才算</span>
            </div>
            <div class="side-row">
              <span class="muted">星火</span><span class="muted">不算（活動免費）</span>
            </div>
          </div>
          <p v-if="fastRoute && showCost" class="hint side-sub warn-text">
            上面那條最省，但氣息一週只有 4 次 ⇒ 要
            {{ Math.ceil(valuation!.self!.potential!.weeks) }} 週。一週內做得完的最省是「{{
              fastRoute.label
            }}」：{{ cubeBreakdown(fastRoute)
            }}{{ fastRoute.twd !== null ? `（NT$ ${fastRoute.twd.toLocaleString()}）` : '' }}。
          </p>
          <p v-if="scrollSpend.unpriced" class="hint side-sub warn-text">
            {{ scrollSpend.unpriced }} 張卷軸沒有價，沒算進去 —— 在下面卷軸上按右鍵填你的價。
          </p>
          <div
            v-if="showCost && (valuation?.self?.routes.length ?? 0) > 1"
            class="side-rows routes"
          >
            <div class="side-row routes-head">
              <span class="muted">其他洗法</span><span class="muted">比過的都列出來</span>
            </div>
            <div
              v-for="route in valuation!.self!.routes.slice(1)"
              :key="route.label"
              class="side-row"
            >
              <span class="muted">{{ route.label }}</span>
              <span class="num">
                {{ route.twd !== null ? `NT$ ${route.twd.toLocaleString()}` : '—' }}
                <small class="muted">
                  {{ cubeBreakdown(route)
                  }}{{ route.essence ? ` · 氣息 ${route.essence.toLocaleString()}` : '' }}
                </small>
              </span>
            </div>
          </div>
          <p v-show="showCost" class="hint side-sub">
            自製期望＝<b>洗到「這件裝備這一檔」最省要多少</b>。做法是先把三條詞換算成分數 （主屬
            13%＝13 分、全屬 10%＝10.5、爆傷 8%＝14、BOSS 40%＝13），查表找它達到的門檻，
            再比過幾條常見路線挑最省的（只用一種方塊、或先用閃炫洗出最強的那條擺第三排再用恢復鎖住）。
            <b>算的是「這一檔」而不是「這三個字」</b> —— 13/13/10 跟 13/13/7全屬 同一檔，價一樣。
            不是理論最優：每洗一顆都能改策略的話組合太多，這裡只比玩家真的會走的路線。
            機率用台服官方公告；方塊價在「管理 ▸ 價目表」可以改，打開「用商城價折台幣」才算進花費。
          </p>

          <div class="side-sep"></div>
          <div class="side-title">市場買現成 <small class="muted">看到就填</small></div>
          <div class="row side-price">
            <span class="seg">
              <button type="button" :class="{ on: priceUnit === 'meso' }" @click="setUnit('meso')">
                楓幣
              </button>
              <button type="button" :class="{ on: priceUnit === 'cash' }" @click="setUnit('cash')">
                現金
              </button>
            </span>
            <input
              v-model="priceAmount"
              class="input grow num"
              inputmode="decimal"
              placeholder="—"
            />
            <span class="muted">{{ priceUnit === 'meso' ? '億' : '元' }}</span>
          </div>
          <div v-if="priceInTwd !== null && priceUnit === 'meso'" class="side-row">
            <span class="muted">折台幣 <small>1000：250億</small></span>
            <b class="num">約 {{ group(priceInTwd) }} 元</b>
          </div>
        </aside>
      </div>
    </section>

    <!-- 材料 -->
    <section v-if="tabs.length" class="card craft-tray" :class="{ 'craft-tray--tall': trayTall }">
      <div class="row craft-tray-head">
        <h3 class="card-title craft-title">材料</h3>
        <span class="hint craft-sub"
          >直接拖到上面的格子；或點一下拿起來，再點要放的位置。格子裡的詞條也能互相拖來對調</span
        >
        <span class="grow"></span>
        <button
          v-for="entry in tabs"
          :key="entry.id"
          type="button"
          class="chip"
          :class="{ on: tab === entry.id }"
          @click="((tab = entry.id), (held = null))"
        >
          {{ entry.label }}
        </button>
        <button
          type="button"
          class="btn btn--sm"
          :aria-pressed="trayTall"
          @click="trayTall = !trayTall"
        >
          {{ trayTall ? '▾ 收低' : '▴ 拉高' }}
        </button>
      </div>

      <div class="craft-tray-body">
        <!-- 卷軸 -->
        <template v-if="tab === 'scroll'">
          <p v-if="scrollTargets.note" class="hint">{{ scrollTargets.note }}</p>
          <div class="mat-scrolls">
            <button
              v-for="choice in shownScrolls"
              :key="choice.scroll.id"
              type="button"
              class="opt opt--tall scroll-opt"
              :class="{ 'opt--off': !!choice.blocked }"
              :disabled="!!choice.blocked || recipe.scroll.used >= recipe.scroll.total"
              :title="choice.blocked || '點一下用一張；右鍵設定你的價格'"
              @click="useScroll(choice.scroll)"
              @contextmenu.prevent.stop="openScrollPrice(choice.scroll, $event)"
            >
              <span>{{ choice.scroll.name }}</span>
              <small>{{ choice.blocked || choice.effect }}</small>
              <small class="scroll-price" :class="{ mine: choice.price.mine }">
                <i v-if="choice.price.mine" class="dot" title="你設定的價格"></i>
                {{ choice.price.meso !== null ? formatMeso(choice.price.meso) : '沒有價' }}
                <template v-if="choice.scroll.rate < 1">
                  · 成功率 {{ choice.scroll.rate * 100 }}%</template
                >
              </small>
            </button>
          </div>
          <div class="row mat-more">
            <button
              v-if="otherKindCount"
              type="button"
              class="btn btn--sm"
              @click="showOtherKind = !showOtherKind"
            >
              {{
                showOtherKind
                  ? '收起'
                  : `${attackKind === 'magic' ? '攻擊力' : '魔力'}卷軸 ${otherKindCount} 種…`
              }}
            </button>
            <span class="hint craft-sub">
              點一下用一張（{{ recipe.scroll.used }} / {{ recipe.scroll.total }} 格）。價格是
              {{ PRICE_DATE }} 拍賣場的 7 日平均，會過時 ——
              <b>右鍵</b>可以改成你看到的價，有小點的是你改過的。
              主屬性、手套卷軸很便宜不列，照舊在上面「這層總共加了」手填。
            </span>
          </div>
        </template>

        <!-- 潛能／附加潛能 -->
        <template v-if="(tab === 'main' || tab === 'additional') && pool">
          <div class="mat-row">
            <span class="mat-label">① 潛能等級</span>
            <button
              v-for="rank in RANKS"
              :key="rank"
              type="button"
              class="rank-tile"
              :class="[`rank-${rank}`, { on: pickOf(tab).rank === rank }]"
              @click="setRank(tab, rank)"
            >
              {{ RANK_LABEL[rank] }}
            </button>
            <span class="hint craft-sub">
              {{
                pickOf(tab).rank
                  ? `目前是${RANK_LABEL[pickOf(tab).rank!]}`
                  : '先設定等級，下面才會列出詞條'
              }}
            </span>
          </div>

          <div v-if="pool.rows.length" class="mat-row mat-row--top">
            <span class="mat-label">② 推薦詞條</span>
            <div class="grow">
              <div v-for="row in pool.rows" :key="row.rank" class="mat-lines">
                <span class="mat-rank" :class="`rank-text-${row.rank}`">{{
                  RANK_LABEL[row.rank]
                }}</span>
                <button
                  v-for="text in row.useful"
                  :key="text"
                  type="button"
                  class="opt"
                  :class="{ on: held?.kind === 'line' && held.text === text && held.slot === tab }"
                  draggable="true"
                  @click="held = { kind: 'line', slot: tab, text, rank: row.rank }"
                  @dragstart="
                    onDragMaterial({ kind: 'line', slot: tab, text, rank: row.rank }, $event)
                  "
                  @dragend="onDragEnd"
                >
                  {{ text }}
                </button>
                <span v-if="!row.useful.length" class="muted">這一階沒有對戰鬥力有用的詞</span>
              </div>
              <div v-if="pool.unavailable.length" class="mat-lines">
                <span class="mat-rank muted">洗不出</span>
                <span v-for="label in pool.unavailable" :key="label" class="opt opt--off">{{
                  label
                }}</span>
              </div>
              <div class="row mat-more">
                <button type="button" class="btn btn--sm" @click="showOthers = !showOthers">
                  {{
                    showOthers
                      ? '收起'
                      : `其餘 ${pool.rows.reduce((n, r) => n + r.others.length, 0)} 條…`
                  }}
                </button>
                <span class="hint craft-sub">
                  {{ RANK_LABEL[pool.rows[0].rank] }}裝的三條可以是{{
                    pool.rows.map((r) => RANK_LABEL[r.rank]).join('階或')
                  }}階 —— 灰掉的是這個部位洗不出來的，不是還沒解鎖。
                </span>
              </div>
              <template v-if="showOthers">
                <div v-for="row in pool.rows" :key="`o-${row.rank}`" class="mat-lines">
                  <span class="mat-rank" :class="`rank-text-${row.rank}`">{{
                    RANK_LABEL[row.rank]
                  }}</span>
                  <button
                    v-for="text in row.others"
                    :key="text"
                    type="button"
                    class="opt opt--minor"
                    :class="{
                      on: held?.kind === 'line' && held.text === text && held.slot === tab,
                    }"
                    draggable="true"
                    @click="held = { kind: 'line', slot: tab, text, rank: row.rank }"
                    @dragstart="
                      onDragMaterial({ kind: 'line', slot: tab, text, rank: row.rank }, $event)
                    "
                    @dragend="onDragEnd"
                  >
                    {{ text }}
                  </button>
                </div>
              </template>
            </div>
          </div>
        </template>

        <!-- 星火 -->
        <template v-if="tab === 'flame'">
          <p v-if="recipe.flame.manual" class="hint">
            這件的星火是同步來的總數。要自己排的話，先在上面星火那列按「改成自己挑」。
          </p>
          <template v-else>
            <div class="mat-row">
              <span class="mat-label">① 階級</span>
              <button
                v-for="g in GRADES"
                :key="g"
                type="button"
                class="grade-tile"
                :class="{ on: flameGrade === g }"
                @click="((flameGrade = g), (held = null))"
              >
                {{ g }}
              </button>
              <span class="hint craft-sub">預設 7 階 —— 活動免費洗到好為止，沒人在挑低階的</span>
            </div>
            <div class="mat-row mat-row--top">
              <span class="mat-label">② 種類</span>
              <div class="mat-flames grow">
                <button
                  v-for="choice in flames"
                  :key="choice.type + choice.label"
                  type="button"
                  class="opt opt--tall"
                  :class="{
                    'opt--off': !!choice.blocked,
                    on: held?.kind === 'flame' && held.type === choice.type,
                  }"
                  :disabled="!!choice.blocked"
                  :draggable="!choice.blocked"
                  @dragstart="
                    onDragMaterial(
                      { kind: 'flame', type: choice.type, grade: flameGrade, label: choice.label },
                      $event,
                    )
                  "
                  @dragend="onDragEnd"
                  @click="
                    held = {
                      kind: 'flame',
                      type: choice.type,
                      grade: flameGrade,
                      label: choice.label,
                    }
                  "
                >
                  <span>{{ choice.label }}</span>
                  <small :class="{ good: choice.value.endsWith('%') }">{{
                    choice.value || choice.blocked
                  }}</small>
                </button>
              </div>
            </div>
            <p class="hint">
              百分比帶 % 而且是綠的，固定值是白的 —— 「全屬性 +4%」跟「INT
              +77」一眼要分得出來。星火不算機率： 成本是時間不是錢，所以右邊不會多一行。
            </p>
          </template>
        </template>

        <div
          v-if="priceMenu"
          class="pop menu price-pop"
          :style="{ left: `${priceMenu.x}px`, top: `${priceMenu.y}px` }"
          @click.stop
        >
          <div class="menu-note">
            <b>{{ priceMenu.scroll.name }}</b
            ><br />{{ priceMenuDefault }}
          </div>
          <div class="row price-pop-row">
            <input
              v-model="priceMenu.text"
              class="input grow num"
              inputmode="decimal"
              placeholder="留空＝用預設價"
              @keyup.enter="saveScrollPrice"
            />
            <span class="muted">億楓幣</span>
          </div>
          <div class="row price-pop-row">
            <button
              type="button"
              class="btn btn--sm"
              :disabled="!prices.scrollPrice(priceMenu.scroll.id).mine"
              @click="resetScrollPrice"
            >
              還原預設價
            </button>
            <span class="grow"></span>
            <button type="button" class="btn btn--sm" @click="priceMenu = null">取消</button>
            <button type="button" class="btn btn--sm btn--primary" @click="saveScrollPrice">
              確定
            </button>
          </div>
        </div>
      </div>
      <div v-if="held" class="held">
        <b>手上拿著</b>
        <span>{{ heldText }}</span>
        <span class="muted">點上面要放的位置 · Esc 放回</span>
      </div>
    </section>
  </div>
</template>

<style scoped>
/*
 * 整頁剛好一個視窗高：上面是裝備（各層｜結果，各自捲），下面是釘住的材料盤。
 * 高度要除以介面縮放 —— vh 不吃 zoom。外層 .page 的上下留白是 14／40，
 * 這裡把下面那 40 吃回來（margin-bottom 負的），不然底下會空一截。
 */
.craft {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  height: calc(100vh / var(--ui-scale, 1) - var(--compact-toolbar-h) - 28px);
  min-height: 420px;
  margin-bottom: -26px;
}

.craft-top {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-height: 0;
}

.craft-tray {
  display: flex;
  flex-direction: column;
  flex: 0 0 auto;
  /* 兩排材料卡的高度；拉高＝半個畫面 */
  height: 232px;
}

.craft-tray--tall {
  height: 52%;
}

.craft-tray-head {
  flex: 0 0 auto;
}

.craft-tray-body {
  flex: 1 1 0;
  min-height: 0;
  margin-top: 6px;
  padding-right: 4px;
  overflow-y: auto;
}

.side-fold {
  display: flex;
  align-items: baseline;
  gap: 6px;
  width: 100%;
  margin-top: 6px;
  padding: 4px 0;
  border: 0;
  background: none;
  font-size: var(--fs-sm);
  font-weight: 700;
  color: var(--text-color);
  text-align: left;
  cursor: pointer;
}

.craft-head {
  gap: 10px;
}

.craft-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background: var(--input-bg);
  flex: 0 0 auto;
}

.craft-icon img {
  width: 70%;
  height: 70%;
  object-fit: contain;
  image-rendering: pixelated;
}

.craft-name {
  font-size: var(--fs-lg);
  font-weight: 700;
}

.craft-sub,
.craft-title {
  margin: 0;
}

.craft-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 290px;
  /* 列高要鎖在容器裡：預設的 auto 會跟著內容長，裡面的 overflow 就永遠不會出現 */
  grid-template-rows: minmax(0, 1fr);
  gap: 14px;
  flex: 1 1 0;
  min-height: 0;
  margin-top: 10px;
}

/* 兩欄各捲各的：卷軸列得再長、成本明細攤得再開，都不會把對方或材料盤推走 */
.craft-body > .layers,
.craft-body > .side {
  min-height: 0;
  padding-right: 4px;
  overflow-y: auto;
}

@media (max-width: 1200px) {
  /* 窄視窗疊成一欄，改成整塊一起捲 */
  .craft-body {
    display: block;
    overflow-y: auto;
  }

  .craft-body > .layers,
  .craft-body > .side {
    overflow-y: visible;
  }
}

.lay {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr) minmax(90px, auto);
  gap: 10px;
  align-items: center;
  padding: 8px 0;
  border-bottom: 1px solid rgba(220, 232, 255, 0.1);
}

.lay--top {
  align-items: start;
}

.lay-name {
  font-size: var(--fs-sm);
  color: var(--muted-color);
  padding-top: 3px;
}

.c-base {
  color: #d5deec;
}
.c-star {
  color: var(--warn-color);
}
.c-etc {
  color: #b79ae0;
}
.c-add {
  color: #7fd4c8;
}

.lay-main {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.lay-main.row {
  flex-direction: row;
}

.lay-wrap {
  flex-wrap: wrap;
  gap: 6px 8px;
}

.lay-note {
  font-size: 10px;
}

.lay-hint {
  margin: 0;
}

.lay-sum {
  text-align: right;
  font-size: var(--fs-sm);
  color: #8d9ab8;
  font-variant-numeric: tabular-nums;
  padding-top: 3px;
}

.lay-rank {
  font-weight: 700;
}

.pips {
  display: flex;
  gap: 2px;
}

.pip {
  width: 13px;
  height: 13px;
  padding: 0;
  border-radius: 3px;
  border: 1px dashed rgba(220, 232, 255, 0.4);
  background: none;
  cursor: pointer;
}

.pip.on {
  border: 1px solid var(--accent-color);
  background: var(--accent-color);
}

/* 白金鎚多開的格子：金色框，一眼看得出哪幾格是敲出來的 */
.pip--hammer {
  border-color: #e6c766;
}

.pip--hammer.on {
  border-color: #e6c766;
  background: #e6c766;
}

.pip:disabled {
  cursor: default;
}

.stat-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 4px 2px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background: var(--input-bg);
  font-size: var(--fs-sm);
}

.stat-input {
  width: 48px;
  border: 0;
  border-bottom: 1px solid var(--accent-color);
  background: none;
  outline: none;
  text-align: right;
  font-weight: 700;
}

.stat-x {
  border: 0;
  background: none;
  color: var(--faint-color);
  cursor: pointer;
}

.stat-add {
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  border: 1px dashed rgba(127, 183, 236, 0.6);
  background: none;
  color: var(--accent-color);
  font-size: var(--fs-sm);
  cursor: pointer;
}

.star-group {
  display: inline-flex;
  padding: 1px 3px;
  border-radius: 5px;
  border: 1px solid var(--border-soft);
  background: rgba(66, 72, 109, 0.45);
}

.star {
  width: 15px;
  padding: 0;
  border: 0;
  background: none;
  font-size: 13px;
  line-height: 1.3;
  color: rgba(220, 232, 255, 0.25);
  cursor: pointer;
}

.star.on {
  color: var(--warn-color);
}

.star:disabled {
  cursor: default;
}

.star-count {
  margin-left: 4px;
  color: var(--warn-color);
}

.slots {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.slot,
.line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 26px;
  padding: 4px 9px;
  border-radius: var(--radius-sm);
  border: 1px dashed rgba(220, 232, 255, 0.22);
  background: rgba(66, 72, 109, 0.3);
  font-size: var(--fs-sm);
  text-align: left;
  cursor: pointer;
}

.slot > b {
  margin-left: auto;
}

.slot.filled,
.line {
  border-style: solid;
  border-color: var(--border-color);
  background: var(--input-bg);
}

.line {
  cursor: default;
}

.slot.target {
  border: 1px dashed var(--accent-color);
  background: rgba(127, 183, 236, 0.16);
}

.grade {
  display: inline-flex;
  gap: 1.5px;
}

.grade i {
  width: 4px;
  height: 9px;
  border-radius: 1px;
  background: rgba(220, 232, 255, 0.14);
}

.grade i.on {
  background: var(--warn-color);
}

.side {
  padding: 10px;
  border-radius: var(--radius-sm);
  background: rgba(40, 47, 78, 0.5);
  /* 內容短的時候貼著上緣、不要撐滿整欄；內容長的時候最高就是這一欄，超過自己捲 */
  align-self: start;
  max-height: 100%;
}

.side-title {
  font-size: var(--fs-sm);
  font-weight: 700;
  color: var(--muted-color);
}

.side-sub {
  margin: 2px 0 0;
}

.side-power {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-top: 6px;
  font-size: 20px;
  font-weight: 700;
}

.side-power small {
  font-size: var(--fs-lg);
}

.side-rows {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-top: 8px;
}

.side-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  margin-top: 6px;
  font-size: var(--fs-sm);
}

.side-rows .side-row {
  margin-top: 0;
}

.side-sep {
  height: 1px;
  margin: 10px 0;
  background: rgba(220, 232, 255, 0.16);
}

.side-price {
  margin-top: 6px;
  gap: 6px;
}

.seg {
  display: inline-flex;
  padding: 2px;
  border-radius: 6px;
  border: 1px solid var(--border-soft);
  background: rgba(27, 37, 66, 0.7);
}

.seg button {
  padding: 2px 9px;
  border: 0;
  border-radius: 4px;
  background: none;
  font-size: 10px;
  font-weight: 700;
  color: #8d9ab8;
  cursor: pointer;
}

.seg button.on {
  background: var(--accent-color);
  color: var(--accent-ink);
}

.mat-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.mat-row--top {
  align-items: flex-start;
}

.mat-label {
  flex: 0 0 76px;
  font-size: var(--fs-sm);
  color: var(--muted-color);
  padding-top: 4px;
}

.rank-tile {
  padding: 4px 16px;
  border-radius: var(--radius-sm);
  border: 1px solid currentColor;
  background: color-mix(in srgb, currentColor 16%, transparent);
  font-size: var(--fs-sm);
  font-weight: 700;
  cursor: pointer;
}

.rank-tile.on {
  border-width: 2px;
  background: color-mix(in srgb, currentColor 30%, transparent);
}

.rank-tile.rank-legendary {
  color: var(--rank-legendary);
}
.rank-tile.rank-unique {
  color: var(--rank-unique);
}
.rank-tile.rank-epic {
  color: var(--rank-epic);
}
.rank-tile.rank-rare {
  color: var(--rank-rare);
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

.mat-lines {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-bottom: 5px;
}

.mat-rank {
  flex: 0 0 40px;
  font-size: 10px;
  font-weight: 700;
}

.mat-more {
  margin: 6px 0;
}

.price3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
  margin-top: 6px;
}

.price3-card {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  min-width: 0;
}

.price3-card.on {
  border-color: var(--accent-color);
  background: rgba(127, 183, 236, 0.16);
}

.price3-card small {
  font-size: 10px;
}

.mat-scrolls {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 5px;
  margin-top: 6px;
}

.scroll-opt {
  align-items: flex-start;
  text-align: left;
}

.scroll-price {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.scroll-price.mine {
  color: var(--accent-color) !important;
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-color);
}

.warn-text {
  color: var(--warn-color);
}

.roll-select {
  padding: 0 2px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--input-bg);
  color: inherit;
  font-size: 11px;
}

.price-pop {
  width: 260px;
}

.price-pop-row {
  gap: 6px;
  padding: 4px 6px;
}

.mat-flames {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(118px, 1fr));
  gap: 5px;
}

.opt {
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background: var(--input-bg);
  font-size: var(--fs-sm);
  cursor: pointer;
}

.opt:hover:not(:disabled) {
  border-color: var(--accent-color);
}

.opt.on {
  border-color: var(--accent-color);
  box-shadow: 0 0 0 2px rgba(127, 183, 236, 0.25);
}

.opt--minor {
  opacity: 0.8;
}

.opt--off {
  opacity: 0.35;
  cursor: default;
}

.opt--tall {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
}

.opt--tall small {
  font-size: 10px;
  color: var(--muted-color);
}

.opt--tall small.good {
  color: var(--good-color);
}

.grade-tile {
  padding: 4px 13px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background: var(--input-bg);
  font-size: var(--fs-sm);
  font-weight: 700;
  cursor: pointer;
}

.grade-tile.on {
  border: 2px solid var(--warn-color);
  background: rgba(226, 176, 106, 0.3);
  color: var(--warn-color);
}

.held {
  display: flex;
  align-items: center;
  gap: 10px;
  width: fit-content;
  margin-top: 12px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  border: 1px dashed var(--accent-color);
  background: rgba(127, 183, 236, 0.1);
  font-size: var(--fs-sm);
}

.held b {
  color: var(--accent-color);
}
</style>
