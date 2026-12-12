<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { useViewer } from './composables/useViewer'
import MenuBar from './components/MenuBar.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import MaterialsPanel from './components/MaterialsPanel.vue'
import Timeline from './components/Timeline.vue'

const canvas = ref<HTMLCanvasElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const {
  settings, status, info, hasModel, materials,
  clips, clipIndex, playing, time, duration,
  loadFile, loadEnvFile, frame, resetLighting, selectClip, togglePlay, seek,
  updateMaterialProp, replaceMaterialTexture,
} = useViewer(canvas)

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0]
  if (f) {
    if (/\.(exr|hdr)$/i.test(f.name)) loadEnvFile(f)
    else loadFile(f)
  }
  input.value = ''
}

const onDragOver = (e: DragEvent) => e.preventDefault()
const onDrop = (e: DragEvent) => {
  e.preventDefault()
  const f = e.dataTransfer?.files[0]
  if (!f) return
  if (/\.(glb|gltf)$/i.test(f.name)) loadFile(f)
  else if (/\.(exr|hdr)$/i.test(f.name)) loadEnvFile(f)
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
    <div v-if="!hasModel" class="hint">Drop a .glb / .gltf (or .exr / .hdr) here<br>or File → Open</div>
  </div>

  <MenuBar :status="status" @open="fileInput?.click()" @frame="frame" @reset="resetLighting" />

  <div id="left">
    <SettingsPanel v-model="settings" @reset="resetLighting" @load-env="loadEnvFile" />
    <MaterialsPanel :materials="materials" @update-prop="updateMaterialProp" @replace-tex="replaceMaterialTexture" />
  </div>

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

  <input ref="fileInput" type="file" accept=".glb,.gltf,.exr,.hdr" hidden @change="onPick">
</template>
