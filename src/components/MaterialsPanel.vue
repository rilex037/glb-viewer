<script setup lang="ts">
import { ref } from 'vue'
import type { MaterialEntry, TextureSlot } from '../composables/useViewer'

defineProps<{ materials: MaterialEntry[] }>()
const emit = defineEmits<{
  updateProp: [id: number, patch: { roughness?: number; metalness?: number; normalFlipY?: boolean; normalStrength?: number }]
  replaceTex: [id: number, slot: TextureSlot, file: File]
}>()

const open = ref(false)
const dragOverKey = ref<string | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
let pendingPick: { id: number; slot: TextureSlot } | null = null

const slots: { slot: TextureSlot; label: string }[] = [
  { slot: 'map', label: 'Albedo' },
  { slot: 'normalMap', label: 'Normal' },
  { slot: 'roughnessMap', label: 'Metal/Rough' },
  { slot: 'emissiveMap', label: 'Emissive' },
]

function onDragOver(e: DragEvent, key: string) {
  e.preventDefault()
  e.stopPropagation()
  dragOverKey.value = key
}

function onDragLeave(e: DragEvent) {
  e.stopPropagation()
  dragOverKey.value = null
}

function onDrop(e: DragEvent, id: number, slot: TextureSlot) {
  e.preventDefault()
  e.stopPropagation()
  dragOverKey.value = null
  const f = e.dataTransfer?.files[0]
  if (f && f.type.startsWith('image/')) emit('replaceTex', id, slot, f)
}

function pickTex(id: number, slot: TextureSlot) {
  pendingPick = { id, slot }
  fileInput.value?.click()
}

function onFileChange(e: Event) {
  const inp = e.target as HTMLInputElement
  const f = inp.files?.[0]
  if (f && pendingPick) emit('replaceTex', pendingPick.id, pendingPick.slot, f)
  pendingPick = null
  inp.value = ''
}
</script>

<template>
  <button class="box gtoggle" :class="{ open }" @click="open = !open">
    <span class="gt-ico">◈</span> Materials <span class="gt-chev">{{ open ? '▾' : '▸' }}</span>
  </button>

  <div v-if="open" id="mat-panel" class="box">
    <div v-if="!materials.length" class="empty">No model loaded</div>

    <div v-for="(mat, idx) in materials" :key="mat.id" class="mat-card">
      <div class="mat-name">{{ mat.name }}</div>

      <div class="tex-grid">
        <div
          v-for="s in slots"
          :key="s.slot"
          class="tex-slot"
          :class="{ over: dragOverKey === `${mat.id}-${s.slot}` }"
          title="Drop or click to replace texture"
          @dragover="onDragOver($event, `${mat.id}-${s.slot}`)"
          @dragleave="onDragLeave"
          @drop="onDrop($event, mat.id, s.slot)"
          @click="pickTex(mat.id, s.slot)"
        >
          <img v-if="mat.thumbs[s.slot]" :src="mat.thumbs[s.slot]!" :alt="s.label">
          <span v-else class="tex-empty">Drop</span>
          <span class="tex-lbl">{{ s.label }}</span>
        </div>
      </div>

      <label>Roughness<output>{{ mat.roughness.toFixed(2) }}</output></label>
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        :value="mat.roughness"
        @input="emit('updateProp', mat.id, { roughness: +($event.target as HTMLInputElement).value })"
      >

      <label>Metalness<output>{{ mat.metalness.toFixed(2) }}</output></label>
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        :value="mat.metalness"
        @input="emit('updateProp', mat.id, { metalness: +($event.target as HTMLInputElement).value })"
      >

      <label>Normal strength<output>{{ mat.normalStrength.toFixed(2) }}</output></label>
      <input
        type="range"
        min="0"
        max="2"
        step="0.05"
        :value="mat.normalStrength"
        @input="emit('updateProp', mat.id, { normalStrength: +($event.target as HTMLInputElement).value })"
      >

      <div class="row">
        <label>
          <input
            type="checkbox"
            :checked="mat.normalFlipY"
            @change="emit('updateProp', mat.id, { normalFlipY: ($event.target as HTMLInputElement).checked })"
          >Normal -Y (OpenGL/DX flip)
        </label>
      </div>

      <hr v-if="idx < materials.length - 1">
    </div>

    <input ref="fileInput" type="file" accept="image/*" hidden @change="onFileChange">
  </div>
</template>
