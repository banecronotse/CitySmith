// Small teaching example. The checks use the same polygon rings as imported
// models. Omit a roof panel or repeat a wall to exercise both edge failures.
export function qualitySample() {
  const items = []
  const heights = [9, 16, 10, 13, 12, 8, 7, 9, 6]
  for (const [i, h] of heights.entries()) {
    const x = (i % 3 - 1) * 18, y = (1 - Math.floor(i / 3)) * 17
    const corners = [[-6, -5], [6, -5], [6, 5], [-6, 5]]
    const base = corners.map(([dx, dy]) => [x + dx, y + dy, 0])
    const top = base.map(([x, y]) => [x, y, h])
    const points = [...base, ...top, [x - 6, y, h + 4], [x + 6, y, h + 4]]
    const polygons = ['0321', '0154', '12695', '2376', '30487', '4598', '8967']
    if (i === 4 || i === 6) polygons.splice(5, 1)
    if (i === 2) polygons.push('0154')
    const faces = polygons.map(indices => ({ rings: [Array.from(indices, j => points[j])] }))
    items.push({
      id: 'SAMPLE_0' + (i + 1), name: 'House ' + (i + 1), type: 'Building',
      levels: new Map([['2', faces]])
    })
  }
  return { items, sample: true }
}
