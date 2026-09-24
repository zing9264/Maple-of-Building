<script setup lang="ts">
// 物品欄的萌獸版：選了萌獸／羈絆格之後，這裡列出所有萌獸道具。
//
// 跟裝備走同一套操作：雙擊或拖到格子上＝放進去，每一隻旁邊標「放進這一格差多少」。
// 同步來的帶鎖、不能改；要試別的詞條就「複製來改」，改的是自己那一份。
import { computed, ref } from 'vue'
import { FAMILIAR_LINE_GROUPS } from '@/building/data/familiarLines'
import { FAM_SLOT_LABEL, familiarLineTexts, type FamiliarItem } from '../core/familiars'
import { formatPercent } from '../core/itemView'
import { useGameStore, type SetId } from '../stores/game'
import { useColumns } from '../composables/useColumns'
import { draggingFamiliar } from '../composables/useFamiliarDrag'

const props = defineProps<{ setId: SetId; famSlot: string }>()

const game = useGameStore()
const columns = useColumns()

const map = computed(() => game.familiarMapFor(props.setId))
const base = computed(() => columns.sets.value[props.setId]?.power ?? 0)

const rows = computed(() =>
  game.familiarItems
    .map((item) => {
      const next = columns.powerIfFamiliar(props.setId, props.famSlot, item.id)
      const placed = Object.entries(map.value).find(([, id]) => id === item.id)?.[0] ?? ''
      return {
        item,
        placed,
        here: placed === props.famSlot,
        worn: Object.values(game.familiarWorn).includes(item.id),
        delta: next !== null && base.value ? next / base.value - 1 : 0,
        lines: familiarLineTexts(item),
      }
    })
    .sort((a, b) => b.delta - a.delta),
)

const deltaText = (ratio: number): string =>
  Math.abs(ratio) < 0.00005 ? '' : formatPercent(ratio, 2)

function equip(item: FamiliarItem): void {
  game.equipFamiliar(props.setId, props.famSlot, item.id)
}

// ── 編輯自己做的 ──
const editingId = ref('')

function copy(item?: FamiliarItem): void {
  const made = game.addFamiliar(item?.id)
  if (made) editingId.value = made.id
}

/** 市價：楓幣以「億」計、現金以「元」計，跟裝備的市價同一套 */
function setPrice(item: FamiliarItem, text: string, unit: 'meso' | 'cash'): void {
  const amount = Number(text)
  game.updateFamiliar({ ...item, price: amount > 0 ? { amount, unit } : undefined })
}

const priceText = (item: FamiliarItem): string =>
  item.price
    ? item.price.unit === 'meso'
      ? `${item.price.amount} 億`
      : `NT$ ${item.price.amount}`
    : ''

function patchLine(item: FamiliarItem, index: number, patch: { name?: string; value?: number }) {
  const lines = item.lines.map((line, i) => (i === index ? { ...line, ...patch } : line))
  game.updateFamiliar({ ...item, lines })
}
</script>

<template>
  <div class="fam">
    <div class="row">
      <span class="hint fam-inline">
        雙擊或拖到格子上＝放進「{{ FAM_SLOT_LABEL[famSlot] }}」。差值是跟這一組 SET 現在比。
        同一隻只能放一格，已經在別格的會對調
      </span>
      <span class="grow"></span>
      <button
        v-if="map[famSlot]"
        type="button"
        class="btn btn--sm"
        @click="game.unequipFamiliar(setId, famSlot)"
      >
        清空這一格
      </button>
      <button type="button" class="btn btn--sm" @click="copy()">＋ 做一隻</button>
    </div>

    <p v-if="!rows.length" class="empty">還沒有任何萌獸。同步會帶回來，或按「做一隻」。</p>

    <div
      v-for="row in rows"
      :key="row.item.id"
      class="fam-row"
      :class="{ here: row.here }"
      draggable="true"
      @dragstart="draggingFamiliar = row.item"
      @dragend="draggingFamiliar = null"
      @dblclick="equip(row.item)"
    >
      <div class="fam-main">
        <div class="fam-name">
          <span v-if="row.item.locked" title="同步來的，唯讀">🔒</span>
          <b>{{ row.item.name }}</b>
          <span v-if="row.worn" class="tag">身上</span>
          <span v-if="row.item.price" class="tag" title="市場看到的價格">{{
            priceText(row.item)
          }}</span>
          <span v-if="row.placed" class="tag tag--accent">
            在{{ row.here ? '這一格' : FAM_SLOT_LABEL[row.placed] }}
          </span>
        </div>
        <div class="fam-lines">
          <span v-for="(line, i) in row.lines" :key="i" :class="{ useful: line.useful }">
            {{ line.text }}
          </span>
          <span v-if="!row.lines.length" class="muted">（還沒有詞條）</span>
        </div>

        <!-- 編輯：只有自己做的 -->
        <div v-if="editingId === row.item.id && !row.item.locked" class="fam-edit" @dblclick.stop>
          <input
            class="input"
            :value="row.item.name"
            placeholder="名字"
            @change="
              game.updateFamiliar({
                ...row.item,
                name: ($event.target as HTMLInputElement).value.trim() || row.item.name,
              })
            "
          />
          <div class="fam-edit-line fam-edit-price">
            <span class="muted">市價</span>
            <input
              class="input num"
              inputmode="decimal"
              :value="row.item.price?.amount ?? ''"
              placeholder="看到就填，留空＝沒有"
              @change="
                setPrice(
                  row.item,
                  ($event.target as HTMLInputElement).value,
                  row.item.price?.unit ?? 'meso',
                )
              "
            />
            <select
              class="input"
              :value="row.item.price?.unit ?? 'meso'"
              @change="
                setPrice(
                  row.item,
                  String(row.item.price?.amount ?? ''),
                  ($event.target as HTMLSelectElement).value as 'meso' | 'cash',
                )
              "
            >
              <option value="meso">億楓幣</option>
              <option value="cash">台幣</option>
            </select>
          </div>
          <div v-for="(line, i) in row.item.lines" :key="i" class="fam-edit-line">
            <select
              class="input"
              :value="line.name"
              @change="patchLine(row.item, i, { name: ($event.target as HTMLSelectElement).value })"
            >
              <option value="">（空）</option>
              <optgroup
                v-for="group in FAMILIAR_LINE_GROUPS"
                :key="group.label"
                :label="group.label"
              >
                <option v-for="def in group.lines" :key="def.name" :value="def.name">
                  {{ def.name }}{{ def.maxValue?.x ? `（滿 ${def.maxValue.x}）` : '' }}
                </option>
              </optgroup>
            </select>
            <input
              class="input"
              type="number"
              min="0"
              :value="line.value || ''"
              placeholder="數值"
              @change="
                patchLine(row.item, i, {
                  value: Number(($event.target as HTMLInputElement).value) || 0,
                })
              "
            />
          </div>
        </div>
      </div>

      <b class="num fam-delta" :class="{ bad: row.delta < 0 }">{{ deltaText(row.delta) }}</b>

      <div class="fam-actions">
        <button v-if="!row.here" type="button" class="btn btn--sm" @click="equip(row.item)">
          放進去
        </button>
        <button
          v-if="!row.item.locked"
          type="button"
          class="btn btn--sm"
          @click="editingId = editingId === row.item.id ? '' : row.item.id"
        >
          {{ editingId === row.item.id ? '收起' : '修改' }}
        </button>
        <button type="button" class="btn btn--sm" @click="copy(row.item)">複製來改</button>
        <button
          v-if="!row.item.locked"
          type="button"
          class="btn btn--sm"
          @click="game.removeFamiliar(row.item.id)"
        >
          刪
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fam {
  display: grid;
  gap: 4px;
}

.fam-inline {
  margin: 0;
}

.fam-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  padding: 5px 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  cursor: grab;
}

.fam-row.here {
  border-color: var(--accent-color);
  background: rgba(127, 183, 236, 0.16);
}

.fam-name {
  display: flex;
  align-items: center;
  gap: 5px;
}

.fam-lines {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
  font-size: var(--fs-sm);
  color: var(--muted-color);
}

.fam-lines .useful {
  color: var(--good-color);
}

.fam-delta {
  min-width: 64px;
  text-align: right;
  color: var(--good-color);
}

.fam-delta.bad {
  color: var(--warn-color);
}

.fam-actions {
  display: flex;
  gap: 3px;
}

.fam-edit {
  display: grid;
  gap: 3px;
  margin-top: 5px;
  cursor: default;
}

.fam-edit-line {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 80px;
  gap: 4px;
}

.fam-edit-price {
  grid-template-columns: auto minmax(0, 1fr) 90px;
  align-items: center;
}
</style>
