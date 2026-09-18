<script setup lang="ts">
// 靈魂武器的製作台。
//
// 靈魂沒有裝備那五層（卷軸／星力／星火／潛能／附加），只有三樣：階級、等級、烙印。
// 所以不進一般的製作台，自己一個小的：左邊是手上有的靈魂（同步來的帶鎖＋自己做的），
// 右邊編輯選中的那件。每一件旁邊直接標「裝上去戰鬥力差多少」—— 這就是它存在的理由。
import { computed, ref, watch } from 'vue'
import { formatPercent, formatPower } from '../core/itemView'
import {
  SOUL_OPTION_KINDS,
  parseSoulOption,
  resonanceAttack,
  soulOptionText,
  type SoulItem,
} from '../core/soul'
import { useGameStore } from '../stores/game'
import { useColumns } from '../composables/useColumns'

const emit = defineEmits<{ close: [] }>()

const game = useGameStore()
const columns = useColumns()

const souls = computed(() => game.active?.souls ?? [])
const equippedId = computed(() => game.active?.soulId ?? '')
const basePower = computed(() => columns.worn.value?.power ?? 0)

const editingId = ref(equippedId.value)
const editing = computed(() => souls.value.find((soul) => soul.id === editingId.value) ?? null)

// 編輯欄位是草稿；帶鎖的那件只能看
const name = ref('')
const grade = ref(1)
const level = ref(1)
const kind = ref('')
const amount = ref(0)

watch(
  editing,
  (soul) => {
    if (!soul) return
    const parsed = parseSoulOption(soul.option)
    name.value = soul.name
    grade.value = soul.grade || 1
    level.value = soul.level || 1
    kind.value = parsed.label
    amount.value = parsed.value
  },
  { immediate: true },
)

const draft = computed<SoulItem | null>(() =>
  editing.value
    ? {
        ...editing.value,
        name: name.value.trim() || '自己做的靈魂',
        grade: Math.max(1, Math.min(10, Math.floor(grade.value) || 1)),
        level: Math.max(1, Math.min(100, Math.floor(level.value) || 1)),
        option: kind.value ? soulOptionText(kind.value, Number(amount.value) || 0) : '',
      }
    : null,
)

function deltaOf(soul: SoulItem | null): { power: number; ratio: number } | null {
  const power = columns.powerWithSoul(soul)
  if (power === null || !basePower.value) return null
  return { power: power - basePower.value, ratio: power / basePower.value - 1 }
}

const deltaText = (soul: SoulItem | null): string => {
  const delta = deltaOf(soul)
  if (!delta) return ''
  if (Math.abs(delta.ratio) < 0.00005) return '±0'
  return `${formatPercent(delta.ratio)}（${delta.power > 0 ? '+' : ''}${formatPower(delta.power)}）`
}

function addNew(): void {
  const source = editing.value
  const soul: SoulItem = {
    id: `soul:${Date.now().toString(36)}`,
    locked: false,
    name: source ? `${source.name}（改）` : '自己做的靈魂',
    grade: source?.grade || 1,
    level: source?.level || 1,
    option: source?.option ?? '',
  }
  game.upsertSoul(soul)
  editingId.value = soul.id
}

function save(): void {
  if (draft.value && !draft.value.locked) game.upsertSoul(draft.value)
}

function remove(): void {
  if (!editing.value || editing.value.locked) return
  const id = editing.value.id
  editingId.value = souls.value.find((soul) => soul.id !== id)?.id ?? ''
  game.removeSoul(id)
}
</script>

<template>
  <div class="bench-backdrop" @click.self="emit('close')">
    <div class="bench card" role="dialog" aria-label="靈魂武器製作台">
      <div class="row">
        <h3 class="card-title bench-title">靈魂武器</h3>
        <span class="hint bench-inline">角色層級 —— 不隨 SET 1／2／3 切換，換武器也還在</span>
        <span class="grow"></span>
        <button type="button" class="btn btn--sm" @click="emit('close')">關閉</button>
      </div>

      <div class="bench-body">
        <!-- 左：手上有的 -->
        <div class="bench-list">
          <p v-if="!souls.length" class="hint">
            這隻角色沒有啟用靈魂武器。可以自己做一件來看差多少。
          </p>
          <button
            v-for="soul in souls"
            :key="soul.id"
            type="button"
            class="bench-item"
            :class="{ on: soul.id === editingId }"
            @click="editingId = soul.id"
          >
            <span class="bench-item-name">
              <span v-if="soul.locked" title="同步來的，唯讀">🔒</span>
              {{ soul.name }}
              <span v-if="soul.id === equippedId" class="tag tag--accent">裝著</span>
            </span>
            <small
              >階 {{ soul.grade }} · Lv.{{ soul.level }} · {{ soul.option || '沒有烙印' }}</small
            >
            <small v-if="soul.id !== equippedId" class="bench-delta">
              換上：{{ deltaText(soul) }}
            </small>
          </button>
          <button type="button" class="btn btn--sm" @click="addNew">
            ＋ {{ editing ? '複製這件來改' : '做一件' }}
          </button>
        </div>

        <!-- 右：編輯 -->
        <div v-if="editing && draft" class="bench-edit">
          <p v-if="editing.locked" class="hint">
            這件是同步來的，不能改。要試別的烙印，按左邊「複製這件來改」。
          </p>
          <label class="bench-field">
            <span>名字</span>
            <input v-model="name" class="input" :disabled="editing.locked" @change="save" />
          </label>
          <div class="bench-two">
            <label class="bench-field">
              <span>階級（1~10）</span>
              <input
                v-model.number="grade"
                class="input"
                type="number"
                min="1"
                max="10"
                :disabled="editing.locked"
                @change="save"
              />
            </label>
            <label class="bench-field">
              <span>等級（1~100）</span>
              <input
                v-model.number="level"
                class="input"
                type="number"
                min="1"
                max="100"
                :disabled="editing.locked"
                @change="save"
              />
            </label>
          </div>
          <div class="bench-two">
            <label class="bench-field">
              <span>烙印</span>
              <select v-model="kind" class="input" :disabled="editing.locked" @change="save">
                <option value="">沒有</option>
                <option v-for="entry in SOUL_OPTION_KINDS" :key="entry.label" :value="entry.label">
                  {{ entry.label }} %
                </option>
              </select>
            </label>
            <label class="bench-field">
              <span>數值 %</span>
              <input
                v-model.number="amount"
                class="input"
                type="number"
                min="0"
                :disabled="editing.locked || !kind"
                @change="save"
              />
            </label>
          </div>

          <div class="bench-facts">
            <div>
              <span>共鳴 攻擊力／魔力</span>
              <b class="num">+{{ resonanceAttack(draft.level) }}</b>
            </div>
            <p class="hint">
              共鳴的攻擊力遊戲列在提示框的「技能」那一行，跟著你抄的技能行一起處理，
              所以改等級<b>不會</b>改變這裡的戰鬥力。會變的只有烙印。
            </p>
            <div>
              <span>跟現在裝著的比</span>
              <b class="num">{{ draft.id === equippedId ? '—' : deltaText(draft) }}</b>
            </div>
          </div>

          <div class="row">
            <button
              type="button"
              class="btn"
              :disabled="draft.id === equippedId"
              @click="(save(), game.selectSoul(draft.id))"
            >
              {{ draft.id === equippedId ? '已經裝著' : '裝上這件' }}
            </button>
            <span class="grow"></span>
            <button v-if="!editing.locked" type="button" class="btn btn--sm" @click="remove">
              刪掉這件
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bench-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(10, 12, 24, 0.6);
}

.bench {
  /* 不用 vw／vh：介面縮放（zoom）會把它再放大一次，超出視窗 */
  width: min(720px, 100%);
  max-height: 100%;
  overflow: auto;
}

.bench-title {
  margin: 0;
}

.bench-inline {
  margin: 0;
}

.bench-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
  gap: var(--space-5);
  margin-top: 8px;
}

.bench-list,
.bench-edit {
  display: grid;
  gap: 6px;
  align-content: start;
}

.bench-item {
  display: grid;
  gap: 1px;
  padding: 6px 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  color: var(--text-color);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.bench-item.on {
  border-color: var(--accent-color);
  background: rgba(127, 183, 236, 0.18);
}

.bench-item small {
  color: var(--muted-color);
  font-size: var(--fs-sm);
}

.bench-item .bench-delta {
  color: var(--good-color);
}

.bench-item-name {
  display: flex;
  align-items: center;
  gap: 5px;
}

.bench-field {
  display: grid;
  gap: 2px;
  font-size: var(--fs-sm);
  color: var(--muted-color);
}

.bench-two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.bench-facts {
  display: grid;
  gap: 4px;
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  background: rgba(30, 34, 52, 0.7);
  font-size: var(--fs-sm);
}

.bench-facts > div {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
</style>
