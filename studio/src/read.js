// Studio's display model uses XYZ coordinates in the source CRS, with Z up.
// Each level contains polygons expressed as [outer ring, ...holes].
function feature(id, name, type) {
  return { id, name: name || id, type, levels: new Map() }
}

function addFace(item, lod, rings, type) {
  if (!rings.length || rings.some(ring => ring.length < 3 ||
    ring.some(point => !point || point.length !== 3 || !point.every(Number.isFinite)))) {
    throw new Error('Invalid polygon coordinates.')
  }
  if (!item.levels.has(lod)) item.levels.set(lod, [])
  item.levels.get(lod).push({ rings, type })
}

function cityJSON(source) {
  const data = JSON.parse(source)
  if (data.type !== 'CityJSON' || !data.vertices || !data.CityObjects) {
    throw new Error('Expected a CityJSON model with vertices and CityObjects.')
  }
  const vertices = data.vertices.map(point => data.transform
    ? point.map((v, i) => v * data.transform.scale[i] + data.transform.translate[i])
    : point)
  const items = []
  for (const [id, object] of Object.entries(data.CityObjects)) {
    if (!['Building', 'BuildingPart'].includes(object.type)) continue
    const item = feature(id, object.attributes?.name, object.type)
    for (const geom of object.geometry ?? []) {
      const depth = { MultiSurface: 0, CompositeSurface: 0, Solid: 1,
        MultiSolid: 2, CompositeSolid: 2 }[geom.type]
      if (!Number.isInteger(depth)) continue
      const types = geom.semantics?.values?.flat(depth)
      for (const [i, face] of geom.boundaries.flat(depth).entries()) {
        addFace(item, String(geom.lod ?? '?'), face.map(ring => ring.map(idx => vertices[idx])),
          geom.semantics?.surfaces?.[types?.[i]]?.type)
      }
    }
    items.push(item)
  }
  return { items, crs: data.metadata?.referenceSystem }
}

const BLDG = 'http://www.opengis.net/citygml/building/2.0'
const GEN = 'http://www.opengis.net/citygml/generics/2.0'
const GML = 'http://www.opengis.net/gml'
const XLINK = 'http://www.w3.org/1999/xlink'
const elements = (el, name) => Array.from(el.getElementsByTagNameNS(GML, name))
const children = el => Array.from(el.childNodes).filter(node => node.nodeType === 1)
const gmlId = el => el.getAttributeNS(GML, 'id')

function readRing(ring) {
  const numbers = el => el.textContent.trim().split(/\s+/).map(Number)
  const list = elements(ring, 'posList')[0]
  const points = []
  if (list) {
    const values = numbers(list)
    const dim = Number(list.getAttribute('srsDimension') || ring.getAttribute('srsDimension') || 3)
    if (![2, 3].includes(dim) || values.length % dim) throw new Error('Invalid posList.')
    for (let i = 0; i < values.length; i += dim) points.push(values.slice(i, i + dim))
  } else {
    points.push(...elements(ring, 'pos').map(numbers))
  }
  return points.map(p => p.length === 2 ? [...p, 0] : p)
}

function openingType(polygon) {
  for (let node = polygon.parentNode; node; node = node.parentNode) {
    if (node.namespaceURI === BLDG && ['Door', 'Window'].includes(node.localName)) {
      return node.localName
    }
  }
}

// Some deliveries place roof details inside a building boundary as
// generic city objects. Keep the declared LOD and the nearest building owner.
function genericBoundaryLod(node) {
  const object = node.parentNode
  if (object.namespaceURI !== GEN || object.localName !== 'GenericCityObject') return
  for (let parent = object.parentNode; parent; parent = parent.parentNode) {
    if (parent.namespaceURI !== BLDG) continue
    if (parent.localName === 'boundedBy') return /^lod([0-3])Geometry$/.exec(node.localName)?.[1]
    if (['Building', 'BuildingPart'].includes(parent.localName)) return
  }
}

function cityGML(source) {
  if (/<!DOCTYPE/i.test(source)) throw new Error('XML document types are unsupported.')
  const doc = new DOMParser().parseFromString(source, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Malformed XML.')
  const index = new Map(elements(doc, 'Polygon').filter(gmlId).map(p => [gmlId(p), p]))
  const items = []
  // A solid can reference the same polygon that is inline in a boundary surface.
  function walk(node, item, lod, seen) {
    if (node.namespaceURI === BLDG) {
      if (['Building', 'BuildingPart'].includes(node.localName)) {
        const name = children(node).find(c => c.namespaceURI === GML && c.localName === 'name')
        item = feature(gmlId(node) || 'Object ' + (items.length + 1), name?.textContent, node.localName)
        items.push(item)
        seen = new Map()
        lod = undefined
      }
      lod = /^lod([0-3])/.exec(node.localName)?.[1] ?? lod
    } else if (item && node.namespaceURI === GEN) {
      if (node.localName === 'GenericCityObject') lod = undefined
      else lod = genericBoundaryLod(node) ?? lod
    }
    if (item && lod) {
      const link = node.getAttributeNS(XLINK, 'href')
      const polygon = node.namespaceURI === GML && node.localName === 'Polygon'
        ? node : link?.startsWith('#') && index.get(link.slice(1))
      if (polygon) {
        if (!seen.has(lod)) seen.set(lod, new Set())
        if (!seen.get(lod).has(polygon)) {
          addFace(item, lod, elements(polygon, 'LinearRing').map(readRing), openingType(polygon))
          seen.get(lod).add(polygon)
        }
        return
      }
    }
    for (const child of children(node)) walk(child, item, lod, seen)
  }
  walk(doc.documentElement)
  return { items, crs: elements(doc, 'Envelope')[0]?.getAttribute('srsName') }
}

export function readModel(source) {
  source = source.trimStart()
  const model = source.startsWith('<') ? cityGML(source) : cityJSON(source)
  model.items = model.items.filter(item => item.levels.size)
  if (!model.items.length) throw new Error('No supported CityGML 2.0 or CityJSON building geometry found.')
  return model
}
