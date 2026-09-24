<script setup lang="ts">
// 道具的滑鼠預覽框。裝備頁與規劃頁共用 —— 同一種東西就該長同一個樣子，
// 而且兩份實作遲早會分岔（顏色、階級標示、數值順序都要一致）。
//
// 內容一律從成品（EquipmentItem）攤開：名稱、副標、總數值、潛能、附加潛能。
// 每一頁自己要補的東西（換裝差值、市價、操作提示）走 foot 插槽。
import { computed } from 'vue'
import type { EquipmentItem } from '@/building/services/nexonApi'
import { RANK_LABEL, rankOf, totalSummary } from '../core/itemView'

const props = defineProps<{
  api: EquipmentItem
  /** 名稱下面那一行（部位、幾星、這一階做了什麼…） */
  subtitle?: string
  /** 游標旁的錨點（fixed 座標） */
  x: number
  y: number
  /**
   * 空間不夠時往左／往上翻。用 CSS transform 翻，不用算的 ——
   * 框的高度隨內容變（潛能幾條、有沒有附加），估出來的高度一定會偏。
   */
  flipX?: boolean
  flipY?: boolean
}>()

const lines = computed(() => {
  const pick = (values: Array<string | null | undefined>) =>
    values.filter((value): value is string => Boolean(value))
  return {
    summary: totalSummary(props.api),
    rank: rankOf(props.api.potential_option_grade),
    main: pick([
      props.api.potential_option_1,
      props.api.potential_option_2,
      props.api.potential_option_3,
    ]),
    bonusRank: rankOf(props.api.additional_potential_option_grade),
    bonus: pick([
      props.api.additional_potential_option_1,
      props.api.additional_potential_option_2,
      props.api.additional_potential_option_3,
    ]),
  }
})
</script>

<template>
  <div
    class="pop tip"
    :style="{
      left: `${x}px`,
      top: `${y}px`,
      transform: `translate(${flipX ? '-100%' : '0'}, ${flipY ? '-100%' : '0'})`,
    }"
  >
    <div class="tip-name">{{ api.item_name }}</div>
    <div v-if="subtitle" class="hint tip-sub">{{ subtitle }}</div>
    <div class="tip-sep"></div>
    <div class="tip-summary">{{ lines.summary.join('　') || '（沒有數值）' }}</div>
    <template v-if="lines.main.length">
      <div class="tip-rank" :class="lines.rank ? `rank-text-${lines.rank}` : ''">
        潛能{{ lines.rank ? `（${RANK_LABEL[lines.rank]}）` : '' }}
      </div>
      <div v-for="(line, i) in lines.main" :key="`m${i}`" class="tip-line">{{ line }}</div>
    </template>
    <template v-if="lines.bonus.length">
      <div class="tip-rank" :class="lines.bonusRank ? `rank-text-${lines.bonusRank}` : ''">
        附加潛能{{ lines.bonusRank ? `（${RANK_LABEL[lines.bonusRank]}）` : '' }}
      </div>
      <div v-for="(line, i) in lines.bonus" :key="`b${i}`" class="tip-line">{{ line }}</div>
    </template>
    <slot name="foot" />
  </div>
</template>

<style scoped>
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
</style>
