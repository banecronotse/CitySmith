import { prepareModel } from './prepare.js'

self.onmessage = async ({ data: file }) => {
  try {
    const text = await file.text()
    self.postMessage({ status: 'Parsing model…' })
    const { model, transfer } = prepareModel(text, percent => {
      self.postMessage({ status: 'Preparing geometry · ' + percent + '%' })
    })
    self.postMessage({ model }, transfer)
  } catch (error) {
    self.postMessage({ error: error instanceof SyntaxError
      ? 'Unable to read this model. Check the file format.' : error.message })
  }
}
