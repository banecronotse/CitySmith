import { Vector3 } from 'three'
import { readModel } from './read.js'
import { surfaceBuffers } from './geometry.js'

// The worker owns the raw model. Replace each LOD with transferable arrays as
// we go, so the browser never needs a second copy of the nested polygon data.
export function prepareModel(text, progress) {
  const model = readModel(text)
  const transfer = []
  let origin
  let lastPercent = -1
  for (const [i, item] of model.items.entries()) {
    const percent = Math.floor(i * 100 / model.items.length)
    if (percent !== lastPercent) progress?.(percent)
    lastPercent = percent
    for (const [lod, faces] of item.levels) {
      // Use one origin across levels and subtract it before rounding to float32.
      origin ??= new Vector3(...faces[0].rings[0][0])
      const buffers = surfaceBuffers(faces, origin)
      item.levels.set(lod, buffers)
      transfer.push(buffers.positions.buffer, buffers.colors.buffer,
        buffers.normals.buffer, buffers.lines.buffer)
    }
  }
  return { model, transfer }
}
