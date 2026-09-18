<script setup lang="ts">
// 強度比對表：身上／SET1／SET2／SET3 四欄同時比。
//
// 回答的問題只有一個：「我換了這幾件，到底變強多少」。所以戰鬥力先給絕對值
// （+1616萬9819 比 +4.8% 有感），百分比降成副標；底下才是拆開的各項。
//
// 無視防禦與爆擊機率**不在戰鬥力公式裡**，所以無視防禦單獨放在最後、標明不進戰鬥力 ——
// 它影響的是打王的實際傷害，要不要堆是玩家自己拿捏的事。
import { computed } from 'vue'
import { formatPercent, formatPower, group } from '../core/itemView'
import { ignoreDefenseAfterSwap, type LoadoutResult } from '../core/model'
import { slotLabel } from '../core/slots'
import { FAM_SLOT_LABEL } from '../core/familiars'
import { PET_SLOT_LABEL, petOptionText } from '../core/pets'
import { SET_IDS, useGameStore, type SetId } from '../stores/game'
import { useColumns } from '../composables/useColumns'

const props = defineProps<{ viewing: SetId }>()
const emit = defineEmits<{ view: [id: SetId] }>()

const game = useGameStore()
const columns = useColumns()

const SET_LABEL: Record<SetId, string> = { set1: 'SET 1', set2: 'SET 2', set3: 'SET 3' }

const worn = computed(() => columns.worn.value)
const results = computed(() => SET_IDS.map((id) => ({ id, result: columns.sets.value[id] })))

interface Row {
  label: string
  note?: string
  pick: (result: LoadoutResult) => number
  suffix?: string
}

const rows = computed<Row[]>(() => {
  const labels = worn.value?.labels
  if (!labels) return []
  return [
    { label: labels.main, pick: (r) => r.stats.main },
    { label: labels.sub, pick: (r) => r.stats.sub },
    { label: labels.attack, pick: (r) => r.stats.attack },
    { label: '傷害', pick: (r) => r.stats.damage, suffix: '%' },
    { label: 'BOSS 傷害', pick: (r) => r.stats.bossDamage, suffix: '%' },
    { label: '爆擊傷害', pick: (r) => r.stats.critDamage, suffix: '%' },
  ]
})

/** 面板上的無視防禦（含所有來源）；SET 欄用「拿掉身上裝備那幾條、疊上新的」推 */
const panelIgnoreDefense = computed(() => {
  const entry = game.active?.sources.stat.find((s) => s.stat_name === '無視防禦率')
  return Number(entry?.stat_value) || 0
})

function ignoreDefenseOf(result: LoadoutResult | null): number | null {
  if (!result || !worn.value) return null
  return ignoreDefenseAfterSwap(
    panelIgnoreDefense.value,
    worn.value.stats.ignoreDefenseParts,
    result.stats.ignoreDefenseParts,
  )
}

function delta(value: number, base: number, suffix = ''): string {
  const diff = Math.round((value - base) * 100) / 100
  if (!diff) return '—'
  return `${diff > 0 ? '+' : '−'}${group(Math.abs(diff))}${suffix}`
}

const deltaClass = (value: number, base: number) => ({
  good: value > base,
  bad: value < base,
  muted: value === base,
})

/**
 * 正在看的那一組 SET 跟身上差在哪幾格。
 *
 * 每一種能換的格子都要比：裝備、萌獸、寵物與寵物裝備。只比裝備的話，
 * 換了寵物裝備戰鬥力變了，這裡卻寫「一樣」（實際發生過）。
 */
const differences = computed(() => {
  const record = game.active
  if (!record) return []
  const out: Array<{ slot: string; from: string; to: string }> = []

  const compare = (
    worn: Record<string, string>,
    map: Record<string, string>,
    label: (slot: string) => string,
    name: (id: string | undefined) => string | undefined,
  ): void => {
    for (const slot of new Set([...Object.keys(worn), ...Object.keys(map)])) {
      if (worn[slot] === map[slot]) continue
      out.push({
        slot: label(slot),
        from: name(worn[slot]) ?? '（空）',
        to: name(map[slot]) ?? '（空）',
      })
    }
  }

  const items = new Map(record.items.map((item) => [item.id, item.api.item_name]))
  compare(record.worn, record.sets[props.viewing], slotLabel, (id) => items.get(id ?? ''))

  const familiars = new Map(game.familiarItems.map((item) => [item.id, item.name]))
  compare(
    game.familiarWorn,
    game.familiarMapFor(props.viewing),
    (slot) => FAM_SLOT_LABEL[slot] ?? slot,
    (id) => familiars.get(id ?? ''),
  )

  const pets = new Map(game.petItems.map((item) => [item.id, item]))
  compare(
    game.petWorn,
    game.petMapFor(props.viewing),
    (slot) => PET_SLOT_LABEL[slot] ?? slot,
    (id) => {
      const item = pets.get(id ?? '')
      if (!item) return undefined
      // 同名的寵物裝備很常見（三件月光水晶鑰匙），帶上數值才分得出換了哪一件
      const stats = petOptionText(item)
      return stats ? `${item.name}（${stats}）` : item.name
    },
  )
  return out
})
</script>

<template>
  <section class="card cmp">
    <h3 class="card-title">強度比對</h3>

    <p v-if="!worn" class="empty">
      認不得這個職業（{{ game.active?.sources.job }}），沒辦法算戰鬥力。
    </p>

    <template v-else>
      <div class="cmp-grid cmp-head">
        <span></span>
        <span class="cmp-col"
          >身上<small>遊戲 P{{ game.active?.presetNo }} · 同步當下</small></span
        >
        <button
          v-for="{ id } in results"
          :key="id"
          type="button"
          class="cmp-col cmp-col--set"
          :class="{ on: id === viewing }"
          @click="emit('view', id)"
        >
          {{ SET_LABEL[id] }}
        </button>
      </div>

      <!-- 戰鬥力：絕對值在上、百分比在下 -->
      <div class="cmp-grid cmp-power">
        <span class="cmp-label">戰鬥力</span>
        <span class="num cmp-power-value">{{ formatPower(worn.power) }}</span>
        <span v-for="{ id, result } in results" :key="id" class="cmp-power-cell">
          <template v-if="result">
            <span class="num cmp-power-value">{{ formatPower(result.power) }}</span>
            <span class="num cmp-power-diff" :class="deltaClass(result.power, worn.power)">
              <template v-if="result.power !== worn.power">
                {{ result.power > worn.power ? '+' : ''
                }}{{ formatPower(result.power - worn.power) }}
                <small>{{ formatPercent(result.power / worn.power - 1) }}</small>
              </template>
              <template v-else>—</template>
            </span>
          </template>
        </span>
      </div>

      <div v-for="row in rows" :key="row.label" class="cmp-grid cmp-row">
        <span class="cmp-label">{{ row.label }}</span>
        <span class="num">{{ group(row.pick(worn)) }}{{ row.suffix }}</span>
        <span v-for="{ id, result } in results" :key="id" class="cmp-cell">
          <template v-if="result">
            <span class="num">{{ group(row.pick(result)) }}{{ row.suffix }}</span>
            <small class="num" :class="deltaClass(row.pick(result), row.pick(worn))">{{
              delta(row.pick(result), row.pick(worn), row.suffix)
            }}</small>
          </template>
        </span>
      </div>

      <!-- 終傷：一條，底下給乘算因素 -->
      <div class="cmp-grid cmp-row">
        <span class="cmp-label">終傷<small>只算武器與萌獸</small></span>
        <span class="cmp-final">
          <span>武器 {{ worn.stats.weaponFinalDamage ? '×1.1' : '—' }}</span>
          <span>萌獸 {{ worn.stats.familiarFinalDamage }}%</span>
        </span>
        <span v-for="{ id, result } in results" :key="id" class="cmp-final">
          <template v-if="result">
            <span
              :class="{
                bad: worn.stats.weaponFinalDamage && !result.stats.weaponFinalDamage,
                good: !worn.stats.weaponFinalDamage && result.stats.weaponFinalDamage,
              }"
              >武器 {{ result.stats.weaponFinalDamage ? '×1.1' : '—' }}</span
            >
            <span>萌獸 {{ result.stats.familiarFinalDamage }}%</span>
          </template>
        </span>
      </div>

      <div class="cmp-grid cmp-row cmp-row--aside">
        <span class="cmp-label">無視防禦<small>不進戰鬥力</small></span>
        <span class="num">{{ group(panelIgnoreDefense) }}%</span>
        <span v-for="{ id, result } in results" :key="id" class="cmp-cell">
          <template v-if="ignoreDefenseOf(result) !== null">
            <span class="num">{{ group(ignoreDefenseOf(result)!) }}%</span>
            <small class="num" :class="deltaClass(ignoreDefenseOf(result)!, panelIgnoreDefense)">{{
              delta(ignoreDefenseOf(result)!, panelIgnoreDefense, '%')
            }}</small>
          </template>
        </span>
      </div>
      <p class="hint">
        無視防禦看你打的王：王的防禦 300% 時要 <b>66.67%</b> 以上才打得出傷害、380% 要
        <b>73.68%</b>；越高越接近滿傷。要不要堆看職業技能給多少，這裡只幫你算換裝後剩多少。
      </p>

      <div
        v-for="{ id, result } in results.filter((entry) => entry.result?.weapon.unknownSet)"
        :key="`w-${id}`"
        class="warn"
      >
        {{ SET_LABEL[id] }} 的武器「{{ result?.weapon.name }}」對不上任何系列，武器校正被跳過，
        戰鬥力會偏高約 3%。
      </div>

      <!-- 差在哪 -->
      <div class="cmp-diff">
        <div class="cmp-diff-title">{{ SET_LABEL[viewing] }} 跟身上差在哪</div>
        <p v-if="!differences.length" class="hint">一樣。把物品欄的道具拖到右邊的格子上試試。</p>
        <div v-for="entry in differences" :key="entry.slot" class="cmp-diff-row">
          <span class="cmp-diff-slot">{{ entry.slot }}</span>
          <span class="muted">{{ entry.from }}</span>
          <span class="muted">→</span>
          <span>{{ entry.to }}</span>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.cmp-grid {
  display: grid;
  grid-template-columns: 92px repeat(4, minmax(0, 1fr));
  gap: 0 8px;
  align-items: start;
}

.cmp-head {
  align-items: end;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border-soft);
}

.cmp-col {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-size: var(--fs-sm);
  font-weight: 700;
  text-align: right;
}

.cmp-col small {
  font-weight: 400;
  font-size: 10px;
  color: var(--faint-color);
}

.cmp-col--set {
  padding: 3px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: none;
  cursor: pointer;
}

.cmp-col--set:hover {
  border-color: var(--border-color);
}

.cmp-col--set.on {
  background: rgba(127, 183, 236, 0.18);
  color: var(--accent-color);
}

.cmp-label {
  display: flex;
  flex-direction: column;
  font-size: var(--fs-sm);
  color: #c8d4e8;
}

.cmp-label small {
  font-size: 9px;
  color: var(--faint-color);
}

.cmp-power {
  padding: 9px 0;
  border-bottom: 1px solid var(--border-soft);
}

.cmp-power > span {
  text-align: right;
}

.cmp-power > .cmp-label {
  text-align: left;
  font-weight: 700;
}

.cmp-power-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}

.cmp-power-value {
  font-size: var(--fs-lg);
  font-weight: 700;
}

.cmp-power-diff {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-size: var(--fs-sm);
  font-weight: 700;
  line-height: 1.3;
}

.cmp-power-diff small {
  font-size: 10px;
  font-weight: 600;
}

.cmp-row {
  padding: 5px 0;
  border-bottom: 1px solid rgba(220, 232, 255, 0.07);
  font-size: var(--fs-sm);
}

.cmp-row > span:not(.cmp-label) {
  text-align: right;
}

.cmp-cell,
.cmp-final {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  line-height: 1.35;
}

.cmp-cell small {
  font-size: 10px;
}

.cmp-final {
  font-size: 10px;
  color: #c8d4e8;
}

.cmp-row--aside {
  opacity: 0.85;
}

.cmp-diff {
  margin-top: 12px;
  padding: 9px 10px;
  border-radius: var(--radius-sm);
  background: var(--sunken-bg);
}

.cmp-diff-title {
  font-size: var(--fs-sm);
  font-weight: 700;
  color: #c8d4e8;
  margin-bottom: 4px;
}

.cmp-diff-row {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr) 14px minmax(0, 1fr);
  gap: 6px;
  padding: 2px 0;
  font-size: var(--fs-sm);
}

.cmp-diff-row > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cmp-diff-slot {
  color: var(--faint-color);
}
</style>
