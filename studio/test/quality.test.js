import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DOMParser } from '@xmldom/xmldom'
import { readModel } from '../src/read.js'
import { compareReport, exportInspection, inspectShell, parseReport, summarize } from '../src/quality.js'
import { qualitySample } from '../src/quality-sample.js'

globalThis.DOMParser = DOMParser

function inspect(filename, lod) {
  const source = readFileSync(new URL('../../tests/' + filename, import.meta.url), 'utf8')
  return readModel(source).items.map(item => ({
    ...item, lod, quality: inspectShell(item.levels.get(lod), lod)
  }))
}

const cli = {
  levels: [2], closed: 0, open: 2, boundary_edges_total: 211,
  open_feature_ids: ['CS1', '(no id)']
}

test('the LOD2 example reproduces the CLI boundary count for GML and CityJSON', () => {
  for (const file of ['lod/CS1_multiLOD.gml', 'convert/CS1_precision3.city.json']) {
    const items = inspect(file, '2')
    assert.deepEqual(summarize(items), {
      closed: 0, review: 0, open: 2, skipped: 0, boundary: 211, overShared: 3
    })
    assert.deepEqual(items.map(i => i.quality.boundary.length), [190, 21])
    const report = parseReport(JSON.stringify(cli))
    assert.deepEqual(compareReport(items, report), {
      sameCounts: true, unmatched: ['(no id)'], disagreements: []
    })
    const output = JSON.parse(JSON.stringify(exportInspection(items, file, 'local', report)))
    assert.equal(output.objects[0].boundary.length, 190)
    assert.ok(output.objects[0].boundary[0][0][0] > 450000)
    assert.equal(output.objects[0].levels, undefined)
    assert.equal(output.comparison.result.sameCounts, true)
  }
})

test('footprints are skipped and the LOD1 prisms have paired edges', () => {
  const file = 'lod/CS1_multiLOD.gml'
  const footprint = inspect(file, '0')
  assert.equal(summarize(footprint).skipped, 2)
  assert.equal(compareReport(footprint, cli), null)
  const prisms = inspect(file, '1')
  assert.equal(summarize(prisms).closed, 2)
  assert.equal(summarize(prisms).boundary, 0)
})

test('rings are implicitly closed, holes count and common edges ignore direction', () => {
  const outer = [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]]
  const hole = [[0.5, 0.5, 0], [1, 0.5, 0], [1, 1, 0]]
  const faces = [{ rings: [[...outer, outer[0]], hole] }]
  assert.equal(inspectShell(faces, '3').boundary.length, 7)
  const inset = [[1.0002, 1, 0], [1, 0.5, 0], [0.5, 0.5, 0]]
  assert.equal(inspectShell([...faces, { rings: [inset] }], '3').boundary.length, 4)
  assert.equal(inspectShell([{ rings: [outer] }, { rings: [outer] }], '2').boundary.length, 0)
  assert.equal(inspectShell([{ rings: [Array(3).fill(outer[0])] }], '3').status, 'review')
})

test('a missing roof and a repeated wall give distinct findings', () => {
  const items = qualitySample().items
  for (const item of items) item.quality = inspectShell(item.levels.get('2'), '2')
  assert.deepEqual(summarize(items), {
    open: 2, closed: 6, review: 1, skipped: 0, boundary: 8, overShared: 4
  })
  assert.equal(items[2].quality.status, 'review')
  assert.equal(items[4].quality.status, 'open')
})

test('rejects unrelated reports and reports ambiguous IDs without guessing', () => {
  for (const invalid of [null, {}, { ...cli, levels: [1] }, { ...cli, open: -1 },
    { ...cli, open_feature_ids: [65, 'missing'] }]) {
    assert.throws(() => parseReport(JSON.stringify(invalid)), /CitySmith lod/)
  }
  const items = ['A', 'A', 'B', 'Object 4'].map((id, index) => ({
    id, generatedId: index === 3, lod: '2', quality: { status: 'closed', boundary: [], overShared: [] }
  }))
  const report = { ids: ['A', 'B', 'Object 4', 'unknown'], boundary: 4, open: 4, closed: 0 }
  assert.deepEqual(compareReport(items, report), {
    sameCounts: false, unmatched: ['A', 'Object 4', 'unknown'], disagreements: ['B']
  })
})
