// 把文字存成檔案。桌面版走 Tauri 的另存新檔對話框（WebView 裡的 <a download> 不可靠），
// 瀏覽器走一般的下載。回傳 false＝使用者取消了。
import { isTauri, saveExportFile } from '@/services/tauri'

export async function saveTextFile(fileName: string, contents: string): Promise<boolean> {
  if (isTauri()) return saveExportFile(fileName, contents)

  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  // 立刻 revoke 有些瀏覽器會來不及開始下載
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}
