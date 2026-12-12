<script setup lang="ts">
import type { ClipInfo } from '../composables/useViewer'

defineProps<{ clips: ClipInfo[]; index: number; time: number; duration: number; playing: boolean }>()
const emit = defineEmits<{ select: [i: number]; toggle: []; seek: [t: number] }>()

const fmt = (t: number) => t.toFixed(2)
</script>

<template>
  <div class="box timeline">
    <button class="play" :title="playing ? 'Pause' : 'Play'" @click="emit('toggle')">{{ playing ? '❚❚' : '▶' }}</button>
    <input
      type="range"
      min="0"
      :max="duration"
      step="0.001"
      :value="time"
      @input="emit('seek', +($event.target as HTMLInputElement).value)"
    >
    <span class="time">{{ fmt(time) }} / {{ fmt(duration) }}s</span>
    <select :value="index" @change="emit('select', +($event.target as HTMLSelectElement).value)">
      <option v-for="(c, i) in clips" :key="i" :value="i">{{ c.name }}</option>
    </select>
  </div>
</template>
