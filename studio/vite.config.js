// Discover the worker-only CommonJS dependency before the first file opens.
// Otherwise the dev server re-optimizes and reloads during that first import.
export default { optimizeDeps: { include: ['@xmldom/xmldom'] } }
