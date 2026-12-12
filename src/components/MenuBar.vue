<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'

defineProps<{ status: string }>()
const emit = defineEmits<{ open: []; frame: []; reset: [] }>()

const openMenu = ref<string | null>(null)
const toggle = (name: string) => (openMenu.value = openMenu.value === name ? null : name)
const run = (fn: () => void) => {
  fn()
  openMenu.value = null
}
const close = () => (openMenu.value = null)

onMounted(() => addEventListener('click', close))
onBeforeUnmount(() => removeEventListener('click', close))
</script>

<template>
  <div id="bar" class="box" @click.stop>
    <div class="mn" :class="{ open: openMenu === 'file' }">
      <button class="mt" @click="toggle('file')">File</button>
      <div class="dd box">
        <button @click="run(() => emit('open'))">Open…</button>
      </div>
    </div>
    <div class="mn" :class="{ open: openMenu === 'view' }">
      <button class="mt" @click="toggle('view')">View</button>
      <div class="dd box">
        <button @click="run(() => emit('frame'))">Frame model<i>F</i></button>
        <button @click="run(() => emit('reset'))">Reset lighting</button>
      </div>
    </div>
    <span id="st">{{ status }}</span>
  </div>
</template>
