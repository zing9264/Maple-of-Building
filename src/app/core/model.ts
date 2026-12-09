// 一套裝備 → 戰鬥力與比對表要的所有數字。純函式，不碰 store。
//
// 比對表有四欄（身上／SET1／SET2／SET3），每一欄都是「同一隻角色、同一份校正，
// 只有裝備不同」。所以把「角色快照」跟「穿了哪些裝備」拆成兩個輸入：快照給的是
// 跟裝備無關的來源（AP、符文、極限、聯盟、HEXA、內在潛能、稱號），裝備清單決定其餘。
//
// 所有道具一律是 API 的形狀（EquipmentItem）。同步來的本來就是；製作台做出來的也合成
// 同樣形狀 —— 這樣每一支既有的核心函式都不用改，也不會出現「自製的走另一條路、
// 算出來跟同步的不一樣」這種分岔。

import { getJobByName, getJobStatLabelsByName } from '@/data/jobs'
import { calculatePower, powerValue, type CombatPowerContext } from '@/core/combatPower'
import { runWeaponCorrection } from '@/core/weaponCorrection'
import type { FieldValues } from '@/core/types'
import {
  NO_PERCENT_PARTS,
  apBaseline,
  assembleFields,
  combineBaselines,
  equipmentBaseline,
  familiarBaseline,
  flatOnlyEquipmentBaseline,
  hyperBaseline,
  panelChecks,
  petBaseline,
  rebuildPanelValue,
  symbolBaseline,
  type CombinedBaseline,
  type ManualInput,
  type PanelCheck,
} from '@/building/core/baseline'
import {
  abilityBaseline,
  cashBaseline,
  championBaseline,
  hexaBaseline,
  mentorBaseline,
  skillBaseline,
  titleBaseline,
  unionArtifactBaseline,
  unionRaiderBaseline,
} from '@/building/core/baselineExtra'
import {
  aggregateEquipment,
  breakdownEquipment,
  combineMultiplicative,
  type EquipmentBreakdown,
} from '@/building/core/equipmentDelta'
import { fromApiItem } from '@/building/core/gearAdapters'
import { statSlotsFor, type StatSlots } from '@/building/core/powerDelta'
import { deriveWeapon, hasWeaponFinalDamage } from '@/building/core/weaponDerive'
import { emptySource, addTo, type BaselineSource } from '@/building/core/baseline'
import { sumOptions, type StatKey } from '@/building/core/optionParser'
import type { SoulItem } from './soul'
import { skillAddBack } from './skillAddBack'
import type {
  BeginnerSkill,
  CashItem,
  EquipmentItem,
  HexaStatCore,
  HyperStatEntry,
  PetInfo,
  SetEffectEntry,
  StatEntry,
  SymbolItem,
  TitleInfo,
  UnionData,
} from '@/building/services/nexonApi'

/** 角色身上跟裝備無關的那一半 */
export interface CharacterSources {
  job: string
  level: number
  stat: StatEntry[]
  setEffects: SetEffectEntry[]
  pets: PetInfo[]
  symbols: SymbolItem[]
  hyperStat: HyperStatEntry[]
  /** 極限屬性還沒配的點數。舊的同步紀錄沒有 —— 重新同步才有 */
  hyperStatRemain?: number
  hexaStat: HexaStatCore[]
  union: UnionData
  ability: string[]
  title: TitleInfo | null
  /** 時裝。舊的同步紀錄沒有這一欄 —— 重新同步才有 */
  cashItems?: CashItem[]
  /** 0 轉技能（女皇的祝福、P寵套組從這裡來）。舊的同步紀錄沒有 —— 重新同步才有 */
  beginnerSkills?: BeginnerSkill[]
}

/** 萌獸的合計。跟裝備無關，但玩家可以換，所以獨立成一個輸入 */
export interface FamiliarSummary {
  magicPowerPercent: number
  attackPowerPercent: number
  finalDamageTotal: number
  /** 終傷逐條餵公式 —— 先加總再換算會有 float32 精度差 */
  finalDamageSources: number[]
  /** 四項屬性的 ％，全屬性 ％ 已經攤進來 */
  statPercent?: Partial<Record<'str' | 'dex' | 'int' | 'luk', number>>
}

const FOUR_STATS: readonly StatKey[] = ['str', 'dex', 'int', 'luk']

/**
 * 靈魂武器的烙印。只算烙印 —— 共鳴的攻擊力遊戲列在「技能」那一行，由玩家抄的技能行處理。
 * 全屬性攤到四項屬性上，跟裝備的算法一致。
 */
export function soulBaseline(soul: SoulItem | null, characterLevel: number): BaselineSource {
  const source = emptySource('靈魂武器')
  if (!soul?.option) return source
  const parsed = sumOptions(soul.option.split('、'), characterLevel)
  for (const bucket of ['flat', 'percent'] as const) {
    for (const [key, value] of Object.entries(parsed[bucket])) {
      const keys = key === 'allStat' ? FOUR_STATS : [key as StatKey]
      // 無視防禦是乘法疊加、不進戰鬥力，這裡不收
      for (const each of keys)
        if (each !== 'ignoreDefense') addTo(source[bucket], each, Number(value))
    }
  }
  source.unrecognized.push(...parsed.unrecognized.map((line) => `靈魂武器：${line}`))
  return source
}

export const NO_FAMILIAR: FamiliarSummary = {
  magicPowerPercent: 0,
  attackPowerPercent: 0,
  finalDamageTotal: 0,
  finalDamageSources: [],
}

const ZERO_JOB = '神之子'

export interface LoadoutStats {
  main: number
  sub: number
  attack: number
  damage: number
  bossDamage: number
  critDamage: number
  /** 武器 10% 終傷有沒有生效（創世／命運） */
  weaponFinalDamage: boolean
  /** 萌獸終傷 % */
  familiarFinalDamage: number
  /** 這套裝備自己帶的無視防禦，各條分開（乘法疊加） */
  ignoreDefenseParts: number[]
}

export interface LoadoutResult {
  slots: StatSlots
  labels: { main: string; sub: string; attack: string }
  derived: CombinedBaseline
  /** 「裝備道具」攤開：每一件、每一組套裝、武器上的靈魂各貢獻多少 */
  breakdown: EquipmentBreakdown
  fields: FieldValues
  power: number
  /**
   * 同一套裝備、只把極限屬性換成另一組之後的戰鬥力。
   * 極限屬性最佳化要試幾百種配點 —— 裝備那一大段不用每次重算。
   */
  powerWithHyper: (entries: readonly HyperStatEntry[]) => number
  stats: LoadoutStats
  /** 只有「身上」那一欄有意義：重建值對 API 面板 */
  checks: PanelCheck[]
  weapon: { name: string; set: string; correction: number; unknownSet: boolean }
}

const ATTACK_LABEL: Record<string, string> = { magicPower: '魔法攻擊力', attackPower: '攻擊力' }

export function computeLoadout(
  character: CharacterSources,
  equipment: readonly EquipmentItem[],
  manual: ManualInput,
  familiar: FamiliarSummary = NO_FAMILIAR,
  /**
   * 裝著的靈魂。有傳（含 null＝沒裝）就以它為準，武器上帶的那份不算 ——
   * 靈魂是獨立的一格，換武器不會換掉它。沒傳則照武器上的算（給不管靈魂的呼叫端）。
   */
  soul?: SoulItem | null,
): LoadoutResult | null {
  // 職業表裡沒有的職業，上游的查表函式會安靜地回 STR／DEX —— 那樣算出來的每個數字
  // 都是錯的，而且看不出來。寧可不算，讓畫面說「認不得這個職業」。
  const job = getJobByName(character.job)
  if (!job) return null
  const jobLabels = getJobStatLabelsByName(job.name)
  const slots = statSlotsFor(jobLabels.main, jobLabels.sub)
  if (!slots) return null

  // 寶石的固定值不吃 ％，要跟其他裝備分開加總；它也不是任何套裝的部件
  const gear = equipment
    .map(fromApiItem)
    .map((item) => (soul === undefined ? item : { ...item, soul: [] }))
  const percentAffected = gear.filter((item) => !NO_PERCENT_PARTS.has(item.part))
  const flatOnly = gear.filter((item) => NO_PERCENT_PARTS.has(item.part))
  const breakdown = breakdownEquipment({
    items: percentAffected,
    setEffects: character.setEffects,
    characterLevel: character.level,
  })
  const aggregated = breakdown.total

  const hyperSource = hyperBaseline(character.hyperStat)
  const sourceList: BaselineSource[] = [
    apBaseline(character.stat),
    equipmentBaseline(aggregated),
    flatOnlyEquipmentBaseline(
      aggregateEquipment({ items: flatOnly, setEffects: [], characterLevel: character.level }),
    ),
    symbolBaseline(character.symbols),
    hyperSource,
    petBaseline(character.pets),
    familiarBaseline(
      familiar.magicPowerPercent,
      familiar.attackPowerPercent,
      familiar.finalDamageTotal,
      familiar.statPercent,
    ),
    unionRaiderBaseline(character.union.raiderStat, character.union.occupiedStat),
    unionArtifactBaseline(character.union.artifactEffects),
    championBaseline(character.union.championBadge),
    abilityBaseline(character.ability),
    titleBaseline(character.title),
    cashBaseline(character.cashItems ?? [], Date.now(), character.pets),
    soulBaseline(soul ?? null, character.level),
    hexaBaseline(character.hexaStat, slots.main),
    skillBaseline(manual, slots),
    mentorBaseline(manual, slots),
  ]
  const hyperIndex = sourceList.indexOf(hyperSource)
  const derived = combineBaselines(sourceList)

  // 武器校正跟著**這套裝備裡的那把武器**走，不是角色的設定 ——
  // 換了武器就用新武器的星力／卷軸／星火階重算
  const useMagic = slots.attack === 'magicPower'
  const isZeroJob = character.job === ZERO_JOB
  const weapon = deriveWeapon(equipment, useMagic, isZeroJob)
  const correction =
    weapon.found && weapon.weaponSet
      ? runWeaponCorrection({
          weaponSet: weapon.weaponSet,
          flameLevel: weapon.flameLevel,
          scrollAtk: weapon.scrollAtk,
          starCount: weapon.starCount,
          currentWeaponAtk: weapon.currentWeaponAtk,
          jobCategory: 'normal',
          isZeroJob,
        }).correction
      : 0
  const weaponFinalDamage = hasWeaponFinalDamage(weapon.weaponSet)

  const panel = new Map(
    character.stat.map((entry) => [entry.stat_name, Number(entry.stat_value) || 0]),
  )
  // 女皇的祝福、P寵套組：從 0 轉技能來。舊存檔沒有就是 0（畫面會請玩家重新同步）
  const addBack = skillAddBack(character.beginnerSkills)
  const fieldsOf = (from: CombinedBaseline): FieldValues =>
    assembleFields(
      from,
      {
        ...manual,
        empressBless: manual.empressBless ?? String(addBack?.empress ?? 0),
        petAtk: manual.petAtk ?? String(addBack?.petSet ?? 0),
      },
      slots,
      panel,
      { adjWeaponAtk: correction },
      // API 的面板含同步當下的 buff，傷害類一律從零件加總
      { damageFrom: 'sources' },
    )
  const fields = fieldsOf(derived)

  const context: CombatPowerContext = {
    jobCategory: job.category ?? 'normal',
    jobName: character.job,
    weaponSet: weapon.weaponSet,
    genesisFinalChecked: weaponFinalDamage,
    useBuff: false,
    overseasGenesisAtkDelta: 0,
    xenonPowerCoefficientRaw: '',
    daPowerCoefficientRaw: '',
    famFinalSources: familiar.finalDamageSources,
  }

  const value = (id: string): number => fields[id] ?? 0
  return {
    slots,
    labels: {
      main: jobLabels.main,
      sub: jobLabels.sub,
      attack: ATTACK_LABEL[slots.attack] ?? slots.attack,
    },
    derived,
    breakdown,
    fields,
    power: powerValue(calculatePower(fields, context)) ?? 0,
    powerWithHyper: (entries) => {
      const swapped = [...sourceList]
      swapped[hyperIndex] = hyperBaseline(entries)
      return powerValue(calculatePower(fieldsOf(combineBaselines(swapped)), context)) ?? 0
    },
    stats: {
      main: rebuildPanelValue(value('baseMain'), value('percentMain'), value('noApplyMain')),
      sub: rebuildPanelValue(value('baseSub'), value('percentSub'), value('noApplySub')),
      attack: rebuildPanelValue(value('atk'), value('percentAtk'), value('noApplyAtk')),
      damage: value('dmg'),
      bossDamage: value('bossDmg'),
      critDamage: value('critDmg'),
      weaponFinalDamage,
      familiarFinalDamage: familiar.finalDamageTotal,
      ignoreDefenseParts: aggregated.multiplicative.ignoreDefense ?? [],
    },
    checks: panelChecks(fields, slots, panel),
    weapon: {
      name: weapon.itemName,
      set: weapon.weaponSet,
      correction,
      unknownSet: weapon.found && !weapon.weaponSet,
    },
  }
}

/**
 * 換裝之後的無視防禦率。
 *
 * 無視防禦是乘法疊加，而且來源很多（技能、聯盟、極限屬性…）我們沒有逐一拆開。
 * 但換裝只動「裝備」那幾條，所以從面板值反推：先把身上裝備那幾條拿掉，
 * 再把新裝備的疊回去。面板值含 buff 時會跟著偏，這一格本來就只當參考 ——
 * 它不在戰鬥力公式裡。
 */
export function ignoreDefenseAfterSwap(
  panelPercent: number,
  wornParts: readonly number[],
  nextParts: readonly number[],
): number {
  const keep = (parts: readonly number[]) => 1 - combineMultiplicative([...parts]) / 100
  const wornKeep = keep(wornParts)
  if (wornKeep <= 0) return panelPercent
  const others = (1 - panelPercent / 100) / wornKeep
  return Math.round((1 - others * keep(nextParts)) * 10000) / 100
}
