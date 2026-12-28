import * as T from 'three'

// Project onto the plane with the largest signed area. XY alone collapses walls.
export function triangulate(rings) {
  const points = rings.map(ring => ring.map(p => new T.Vector3(...p)))
  const normal = new T.Vector3()
  const outer = points[0]
  for (let i = 2; i < outer.length; ++i) {
    normal.add(new T.Vector3().crossVectors(
      outer[i - 1].clone().sub(outer[0]), outer[i].clone().sub(outer[0])))
  }
  const axes = normal.toArray().map(Math.abs)
  const axis = axes.indexOf(Math.max(...axes))
  const project = v => new T.Vector2(v.getComponent((axis + 1) % 3), v.getComponent((axis + 2) % 3))
  const projected = points.map(ring => {
    if (ring[0].equals(ring.at(-1))) ring.pop()
    return ring.map(project)
  })
  const vertices = points.flat()
  return T.ShapeUtils.triangulateShape(projected[0], projected.slice(1))
    .flat().map(i => vertices[i])
}

export function surfaceBuffers(faces, origin) {
  const positions = [], colors = []
  for (const { rings, type } of faces) {
    const color = new T.Color(type === 'Window' ? 0x8faabd : type === 'Door' ? 0x85939f : 0xffffff)
    for (const p of triangulate(rings)) {
      colors.push(color.r, color.g, color.b)
      positions.push(p.x - origin.x, p.z - origin.z, origin.y - p.y)
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  const edges = new T.EdgesGeometry(geometry, 16)
  return {
    count: faces.length,
    positions: geometry.attributes.position.array,
    colors: geometry.attributes.color.array,
    normals: geometry.attributes.normal.array,
    lines: edges.attributes.position.array
  }
}

export function surfaceMesh({ positions, colors, normals, lines }) {
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  geometry.setAttribute('normal', new T.BufferAttribute(normals, 3))
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({
    vertexColors: true, side: T.DoubleSide, flatShading: true
  }))
  mesh.castShadow = mesh.receiveShadow = true
  const edges = new T.BufferGeometry()
  edges.setAttribute('position', new T.BufferAttribute(lines, 3))
  mesh.add(new T.LineSegments(edges, new T.LineBasicMaterial({
    color: 0x435675, transparent: true, opacity: 0.48
  })))
  return mesh
}
