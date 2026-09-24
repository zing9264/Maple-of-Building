// 基底的職業過濾。價目表（全域、玩家自己選職業）與製作台的基底挑選共用同一支。
//
// 難的不是「法師手套」那種直白的，而是**系列自己的代號**：深淵套一組五件叫
// 戰士／敦威治／守護者／暗殺者／漫遊者，佩沙里洛叫戰鬥／魔導士／獵人／監視兵／船長。
// 另一邊又不能矯枉過正 —— 飾品的名字愛怎麼取就怎麼取，「守護者天使戒指」人人都能戴。
import { describe, expect, it } from 'vitest'
import { BASES, isForOtherJob } from '@/app/core/bases'

const partOf = (name: string): string => {
  const hit = BASES.find((base) => base.name === name)
  if (!hit) throw new Error(`基底庫裡沒有 ${name}`)
  return hit.part
}
/** 照真實的基底資料問：這件對這個職業是不是別人的 */
const other = (name: string, job: Parameters<typeof isForOtherJob>[1]) =>
  isForOtherJob(name, job, partOf(name))

describe('直白的職業字樣', () => {
  it('法師看不到劍士的、劍士看不到法師的', () => {
    expect(other('永恆法師手套', 'magician')).toBe(false)
    expect(other('永恆法師手套', 'warrior')).toBe(true)
    expect(other('永恆劍士手套', 'magician')).toBe(true)
  })

  it('名字裡沒有職業字樣的是全職業通用', () => {
    expect(other('波賽頓手套', 'magician')).toBe(false)
    expect(other('波賽頓手套', 'thief')).toBe(false)
  })
})

describe('系列代號', () => {
  it('深淵套：敦威治是法師、守護者是弓箭手、暗殺者是盜賊、漫遊者是海盜', () => {
    expect(other('菇菇敦威治帽', 'magician')).toBe(false)
    expect(other('菇菇敦威治帽', 'bowman')).toBe(true)
    expect(other('高貴的守護者貝雷帽', 'bowman')).toBe(false)
    expect(other('高貴的守護者貝雷帽', 'magician')).toBe(true)
    expect(other('高貴的暗殺者頭套帽', 'thief')).toBe(false)
    expect(other('高貴的漫遊者帽', 'pirate')).toBe(false)
    expect(other('高貴的漫遊者帽', 'magician')).toBe(true)
  })

  it('佩沙里洛：獵人是弓箭手、監視兵是盜賊、巫師長袍是法師', () => {
    expect(other('佩沙里洛獵人手套', 'bowman')).toBe(false)
    expect(other('佩沙里洛獵人手套', 'magician')).toBe(true)
    expect(other('佩沙里洛監視兵手套', 'thief')).toBe(false)
    expect(other('佩沙里洛監視兵手套', 'magician')).toBe(true)
    expect(other('佩沙里洛巫師長袍', 'magician')).toBe(false)
    expect(other('佩沙里洛巫師長袍', 'warrior')).toBe(true)
  })
})

describe('飾品的名字不算職業', () => {
  it('戒指與勳章一律通用，代號只是好聽', () => {
    expect(other('深淵獵人戒指', 'magician')).toBe(false)
    expect(other('守護者天使戒指', 'magician')).toBe(false)
    expect(other('森之守護者', 'thief')).toBe(false)
    expect(other('安提利昂守護者', 'pirate')).toBe(false)
  })

  it('沒給部位就只看名字 —— 呼叫端有部位就該傳進來', () => {
    expect(isForOtherJob('深淵獵人戒指', 'magician')).toBe(true)
    expect(isForOtherJob('深淵獵人戒指', 'magician', '戒指')).toBe(false)
  })
})

describe('法師點下手套，剩下的每一件都是他能穿的', () => {
  it('手套裡沒有別職業的漏網之魚', () => {
    const gloves = BASES.filter(
      (base) => base.part === '手套' && !isForOtherJob(base.name, 'magician', base.part),
    ).map((base) => base.name)
    expect(gloves).not.toContain('佩沙里洛獵人手套')
    expect(gloves).not.toContain('佩沙里洛監視兵手套')
    expect(gloves).toContain('永恆法師手套')
    expect(gloves).toContain('波賽頓手套')
  })
})
