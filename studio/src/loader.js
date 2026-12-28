export const limitMiB = 100

// Each load owns a dedicated worker, so cancelling also stops synchronous XML
// parsing and releases the temporary document, even if it hasn't emitted yet.
export function modelLoader({ progress, complete, fail }) {
  let active
  function cancel() {
    active?.terminate()
    active = undefined
    progress(null)
  }

  function open(file) {
    if (!file) return
    cancel()
    if (file.size > limitMiB * 1024 * 1024) {
      fail('Please select a model of at most ' + limitMiB + ' MiB.')
      return
    }
    progress('Reading file…')
    try {
      const worker = new Worker(new URL('./model.worker.js', import.meta.url), { type: 'module' })
      active = worker
      worker.onmessage = ({ data }) => {
        if (worker !== active) return
        if (data.status) return progress(data.status)
        cancel()
        if (data.error) return fail(data.error)
        try {
          complete(data.model, file.name)
        } catch (error) {
          fail(error.message)
        }
      }
      worker.onerror = worker.onmessageerror = () => {
        if (worker !== active) return
        cancel()
        fail('Could not load the model. Try a smaller file or reload Studio.')
      }
      worker.postMessage(file)
    } catch (error) {
      cancel()
      fail(error.message)
    }
  }
  return { open, cancel }
}
