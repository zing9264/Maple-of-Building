// 0 轉技能裡「遊戲併在提示框『技能』那行、但戰鬥力要算」的兩項。
//
// 技能那行是玩家整行抄、算戰鬥力時整行扣掉的，所以藏在裡面又要算的東西得另外加回來
// （活動技能、可疑的結界也是這種，但那兩個 API 給不出數值，只能手填）。
// 這兩項 API 有：/character/skill?character_skill_grade=0 會回等級與效果文字。
//
// 以前沒有資料，女皇預設滿級 30、P寵照寵物隻數推 8／18／36 —— 女皇 0 級、
// 寵物是活動送的（不是 P寵）的角色就被平白多算 66 攻，戰鬥力差 −1.77%（蕾媞實測）。

import type { BeginnerSkill } from '@/building/services/nexonApi'

export interface SkillAddBack {
  /** 女皇的祝福／精靈的祝福 取效果較好的那個（遊戲：兩者只發動較佳者） */
  empress: number
  /** 是女皇還是精靈；都沒學是空字串 */
  empressFrom: string
  /** P寵套組（滴答滴答童話時間 Lv.1～3）的攻擊力加總 */
  petSet: number
  /** 實際吃到的童話時間是哪幾階，畫面顯示用 */
  petSetFrom: string[]
}

const BLESSINGS = ['女皇的祝福', '精靈的祝福']
const PET_SET_PREFIX = '滴答滴答童話時間'

/** 「攻擊力30、魔力30增加」「攻擊力增加8、魔力增加8」→ 攻擊力的數字 */
export function attackOf(effect: string): number {
  const match = /攻擊力\s*(?:增加\s*)?(\d+)/.exec(effect)
  return match ? Number(match[1]) : 0
}

/** skills 是 undefined（舊存檔、沒撈到）時回 null —— 畫面要能說「不知道」，不是 0 */
export function skillAddBack(skills: readonly BeginnerSkill[] | undefined): SkillAddBack | null {
  if (!skills) return null
  const result: SkillAddBack = { empress: 0, empressFrom: '', petSet: 0, petSetFrom: [] }
  for (const skill of skills) {
    if (skill.level <= 0) continue
    const attack = attackOf(skill.effect)
    if (BLESSINGS.includes(skill.name) && attack > result.empress) {
      result.empress = attack
      result.empressFrom = skill.name
    }
    if (skill.name.startsWith(PET_SET_PREFIX) && attack > 0) {
      result.petSet += attack
      result.petSetFrom.push(skill.name.slice(PET_SET_PREFIX.length) || skill.name)
    }
  }
  return result
}
