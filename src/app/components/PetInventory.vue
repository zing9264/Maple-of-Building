<script setup lang="ts">
// 物品欄的寵物版：選了寵物格或寵物裝備格之後，這裡列出能放進去的。
//
// 自己的排前面；下面是別隻同步過的角色的 —— 看得到、比得出差多少，
// 要用就複製一份過來（不直接引用別人的存檔）。
import { computed, ref } from 'vue'
import { assignSlot } from '../core/inventory'
import { formatPercent } from '../core/itemView'
import { PET_SLOT_LABEL, petOptionText, petSlotKind, type PetItem } from '../core/pets'
import { useGameStore, type SetId } from '../stores/game'
import { useColumns } from '../composables/useColumns'
import { draggingPet } from '../composables/usePetDrag'

const props = defineProps<{ setId: SetId; petSlot: string }>()

const game = useGameStore()
const columns = useColumns()

const kind = computed(() => petSlotKind(props.petSlot))
const map = computed(() => game.petMapFor(props.setId))
const base = computed(() => columns.sets.value[props.setId]?.power ?? 0)

function deltaOf(item: PetItem, foreign: boolean): number {
  const next = columns.powerIfPets(
    props.setId,
    assignSlot(map.value, props.petSlot, item.id),
    foreign ? [item] : [],
  )
  return next !== null && base.value ? next / base.value - 1 : 0
}

const mine = computed(() =>
  game.petItems
    .filter((item) => item.kind === kind.value)
    .map((item) => {
      const placed = Object.entries(map.value).find(([, id]) => id === item.id)?.[0] ?? ''
      return {
        item,
        placed,
        here: placed === props.petSlot,
        worn: Object.values(game.petWorn).includes(item.id),
        delta: deltaOf(item, false),
      }
    })
    .sort((a, b) => b.delta - a.delta),
)

const others = computed(() =>
  game.otherPetItems
    .filter((entry) => entry.item.kind === kind.value)
    .map((entry) => ({
      ...entry,
      // 別隻角色的 id 會跟自己的撞（大家都有 pet:0），試算時換一個不會撞的
      delta: deltaOf({ ...entry.item, id: `preview:${entry.owner}:${entry.item.id}` }, true),
    }))
    .sort((a, b) => b.delta - a.delta),
)

const deltaText = (ratio: number): string =>
  Math.abs(ratio) < 0.00005 ? '' : formatPercent(ratio, 2)

function equip(item: PetItem): void {
  game.equipPet(props.setId, props.petSlot, item.id)
}

/** 從別隻角色複製一份；wear＝順便放進這一格 */
function adopt(owner: string, item: PetItem, wear: boolean): void {
  const copy = game.copyPet(item.id, owner)
  if (copy && wear) game.equipPet(props.setId, props.petSlot, copy.id)
}

// ── 寵物裝備可以改數值（衝卷）──
const editingId = ref('')
const EDITABLE = ['攻擊力', '魔法攻擊力'] as const

const optionValue = (item: PetItem, type: string): string =>
  item.options.find((option) => option.type === type)?.value ?? ''

function setOption(item: PetItem, type: string, raw: string): void {
  const value = Math.max(0, Math.floor(Number(raw) || 0))
  const rest = item.options.filter((option) => option.type !== type)
  game.updatePet({
    ...item,
    options: value ? [...rest, { type, value: String(value) }] : rest,
  })
}

function copyMine(item: PetItem): void {
  const copy = game.copyPet(item.id)
  if (copy && copy.kind === 'gear') editingId.value = copy.id
}
</script>

<template>
  <div class="pets">
    <div class="row">
      <span class="hint pets-inline">
        雙擊或拖到格子上＝放進「{{ PET_SLOT_LABEL[petSlot] }}」。
        {{
          kind === 'pet'
            ? '寵物本身沒有數值，但帶幾隻會影響套組攻擊力（1／2／3 隻＝8／18／36）。'
            : '寵物裝備要那一格有寵物才會生效。'
        }}
      </span>
      <span class="grow"></span>
      <button
        v-if="map[petSlot]"
        type="button"
        class="btn btn--sm"
        @click="game.unequipPet(setId, petSlot)"
      >
        清空這一格
      </button>
    </div>

    <p v-if="!mine.length" class="hint">
      你這隻沒有{{ kind === 'pet' ? '寵物' : '寵物裝備' }}。下面可以從別隻角色拿。
    </p>

    <div
      v-for="row in mine"
      :key="row.item.id"
      class="pets-row"
      :class="{ here: row.here }"
      draggable="true"
      @dragstart="draggingPet = row.item"
      @dragend="draggingPet = null"
      @dblclick="equip(row.item)"
    >
      <img v-if="row.item.icon" :src="row.item.icon" alt="" />
      <span v-else></span>
      <div class="pets-main">
        <div class="pets-name">
          <span v-if="row.item.locked" title="同步來的，唯讀">🔒</span>
          <b>{{ row.item.name }}</b>
          <span v-if="row.worn" class="tag">身上</span>
          <span v-if="row.item.from" class="tag">從 {{ row.item.from }} 複製</span>
          <span v-if="row.placed" class="tag tag--accent">
            在{{ row.here ? '這一格' : PET_SLOT_LABEL[row.placed] }}
          </span>
        </div>
        <div v-if="kind === 'gear'" class="pets-stats">
          {{ petOptionText(row.item) || '（沒有數值）' }}
        </div>
        <div v-if="editingId === row.item.id && !row.item.locked" class="pets-edit" @dblclick.stop>
          <label v-for="type in EDITABLE" :key="type">
            <span>{{ type }}</span>
            <input
              class="input"
              type="number"
              min="0"
              :value="optionValue(row.item, type)"
              @change="setOption(row.item, type, ($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>
      </div>
      <b class="num pets-delta" :class="{ bad: row.delta < 0 }">{{ deltaText(row.delta) }}</b>
      <div class="pets-actions">
        <button v-if="!row.here" type="button" class="btn btn--sm" @click="equip(row.item)">
          放進去
        </button>
        <button
          v-if="kind === 'gear' && !row.item.locked"
          type="button"
          class="btn btn--sm"
          @click="editingId = editingId === row.item.id ? '' : row.item.id"
        >
          {{ editingId === row.item.id ? '收起' : '改數值' }}
        </button>
        <button
          v-if="kind === 'gear'"
          type="button"
          class="btn btn--sm"
          @click="copyMine(row.item)"
        >
          複製來改
        </button>
        <button
          v-if="!row.item.locked"
          type="button"
          class="btn btn--sm"
          @click="game.removePet(row.item.id)"
        >
          刪
        </button>
      </div>
    </div>

    <!-- 別隻角色的 -->
    <template v-if="others.length">
      <div class="pets-head">其他角色的{{ kind === 'pet' ? '寵物' : '寵物裝備' }}</div>
      <div
        v-for="entry in others"
        :key="`${entry.owner}|${entry.item.id}`"
        class="pets-row pets-row--other"
        @dblclick="adopt(entry.owner, entry.item, true)"
      >
        <img v-if="entry.item.icon" :src="entry.item.icon" alt="" />
        <span v-else></span>
        <div class="pets-main">
          <div class="pets-name">
            <b>{{ entry.item.name }}</b>
            <span class="tag">{{ entry.owner }}</span>
          </div>
          <div v-if="kind === 'gear'" class="pets-stats">
            {{ petOptionText(entry.item) || '（沒有數值）' }}
          </div>
        </div>
        <b class="num pets-delta" :class="{ bad: entry.delta < 0 }">{{ deltaText(entry.delta) }}</b>
        <div class="pets-actions">
          <button type="button" class="btn btn--sm" @click="adopt(entry.owner, entry.item, true)">
            複製並放進去
          </button>
          <button type="button" class="btn btn--sm" @click="adopt(entry.owner, entry.item, false)">
            只複製
          </button>
        </div>
      </div>
      <p class="hint">複製過來的是你的一份，怎麼改、怎麼刪都不會動到原主。</p>
    </template>
  </div>
</template>

<style scoped>
.pets {
  display: grid;
  gap: 4px;
}

.pets-inline {
  margin: 0;
}

.pets-head {
  margin-top: 8px;
  color: var(--accent-color);
  font-size: var(--fs-sm);
}

.pets-row {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  cursor: grab;
}

.pets-row--other {
  cursor: default;
  background: rgba(66, 72, 109, 0.3);
}

.pets-row.here {
  border-color: var(--accent-color);
  background: rgba(127, 183, 236, 0.16);
}

.pets-row > img {
  width: 28px;
  height: 28px;
  object-fit: contain;
  image-rendering: pixelated;
}

.pets-name {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.pets-stats {
  font-size: var(--fs-sm);
  color: var(--good-color);
}

.pets-delta {
  min-width: 64px;
  text-align: right;
  color: var(--good-color);
}

.pets-delta.bad {
  color: var(--warn-color);
}

.pets-actions {
  display: flex;
  gap: 3px;
}

.pets-edit {
  display: flex;
  gap: 8px;
  margin-top: 4px;
  cursor: default;
}

.pets-edit label {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fs-sm);
  color: var(--muted-color);
}

.pets-edit .input {
  width: 70px;
}
</style>
