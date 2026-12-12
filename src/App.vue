<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { useViewer } from './composables/useViewer'
import MenuBar from './components/MenuBar.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import Timeline from './components/Timeline.vue'

const canvas = ref<HTMLCanvasElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const {
  settings, status, info, hasModel,
  clips, clipIndex, playing, time, duration,
  loadFile, frame, resetLighting, selectClip, togglePlay, seek,
} = useViewer(canvas)

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  if (f) loadFile(f)
  input.value = ''
}

const onDragOver = (e: DragEvent) => e.preventDefault()
const onDrop = (e: DragEvent) => {
  e.preventDefault()
  const f = e.dataTransfer?.files[0]
  if (f) loadFile(f)
}
const onKey = (e: KeyboardEvent) => {
  if (e.key.toLowerCase() === 'f' && !/INPUT|SELECT/.test((e.target as HTMLElement).tagName) && hasModel.value) frame()
}

onMounted(() => {
  addEventListener('dragover', onDragOver)
  addEventListener('drop', onDrop)
  addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  removeEventListener('dragover', onDragOver)
  removeEventListener('drop', onDrop)
  removeEventListener('keydown', onKey)
})
</script>

<template>
  <div id="wrap">
    <canvas ref="canvas" />
    <div v-if="!hasModel" class="hint">Drop a .glb / .gltf here<br>or File → Open</div>
  </div>

  <MenuBar :status="status" @open="fileInput?.click()" @frame="frame" @reset="resetLighting" />
  <SettingsPanel v-model="settings" @reset="resetLighting" />

  <div v-if="hasModel" class="info box"><b>Model</b><pre>{{ info }}</pre></div>

  <Timeline
    v-if="clips.length"
    :clips="clips"
    :index="clipIndex"
    :time="time"
    :duration="duration"
    :playing="playing"
    @select="selectClip"
    @toggle="togglePlay"
    @seek="seek"
  />

  <input ref="fileInput" type="file" accept=".glb,.gltf" hidden @change="onPick">
</template>
