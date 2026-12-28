// Count source ring edges before triangulation, so mesh diagonals never enter
// the check. Snap in source space, before subtracting the scene origin.
function vertex(point) {
  return point.map(n => Number(n.toFixed(3))).join(',')
}

export function inspectShell(faces, lod) {
  const result = { status: 'skipped', boundary: [], overShared: [], degenerate: 0 }
  if (Number(lod) < 1 || !Number.isFinite(Number(lod))) return result

  const edges = new Map()
  for (const { rings } of faces) {
    for (const ring of rings) {
      const points = ring.map(vertex)
      if (points[0] === points.at(-1)) points.pop()
      if (new Set(points).size < 3) {
        result.degenerate++
        continue
      }
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length]
        if (a === b) {
          result.degenerate++
          continue
        }
        const key = a < b ? a + '|' + b : b + '|' + a
        edges.set(key, (edges.get(key) ?? 0) + 1)
      }
    }
  }
  for (const [key, count] of edges) {
    if (count === 2) continue
    const segment = key.split('|').map(p => p.split(',').map(Number))
    if (count === 1) result.boundary.push(segment)
    else result.overShared.push(segment)
  }
  if (result.boundary.length) result.status = 'open'
  else if (result.overShared.length || result.degenerate) result.status = 'review'
  else if (edges.size) result.status = 'closed'
  return result
}

export function summarize(items) {
  const totals = { closed: 0, open: 0, review: 0, skipped: 0, boundary: 0, overShared: 0 }
  for (const { quality } of items) {
    totals[quality.status]++
    totals.boundary += quality.boundary.length
    totals.overShared += quality.overShared.length
  }
  return totals
}

export function parseReport(text) {
  const report = JSON.parse(text)
  const { levels, open_feature_ids: ids, boundary_edges_total: boundary, closed, open } = report ?? {}
  if (!Array.isArray(levels) || !levels.includes(2) ||
      ![boundary, closed, open].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !Array.isArray(ids) || ids.length !== open || ids.some(id => typeof id !== 'string')) {
    throw new Error('Choose a CitySmith lod JSON report that includes LOD2.')
  }
  return { ids, boundary, closed, open }
}

export function compareReport(items, report) {
  if (!items.every(item => Number(item.lod) === 2)) return null
  const totals = summarize(items)
  const ids = new Map()
  for (const item of items) {
    if (!item.generatedId) ids.set(item.id, ids.has(item.id) ? null : item)
  }
  const frequencies = new Map()
  for (const id of report.ids) frequencies.set(id, (frequencies.get(id) ?? 0) + 1)
  const unmatched = [], disagreements = []
  for (const id of report.ids) {
    const item = ids.get(id)
    if (!item || id === '(no id)' || frequencies.get(id) > 1) unmatched.push(id)
    else if (item.quality.status === 'closed') disagreements.push(id)
  }
  const sameCounts = totals.boundary === report.boundary && totals.closed === report.closed &&
    totals.open + totals.review === report.open
  return { sameCounts, unmatched, disagreements }
}

export function exportInspection(items, filename, crs, report) {
  return {
    model: filename, crs, precision: 3, totals: summarize(items),
    objects: items.map(({ id, name, type, lod, generatedId, quality }) =>
      ({ id, name, type, lod, generatedId, ...quality })),
    comparison: report && { report, result: compareReport(items, report) }
  }
}
