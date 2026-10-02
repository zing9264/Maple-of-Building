// 介面縮放：整個畫面等比例放大（字、格子、圖示一起），玩家自己選倍率。
//
// 為什麼用 zoom 而不是只把字體 token 調大：畫面上有六十幾處寫死的尺寸
// （道具格、標籤欄寬、磁條），只放大字會擠出格子。等比例放大才不會破版。
//
// 為什麼這次的 zoom 沒有舊版的問題：舊版是依視窗寬度**自動**鎖 1.5，
// 排版寬永遠只有 1067px、@media 全部失準。這裡是玩家選的固定倍率，
// 視窗拉多寬排版就跟著變寬。
//
// 代價只有一個：zoom 之後，事件座標與 getBoundingClientRect() 是「螢幕上的 px」，
// 而 position: fixed 的 left／top 是「放大前的 px」。拿前者去設後者要先除以倍率 ——
// 一律經過下面的 local* 函式，不要直接用 clientX。

import { ref, watchEffect } from 'vue'

const KEY = 'mb2.uiScale'
export const UI_SCALES = [1, 1.1, 1.2, 1.3, 1.4, 1.5] as const
const DEFAULT_SCALE = 1.2

function load(): number {
  try {
    const saved = Number(localStorage.getItem(KEY))
    return UI_SCALES.includes(saved as (typeof UI_SCALES)[number]) ? saved : DEFAULT_SCALE
  } catch {
    return DEFAULT_SCALE
  }
}

export const uiScale = ref(load())

let started = false
/** 在程式啟動時呼叫一次 */
export function startUiScale(): void {
  if (started) return
  started = true
  watchEffect(() => {
    document.documentElement.style.zoom = String(uiScale.value)
    // vh 不吃 zoom：放大 1.2 倍之後 100vh 的東西會比視窗高 1.2 倍。
    // 要「剛好一個視窗高」的版面用 calc(100vh / var(--ui-scale))。
    document.documentElement.style.setProperty('--ui-scale', String(uiScale.value))
    try {
      localStorage.setItem(KEY, String(uiScale.value))
    } catch {
      // 存不了就算了，下次開回預設值
    }
  })
}

export function stepUiScale(direction: 1 | -1): void {
  const index = UI_SCALES.indexOf(uiScale.value as (typeof UI_SCALES)[number])
  const next = UI_SCALES[Math.max(0, Math.min(UI_SCALES.length - 1, index + direction))]
  uiScale.value = next
}

export interface LocalRect {
  left: number
  right: number
  top: number
  bottom: number
}

/** 元素的位置，換成可以直接拿去設 left／top 的單位 */
export function localRect(element: Element): LocalRect {
  const rect = element.getBoundingClientRect()
  const z = uiScale.value
  return { left: rect.left / z, right: rect.right / z, top: rect.top / z, bottom: rect.bottom / z }
}

/** 滑鼠位置，同上 */
export function localPoint(event: MouseEvent): { x: number; y: number } {
  return { x: event.clientX / uiScale.value, y: event.clientY / uiScale.value }
}

/** 視窗大小，同上 */
export function localViewport(): { width: number; height: number } {
  return { width: window.innerWidth / uiScale.value, height: window.innerHeight / uiScale.value }
}
