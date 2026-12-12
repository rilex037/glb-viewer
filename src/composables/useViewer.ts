import { ref, reactive, watch, onMounted, onBeforeUnmount, type Ref } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

export type ToneName = 'ACES' | 'AgX' | 'Neutral' | 'Linear' | 'None'

export const DEFAULTS = {
  env: 1,
  envRot: 0,
  exposure: 1,
  key: 2,
  az: 45,
  el: 55,
  blur: 0,
  rotY: 0,
  shadow: true,
  shadowOpacity: 0.5,
}

export interface Settings {
  env: number
  envRot: number
  exposure: number
  key: number
  az: number
  el: number
  blur: number
  rotY: number
  shadow: boolean
  shadowOpacity: number
  bgMode: 'color' | 'env'
  bg: string
  tone: ToneName
  grid: boolean
  wire: boolean
}

export interface ClipInfo {
  name: string
  duration: number
}

const TONE: Record<ToneName, THREE.ToneMapping> = {
  ACES: THREE.ACESFilmicToneMapping,
  AgX: THREE.AgXToneMapping,
  Neutral: THREE.NeutralToneMapping,
  Linear: THREE.LinearToneMapping,
  None: THREE.NoToneMapping,
}

export function useViewer(canvas: Ref<HTMLCanvasElement | null>) {
  const settings = reactive<Settings>({
    ...DEFAULTS,
    bgMode: 'color',
    bg: matchMedia('(prefers-color-scheme: light)').matches ? '#e4e4e7' : '#1b1b1f',
    tone: 'ACES',
    grid: true,
    wire: false,
  })

  const status = ref('ready')
  const info = ref('')
  const hasModel = ref(false)

  // animation state
  const clips = ref<ClipInfo[]>([])
  const clipIndex = ref(0)
  const playing = ref(true)
  const time = ref(0)
  const duration = ref(0)

  let renderer: THREE.WebGLRenderer
  let camera: THREE.PerspectiveCamera
  let controls: OrbitControls
  let envTex: THREE.Texture
  let key: THREE.DirectionalLight
  let grid: THREE.GridHelper
  let ground: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>
  let ro: ResizeObserver
  const scene = new THREE.Scene()
  const modelRoot = new THREE.Group()
  const clock = new THREE.Clock()
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)

  let dirty = true
  let modelName = 'model'
  let mixer: THREE.AnimationMixer | null = null
  let action: THREE.AnimationAction | null = null
  let clipList: THREE.AnimationClip[] = []
  const sphereCenter = new THREE.Vector3()
  let sphereRadius = 1

  // ---------- settings -> scene ----------
  function updateLight() {
    const az = THREE.MathUtils.degToRad(settings.az)
    const el = THREE.MathUtils.degToRad(settings.el)
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el))
    const r = sphereRadius
    const d = r * 4
    key.position.copy(sphereCenter).addScaledVector(dir, d)
    key.target.position.copy(sphereCenter)
    key.target.updateMatrixWorld()
    const c = key.shadow.camera
    c.left = c.bottom = -r * 1.25
    c.right = c.top = r * 1.25
    c.near = Math.max(d - r * 1.5, 0.001)
    c.far = d + r * 12
    c.updateProjectionMatrix()
    key.shadow.normalBias = r * 0.01
    key.shadow.bias = -0.0004
  }

  function apply() {
    const s = settings
    dirty = true
    scene.environmentIntensity = s.env
    scene.environmentRotation.y = scene.backgroundRotation.y = THREE.MathUtils.degToRad(s.envRot)
    scene.backgroundBlurriness = s.blur
    scene.backgroundIntensity = s.env
    scene.background = s.bgMode === 'env' ? envTex : new THREE.Color(s.bg)
    renderer.toneMapping = TONE[s.tone]
    renderer.toneMappingExposure = s.exposure
    key.intensity = s.key
    key.castShadow = s.shadow
    ground.visible = s.shadow
    ground.material.opacity = s.shadowOpacity
    grid.visible = s.grid
    modelRoot.rotation.y = THREE.MathUtils.degToRad(s.rotY)
    modelRoot.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.isMesh) [m.material].flat().forEach((mat) => ((mat as THREE.MeshStandardMaterial).wireframe = s.wire))
    })
    updateLight()
  }

  // Recompute bounds -> shadow frustum + ground placement (no camera move)
  function fitShadow() {
    const box = new THREE.Box3().setFromObject(modelRoot)
    if (box.isEmpty()) return
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    sphereCenter.copy(sphere.center)
    sphereRadius = Math.max(sphere.radius, 0.001)
    const n = sphereRadius
    ground.position.set(sphere.center.x, box.min.y + n * 0.0005, sphere.center.z)
    ground.scale.setScalar(n * 8)
    grid.position.set(sphere.center.x, box.min.y, sphere.center.z)
    grid.scale.setScalar(Math.max(n / 5, 0.01))
    updateLight()
    dirty = true
  }

  function frame() {
    const box = new THREE.Box3().setFromObject(modelRoot)
    if (box.isEmpty()) return
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    const n = Math.max(size.x, size.y, size.z) || 1
    controls.target.copy(center)
    camera.near = n / 100
    camera.far = n * 100
    camera.updateProjectionMatrix()
    camera.position.copy(center).add(new THREE.Vector3(1, 0.6, 1.4).normalize().multiplyScalar(n * 1.8))
    controls.update()
    fitShadow()
  }

  function resetLighting() {
    Object.assign(settings, DEFAULTS)
  }

  // ---------- animation ----------
  function selectClip(i: number) {
    if (!mixer || !clipList[i]) return
    mixer.stopAllAction()
    action = mixer.clipAction(clipList[i])
    action.reset().play()
    mixer.update(0)
    clipIndex.value = i
    duration.value = clipList[i].duration
    time.value = 0
    dirty = true
  }

  function togglePlay() {
    playing.value = !playing.value
  }

  function seek(t: number) {
    if (!action || !mixer) return
    action.time = t
    mixer.update(0)
    time.value = t
    dirty = true
  }

  // ---------- loading ----------
  function describe(root: THREE.Object3D) {
    let meshes = 0
    let tris = 0
    const mats = new Set<THREE.Material>()
    const texs = new Set<THREE.Texture>()
    root.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      meshes++
      const g = m.geometry
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3
      ;[m.material].flat().forEach((mat) => {
        mats.add(mat)
        Object.values(mat).forEach((v) => (v as THREE.Texture)?.isTexture && texs.add(v as THREE.Texture))
      })
    })
    const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3())
    return (
      `${modelName}\n` +
      `meshes ${meshes} · tris ${Math.round(tris).toLocaleString()}\n` +
      `materials ${mats.size} · textures ${texs.size}\n` +
      `anims ${clipList.length}\n` +
      `size ${size.x.toFixed(3)} × ${size.y.toFixed(3)} × ${size.z.toFixed(3)}`
    )
  }

  async function loadFile(file: File) {
    status.value = 'loading…'
    try {
      const gltf = await loader.parseAsync(await file.arrayBuffer(), '')
      modelName = file.name.replace(/\.(glb|gltf)$/i, '')

      mixer?.stopAllAction()
      mixer = null
      action = null
      modelRoot.clear()
      modelRoot.add(gltf.scene)
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh
        if (m.isMesh) {
          m.castShadow = true
          m.receiveShadow = true
        }
        if ((o as THREE.SkinnedMesh).isSkinnedMesh) o.frustumCulled = false
      })

      clipList = gltf.animations
      clips.value = clipList.map((c, i) => ({ name: c.name || `Animation ${i + 1}`, duration: c.duration }))
      if (clipList.length) {
        mixer = new THREE.AnimationMixer(gltf.scene)
        playing.value = true
        selectClip(0)
      } else {
        duration.value = 0
        time.value = 0
      }

      hasModel.value = true
      info.value = describe(gltf.scene)
      apply()
      frame()
      status.value = 'loaded'
    } catch (e) {
      status.value = 'error: ' + ((e as Error).message || e)
    }
  }

  // ---------- lifecycle ----------
  onMounted(() => {
    const el = canvas.value!
    renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true })
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap

    camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000)
    camera.position.set(2, 1.5, 3)

    controls = new OrbitControls(camera, el)
    controls.enableDamping = false
    controls.rotateSpeed = 1.1
    controls.zoomSpeed = 1.4
    controls.panSpeed = 1.2
    controls.addEventListener('change', () => (dirty = true))

    envTex = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = envTex

    key = new THREE.DirectionalLight(0xffffff, 0)
    key.shadow.mapSize.set(2048, 2048)
    scene.add(key, key.target)

    grid = new THREE.GridHelper(10, 20, 0x666666, 0x333333)
    const gm = grid.material as THREE.Material
    gm.transparent = true
    gm.opacity = 0.5
    scene.add(grid)

    // Invisible ground that only shows shadows. The shadow fades out radially so it
    // never ends in a hard edge ("cutout" look) even though there is no visible floor.
    const gmat = new THREE.ShadowMaterial({ color: 0x000000, opacity: DEFAULTS.shadowOpacity, transparent: true, depthWrite: false })
    gmat.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'varying vec2 vGPos;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGPos = position.xy;')
      shader.fragmentShader =
        'varying vec2 vGPos;\n' +
        shader.fragmentShader.replace(
          '#include <fog_fragment>',
          'gl_FragColor.a *= 1.0 - smoothstep(0.12, 0.5, length(vGPos));\n#include <fog_fragment>',
        )
    }
    ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), gmat)
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    ground.renderOrder = 1
    scene.add(ground)

    scene.add(modelRoot)

    ro = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight, false)
      camera.aspect = el.clientWidth / el.clientHeight
      camera.updateProjectionMatrix()
      dirty = true
    })
    ro.observe(el)

    apply()
    watch(settings, apply, { deep: true })
    watch(() => settings.rotY, fitShadow)

    renderer.setAnimationLoop(() => {
      const dt = clock.getDelta()
      if (mixer && action && playing.value) {
        mixer.update(dt)
        time.value = action.time
        dirty = true
      }
      if (dirty) {
        dirty = false
        renderer.render(scene, camera)
      }
    })
  })

  onBeforeUnmount(() => {
    renderer?.setAnimationLoop(null)
    ro?.disconnect()
    controls?.dispose()
    renderer?.dispose()
  })

  return {
    settings, status, info, hasModel,
    clips, clipIndex, playing, time, duration,
    loadFile, frame, resetLighting, selectClip, togglePlay, seek,
  }
}
