import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from '@/app/App.vue'
import { startUiScale } from '@/app/composables/useUiScale'
import { setupDesktopWindow } from '@/services/desktopWindow'
import { initDataFile } from '@/building/services/dataFile'
import { restoreFromBackup, watchForBackup } from '@/building/services/devAutosave'

// 新程式自己的樣式。刻意不載入上游的樣式表，也不鎖 zoom ——
// 1600px 的視窗就是 1600px 的排版寬。
import '@/app/styles/app.css'

async function bootstrap(): Promise<void> {
  // 桌面版：先把資料檔灌進 localStorage 再建立 store。
  // store 在建立當下就會讀 localStorage，順序顛倒就會拿到舊資料。
  // 開發時的保險：預覽視窗的儲存分割區被換掉時，從磁碟備份補回來。
  await restoreFromBackup()
  watchForBackup()
  await initDataFile()
  await setupDesktopWindow()

  const app = createApp(App)
  app.use(createPinia())
  startUiScale()
  app.mount('#app')
}

void bootstrap()
