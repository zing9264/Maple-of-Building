#!/usr/bin/env node
// 打包便攜版。
//
// 這支存在的唯一理由：**手動打包會把個人資料一起寄出去**。
// 資料檔是 localStorage 的整包快照（dataFile.ts 的 EXCLUDED_KEYS 刻意留空，
// 因為使用者要的是整台機器共用），裡面就包含 mbNexonApiKey。
// 那個設計的前提是「檔案待在使用者自己的 app data 目錄」—— 一旦打包分享就破功了。
// 實際踩過：連續三個 zip 都帶著金鑰寄出。
//
// 而且不只金鑰：快照裡還有角色名、世界名、公會名與五組完整裝備。
// 金鑰是每個人自己去 openapi.nexon.com 申請的，角色資料是自己同步的，
// 兩者都不該跟著程式走 —— 所以這支**完全沒有帶資料檔的選項**。
// 曾經有過 --data（會剝掉憑證再打包），後來拿掉了：留著那個能力，
// 就等於留著那個洞，而「剝乾淨了嗎」每次都要重新判斷一次。
//
// 用法：
//   node tools/building/packPortable.mjs --out dist-portable [--exe <路徑>]
//
// 產物永遠只有 exe 與讀我.txt。要驗證請用 verifyPackage.mjs，
// 發布請用 buildRelease.mjs（從乾淨 clone 建）。

import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'

const DEFAULT_EXE = 'src-tauri/target/release/maplebuilding-app.exe'

/** 讀我檔。版號從 package.json 帶，不寫死 —— 寫死的那一版一直停在 v1.0 */
const readme = (version) =>
  [
    `Maple of Building BETA v${version}`,
    '',
    '這是測試版，目的是請你幫忙找出「算出來跟遊戲對不上」的地方。',
    '',
    '── 第一次用 ──',
    '1. 到 https://openapi.nexon.com 申請一把自己的 API Key（每個人用自己的，不會跟著程式散布）。',
    '2. 打開程式，在「同步」頁貼上 Key，輸入角色名稱，按同步。',
    '3. 照畫面指示抄遊戲屬性視窗裡「技能」那一行 —— 要跟按同步同一個時間點抄。',
    '4. 到「裝備」頁試穿、比較；「製作台」可以自己做一件來比。',
    '5. 「規劃」頁會照你身上的裝備排出「下一步花多少、提升多少」。',
    '',
    '── 規劃頁在算什麼（v0.2 新的）──',
    '每一件裝備往上還能走哪幾階（洗潛能、洗附加、衝星、點強化卷），',
    '各自要花多少台幣、幾顆方塊、幾週的神祕氣息，照「每千元的提升」排。',
    '方塊機率用台服官方公告的逐條機率精算，升階（稀有→傳說）的顆數也算在內。',
    '',
    '花費要準，先到右上角「管理 ▸ 價目表」把方塊、星力券、強化卷、',
    '裝備基底的價填成你那個伺服器的行情 —— 沒填的東西不會被當成 0，',
    '會直接說「這一階沒有價」。',
    '',
    '── 數字對不上的時候 ──',
    '右上角「偵錯」頁 → 「匯出偵錯資料」，把那個檔案傳給我。',
    '裡面有你那隻角色的裝備與能力值（含角色名），**沒有 API Key**。',
    '',
    '── 存檔 ──',
    '存檔是這個資料夾裡的 mapledata.json，整個資料夾可以複製到隨身碟帶著走。',
    '這個資料夾如果寫不進去（例如放在 Program Files），會自動改存到',
    '%APPDATA%\\tw.maplebuilding.app\\。',
    '',
    '！mapledata.json 裡面有你的 API Key，不要把它傳給別人。',
    '  要回報問題請用「匯出偵錯資料」，不要直接傳存檔。',
    '',
  ].join('\r\n')

function arg(name, fallback) {
  const i = process.argv.indexOf(name)
  return i === -1 ? fallback : process.argv[i + 1]
}

function main() {
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version
  const outRoot = resolve(arg('--out', 'dist-portable'))
  const name = `MapleOfBuilding-${version}-portable`
  const dir = join(outRoot, name)

  // --exe 是給 buildRelease.mjs 用的：它共用 cargo 的編譯快取，
  // 產物不會落在 clone 自己的 src-tauri/target 底下。
  const exe = resolve(arg('--exe', DEFAULT_EXE))
  if (!existsSync(exe)) {
    throw new Error(`找不到 ${exe} —— 先跑 npm run tauri build`)
  }

  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })

  copyFileSync(exe, join(dir, 'MapleOfBuilding.exe'))
  writeFileSync(join(dir, '讀我.txt'), readme(version))

  const zip = join(outRoot, `${name}.zip`)
  rmSync(zip, { force: true })
  execFileSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Compress-Archive -Path '${join(dir, '*')}' -DestinationPath '${zip}' -Force`,
  ])

  const bytes = readFileSync(zip)
  console.log(`\n${zip}`)
  console.log(`  ${statSync(zip).size} bytes`)
  console.log(`  sha256 ${createHash('sha256').update(bytes).digest('hex')}`)
}

main()
