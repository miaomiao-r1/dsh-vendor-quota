/**
 * Offline harness for the vendor-quota client module. Stubs the module loader,
 * React (hooks included) and fetch, renders the registered slot entry's whole
 * tree until it settles, and prints the text the menu would show. Hostile
 * payloads go through the same code to prove the panel degrades, not throws.
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// The plugin under test and its recorded payloads both live beside this script,
// so the harness runs from any working directory.
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const DIR = path.resolve(process.argv[2] ?? path.join(HERE, '..'))
const CLIENT = path.join(DIR, 'client.js')

/* ---------- tiny React with hooks ---------- */
// Hook slots are keyed by COMPONENT IDENTITY, not by element object: every render
// builds fresh elements, and a real renderer keeps a component's state across them.
const instances = new Map()
let collecting = null
let dirty = false

function createElement(type, props, ...children) {
  return { type, props: props ?? {}, children: children.flat(Infinity) }
}

const hooksOf = type => {
  if (!instances.has(type)) instances.set(type, { hooks: [] })
  return instances.get(type)
}

const React = {
  createElement,
  Fragment: '#fragment',
  useState(initial) {
    const inst = hooksOf(collecting.type)
    const i = collecting.index++
    if (!(i in inst.hooks)) inst.hooks[i] = { value: typeof initial === 'function' ? initial() : initial }
    const slot = inst.hooks[i]
    return [slot.value, next => {
      slot.value = typeof next === 'function' ? next(slot.value) : next
      dirty = true
    }]
  },
  useEffect(fn, deps) {
    const inst = hooksOf(collecting.type)
    const i = collecting.index++
    const prev = inst.hooks[i]
    const same = prev !== undefined && deps !== undefined && prev.deps !== undefined
      && prev.deps.length === deps.length && prev.deps.every((value, at) => Object.is(value, deps[at]))
    if (same) return
    inst.hooks[i] = { deps, cleanup: prev?.cleanup }
    inst.effects.push(fn)
  },
}

/** Expand one element into plain elements, running function components' hooks. */
function expand(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return node
  if (typeof node === 'string' || typeof node === 'number') return node
  if (Array.isArray(node)) return node.map(expand)
  if (typeof node.type === 'function') {
    const inst = hooksOf(node.type)
    inst.index = 0
    inst.effects = []
    const parent = collecting
    collecting = { type: node.type, inst, index: 0, get effects() { return inst.effects } }
    let out
    try {
      out = node.type(node.props)
    } finally {
      collecting = parent
    }
    if (process.env.VQ_DEBUG) console.log('component', node.type.name ?? 'anon', 'effects', inst.effects.length)
    return { type: '#expanded', children: [expand(out)], effects: inst.effects }
  }
  return { type: node.type, props: node.props, children: node.children.map(expand) }
}

function text(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return node.children.map(text).join('')
}

/** One render pass: expand the tree, then run every effect this pass produced. */
async function pass(host) {
  dirty = false
  const tree = expand(host)
  const queue = []
  const walk = node => {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (node.effects !== undefined) queue.push(...node.effects)
    node.children.forEach(walk)
  }
  walk(tree)
  if (process.env.VQ_DEBUG) console.log('pass: effects', queue.length,'dirty',dirty)
  for (const fn of queue) fn()
  await new Promise(resolve => setTimeout(resolve, 30))
  return { tree, changed: dirty }
}

async function settle(host, rounds = 8) {
  let last = null
  for (let round = 0; round < rounds; round += 1) {
    const result = await pass(host)
    last = result.tree
    if (!result.changed) return last
  }
  return last
}

/* ---------- payloads ---------- */
const P = path.join(HERE, 'fixtures')
const read = name => JSON.parse(fs.readFileSync(path.join(P, name), 'utf8'))

function payloads(mode) {
  const base = {
    '/plugins/dsh-connect-trae/usage?region=cn&detail=fast': read('trae-usage.json'),
    '/plugins/dsh-connect-trae/usage?region=ai&detail=fast': { status: 'signed-out' },
    '/api/codearts/status': read('codearts-status.json'),
    '/plugins/dsh-connect-workbuddy/account-credits?region=cn': read('probe-wbCn.json'),
    '/plugins/dsh-connect-workbuddy/account-credits?region=global': read('probe-wbGl.json'),
    '/plugins/dsh-connect-qoder/account-credits?region=global': read('probe-qoder.json'),
    '/plugins/dsh-connect-qoder/account-credits?region=cn': [],
  }
  if (mode === 'empty') for (const key of Object.keys(base)) base[key] = { status: 'signed-out' }
  if (mode === 'hostile') {
    base['/plugins/dsh-connect-trae/usage?region=cn&detail=fast'] = {
      pool: { accounts: [null, 5, 'x', { credits: 'NaN' }, { credits: null }, { credits: 1.005 }, { credits: -3 }] },
    }
    base['/api/codearts/status'] = { creditsByAccount: 'not-an-array' }
    base['/plugins/dsh-connect-workbuddy/account-credits?region=cn'] = { accounts: [{ credits: Number.POSITIVE_INFINITY }] }
    base['/plugins/dsh-connect-qoder/account-credits?region=global'] = { accounts: [{ credits: 2.5e9 }] }
  }
  return base
}

/* ---------- one scenario ---------- */
async function scenario(mode, lang) {
  const registrations = []
  const fetched = []
  const table = payloads(mode)

  const fetchStub = async (url) => {
    fetched.push(url)
    const body = table[url]
    if (body === undefined) return { ok: false, status: 404, json: async () => null }
    return { ok: true, status: 200, json: async () => body }
  }

  const ctx = {
    get: name => (name === 'locale' ? { register: () => () => {}, getLocale: () => ({ id: lang }) } : undefined),
    effect: (fn) => { fn(); return () => {} },
    slots: {
      inject: (key, cb) => { registrations.push({ key }); cb() },
      register: (options, component) => { registrations.push({ options, component }); return () => {} },
    },
    logger: { warn() {}, error() {} },
  }

  // In-memory storage so the module-scope snapshot's persist/restore path is exercised.
  const stored = new Map()
  const sandbox = {
    window: {
      __ModuleLoader__: { load: ({ id, factory }) => { registrations.push({ moduleId: id, factory }) } },
      localStorage: {
        getItem: key => (stored.has(key) ? stored.get(key) : null),
        setItem: (key, value) => { stored.set(key, String(value)) },
      },
    },
    document: {
      documentElement: { lang },
      querySelector: () => null,
      createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
      head: { appendChild() {} },
    },
    fetch: fetchStub,
    console,
    setInterval: () => 0,
    clearInterval: () => {},
    Promise,
  }
  vm.createContext(sandbox)
  vm.runInContext(fs.readFileSync(CLIENT, 'utf8'), sandbox)

  const loaded = registrations.find(entry => entry.factory !== undefined)
  // A minimal cordis Service base; ctx.plugin(instance) records it so the
  // third-party registration scenario can exercise the real registration path.
  class Service {
    constructor(context, name) { this.ctx = context; this.name = name }
  }
  const services = []
  const mod = loaded.factory(name => {
    if (name === 'react') return React
    if (name === 'react/jsx-runtime') return { jsx: createElement, jsxs: createElement }
    if (name === '@deepseek-ai/cordis') return { Service }
    throw new Error(`unexpected require: ${name}`)
  })
  const basePlugin = ctx.plugin
  ctx.plugin = instance => { services.push({ name: instance.name, instance }) }
  mod.apply(ctx)
  ctx.plugin = basePlugin
  const entry = registrations.find(item => item.options?.id === 'dsh-vendor-quota')
  if (entry === undefined) throw new Error('no registration')

  const host = { type: entry.component, props: {} }
  const tree = await settle(host)
  const flat = text(tree).replace(/\s+/gu, ' ').trim()

  // The host unmounts this slot entry whenever the menu closes, so reopening it is a
  // fresh mount with no component state left behind. Hook slots here are keyed by
  // component identity, so clearing them reproduces exactly that remount.
  const firstOpen = fetched.length
  instances.clear()
  const reopened = await settle(host)
  return {
    text: flat,
    empty: flat === '',
    fetched: fetched.length,
    firstOpen,
    reopened: text(reopened).replace(/\s+/gu, ' ').trim(),
    stored: String(stored.get('dsh-vendor-quota:snapshot') ?? ''),
    id: loaded.moduleId,
    inject: mod.inject,
    options: entry.options,
    services,
    entryComponent: entry.component,
  }
}

const failures = []
const check = (label, condition, detail) => {
  if (!condition) failures.push(`${label}${detail === undefined ? '' : ` — ${detail}`}`)
}

const real = await scenario('real', 'zh-CN')
console.log('module id      :', real.id)
console.log('inject         :', JSON.stringify(real.inject))
console.log('slot           :', real.options.name, 'order', real.options.order)
console.log('requests       :', real.fetched, '(reopen added ' + (real.fetched - real.firstOpen) + ')')
console.log('rendered (zh)  :', real.text)

check('injects slots', real.inject.includes('slots'))
check('registers the model options slot', real.options.name === 'conversation.input.model.options')
check('reads every vendor endpoint', real.fetched === 7, String(real.fetched))
check('reopening the menu reads nothing again', real.fetched === real.firstOpen, 'first ' + real.firstOpen + ', after reopen ' + real.fetched)
check('reopening shows numbers, not a loading line', !real.reopened.includes('读取额度') && real.reopened.includes('厂商额度'), real.reopened)
check('the snapshot is persisted for the next page load', real.stored.includes('CodeArts') && real.stored.includes('29158.36'), real.stored.slice(0, 80))
check('shows the panel title', real.text.includes('厂商额度'), real.text)
check('shows Trae total', real.text.includes('4,701.47'), real.text)
check('shows CodeArts total', real.text.includes('29,158.36'), real.text)
check('shows WorkBuddy total', real.text.includes('5,102.82'), real.text)
check('shows WorkBuddy Global total', real.text.includes('1,455.98'), real.text)
check('shows Qoder total', real.text.includes('832'), real.text)
check('shows an account count', real.text.includes('2 账号'), real.text)
check('shows expiring credits', real.text.includes('即将过期'), real.text)
check('omits the signed-out Trae Global', !real.text.includes('Trae Global'), real.text)

const english = await scenario('real', 'en-US')
console.log('rendered (en)  :', english.text)
check('english copy', english.text.includes('Vendor credits') && english.text.includes('2 accounts'), english.text)

/* ---------- third-party registration ----------
 * The generic-panel contract: a plugin that registers its own source through the
 * service gets a row without this panel shipping an adapter for it.
 */
const external = await scenario('real', 'zh-CN')
const service = external.services?.find(s => s.name === 'vendorQuota')?.instance
check('exposes a vendorQuota service', service !== undefined, JSON.stringify(external.services?.map(s => s.name)))
check('built-in sources are registered', service?.list?.().length === 7, String(service?.list?.().length))

if (service !== undefined) {
  // A connector the panel was never taught: its own read shape, its own label.
  const off = service.register({ id: 'third-party', label: '三方厂商', read: async () => [{ credits: 123.4 }, { credits: 5 }] })
  instances.clear()
  const third = await settle({ type: external.entryComponent, props: {} })
  const flatThird = text(third).replace(/\s+/gu, ' ').trim()
  console.log('rendered 3rd  :', flatThird)
  check('a registered third-party source renders its row', flatThird.includes('三方厂商') && flatThird.includes('128.4'), flatThird)
  off()
} else {
  check('a registered third-party source renders its row', false, 'no service')
}

const empty = await scenario('empty', 'zh-CN')
console.log('rendered empty :', JSON.stringify(empty.text))
check('renders nothing when no vendor answers', empty.empty, JSON.stringify(empty.text))

const hostile = await scenario('hostile', 'zh-CN')
console.log('rendered hostile:', hostile.text)
check('survives hostile payloads', !hostile.text.includes('读取额度'), hostile.text)

if (failures.length > 0) {
  console.error('\nFAILURES:')
  for (const line of failures) console.error(' -', line)
  process.exit(1)
}
console.log('\nall checks passed')
