// 正在拖的那隻寵物／那件寵物裝備。物品欄開始拖、裝備格接，所以放在模組層級。
import { ref } from 'vue'
import type { PetItem } from '../core/pets'

export const draggingPet = ref<PetItem | null>(null)
