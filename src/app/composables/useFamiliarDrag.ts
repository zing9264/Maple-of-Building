// 正在拖的那隻萌獸。物品欄（FamiliarInventory）開始拖、裝備格（GearPage）接 ——
// 兩個元件之間共用，所以放在模組層級。
import { ref } from 'vue'
import type { FamiliarItem } from '../core/familiars'

export const draggingFamiliar = ref<FamiliarItem | null>(null)
