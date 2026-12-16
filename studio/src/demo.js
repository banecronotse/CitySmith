import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// A small synthetic district. Batch the architectural details per building so
// selection and visibility work without a draw call for each pane or tree.
function batch() {
  const parts = []
  function add(geometry, color, x, y, z) {
    geometry.translate(x, y, z)
    const colors = new Float32Array(geometry.attributes.position.count * 3)
    const tint = new T.Color(color)
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i)
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
    parts.push(geometry)
  }
  function box(x, y, z, width, height, depth, color) {
    add(new T.BoxGeometry(width, height, depth).toNonIndexed(), color, x, y, z)
  }
  function mesh() {
    const geometry = mergeGeometries(parts)
    const result = new T.Mesh(geometry, new T.MeshStandardMaterial({
      vertexColors: true, flatShading: true
    }))
    result.castShadow = result.receiveShadow = true
    return result
  }
  return { add, box, mesh }
}

function building(x, z, w, d, floors, variant) {
  const { box, mesh } = batch()
  const wall = [0xfafafa, 0xf6f4f0, 0xf0f3f8, 0xfffffe][variant]
  const glass = [0x9eafc0, 0xb3bdc7, 0x93a9bc, 0xb0becd][variant]
  const roof = floors * 3.5
  for (let f = 0; f < floors; f++) {
    const y = 3.5 * f
    box(x, y + 0.56, z, w, 1.12, d, wall)
    box(x, y + 2.3, z, w - 0.25, 2.4, d - 0.25, glass)
  }
  const spacing = [4, 3, 5, 3.6][variant]
  const column = [0.45, 1, 0.52, 1.5][variant]
  for (const side of [-1, 1]) {
    const nx = Math.round(w / spacing), nz = Math.round(d / spacing)
    for (let i = 0; i <= nx; i++) {
      box(x + (i / nx - 0.5) * (w - column), roof / 2, z + side * (d / 2 - 0.16),
        column, roof, 0.34, wall)
    }
    for (let i = 0; i <= nz; i++) {
      box(x + side * (w / 2 - 0.16), roof / 2, z + (i / nz - 0.5) * (d - column),
        0.34, roof, column, wall)
    }
    box(x, roof + 0.43, z + side * (d / 2 - 0.14), w, 0.55, 0.28, wall)
    box(x + side * (w / 2 - 0.14), roof + 0.43, z, 0.28, 0.55, d, wall)
  }
  box(x, roof, z, w + 0.22, 0.42, d + 0.22, wall)
  box(x - w * 0.17, roof + 1.45, z - d * 0.15, w * 0.36, 2.5, d * 0.35, wall)
  box(x - w * 0.17, roof + 2.74, z - d * 0.15, w * 0.36 + 0.4, 0.2, d * 0.35 + 0.4, wall)
  for (let i = 0; i <= variant; i++) {
    box(x + w * 0.22, roof + 0.72, z - 4 + i * 2.6, 3.1, 1, 1.9, 0xc5cdd5)
  }
  return mesh()
}

export function district() {
  const items = []
  const { box, add, mesh } = batch()
  let seed = 63
  function random() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  function tree(x, z) {
    const size = 1.5 + random()
    box(x, 1.7, z, 0.35, 3.4, 0.35, 0x867b69)
    const leaves = new T.IcosahedronGeometry(size, 1).scale(1, 1.3, 1)
    add(leaves, random() < 0.5 ? 0x8faf95 : 0xa4bb91, x, 2.2 + size, z)
  }
  const names = ['Atlas Tower', 'Birch Hall', 'Cedar Point', 'Dockside House', 'Eastbank',
    'Foundry Place', 'Garden Court', 'Harbor House', 'Ivy Square', 'Juniper Hall']
  const blocks = [[0, 0], [1, 0], [0, 1], [1, 1], [0, -1], [-1, 0], [-1, -1], [-1, 1], [1, -1]]
  for (const [a, b] of blocks) {
    const x = a * 74 - 14, z = b * 74 - 14
    box(x, -0.6, z, 74, 0.5, 74, 0xb3bfcb)
    box(x, -0.18, z, 62, 0.36, 62, 0xe3e8ea)
    for (const side of [-1, 1]) {
      for (let i = -24; i <= 24; i += 8) {
        tree(x + i + random(), z + 28.6 * side)
        tree(x + 28.6 * side, z + i + random())
        box(x + i, -0.33, z + 37 * side, 3.3, 0.04, 0.18, 0xffffff)
        box(x + 37 * side, -0.33, z + i, 0.18, 0.04, 3.3, 0xffffff)
      }
      for (let i = -4; i <= 4; i++) {
        box(x + 28 * side, -0.33, z + 37 + i * 1.15, 3, 0.04, 0.56, 0xffffff)
        box(x + 37 + i * 1.15, -0.33, z + 28 * side, 0.56, 0.04, 3, 0xffffff)
      }
    }
    for (const [u, v] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const i = items.length
      const w = i ? 16 + Math.floor(random() * 9) : 23
      const d = i ? 16 + Math.floor(random() * 9) : 21
      const floors = [12, 5, 7, 4][i] ?? 3 + Math.floor(random() * (a + b > 0 ? 4 : 7))
      const object = building(x + 14 * u, z + 14 * v, w, d, floors, i % 4)
      items.push({
        id: 'BLDG_' + String(i + 1).padStart(3, '0'), name: names[i] || 'West End ' + (i + 1),
        type: 'Building', floors, footprint: w * d, object
      })
    }
  }
  return { items, ground: mesh(), demo: true }
}
