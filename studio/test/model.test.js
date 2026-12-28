import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DOMParser } from '@xmldom/xmldom'
import { Triangle, Vector3 } from 'three'
import { readModel } from '../src/read.js'
import { triangulate, surfaceMesh } from '../src/geometry.js'

globalThis.DOMParser = DOMParser
function fixture(name) {
  return readModel(readFileSync(new URL('../../tests/' + name, import.meta.url), 'utf8'))
}

test('CityGML keeps parts separate and resolves shared surfaces once per level', () => {
  const { items, crs } = fixture('lod/CS1_multiLOD.gml')
  assert.equal(crs, 'epsg:32634')
  assert.equal(items.length, 2)
  assert.equal(items[0].id, 'CS1')
  assert.equal(items[1].type, 'BuildingPart')
  assert.deepEqual([...items[0].levels.keys()], ['0', '1', '2', '3'])
  assert.equal(items[0].levels.get('2').length, 50)
  assert.equal(items[0].levels.get('3').filter(f => f.type === 'Window').length, 25)
})

test('local polygon links work across the document with arbitrary XML prefixes', () => {
  const { items } = readModel(`<root xmlns:b="http://www.opengis.net/citygml/building/2.0"
    xmlns:g="http://www.opengis.net/gml" xmlns:x="http://www.w3.org/1999/xlink">
    <b:Building><b:lod2MultiSurface><g:surfaceMember x:href="#p"/></b:lod2MultiSurface>
    </b:Building><g:Polygon g:id="p"><g:exterior><g:LinearRing>
    <g:pos>0 0 0</g:pos><g:pos>1 0 0</g:pos><g:pos>0 1 0</g:pos><g:pos>0 0 0</g:pos>
    </g:LinearRing></g:exterior></g:Polygon></root>`)
  assert.equal(items[0].levels.get('2').length, 1)
})

test('CityJSON restores quantised coordinates and preserves LODs and part IDs', () => {
  const a = fixture('CS2.city.json').items[0]
  const b = fixture('CS2_multiLOD.gml').items[0]
  assert.equal(a.id, b.id)
  for (const lod of ['0', '1', '2']) {
    assert.equal(a.levels.get(lod).length, b.levels.get(lod).length)
    const point = item => new Vector3(...item.levels.get(lod)[0].rings[0][0])
    assert.ok(point(a).distanceTo(point(b)) < 0.001)
  }
  const { items } = fixture('convert/CS1_precision3.city.json')
  assert.equal(items[1].id, fixture('lod/CS1_multiLOD.gml').items[1].id)
})

test('vertical polygons triangulate around interior rings', () => {
  const ring = (a, b) => [[a, 0, a], [a, 0, b], [b, 0, b], [b, 0, a], [a, 0, a]]
  const points = triangulate([ring(0, 5), ring(1, 3)])
  let area = 0
  for (let i = 0; i < points.length; i += 3) {
    area += new Triangle(points[i], points[i + 1], points[i + 2]).getArea()
  }
  assert.equal(area, 21)
})

test('all levels of both sample exports produce finite local coordinates', () => {
  for (const file of ['CS2_multiLOD.gml', 'lod/CS1_multiLOD.gml', 'CS2.city.json',
    'convert/CS1_precision3.city.json']) {
    for (const item of fixture(file).items) {
      for (const faces of item.levels.values()) {
        const origin = new Vector3(...faces[0].rings[0][0])
        const mesh = surfaceMesh(faces, origin)
        const values = mesh.geometry.attributes.position.array
        assert.ok(values.length > 0)
        assert.ok(values.every(n => Math.abs(n) < 100))
      }
    }
  }
})

test('rejects unsupported models, invalid coordinates and document types', () => {
  assert.throws(() => readModel('<root/>'), /No supported/)
  assert.throws(() => readModel('<!DOCTYPE root><root/>'), /document types/)
  assert.throws(() => readModel('{}'), /CityJSON/)
  assert.throws(() => readModel(JSON.stringify({
    type: 'CityJSON', vertices: [], CityObjects: {
      id: { type: 'Building', geometry: [{ type: 'Solid', boundaries: [[[[1, 2, 3]]]] }] }
    }
  })), /Invalid polygon/)
})

test('generic geometry in a building boundary follows its owner and declared LOD', () => {
  const polygon = id => `<g:Polygon g:id="${id}"><g:exterior><g:LinearRing>
    <g:posList>0 0 9 1 0 9 1 1 9 0 0 9</g:posList>
  </g:LinearRing></g:exterior></g:Polygon>`
  const generic = id => `<detail:GenericCityObject>
    <detail:lod3Geometry><g:MultiSurface>
      <g:surfaceMember x:href="#${id}"/>
      <g:surfaceMember>${polygon(id)}</g:surfaceMember>
    </g:MultiSurface></detail:lod3Geometry>
    <detail:lod4Geometry>${polygon(id + '-indoor')}</detail:lod4Geometry>
  </detail:GenericCityObject>`
  const { items } = readModel(`<root xmlns:b="http://www.opengis.net/citygml/building/2.0"
      xmlns:detail="http://www.opengis.net/citygml/generics/2.0"
      xmlns:g="http://www.opengis.net/gml" xmlns:x="http://www.w3.org/1999/xlink">
    ${generic('standalone')}
    <b:Building g:id="house">
      <b:boundedBy>${generic('chimney')}</b:boundedBy>
      <b:lod2MultiSurface><g:MultiSurface>
        <g:surfaceMember>${polygon('roof')}</g:surfaceMember>
      </g:MultiSurface></b:lod2MultiSurface>
      <b:consistsOfBuildingPart><b:BuildingPart g:id="annex">
        <b:boundedBy>${generic('vent')}</b:boundedBy>
      </b:BuildingPart></b:consistsOfBuildingPart>
      ${generic('outside-boundary')}
    </b:Building>
  </root>`)
  assert.deepEqual(items.map(i => i.id), ['house', 'annex'])
  const [house, annex] = items
  assert.deepEqual([...house.levels.keys()].sort(), ['2', '3'])
  assert.deepEqual([...annex.levels.keys()], ['3'])
  for (const item of items) {
    const faces = item.levels.get('3')
    assert.equal(faces.length, 1)
    assert.equal(faces[0].type, undefined)
    assert.equal(triangulate(faces[0].rings).length, 3)
  }
})
