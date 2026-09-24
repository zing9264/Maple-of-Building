// 「這個基底上不上得了潛能」：靠爬蟲的觀察統計，不是靠部位、也不是靠 API 欄位。
//
// 背景：API 沒有這個資訊（potential_option_flag 連有傳說潛能的裝備也回 "false"），
// 而部位也判斷不了 —— 1,109 位玩家的觀察裡，胸章只有 7.9% 有潛能、寶石 6.2%，
// 但帽子 98.5%、徽章 99.9%。所以「看到一件沒潛能」的意義要看部位。
import { describe, expect, it } from 'vitest'
import {
  PART_POTENTIAL_RATE,
  POTENTIAL_SAMPLE_MIN,
  POTENTIAL_SAMPLE_STRICT,
  STAR_SAMPLE_MIN,
  partPotentialRate,
  potentialVerdict,
  starVerdict,
} from '@/app/core/bases'

/** 潛能是常態的部位 */
const COMMON = '帽子'
/** 潛能是例外的部位 */
const RARE = '胸章'

describe('部位的先驗', () => {
  it('一般部位幾乎都有潛能，胸章與寶石是例外', () => {
    expect(partPotentialRate(COMMON)).toBeGreaterThan(PART_POTENTIAL_RATE)
    expect(partPotentialRate('徽章')).toBeGreaterThan(PART_POTENTIAL_RATE)
    expect(partPotentialRate(RARE)).toBeLessThan(PART_POTENTIAL_RATE)
    expect(partPotentialRate('寶石')).toBeLessThan(PART_POTENTIAL_RATE)
    expect(partPotentialRate('圖騰')).toBe(0)
  })

  it('沒有樣本的部位回 0', () => {
    expect(partPotentialRate('不存在的部位')).toBe(0)
  })
})

describe('觀察統計怎麼判', () => {
  it('看過有潛能的 → 一定上得了', () => {
    expect(potentialVerdict({ part: COMMON, seen: 39, seenPot: 39 })).toBe('yes')
    // 只有一件看過有，也夠了：洗得出來就是洗得出來
    expect(potentialVerdict({ part: COMMON, seen: 200, seenPot: 1 })).toBe('yes')
  })

  it('潛能是例外的部位：一件就算數', () => {
    expect(POTENTIAL_SAMPLE_MIN).toBe(1)
    // Sunday胸章只被看到兩次，照樣擋得掉 —— 那才是玩家真的會穿的東西
    expect(potentialVerdict({ part: RARE, seen: 2, seenPot: 0 })).toBe('no')
    expect(potentialVerdict({ part: RARE, seen: 1, seenPot: 0 })).toBe('no')
  })

  it('一般部位：要 3 件，少於 3 件當成「那個人只是沒去洗」', () => {
    expect(POTENTIAL_SAMPLE_STRICT).toBe(3)
    expect(potentialVerdict({ part: COMMON, seen: 1, seenPot: 0 })).toBe('unknown')
    expect(potentialVerdict({ part: COMMON, seen: 2, seenPot: 0 })).toBe('unknown')
    expect(potentialVerdict({ part: COMMON, seen: 3, seenPot: 0 })).toBe('no')
  })

  it('一個樣本都沒有才不下結論', () => {
    expect(potentialVerdict({ part: RARE, seen: 0, seenPot: 0 })).toBe('unknown')
  })

  it('沒收錄的底不下結論', () => {
    expect(potentialVerdict(undefined)).toBe('unknown')
  })

  it('沒統計過潛能的舊資料不下結論（欄位不存在 ≠ 觀察到 0 件）', () => {
    expect(potentialVerdict({ part: COMMON, seen: 500 })).toBe('unknown')
  })

  it('主潛能與附加潛能分開判', () => {
    const base = { part: COMMON, seen: 50, seenPot: 12, seenAdd: 0 }
    expect(potentialVerdict(base, 'main')).toBe('yes')
    expect(potentialVerdict(base, 'additional')).toBe('no')
  })
})

describe('星力的規則跟潛能不一樣', () => {
  it('星力一律要 10 件 —— 不套部位先驗', () => {
    expect(STAR_SAMPLE_MIN).toBe(10)
    // 部位比例對星力沒有鑑別力（戒指 58.6%、如意寶珠 13.1%），而且衝得了星的裝備
    // 常常就是 0★（沒人會去衝低階裝），所以單一樣本的證據比潛能弱得多
    expect(starVerdict({ seen: 9, seenStar: 0 })).toBe('unknown')
    expect(starVerdict({ seen: 10, seenStar: 0 })).toBe('no')
  })

  it('看過有星的 → 一定衝得了', () => {
    expect(starVerdict({ seen: 830, seenStar: 796 })).toBe('yes')
    expect(starVerdict({ seen: 500, seenStar: 1 })).toBe('yes')
  })

  it('沒統計過星力的舊資料不下結論', () => {
    expect(starVerdict({ seen: 500 })).toBe('unknown')
    expect(starVerdict(undefined)).toBe('unknown')
  })
})
