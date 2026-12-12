import { ref, reactive, watch, onMounted, onBeforeUnmount, type Ref } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

export type RenderMode = 'full' | 'matcap' | 'wireframe'
export type TextureSlot = 'map' | 'normalMap' | 'roughnessMap' | 'emissiveMap'

export const DEFAULTS = {
  env: 0.3,
  ambient: 0.85,
  envRot: 0,
  key: 2,
  az: 45,
  el: 55,
  blur: 0.05,
  shadow: true,
  shadowOpacity: 0.5,
}

export interface Settings {
  env: number
  ambient: number
  envRot: number
  key: number
  az: number
  el: number
  blur: number
  shadow: boolean
  shadowOpacity: number
  bgMode: 'color' | 'env'
  bg: string
  grid: boolean
  renderMode: RenderMode
}

export interface MaterialEntry {
  id: number
  name: string
  roughness: number
  metalness: number
  normalFlipY: boolean
  normalStrength: number
  thumbs: Record<TextureSlot, string | null>
}

export interface ClipInfo {
  name: string
  duration: number
}

function createStudioMatcapTexture(): THREE.CanvasTexture {
  const size = 256
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(size, size)
  const l1 = new THREE.Vector3(0.45, 0.7, 0.55).normalize()
  const l2 = new THREE.Vector3(-0.6, 0.2, 0.35).normalize()
  const view = new THREE.Vector3(0, 0, 1)
  const h1 = l1.clone().add(view).normalize()

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1
      const ny = 1 - (y / (size - 1)) * 2
      const r2 = nx * nx + ny * ny
      const nz = r2 <= 1 ? Math.sqrt(1 - r2) : 0
      const n = new THREE.Vector3(nx, ny, r2 <= 1 ? nz : 0.001).normalize()

      const diff1 = Math.max(0, n.dot(l1))
      const diff2 = Math.max(0, n.dot(l2)) * 0.32
      const rim = Math.pow(1 - Math.max(0, n.z), 2.8) * 0.28
      const spec = Math.pow(Math.max(0, n.dot(h1)), 28) * 0.25
      const base = 0.22 + diff1 * 0.58 + diff2 + rim + spec
      const v = Math.max(0, Math.min(255, Math.round(Math.pow(base, 1 / 2.2) * 255)))
      const idx = (y * size + x) * 4
      img.data[idx] = v
      img.data[idx + 1] = v
      img.data[idx + 2] = v
      img.data[idx + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function textureToThumb(tex: THREE.Texture | null | undefined): string | null {
  if (!tex || !tex.image) return null
  const src = tex.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap
  const w = (src as HTMLImageElement).naturalWidth || src.width
  const h = (src as HTMLImageElement).naturalHeight || src.height
  if (!w || !h) return null
  const c = document.createElement('canvas')
  c.width = 96
  c.height = 96
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(src as CanvasImageSource, 0, 0, 96, 96)
  return c.toDataURL('image/png')
}

export function useViewer(canvas: Ref<HTMLCanvasElement | null>) {
  const settings = reactive<Settings>({
    ...DEFAULTS,
    bgMode: 'env',
    bg: '#6b6b7b',
    grid: false,
    renderMode: 'full',
  })

  const status = ref('ready')
  const info = ref('')
  const hasModel = ref(false)
  const materials = ref<MaterialEntry[]>([])

  const clips = ref<ClipInfo[]>([])
  const clipIndex = ref(0)
  const playing = ref(true)
  const time = ref(0)
  const duration = ref(0)

  let renderer: THREE.WebGLRenderer
  let camera: THREE.PerspectiveCamera
  let controls: OrbitControls
  let pmrem: THREE.PMREMGenerator
  let envTex: THREE.Texture
  let skyRawTex: THREE.Texture | null = null
  let skyDome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  let matcapTex: THREE.Texture
  let ambientLight: THREE.AmbientLight
  let key: THREE.DirectionalLight
  let grid: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  let ground: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>
  let ro: ResizeObserver
  const scene = new THREE.Scene()
  const modelRoot = new THREE.Group()
  const clock = new THREE.Clock()
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const exrLoader = new EXRLoader()
  const rgbeLoader = new RGBELoader()
  const raycaster = new THREE.Raycaster()

  let dirty = true
  let modelName = 'model'
  let mixer: THREE.AnimationMixer | null = null
  let action: THREE.AnimationAction | null = null
  let clipList: THREE.AnimationClip[] = []
  const sphereCenter = new THREE.Vector3()
  let sphereRadius = 1

  const origMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>()
  const matList: THREE.MeshStandardMaterial[] = []
  const matcapCache = new Map<THREE.MeshStandardMaterial, THREE.MeshMatcapMaterial>()

  let tween: {
    startPos: THREE.Vector3
    endPos: THREE.Vector3
    startTgt: THREE.Vector3
    endTgt: THREE.Vector3
    elapsed: number
    dur: number
  } | null = null

  let lightDragging = false
  let lastPtrX = 0
  let lastPtrY = 0

  function setEquirectEnv(rawTex: THREE.Texture) {
    rawTex.mapping = THREE.EquirectangularReflectionMapping
    rawTex.wrapS = THREE.RepeatWrapping
    rawTex.wrapT = THREE.ClampToEdgeWrapping
    rawTex.minFilter = THREE.LinearFilter
    rawTex.magFilter = THREE.LinearFilter
    const nextEnv = pmrem.fromEquirectangular(rawTex).texture
    if (envTex) envTex.dispose()
    if (skyRawTex && skyRawTex !== rawTex) skyRawTex.dispose()
    envTex = nextEnv
    skyRawTex = rawTex
    scene.environment = envTex
    skyDome.material.uniforms.uSkyMap.value = rawTex
    skyDome.material.uniforms.uHasSky.value = 1.0
    apply()
  }

  async function loadDefaultSky() {
    try {
      const url = new URL('./sky.exr', window.location.href).href
      const tex = await exrLoader.loadAsync(url)
      setEquirectEnv(tex)
    } catch {
      // keep RoomEnvironment fallback if sky.exr is unavailable
    }
  }

  async function loadEnvFile(file: File) {
    status.value = 'loading env…'
    const url = URL.createObjectURL(file)
    try {
      const isHdr = /\.hdr$/i.test(file.name)
      const tex = isHdr ? await rgbeLoader.loadAsync(url) : await exrLoader.loadAsync(url)
      setEquirectEnv(tex)
      settings.bgMode = 'env'
      status.value = `env: ${file.name}`
    } catch (e) {
      status.value = 'env error: ' + ((e as Error).message || e)
    } finally {
      URL.revokeObjectURL(url)
    }
  }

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

  function getMatcapFor(src: THREE.MeshStandardMaterial): THREE.MeshMatcapMaterial {
    let mc = matcapCache.get(src)
    if (!mc) {
      mc = new THREE.MeshMatcapMaterial({
        matcap: matcapTex,
        normalMap: src.normalMap,
        normalScale: src.normalScale ? src.normalScale.clone() : new THREE.Vector2(1, 1),
        side: src.side,
        flatShading: false,
      })
      matcapCache.set(src, mc)
    } else {
      mc.normalMap = src.normalMap
      if (src.normalScale) mc.normalScale.copy(src.normalScale)
      mc.needsUpdate = true
    }
    return mc
  }

  function apply() {
    const s = settings
    dirty = true
    scene.environmentIntensity = s.env
    scene.environmentRotation.y = THREE.MathUtils.degToRad(s.envRot)
    ambientLight.intensity = s.ambient
    key.intensity = s.key
    key.castShadow = s.shadow
    ground.visible = s.shadow
    ground.material.opacity = s.shadowOpacity
    grid.visible = s.grid

    const bgCol = new THREE.Color(s.bg)
    scene.background = bgCol
    skyDome.material.uniforms.uBgColor.value.copy(bgCol)
    skyDome.material.uniforms.uShowSky.value = s.bgMode === 'env' ? 1.0 : 0.0
    skyDome.material.uniforms.uBlur.value = s.blur
    skyDome.material.uniforms.uEnvRot.value = THREE.MathUtils.degToRad(s.envRot)

    const isWire = s.renderMode === 'wireframe'
    const isMatcap = s.renderMode === 'matcap'

    modelRoot.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      const orig = origMaterials.get(m)
      if (!orig) return
      if (isMatcap) {
        m.material = Array.isArray(orig)
          ? orig.map((mat) => getMatcapFor(mat as THREE.MeshStandardMaterial))
          : getMatcapFor(orig as THREE.MeshStandardMaterial)
      } else {
        m.material = orig
        ;[orig].flat().forEach((mat) => {
          ;(mat as THREE.MeshStandardMaterial).wireframe = isWire
        })
      }
    })
    updateLight()
  }

  function fitShadow() {
    const box = new THREE.Box3().setFromObject(modelRoot)
    if (box.isEmpty()) return
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    sphereCenter.copy(sphere.center)
    sphereRadius = Math.max(sphere.radius, 0.001)
    const n = sphereRadius
    ground.position.set(sphere.center.x, box.min.y + n * 0.0005, sphere.center.z)
    ground.scale.setScalar(n * 8)

    const gridScale = Math.max(n * 28, 1)
    grid.position.set(sphere.center.x, box.min.y, sphere.center.z)
    grid.scale.setScalar(gridScale)
    grid.material.uniforms.uScale.value = gridScale
    grid.material.uniforms.uStep.value = Math.pow(10, Math.floor(Math.log10(Math.max(n * 0.35, 1e-4))))
    updateLight()
    dirty = true
  }

  function frame() {
    const box = new THREE.Box3().setFromObject(modelRoot)
    if (box.isEmpty()) return
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    const n = Math.max(size.x, size.y, size.z) || 1
    tween = null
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

  function syncMaterialEntries() {
    materials.value = matList.map((mat, id) => {
      const ny = mat.normalScale ? mat.normalScale.y : 1
      const nx = mat.normalScale ? mat.normalScale.x : 1
      return {
        id,
        name: mat.name || `Material ${id + 1}`,
        roughness: mat.roughness ?? 1,
        metalness: mat.metalness ?? 0,
        normalFlipY: ny < 0,
        normalStrength: Math.abs(nx) || 1,
        thumbs: {
          map: textureToThumb(mat.map),
          normalMap: textureToThumb(mat.normalMap),
          roughnessMap: textureToThumb(mat.roughnessMap),
          emissiveMap: textureToThumb(mat.emissiveMap),
        },
      }
    })
  }

  function updateMaterialProp(id: number, patch: { roughness?: number; metalness?: number; normalFlipY?: boolean; normalStrength?: number }) {
    const mat = matList[id]
    const entry = materials.value[id]
    if (!mat || !entry) return
    if (patch.roughness !== undefined) {
      mat.roughness = patch.roughness
      entry.roughness = patch.roughness
    }
    if (patch.metalness !== undefined) {
      mat.metalness = patch.metalness
      entry.metalness = patch.metalness
    }
    if (patch.normalFlipY !== undefined) entry.normalFlipY = patch.normalFlipY
    if (patch.normalStrength !== undefined) entry.normalStrength = patch.normalStrength
    if (patch.normalFlipY !== undefined || patch.normalStrength !== undefined) {
      const str = entry.normalStrength
      if (!mat.normalScale) mat.normalScale = new THREE.Vector2(str, entry.normalFlipY ? -str : str)
      else mat.normalScale.set(str, entry.normalFlipY ? -str : str)
      const mc = matcapCache.get(mat)
      if (mc) mc.normalScale.copy(mat.normalScale)
    }
    mat.needsUpdate = true
    dirty = true
  }

  async function replaceMaterialTexture(id: number, slot: TextureSlot, file: File) {
    const mat = matList[id]
    const entry = materials.value[id]
    if (!mat || !entry) return
    const url = URL.createObjectURL(file)
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const im = new Image()
        im.onload = () => resolve(im)
        im.onerror = reject
        im.src = url
      })
      const tex = new THREE.Texture(img)
      tex.flipY = false
      tex.wrapS = THREE.RepeatWrapping
      tex.wrapT = THREE.RepeatWrapping
      tex.colorSpace = slot === 'map' || slot === 'emissiveMap' ? THREE.SRGBColorSpace : THREE.NoColorSpace
      tex.needsUpdate = true

      if (slot === 'roughnessMap') {
        mat.roughnessMap = tex
        mat.metalnessMap = tex
      } else {
        mat[slot] = tex
      }
      if (slot === 'emissiveMap' && mat.emissive.getHex() === 0) {
        mat.emissive.setHex(0xffffff)
      }
      mat.needsUpdate = true
      if (slot === 'normalMap') {
        const mc = matcapCache.get(mat)
        if (mc) {
          mc.normalMap = tex
          mc.needsUpdate = true
        }
      }
      entry.thumbs[slot] = textureToThumb(tex)
      dirty = true
    } finally {
      URL.revokeObjectURL(url)
    }
  }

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
      origMaterials.clear()
      matList.length = 0
      matcapCache.clear()
      modelRoot.clear()
      modelRoot.add(gltf.scene)

      const seenMats = new Set<THREE.MeshStandardMaterial>()
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh
        if (m.isMesh) {
          m.castShadow = true
          m.receiveShadow = true
          origMaterials.set(m, m.material)
          ;[m.material].flat().forEach((mat) => {
            const sm = mat as THREE.MeshStandardMaterial
            if (sm && !seenMats.has(sm)) {
              seenMats.add(sm)
              matList.push(sm)
            }
          })
        }
        if ((o as THREE.SkinnedMesh).isSkinnedMesh) o.frustumCulled = false
      })
      syncMaterialEntries()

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

  function onPointerDown(e: PointerEvent) {
    if (e.button === 0 && e.ctrlKey) {
      e.stopImmediatePropagation()
      e.preventDefault()
      lightDragging = true
      lastPtrX = e.clientX
      lastPtrY = e.clientY
      canvas.value?.setPointerCapture(e.pointerId)
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!lightDragging) return
    e.stopImmediatePropagation()
    e.preventDefault()
    const dx = e.clientX - lastPtrX
    const dy = e.clientY - lastPtrY
    lastPtrX = e.clientX
    lastPtrY = e.clientY
    settings.az = (settings.az - dx * 0.45 + 360) % 360
    settings.envRot = (settings.envRot - dx * 0.45 + 360) % 360
    settings.el = Math.max(5, Math.min(89, settings.el + dy * 0.35))
  }

  function onPointerUp(e: PointerEvent) {
    if (!lightDragging) return
    lightDragging = false
    try {
      canvas.value?.releasePointerCapture(e.pointerId)
    } catch {
      // ignore if already released
    }
  }

  function onDblClick(e: MouseEvent) {
    const el = canvas.value
    if (!el || !hasModel.value) return
    const rect = el.getBoundingClientRect()
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    )
    raycaster.setFromCamera(ndc, camera)
    const hits = raycaster.intersectObjects(modelRoot.children, true)
    if (!hits.length) return

    const hitPt = hits[0].point.clone()
    const viewDir = camera.position.clone().sub(controls.target)
    const curDist = viewDir.length() || sphereRadius * 2
    viewDir.normalize()
    const newDist = Math.max(sphereRadius * 0.12, Math.min(curDist * 0.55, sphereRadius * 1.15))

    tween = {
      startPos: camera.position.clone(),
      endPos: hitPt.clone().addScaledVector(viewDir, newDist),
      startTgt: controls.target.clone(),
      endTgt: hitPt,
      elapsed: 0,
      dur: 0.35,
    }
    dirty = true
  }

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
    controls.addEventListener('start', () => (tween = null))

    el.addEventListener('pointerdown', onPointerDown, { capture: true })
    el.addEventListener('pointermove', onPointerMove, { capture: true })
    el.addEventListener('pointerup', onPointerUp, { capture: true })
    el.addEventListener('pointercancel', onPointerUp, { capture: true })
    el.addEventListener('dblclick', onDblClick)

    pmrem = new THREE.PMREMGenerator(renderer)
    envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = envTex
    matcapTex = createStudioMatcapTexture()

    // Sky-only environment dome that smoothly blends to solid uBgColor below horizon
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uSkyMap: { value: null },
        uHasSky: { value: 0.0 },
        uShowSky: { value: 1.0 },
        uBgColor: { value: new THREE.Color(settings.bg) },
        uBlur: { value: settings.blur },
        uEnvRot: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uSkyMap;
        uniform float uHasSky;
        uniform float uShowSky;
        uniform vec3 uBgColor;
        uniform float uBlur;
        uniform float uEnvRot;
        varying vec3 vDir;
        const float PI = 3.14159265359;

        vec3 sampleEquirect(vec3 d) {
          float u = atan(d.z, d.x) / (2.0 * PI) + 0.5;
          float v = asin(clamp(d.y, -0.9999, 0.9999)) / PI + 0.5;
          return texture2D(uSkyMap, vec2(u, v)).rgb;
        }

        vec3 sampleBlurredSky(vec3 d, float blur) {
          if (blur <= 0.005) return sampleEquirect(d);
          float r = blur * 0.18;
          vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), d + vec3(0.0, 0.0, 1e-4)));
          vec3 up = cross(d, right);
          vec3 acc = sampleEquirect(d) * 0.25;
          for (int i = 0; i < 8; i++) {
            float a = float(i) * (2.0 * PI / 8.0);
            vec3 off = (right * cos(a) + up * sin(a)) * r;
            acc += sampleEquirect(normalize(d + off)) * (0.75 / 8.0);
          }
          return acc;
        }

        void main() {
          vec3 dir = normalize(vDir);
          if (uHasSky < 0.5 || uShowSky < 0.5) {
            gl_FragColor = vec4(uBgColor, 1.0);
            return;
          }
          float ca = cos(-uEnvRot), sa = sin(-uEnvRot);
          vec3 rdir = vec3(dir.x * ca - dir.z * sa, dir.y, dir.x * sa + dir.z * ca);
          vec3 skyLin = sampleBlurredSky(rdir, uBlur);
          vec3 skySrgb = pow(clamp(skyLin / (skyLin + vec3(1.0)), 0.0, 1.0), vec3(1.0 / 2.2));
          float skyMask = smoothstep(-0.06, 0.16, dir.y);
          gl_FragColor = vec4(mix(uBgColor, skySrgb, skyMask), 1.0);
        }
      `,
    })
    skyDome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 24), skyMat)
    skyDome.renderOrder = -1000
    skyDome.frustumCulled = false
    scene.add(skyDome)

    loadDefaultSky()

    ambientLight = new THREE.AmbientLight(0xffffff, settings.ambient)
    scene.add(ambientLight)

    key = new THREE.DirectionalLight(0xffffff, 0)
    key.shadow.mapSize.set(2048, 2048)
    scene.add(key, key.target)

    // Infinite-feeling anti-aliased grid that fades smoothly into distance
    const gridMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uScale: { value: 28.0 },
        uStep: { value: 0.1 },
      },
      vertexShader: `
        varying vec2 vWorldXZ;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldXZ = wp.xz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uStep;
        varying vec2 vWorldXZ;
        varying vec2 vUv;

        float gridLine(vec2 coord, float stepSize) {
          vec2 p = coord / stepSize;
          vec2 g = abs(fract(p - 0.5) - 0.5) / fwidth(p);
          float line = min(g.x, g.y);
          return 1.0 - min(line, 1.0);
        }

        void main() {
          float minor = gridLine(vWorldXZ, uStep);
          float major = gridLine(vWorldXZ, uStep * 10.0);
          float radial = 1.0 - smoothstep(0.12, 0.5, length(vUv - 0.5));
          float alpha = max(minor * 0.22, major * 0.45) * radial;
          if (alpha < 0.003) discard;
          vec3 col = mix(vec3(0.45), vec3(0.68), major);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    })
    grid = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), gridMat)
    grid.rotation.x = -Math.PI / 2
    grid.scale.setScalar(28)
    scene.add(grid)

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

    renderer.setAnimationLoop(() => {
      const dt = clock.getDelta()
      if (tween) {
        tween.elapsed += Math.min(dt, 0.05)
        const t = Math.min(1, tween.elapsed / tween.dur)
        const ease = 1 - Math.pow(1 - t, 3)
        camera.position.lerpVectors(tween.startPos, tween.endPos, ease)
        controls.target.lerpVectors(tween.startTgt, tween.endTgt, ease)
        controls.update()
        if (t >= 1) tween = null
        dirty = true
      }
      if (mixer && action && playing.value) {
        mixer.update(dt)
        time.value = action.time
        dirty = true
      }
      if (dirty) {
        dirty = false
        skyDome.position.copy(camera.position)
        renderer.render(scene, camera)
      }
    })
  })

  onBeforeUnmount(() => {
    const el = canvas.value
    if (el) {
      el.removeEventListener('pointerdown', onPointerDown, { capture: true })
      el.removeEventListener('pointermove', onPointerMove, { capture: true })
      el.removeEventListener('pointerup', onPointerUp, { capture: true })
      el.removeEventListener('pointercancel', onPointerUp, { capture: true })
      el.removeEventListener('dblclick', onDblClick)
    }
    renderer?.setAnimationLoop(null)
    ro?.disconnect()
    controls?.dispose()
    pmrem?.dispose()
    envTex?.dispose()
    skyRawTex?.dispose()
    matcapTex?.dispose()
    renderer?.dispose()
  })

  return {
    settings, status, info, hasModel, materials,
    clips, clipIndex, playing, time, duration,
    loadFile, loadEnvFile, frame, resetLighting, selectClip, togglePlay, seek,
    updateMaterialProp, replaceMaterialTexture,
  }
}
