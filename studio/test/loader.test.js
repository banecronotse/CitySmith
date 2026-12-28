import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { prepareModel } from '../src/prepare.js'
import { modelLoader } from '../src/loader.js'
import { surfaceMesh } from '../src/geometry.js'

test('worker output transfers all levels and geometry without retaining source polygons', () => {
  for (const name of ['lod/CS1_multiLOD.gml', 'convert/CS1_precision3.city.json']) {
    const text = readFileSync(new URL('../../tests/' + name, import.meta.url), 'utf8')
    const progress = []
    const { model, transfer } = prepareModel(text, percent => progress.push(percent))
    assert.deepEqual(progress, [0, 50])
    const received = structuredClone(model, { transfer })
    assert.ok(transfer.every(buffer => buffer.byteLength === 0))
    for (const item of received.items) {
      assert.deepEqual([...item.levels.keys()].sort(), ['0', '1', '2', '3'])
      for (const buffers of item.levels.values()) {
        assert.ok(buffers.count > 0)
        assert.ok(buffers.positions.length > 0)
        assert.equal(buffers.colors.length, buffers.positions.length)
        assert.equal(buffers.normals.length, buffers.positions.length)
        const mesh = surfaceMesh(buffers)
        assert.equal(mesh.geometry.attributes.position.array, buffers.positions)
        assert.equal(mesh.children[0].geometry.attributes.position.array, buffers.lines)
      }
    }
  }
})

test('the worker parser rejects malformed XML and document types', () => {
  assert.throws(() => prepareModel('<root><broken></root>'), /Malformed XML/)
  assert.throws(() => prepareModel('<!DOCTYPE root><root/>'), /document types/)
})

test('size limit, replacement, cancellation and failure leave the last successful load in place', t => {
  const workers = [], statuses = [], completed = [], errors = []
  const original = globalThis.Worker
  t.after(() => {
    if (original === undefined) delete globalThis.Worker
    else globalThis.Worker = original
  })
  globalThis.Worker = class {
    constructor() { workers.push(this) }
    postMessage(file) { this.file = file }
    terminate() { this.stopped = true }
    emit(data) { this.onmessage({ data }) }
  }
  const loader = modelLoader({
    progress: status => statuses.push(status),
    complete: (model, name) => completed.push([model, name]),
    fail: message => errors.push(message)
  })
  const size = 100 * 1024 * 1024
  loader.open({ size: size + 1 })
  assert.match(errors.pop(), /100 MiB/)
  assert.equal(workers.length, 0)
  loader.open({ size, name: 'first.gml' })
  const second = { size, name: 'second.city.json' }
  loader.open(second)
  assert.equal(workers[0].stopped, true)
  workers[0].emit({ model: 'stale' })
  assert.equal(workers[1].file, second)
  workers[1].emit({ status: 'parsing' })
  assert.equal(statuses.at(-1), 'parsing')
  workers[1].emit({ model: 'current' })
  loader.open(second)
  loader.cancel()
  workers[2].emit({ model: 'cancelled' })
  loader.open(second)
  workers[3].emit({ error: 'invalid geometry' })
  loader.open(second)
  workers[4].onerror()
  assert.ok(workers.every(worker => worker.stopped))
  assert.equal(statuses.at(-1), null)
  assert.deepEqual(completed, [['current', second.name]])
  assert.equal(errors[0], 'invalid geometry')
  assert.match(errors[1], /Could not load/)
})
