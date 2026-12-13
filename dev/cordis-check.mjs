/**
 * Integration check against the real cordis runtime.
 *
 * The offline harness (vq-test.mjs) stubs the context surface, so it can only show
 * that the plugin uses the documented calls. This script loads the same client
 * module into a real cordis Context, lets a second plugin reach the service through
 * inject: ['vendorQuota'], and unloads the plugin to prove the service goes with it.
 *
 * It needs @deepseek-ai/cordis installed (a devDependency); where it is missing the
 * script says so and exits 0, so a bare checkout can still run the offline harness.
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const DIR = path.resolve(process.argv[2] ?? path.join(HERE, '..'))
const CLIENT = path.join(DIR, 'client.js')

let Context
try {
  ({ Context } = await import('@deepseek-ai/cordis'))
} catch (error) {
  console.log('skipped: @deepseek-ai/cordis is not installed (' + error.message + ')')
  process.exit(0)
}

const failures = []
const check = (label, condition, detail) => {
  if (!condition) failures.push(label + (detail === undefined ? '' : ' — ' + detail))
}
const wait = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms))

/* ---------- the browser surface the client half expects ---------- */
const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
}
const stored = new Map()
const sandbox = {
  window: {
    __ModuleLoader__: { load: ({ factory }) => { sandbox.loaded = factory } },
    localStorage: {
      getItem: key => (stored.has(key) ? stored.get(key) : null),
      setItem: (key, value) => { stored.set(key, String(value)) },
    },
  },
  document: {
    documentElement: { lang: 'zh-CN' },
    visibilityState: 'visible',
    querySelector: () => null,
    createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
    head: { appendChild() {} },
  },
  // Every connector is signed out: this check is about lifecycle, not about numbers.
  fetch: async () => ({ ok: true, status: 200, json: async () => ({ status: 'signed-out' }) }),
  AbortController,
  console,
  setTimeout,
  clearTimeout,
  setInterval: () => 0,
  clearInterval: () => {},
  Promise,
}
vm.createContext(sandbox)
vm.runInContext(fs.readFileSync(CLIENT, 'utf8'), sandbox)
const plugin = sandbox.loaded(name => {
  if (name === 'react') return React
  if (name === 'react/jsx-runtime') return { jsx: React.createElement, jsxs: React.createElement }
  throw new Error('unexpected require: ' + name)
})
check('the client half exports a plugin', typeof plugin?.apply === 'function', typeof plugin)

/* ---------- a host-shaped context ---------- */
const ctx = new Context()
const slotRegistrations = []
ctx.provide('slots', {
  inject: (key, callback) => { slotRegistrations.push(key); callback() },
  register: (options) => { slotRegistrations.push(options.name); return () => {} },
})
check('the host provides the slots service', ctx.get('slots') !== undefined)

const fiber = ctx.plugin(plugin)
await fiber
check('the plugin activates on a real context', ctx.get('vendorQuota') !== undefined, typeof ctx.get('vendorQuota'))
check('the service is reachable as a context property', ctx.vendorQuota === ctx.get('vendorQuota'))
check('the built-in sources are registered', ctx.get('vendorQuota')?.list?.().length === 7, JSON.stringify(ctx.get('vendorQuota')?.list?.()))
check('the slot is registered', slotRegistrations.includes('conversation.input.model.options'), JSON.stringify(slotRegistrations))

// A second plugin — the third-party connector the README documents — injects the
// service and registers its own source.
let consumed
const consumer = ctx.plugin({
  inject: ['vendorQuota'],
  apply(consumerCtx) {
    const off = consumerCtx.vendorQuota.register({ id: 'from-consumer', label: 'Consumer', read: async () => [{ credits: 1 }] })
    consumed = { ids: consumerCtx.vendorQuota.list(), off }
  },
})
await consumer
await wait()
check('an injecting plugin reaches the service', consumed !== undefined)
check('a third-party registration lands in the registry', consumed?.ids?.includes('from-consumer'), JSON.stringify(consumed?.ids))

/* ---------- unload ---------- */
fiber.dispose()
await wait()
check('unloading withdraws the vendorQuota service', ctx.get('vendorQuota') === undefined, String(typeof ctx.get('vendorQuota')))
check('the host slot service survives the unload', ctx.get('slots') !== undefined)

consumer.dispose()
await wait()

if (failures.length > 0) {
  console.error('\nFAILURES:')
  for (const line of failures) console.error(' -', line)
  process.exit(1)
}
console.log('cordis integration: all checks passed')
