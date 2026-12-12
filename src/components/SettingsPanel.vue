<script setup lang="ts">
import { ref } from 'vue'
import type { Settings, RenderMode } from '../composables/useViewer'

const s = defineModel<Settings>({ required: true })
const emit = defineEmits<{ reset: []; loadEnv: [file: File] }>()

const open = ref(false) // closed by default
const envInput = ref<HTMLInputElement | null>(null)
const envDragOver = ref(false)

const modes: { value: RenderMode; label: string }[] = [
  { value: 'full', label: 'Full render' },
  { value: 'matcap', label: 'Matcap' },
  { value: 'wireframe', label: 'Wireframe' },
]

function onEnvDrop(e: DragEvent) {
  e.preventDefault()
  e.stopPropagation()
  envDragOver.value = false
  const f = e.dataTransfer?.files[0]
  if (f && /\.(exr|hdr)$/i.test(f.name)) emit('loadEnv', f)
}

function onEnvPick(e: Event) {
  const inp = e.target as HTMLInputElement
  const f = inp.files?.[0]
  if (f) emit('loadEnv', f)
  inp.value = ''
}
</script>

<template>
  <button class="box gtoggle" :class="{ open }" @click="open = !open">
    <span class="gt-ico">⚙</span> Global settings <span class="gt-chev">{{ open ? '▾' : '▸' }}</span>
  </button>

  <div v-if="open" id="panel" class="box">
    <div class="seg">
      <button
        v-for="m in modes"
        :key="m.value"
        :class="{ active: s.renderMode === m.value }"
        @click="s.renderMode = m.value"
      >{{ m.label }}</button>
    </div>

    <div class="row">
      <label><input v-model="s.grid" type="checkbox">Grid</label>
      <label><input v-model="s.shadow" type="checkbox">Shadows</label>
    </div>

    <label>Env intensity<output>{{ s.env.toFixed(2) }}</output></label>
    <input v-model.number="s.env" type="range" min="0" max="4" step="0.01">

    <label>Ambient<output>{{ s.ambient.toFixed(2) }}</output></label>
    <input v-model.number="s.ambient" type="range" min="0" max="3" step="0.01">

    <div class="row">
      <label><input type="checkbox" :checked="s.bgMode === 'env'" @change="s.bgMode = ($event.target as HTMLInputElement).checked ? 'env' : 'color'">Env as background</label>
    </div>
    <label>Bg blur<output>{{ s.blur.toFixed(2) }}</output></label>
    <input v-model.number="s.blur" type="range" min="0" max="1" step="0.01">

    <label>Background<input v-model="s.bg" type="color"></label>

    <button
      style="margin-top:8px"
      :style="envDragOver ? 'border-color: var(--acc)' : ''"
      @dragover.prevent.stop="envDragOver = true"
      @dragleave.stop="envDragOver = false"
      @drop="onEnvDrop"
      @click="envInput?.click()"
    >Drop / Load .exr / .hdr</button>
    <input ref="envInput" type="file" accept=".exr,.hdr" hidden @change="onEnvPick">

    <hr>
    <button @click="emit('reset')">Reset lighting</button>
    <div class="tip">Ctrl + Left-drag: rotate light · Double-click: focus</div>
  </div>
</template>
