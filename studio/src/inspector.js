import { compareReport, exportInspection, inspectShell, parseReport, summarize } from './quality.js'

const $ = selector => document.querySelector(selector)
const labels = { closed: 'Closed', open: 'Open', review: 'Review', skipped: 'Skipped' }

export function inspector(view, updateList, message) {
  let model, report, selectedFilter = 'all'
  const enabled = () => $('#quality').getAttribute('aria-pressed') === 'true'

  function filter(value) {
    selectedFilter = value
    for (const button of document.querySelectorAll('[data-filter]')) {
      button.setAttribute('aria-pressed', value === button.dataset.filter)
    }
  }

  function comparison() {
    const status = $('#comparison')
    status.hidden = !report
    if (!report) return
    const result = compareReport(model.items, report)
    let text = 'Switch to LOD 2 to compare the report.'
    if (result) {
      text = result.sameCounts ? 'LOD2 totals agree.' : 'LOD2 totals differ.'
      text += ' CLI reported ' + report.open + ' flagged objects and ' + report.boundary + ' boundary edges.'
      if (result.unmatched.length) text += ' Unmatched IDs: ' + result.unmatched.join(', ') + '.'
      if (result.disagreements.length) text += ' Different status: ' + result.disagreements.join(', ') + '.'
    }
    status.textContent = text
  }

  function display(next, resetReport) {
    model = next
    if (resetReport) report = null
    const active = enabled()
    $('#explorer').classList.toggle('inspecting', active)
    $('#inspector').hidden = $('#reports').hidden = !active
    $('#explorer-title').textContent = active ? 'Quality Inspector' : 'Explorer'
    $('#sample-note').hidden = !model.sample
    $('#compare').disabled = model.sample || !model.items.some(item => item.levels?.has('2'))
    if (active) {
      for (const item of model.items) {
        item.quality ??= inspectShell(item.levels.get(item.lod), item.lod)
      }
      const totals = summarize(model.items)
      for (const button of document.querySelectorAll('[data-filter]')) {
        const key = button.dataset.filter
        button.querySelector('b').textContent = key === 'all' ? model.items.length : totals[key]
      }
      $('#boundary-total').textContent = totals.boundary
      $('#shared-total').textContent = totals.overShared
      comparison()
    }
    view.quality(active, $('#edges').checked)
    filter('all')
  }

  function details(item) {
    const box = $('#finding')
    box.hidden = !enabled() || !item
    if (box.hidden) return
    const { status, boundary, overShared, degenerate } = item.quality
    $('#result').textContent = labels[status]
    box.dataset.status = status
    $('#boundary-count').textContent = boundary.length
    $('#shared-count').textContent = overShared.length
    $('#quality-note').textContent = status === 'skipped' ? 'Shell checks require a 3D level.'
      : degenerate ? 'Collapsed edges or rings: ' + degenerate : ''
    $('#quality-note').hidden = !$('#quality-note').textContent
    $('#edges').disabled = !(boundary.length || overShared.length)
  }

  for (const button of document.querySelectorAll('[data-filter]')) {
    button.onclick = () => {
      filter(button.dataset.filter)
      updateList()
    }
  }
  $('#edges').onchange = event => view.quality(true, event.target.checked)
  $('#compare').onclick = () => $('#report-file').click()
  $('#report-file').onchange = async event => {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    const current = model
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('Choose a report up to 5 MiB.')
      const parsed = parseReport(await file.text())
      if (current !== model) return
      report = parsed
      comparison()
    } catch (error) {
      message(error instanceof SyntaxError ? 'Invalid JSON report.' : error.message)
    }
  }
  $('#export').onclick = () => {
    const filename = $('#filename').textContent
    const data = exportInspection(model.items, filename, model.crs, report)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
    link.download = filename.replace(/\.(gml|json|xml|cityjson)$/i, '') + '.quality.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return {
    enabled, display, details,
    matches: item => selectedFilter === 'all' || item.quality?.status === selectedFilter,
    label: item => labels[item.quality.status]
  }
}
