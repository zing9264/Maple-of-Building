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
import { flameOption, layerRules, starOption, withStars } from '../core/recipe'
import { slotLabel } from '../core/slots'
import { useCraftStore } from '../stores/craft'
import { useColumns } from '../composables/useColumns'

const craft = useCraftStore()
const columns = useColumns()

const draft = computed(() => craft.draft)
const recipe = computed(() => craft.draft?.recipe ?? null)
const rules = computed(() => (recipe.value ? layerRules(recipe.value) : null))
const statSlots = computed(() => columns.worn.value?.slots ?? null)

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
  if (event.key === 'Escape') held.value = null
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

// ── 材料區 ──

type Tab = 'main' | 'additional' | 'flame'
const tab = ref<Tab>('main')
const showOthers = ref(false)

const tabs = computed(() => {
  const r = rules.value
  if (!r) return []
  return [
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
  if (!recipe.value || !statSlots.value || tab.value === 'flame') return null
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
  if (!r || r.flame.manual) return
  const current = held.value
  if (current?.kind === 'flame') {
    const lines = [...r.flame.lines]
    lines[Math.min(index, lines.length)] = { type: current.type, grade: current.grade }
    r.flame.lines = lines.slice(0, MAX_FLAME_LINES)
    return
  }
  if (r.flame.lines[index]) r.flame.lines = r.flame.lines.filter((_, i) => i !== index)
}

// ── 卷軸：v1 不碰卷軸資料庫，直接填「這層總共加了什麼」──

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

/** 卷軸動了，星力那層要跟著重算（星力的加成吃卷軸的數值） */
function onLayerChanged(): void {
  if (recipe.value?.star.fixed) recipe.value.star.fixed = null
}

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
    <section class="card">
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
                <span class="pips">
                  <button
                    v-for="n in recipe.scroll.total"
                    :key="n"
                    type="button"
                    class="pip"
                    :class="{ on: n <= recipe.scroll.used }"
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
            <span class="lay-sum">自行輸入</span>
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
          <div class="side-title">自己做要花</div>
          <p class="hint side-sub">
            期望方塊、氣息、週數：<b>還沒提供</b>。機率模型還沒做，而且罕見與傳說階的權重資料還沒抓齊
            —— 寧可空著，也不放一個猜的數字。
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
    <section v-if="tabs.length" class="card">
      <div class="row">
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
      </div>

      <!-- 潛能／附加潛能 -->
      <template v-if="tab !== 'flame' && pool">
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

      <div v-if="held" class="held">
        <b>手上拿著</b>
        <span>{{ heldText }}</span>
        <span class="muted">點上面要放的位置 · Esc 放回</span>
      </div>
    </section>
  </div>
</template>

<style scoped>
.craft {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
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
  gap: 14px;
  margin-top: 10px;
}

@media (max-width: 1200px) {
  .craft-body {
    grid-template-columns: minmax(0, 1fr);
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
  align-self: start;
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
