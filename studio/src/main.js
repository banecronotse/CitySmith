import './style.css'
import {
  createIcons, createElement, FileBox, CircleQuestionMark, FolderOpen, Layers,
  ScanLine, Download, FileInput, PanelLeftClose, PanelLeftOpen, Search,
  SlidersHorizontal, X, Building2, Scan,
  Orbit, Hand, House, Box, ChevronDown, Maximize, Plus, Minus, Boxes, Eye, EyeOff, ShieldCheck
} from 'lucide'
import { viewer } from './viewer.js'
import { readModel } from './read.js'
import { district } from './demo.js'
import { qualitySample } from './quality-sample.js'
import { inspector } from './inspector.js'

createIcons({ icons: {
  ScanLine, Download, FileInput, FileBox, CircleQuestionMark, FolderOpen, Layers,
  PanelLeftClose, PanelLeftOpen, Search,
  SlidersHorizontal, X, Building2, Scan, Orbit, Hand, House, Box, ChevronDown, Maximize,
  Plus, Minus, Boxes, Eye, ShieldCheck
} })

const $ = selector => document.querySelector(selector)
const compact = matchMedia('(max-width: 740px)')
const list = $('#list')
let source, model, selected, timer
function message(text) {
  clearTimeout(timer)
  $('#message').textContent = text
  $('#message').hidden = false
  timer = setTimeout(() => { $('#message').hidden = true }, 5500)
}

function updateView(angle, pixels) {
  $('#north span').style.transform = 'rotate(' + angle + 'rad)'
  const power = 10 ** Math.floor(Math.log10(100 / pixels))
  const length = [5, 2, 1].find(n => n * power * pixels <= 100) * power
  $('#scale').style.width = length * pixels + 'px'
  $('#scale').textContent = Number(length.toPrecision(1)) + (model?.demo ? ' m' : ' units')
}

let view
try {
  view = viewer($('canvas'), select, updateView)
} catch (error) {
  $('#message').textContent = 'Unable to start the 3D viewer. Enable WebGL 2 and reload.'
  $('#message').hidden = false
  throw error
}

const quality = inspector(view, updateList, message)

function collapse(hide) {
  $('#explorer').hidden = hide
  $('#expand').hidden = !hide
  $('#details').hidden = !selected || (compact.matches && !hide)
}

function eye(button, visible, name) {
  button.title = (visible ? 'Hide ' : 'Show ') + name
  button.setAttribute('aria-label', button.title)
  button.replaceChildren(createElement(visible ? Eye : EyeOff))
}

function updateList() {
  const query = $('#query').value.toLowerCase().trim()
  const filtered = model.items.filter(i =>
    quality.matches(i) && (i.name + ' ' + i.id).toLowerCase().includes(query))
  $('#count').textContent = filtered.length
  const shown = model.items.filter(i => !i.hidden).length
  $('#visible').textContent = shown + ' visible'
  eye($('#visibility'), shown > 0, 'all objects')
  list.replaceChildren()
  for (const item of filtered) {
    const row = document.createElement('div')
    row.className = 'row' + (item === selected ? ' active' : '') + (item.hidden ? ' off' : '')
    const label = document.createElement('button')
    const name = document.createElement('span')
    name.textContent = item.name
    label.title = item.id
    label.append(createElement(Building2), name)
    if (quality.enabled()) {
      label.dataset.status = item.quality.status
      label.title += ' · ' + quality.label(item)
      label.setAttribute('aria-label', item.name + ', ' + quality.label(item))
    }
    label.onclick = () => {
      select(item)
      if (quality.enabled()) view.focus()
    }
    const toggle = document.createElement('button')
    eye(toggle, !item.hidden, item.name)
    toggle.onclick = () => {
      item.hidden = !item.hidden
      view.refresh()
      if (item.hidden && selected === item) select()
      else updateList()
    }
    row.append(label, toggle)
    list.append(row)
  }
  if (!filtered.length) {
    const empty = document.createElement('p')
    empty.textContent = 'No matching objects'
    list.append(empty)
  }
}

function select(item) {
  selected = item
  if (item?.hidden) {
    item.hidden = false
    view.refresh()
  }
  view.select(item)
  quality.details(item)
  $('#details').hidden = !item
  updateList()
  if (!item) return
  if (compact.matches) collapse(true)
  list.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
  $('#title').textContent = item.name
  $('#kind').textContent = item.type
  const rows = [
    ['Object ID', item.id],
    ['Height', item.height.toFixed(2) + (model.demo ? ' m' : ' units')],
    ...model.demo ? [['Storeys', item.floors], ['Footprint', item.footprint + ' m²']]
      : [['Detail level', 'LOD ' + item.lod], ['Polygons', item.faces]]
  ]
  const details = $('#details dl')
  details.replaceChildren()
  for (const [name, value] of rows) {
    const dt = document.createElement('dt'), dd = document.createElement('dd')
    dt.textContent = name
    dd.textContent = value
    details.append(dt, dd)
  }
}

function show(data, name, level = 'auto') {
  const priorId = data === source && selected?.id
  model = view.load(data, level)
  quality.display(model, data !== source)
  if (data !== source) {
    const levels = [...new Set(data.items.flatMap(i => i.levels ? [...i.levels.keys()] : []))]
    $('#levels').hidden = levels.length < 2
    $('#lod').replaceChildren(new Option('Auto LOD', 'auto'),
      ...levels.sort().map(l => new Option('LOD ' + l, l)))
    $('#lod').dataset.last = 'auto'
    $('#filename').textContent = name
    $('#filename').title = name
    $('#demo').hidden = !data.demo && !data.sample
    $('#query').value = ''
    $('#mode').value = 'solid'
    view.shade('solid')
    list.scrollTop = 0
    source = data
  }
  $('#message').hidden = true
  $('#stats').textContent = model.items.length + (model.items.length === 1 ? ' object' : ' objects')
  $('#crs').textContent = data.crs || (data.demo ? 'Local coordinates' : '')
  select(model.items.find(i => i.id === priorId) ?? (model.sample ? model.items[4] : model.items[0]))
  if (compact.matches && quality.enabled()) collapse(false)
}

async function openFile(file) {
  if (!file) return
  try {
    if (file.size > 30 * 1024 * 1024) throw new Error('Please select a model smaller than 30 MB.')
    show(readModel(await file.text()), file.name)
  } catch (error) {
    message(error instanceof SyntaxError ? 'Unable to read this model. Check the file format.' : error.message)
  }
}
$('#open').onclick = () => $('#file').click()
$('#file').onchange = event => {
  openFile(event.target.files[0])
  event.target.value = ''
}
window.ondragover = e => {
  e.preventDefault()
  $('#drop').hidden = false
}
window.ondragleave = e => { if (!e.relatedTarget) $('#drop').hidden = true }
window.ondrop = e => {
  e.preventDefault()
  $('#drop').hidden = true
  openFile(e.dataTransfer.files[0])
}
$('#lod').onchange = e => {
  try {
    show(source, null, e.target.value)
  } catch (error) {
    message(error.message)
    e.target.value = e.target.dataset.last ?? 'auto'
  }
  e.target.dataset.last = e.target.value
}
function westhaven() {
  $('#quality').setAttribute('aria-pressed', 'false')
  show(district(), 'Westhaven')
}
$('#quality').onclick = () => {
  if (model.sample) return westhaven()
  $('#quality').setAttribute('aria-pressed', String(!quality.enabled()))
  if (model.demo) show(qualitySample(), 'Shell checks')
  else {
    quality.display(model, false)
    quality.details(selected)
    updateList()
  }
  collapse(false)
}
$('#query').oninput = updateList
$('#visibility').onclick = () => {
  const hide = model.items.some(i => !i.hidden)
  model.items.forEach(i => { i.hidden = hide })
  view.refresh()
  select()
}
$('#collapse').onclick = () => collapse(true)
$('#expand').onclick = () => collapse(false)
compact.onchange = () => collapse(compact.matches)
$('#close').onclick = () => select()
$('#focus').onclick = view.focus
$('#reset').onclick = view.reset
$('#north').onclick = view.north
$('#in').onclick = () => view.zoom(1.25)
$('#out').onclick = () => view.zoom(0.8)
$('#mode').onchange = e => view.shade(e.target.value)
for (const mode of ['pan', 'orbit']) {
  $('#' + mode).onclick = () => {
    view.pan(mode === 'pan')
    $('#pan').setAttribute('aria-pressed', mode === 'pan')
    $('#orbit').setAttribute('aria-pressed', mode === 'orbit')
  }
}
$('#fullscreen').hidden = !document.fullscreenEnabled
$('#fullscreen').onclick = () => document.fullscreenElement
  ? document.exitFullscreen() : document.documentElement.requestFullscreen()
$('#help').onclick = () => $('dialog').showModal()
$('#dismiss').onclick = () => $('dialog').close()
$('#sample').onclick = () => {
  $('dialog').close()
  westhaven()
}
window.addEventListener('keydown', e => {
  if (e.target.matches('input,select') || $('dialog').open || e.metaKey || e.ctrlKey || e.altKey) return
  const key = e.key.toLowerCase()
  if (key === 'escape') select()
  const command = { f: 'focus', r: 'reset', p: 'pan', o: 'orbit' }[key]
  if (command) $('#' + command).click()
})

collapse(compact.matches)
if (new URLSearchParams(location.search).has('inspect')) {
  $('#quality').setAttribute('aria-pressed', 'true')
  show(qualitySample(), 'Shell checks')
} else westhaven()
