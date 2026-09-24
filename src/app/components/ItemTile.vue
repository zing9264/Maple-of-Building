<script setup lang="ts">
// 一格道具。裝備格與物品欄共用。
//
// 一個視覺只講一件事：
//   框色      互動狀態（藍＝選取中、虛線＝空的、綠＝這一組正穿著）
//   右上磁條  潛能（上排）與附加潛能（下排），實心＝對戰鬥力有用的詞、空心＝雜項
//   左上      來源（鎖＝同步的身上那件，P2／P3＝遊戲另外兩組 preset）
//   左下      市價　　右下　換上去的戰鬥力差
import { computed } from 'vue'
import type { StatSlots } from '@/building/core/powerDelta'
import type { AppItem } from '../core/inventory'
import { additionalMarks, potentialMarks, type ItemMarks } from '../core/itemView'

const props = defineProps<{
  item?: AppItem | null
  label?: string
  slots?: StatSlots | null
  selected?: boolean
  /** 這一組 SET 正穿著這件 */
  equipped?: boolean
  readonly?: boolean
  /** 換上去的戰鬥力差，已格式化（+4.8%） */
  delta?: string
  draggable?: boolean
  /** 左上的來源標記（鎖／P2）。物品欄要，裝備格上全是同一個標記就只是雜訊 */
  origin?: boolean
  /** 這一格被別的道具佔走了（套服佔掉褲子那一格）—— 空著跟被佔走是兩回事 */
  blockedBy?: string
}>()

const marks = computed<{ main: ItemMarks; bonus: ItemMarks } | null>(() => {
  if (!props.item || !props.slots) return null
  return {
    main: potentialMarks(props.item.api, props.slots),
    bonus: additionalMarks(props.item.api, props.slots),
  }
})

const star = computed(() => Number(props.item?.api.starforce ?? 0))
const priceText = computed(() => {
  const price = props.item?.price
  if (!price) return ''
  return price.unit === 'meso' ? `${price.amount}億` : `${price.amount}`
})
</script>

<template>
  <div
    class="tile"
    :class="{
      'tile--empty': !item,
      'tile--selected': selected,
      'tile--equipped': equipped,
      'tile--readonly': readonly,
      'tile--blocked': !item && !!blockedBy,
    }"
    :draggable="draggable && !!item"
  >
    <template v-if="item">
      <img v-if="item.api.item_icon" :src="item.api.item_icon" alt="" class="tile-icon" />
      <span v-else class="tile-name">{{ item.api.item_name }}</span>

      <span v-if="marks" class="tile-marks">
        <span v-for="(row, index) in [marks.main, marks.bonus]" :key="index" class="tile-mark-row">
          <span
            v-for="(line, i) in row.lines"
            :key="i"
            class="tile-seg"
            :class="[line.rank ? `rank-${line.rank}` : '', { hollow: !line.useful }]"
            :title="`${line.text}${line.guessed ? '（查不到這條的階級，用整件的）' : ''}`"
          ></span>
        </span>
      </span>

      <span v-if="origin && item.locked" class="tile-origin tile-origin--locked">
        <svg
          width="9"
          height="9"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.6"
        >
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
        P{{ item.preset }}
      </span>
      <span v-else-if="origin && item.kind === 'preset'" class="tile-origin"
        >P{{ item.preset }}</span
      >

      <span v-if="priceText" class="tile-price">{{ priceText }}</span>
      <span v-else-if="star" class="tile-star">★{{ star }}</span>
      <span
        v-if="delta"
        class="tile-delta"
        :class="{ good: delta.startsWith('+'), bad: delta.startsWith('−') }"
        >{{ delta }}</span
      >
    </template>
    <span
      v-else-if="blockedBy"
      class="tile-label tile-blocked"
      :title="`${blockedBy} 佔掉了這一格`"
    >
      {{ blockedBy }}
    </span>
    <span v-else class="tile-label">{{ label }}</span>
  </div>
</template>

<style scoped>
.tile {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 1;
  min-width: 0;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background: var(--input-bg);
  cursor: pointer;
  user-select: none;
}

.tile:hover {
  border-color: rgba(127, 183, 236, 0.7);
}

.tile--blocked {
  border-style: solid;
  opacity: 0.55;
}

.tile-blocked {
  font-size: 10px;
  line-height: 1.15;
  text-align: center;
  color: var(--muted-color);
}

.tile--empty {
  border-style: dashed;
  border-color: rgba(220, 232, 255, 0.2);
  background: rgba(66, 72, 109, 0.22);
}

.tile--equipped {
  border-color: var(--good-color);
}

.tile--selected {
  border: 2px solid var(--accent-color);
  background: rgba(127, 183, 236, 0.2);
  box-shadow: 0 0 0 3px rgba(127, 183, 236, 0.22);
}

.tile--readonly {
  opacity: 0.62;
  cursor: default;
}

.tile-icon {
  width: 62%;
  height: 62%;
  object-fit: contain;
  image-rendering: pixelated;
  pointer-events: none;
}

.tile-name,
.tile-label {
  padding: 0 3px;
  font-size: 10px;
  line-height: 1.15;
  text-align: center;
  color: #c8d4e8;
  overflow: hidden;
}

.tile-label {
  color: #6d7a9c;
}

.tile-marks {
  position: absolute;
  top: 3px;
  right: 3px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  pointer-events: none;
}

.tile-mark-row {
  display: flex;
  gap: 1.5px;
}

.tile-seg {
  width: 8px;
  height: 3px;
  border-radius: 2px;
  background: #6d7a9c;
}

.tile-seg.rank-legendary {
  background: var(--rank-legendary);
  color: var(--rank-legendary);
}
.tile-seg.rank-unique {
  background: var(--rank-unique);
  color: var(--rank-unique);
}
.tile-seg.rank-epic {
  background: var(--rank-epic);
  color: var(--rank-epic);
}
.tile-seg.rank-rare {
  background: var(--rank-rare);
  color: var(--rank-rare);
}

.tile-seg.hollow {
  background: transparent;
  border: 1px solid currentColor;
  opacity: 0.5;
}

.tile-origin,
.tile-star,
.tile-price,
.tile-delta {
  position: absolute;
  font-size: 9px;
  line-height: 1.3;
  pointer-events: none;
}

.tile-origin {
  top: 2px;
  left: 3px;
  display: flex;
  align-items: center;
  gap: 2px;
  color: var(--faint-color);
  font-weight: 700;
}

.tile-origin--locked {
  color: var(--good-color);
}

.tile-star,
.tile-price {
  bottom: 2px;
  left: 3px;
  padding: 0 3px;
  border-radius: 3px;
  background: rgba(16, 22, 40, 0.78);
  color: var(--warn-color);
  font-weight: 700;
}

.tile-price {
  color: #c8d4e8;
}

.tile-delta {
  bottom: 2px;
  right: 3px;
  padding: 0 2px;
  border-radius: 3px;
  background: rgba(16, 22, 40, 0.78);
  font-weight: 700;
}
</style>
