import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { surfaceMesh } from './geometry.js'

export function viewer(canvas, onPick, onView) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  const scene = new T.Scene()
  scene.background = new T.Color(0xe7edf5)
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 2000)
  const controls = new OrbitControls(camera, canvas)
  controls.maxPolarAngle = Math.PI / 2 - 0.01
  controls.zoomToCursor = true
  const sun = new T.DirectionalLight(0xfffafa, 2.05)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  scene.add(sun, new T.HemisphereLight(0xffffff, 0xcbd7ef, 1.88))
  const world = new T.Group()
  scene.add(world)
  const highlights = new T.Group()
  scene.add(highlights)
  let inspecting = false, showEdges = true
  const tints = { open: 0xff918b, review: 0xffc465, closed: 0x64cfad, skipped: 0xc4cedc }
  const picker = new T.Raycaster()
  const home = new T.Vector3(0.64, 0.84, 1).normalize()
  let model, selection, down, pending, style = 'solid'

  function render() {
    if (pending) return
    pending = requestAnimationFrame(() => {
      pending = null
      renderer.render(scene, camera)
      onView(controls.getAzimuthalAngle(), canvas.clientHeight * camera.zoom / 2)
    })
  }
  controls.addEventListener('change', render)
  let previousRatio
  function fitRatio() {
    const width = canvas.clientWidth
    const space = width > 950 ? width - 560 : width
    return Math.min(1, space / canvas.clientHeight)
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    const ratio = fitRatio()
    if (previousRatio) camera.zoom *= ratio / previousRatio
    previousRatio = ratio
    renderer.setSize(w, h, false)
    camera.right = w / h
    camera.left = -camera.right
    camera.updateProjectionMatrix()
    render()
  }
  new ResizeObserver(resize).observe(canvas)
  resize()

  function frame(box, direction, height) {
    const size = box.getSize(new T.Vector3()).length() || 1
    camera.zoom = 2 / (height ?? size * 1.32 / fitRatio())
    controls.target.copy(box.getCenter(new T.Vector3()))
    camera.position.copy(controls.target).addScaledVector(direction, model.span * 2)
    camera.updateProjectionMatrix()
    controls.update()
    render()
  }
  function reset() {
    if (model.demo) {
      frame(new T.Box3().setFromCenterAndSize(new T.Vector3(0, 16, 0), new T.Vector3()),
        home, Math.max(125, 88 / camera.right))
    } else if (model.sample) {
      frame(model.bounds, home, Math.max(72, 82 / camera.right))
    } else frame(model.bounds, home)
  }
  function focus() {
    if (selection) frame(selection.bounds, camera.position.clone().sub(controls.target).normalize())
    else reset()
  }
  function updateMaterial(item) {
    const material = item.object.material
    const tint = inspecting && item.quality && tints[item.quality.status]
    material.color.set(tint || (item === selection ? 0x4384ff : model.demo ? 0xffffff : 0xe7ebf1))
    material.emissive.set(tint && item === selection ? 0x242424 : 0)
    material.wireframe = style === 'wire'
    if (item.object.children[0]) item.object.children[0].visible = style === 'solid'
    item.object.visible = !item.hidden
  }
  // Draw just the selected object's findings, including edges behind walls.
  function updateHighlights() {
    dispose(highlights)
    highlights.clear()
    if (!inspecting || !showEdges || !selection?.quality || selection.hidden) return
    const { boundary, overShared } = selection.quality
    const origin = model.origin
    for (const [segments, color] of [[boundary, 0xd9093c], [overShared, 0xff9600]]) {
      if (!segments.length) continue
      const positions = []
      for (const segment of segments) {
        for (const [x, y, z] of segment) positions.push(x - origin.x, z - origin.z, origin.y - y)
      }
      const geometry = new LineSegmentsGeometry().setPositions(positions)
      const lines = new LineSegments2(geometry, new LineMaterial({
        color, linewidth: 3, depthTest: false, depthWrite: false, transparent: true
      }))
      lines.renderOrder = 2
      highlights.add(lines)
    }
  }
  function select(item) {
    const old = selection
    selection = item
    if (old) updateMaterial(old)
    if (item) updateMaterial(item)
    updateHighlights()
    render()
  }
  function refresh() {
    model.items.forEach(updateMaterial)
    updateHighlights()
    renderer.shadowMap.needsUpdate = true
    render()
  }
  function dispose(obj) {
    obj.traverse(o => {
      o.geometry?.dispose()
      o.material?.dispose()
    })
  }
  function load(next, level = 'auto') {
    const bounds = new T.Box3()
    const displayed = []
    let origin
    for (const item of next.items) {
      if (item.levels) {
        const lod = level === 'auto'
          ? [...item.levels.keys()].sort((a, b) => Number(b) - Number(a))[0] : level
        const faces = item.levels.get(lod)
        if (!faces) continue
        // Subtract a local origin in double precision before creating GPU buffers.
        origin ??= new T.Vector3(...faces[0].rings[0][0])
        const object = surfaceMesh(faces, origin)
        if (!object.geometry.attributes.position.count) {
          dispose(object)
          continue
        }
        displayed.push({ ...item, lod, faces: faces.length, object })
      } else displayed.push(item)
      const entry = displayed.at(-1)
      entry.bounds = new T.Box3().setFromObject(entry.object)
      entry.height = entry.bounds.max.y - entry.bounds.min.y
      entry.object.userData.item = entry
      bounds.union(entry.bounds)
    }
    if (!displayed.length) throw new Error('No drawable building surfaces at this level.')
    dispose(world)
    world.clear()
    selection = null
    const span = Math.max(1, bounds.getSize(new T.Vector3()).length())
    model = { ...next, items: displayed, bounds, span, origin }
    for (const item of displayed) world.add(item.object)
    if (next.ground) world.add(next.ground)
    else {
      const grid = new T.GridHelper(span * 6, 120, 0xc5d0df, 0xd6dfea)
      bounds.getCenter(grid.position)
      grid.position.y = bounds.min.y - span * 0.001
      world.add(grid)
    }
    bounds.getCenter(sun.target.position)
    sun.target.updateMatrixWorld()
    sun.position.copy(sun.target.position).addScaledVector(new T.Vector3(-0.5, 1, 0.36), span)
    const edge = span * 0.55
    Object.assign(sun.shadow.camera, { left: -edge, right: edge, top: edge, bottom: -edge, far: span * 3 })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.normalBias = span * 0.0006
    camera.far = span * 8
    camera.near = span * 0.0001
    controls.minZoom = 0.4 / span
    controls.maxZoom = Math.max(5, 200 / span)
    refresh()
    reset()
    return model
  }

  canvas.addEventListener('pointerdown', e => {
    down = e.button === 0 ? [e.clientX, e.clientY] : null
  })
  canvas.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return
    down = null
    const rect = canvas.getBoundingClientRect()
    picker.setFromCamera(new T.Vector2((e.clientX - rect.left) / rect.width * 2 - 1,
      1 - (e.clientY - rect.top) / rect.height * 2), camera)
    const hit = picker.intersectObjects(world.children, false)
      .find(h => h.object.visible && h.object.userData.item)
    onPick(hit?.object.userData.item)
  })
  return {
    load, select, refresh, reset, focus,
    quality(enabled, edges) {
      if (!enabled && !inspecting) return
      inspecting = enabled
      showEdges = edges
      refresh()
    },
    shade(mode) {
      style = mode
      if (model.ground) model.ground.visible = mode !== 'wire'
      refresh()
    },
    pan(enabled) {
      controls.mouseButtons.LEFT = enabled ? T.MOUSE.PAN : T.MOUSE.ROTATE
      controls.touches.ONE = enabled ? T.TOUCH.PAN : T.TOUCH.ROTATE
      canvas.style.cursor = enabled ? 'grab' : ''
    },
    north() {
      const offset = camera.position.clone().sub(controls.target)
      camera.position.set(0, offset.y, Math.hypot(offset.x, offset.z)).add(controls.target)
      controls.update()
    },
    zoom(factor) {
      camera.zoom = T.MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom)
      camera.updateProjectionMatrix()
      render()
    }
  }
}
