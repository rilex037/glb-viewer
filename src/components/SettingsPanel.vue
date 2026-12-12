<script setup lang="ts">
import { ref } from 'vue'
import type { Settings } from '../composables/useViewer'

type NumKey = 'env' | 'envRot' | 'exposure' | 'key' | 'az' | 'el' | 'blur' | 'rotY' | 'shadowOpacity'

const s = defineModel<Settings>({ required: true })
const emit = defineEmits<{ reset: [] }>()

const open = ref(false) // closed by default

const sliders: { label: string; key: NumKey; min: number; max: number; step: number }[] = [
  { label: 'Env intensity', key: 'env', min: 0, max: 4, step: 0.01 },
  { label: 'Env rotation °', key: 'envRot', min: 0, max: 360, step: 1 },
  { label: 'Exposure', key: 'exposure', min: 0, max: 4, step: 0.01 },
  { label: 'Key light', key: 'key', min: 0, max: 10, step: 0.05 },
  { label: 'Key azimuth °', key: 'az', min: 0, max: 360, step: 1 },
  { label: 'Key elevation °', key: 'el', min: 5, max: 90, step: 1 },
  { label: 'Shadow opacity', key: 'shadowOpacity', min: 0, max: 1, step: 0.01 },
  { label: 'Bg blur', key: 'blur', min: 0, max: 1, step: 0.01 },
  { label: 'Model rotation °', key: 'rotY', min: 0, max: 360, step: 1 },
]
</script>

<template>
  <div id="left">
    <button class="box gtoggle" :class="{ open }" @click="open = !open">
      <span class="gt-ico">⚙</span> Global settings <span class="gt-chev">{{ open ? '▾' : '▸' }}</span>
    </button>

    <div v-if="open" id="panel" class="box">
      <div class="row">
        <label><input v-model="s.wire" type="checkbox">Wireframe</label>
        <label><input v-model="s.grid" type="checkbox">Grid</label>
        <label><input v-model="s.shadow" type="checkbox">Shadows</label>
      </div>

      <label>Tone mapping</label>
      <select v-model="s.tone">
        <option>ACES</option><option>AgX</option><option>Neutral</option><option>Linear</option><option>None</option>
      </select>
      <hr>

      <div v-for="sl in sliders" :key="sl.key">
        <label>{{ sl.label }}<output>{{ s[sl.key].toFixed(sl.step < 1 ? 2 : 0) }}</output></label>
        <input v-model.number="s[sl.key]" type="range" :min="sl.min" :max="sl.max" :step="sl.step">
      </div>

      <div class="row">
        <label><input type="checkbox" :checked="s.bgMode === 'env'" @change="s.bgMode = ($event.target as HTMLInputElement).checked ? 'env' : 'color'">Env as background</label>
      </div>
      <label>Background<input v-model="s.bg" type="color"></label>
      <hr>
      <button @click="emit('reset')">Reset lighting</button>
    </div>
  </div>
</template>
