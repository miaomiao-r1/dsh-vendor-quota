/**
 * Offline harness for the vendor-quota client module. Stubs the module loader,
 * React (hooks included), fetch and the cordis context surface, renders the
 * registered slot entry's whole tree until it settles, and prints the text the
 * menu would show. Hostile payloads go through the same code to prove the panel
 * degrades, not throws.
 *
 * The ctx stub follows the cordis contract the plugin actually uses: a service is
 * published with ctx.provide(name, value) and read with ctx.get(name), effects
 * return their disposer, and nothing is published by assigning a property. That
 * is what makes the registration checks below meaningful.
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

// The plugin under test and its recorded payloads both live beside this script,
// so the harness runs from any working directory.
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const DIR = path.resolve(process.argv[2] ?? path.join(HERE, '..'))
const CLIENT = path.join(DIR, 'client.js')
const SOURCE = fs.readFileSync(CLIENT, 'utf8')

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

/** Depth-first search over an expanded tree. */
function find(node, predicate) {
  if (node === null || node === undefined || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, predicate)
      if (hit !== undefined) return hit
    }
    return undefined
  }
  if (predicate(node)) return node
  return find(node.children ?? [], predicate)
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
  if (process.env.VQ_DEBUG) console.log('pass: effects', queue.length, 'dirty', dirty)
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

/* ---------- the cordis-shaped ctx ---------- */
/**
 * A context that behaves like the real one for everything this plugin touches:
 * a service store behind provide/get, effects that own their disposer, and no
 * writable service property. The services argument seeds the store with the
 * host's own services (slots, locale).
 */
function makeCtx(lang, registrations) {
  const store = new Map()
  const effects = []
  const ctx = {
    get: name => store.get(name),
    has: name => store.has(name),
    provide(name, value) {
      if (store.has(name)) throw new Error('service already provided: ' + name)
      store.set(name, value)
      let released = false
      return () => {
        if (released) return
        released = true
        if (store.get(name) === value) store.delete(name)
      }
    },
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return dispose
    },
    slots: {
      inject: (key, cb) => { registrations.push({ key }); cb() },
      register: (options, component) => { registrations.push({ options, component }); return () => {} },
    },
    locale: { register: () => () => {}, getLocale: () => ({ id: lang }) },
    logger: { warn() {}, error() {} },
    /** Unload this plugin: run every effect disposer, newest first, like cordis does. */
    dispose() {
      for (const entry of effects.reverse()) {
        if (typeof entry.dispose === 'function') entry.dispose()
      }
    },
  }
  return ctx
}

/* ---------- one scenario ---------- */
/**
 * mode: real | empty | hostile | hang-first | not-installed | stale
 * hang-first: the first CodeArts request never answers (until aborted), every later
 * request answers normally — the regression case for an unbounded read.
 * not-installed: the Trae connector is absent, so the host answers 404 for its two
 * endpoints — those vendors must vanish silently, not be reported as failures.
 * stale: CodeArts answers once and then fails — the row must keep the last figure it
 * really read, dimmed, with the time that figure belongs to.
 */
async function scenario(mode, lang) {
  const registrations = []
  const fetched = []
  const aborted = []
  const table = payloads(mode === 'hang-first' ? 'real' : mode)
  let codeartsCalls = 0

  const fetchStub = (url, options) => {
    fetched.push(url)
    const signal = options?.signal
    // A connector that is not installed: the host has no route for its endpoints.
    if (mode === 'not-installed' && url.startsWith('/plugins/dsh-connect-trae/')) {
      return Promise.resolve({ ok: false, status: 404, json: async () => null })
    }
    // A connector that is installed but has no usable session.
    if (mode === 'signed-out-401' && url.startsWith('/plugins/dsh-connect-qoder/')) {
      return Promise.resolve({ ok: false, status: 401, json: async () => null })
    }
    // A connector that worked and then broke: only the first CodeArts read succeeds.
    if (mode === 'stale' && url === '/api/codearts/status' && codeartsCalls++ > 0) {
      return Promise.resolve({ ok: false, status: 500, json: async () => null })
    }
    if (mode === 'hang-first' && url === '/api/codearts/status' && codeartsCalls++ === 0) {
      return new Promise((resolve, reject) => {
        const onAbort = () => { aborted.push(url); reject(new Error('aborted')) }
        if (signal === undefined) return
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort)
        // Deliberately never resolves on its own.
      })
    }
    const body = table[url]
    if (body === undefined) return Promise.resolve({ ok: false, status: 404, json: async () => null })
    return Promise.resolve({ ok: true, status: 200, json: async () => body })
  }

  const ctx = makeCtx(lang, registrations)

  // In-memory storage so the module-scope snapshot's persist/restore path is exercised.
  const stored = new Map()
  // Timers inside the sandbox: the 45 s tick never fires, and a long read deadline
  // fires almost immediately so a hung connector is observable without an 8 s run.
  const sandboxSetTimeout = (fn, ms) => setTimeout(fn, ms >= 1000 ? 1 : ms)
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
      visibilityState: 'visible',
      querySelector: () => null,
      createElement: () => ({ dataset: {}, textContent: '', remove() {} }),
      head: { appendChild() {} },
    },
    fetch: fetchStub,
    AbortController,
    console,
    setTimeout: sandboxSetTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    Promise,
  }
  vm.createContext(sandbox)
  vm.runInContext(SOURCE, sandbox)

  const loaded = registrations.find(entry => entry.factory !== undefined)
  const mod = loaded.factory(name => {
    if (name === 'react') return React
    if (name === 'react/jsx-runtime') return { jsx: createElement, jsxs: createElement }
    throw new Error('unexpected require: ' + name)
  })
  mod.apply(ctx)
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
    ctx,
    mod,
    text: flat,
    tree,
    empty: flat === '',
    fetched: fetched.length,
    // Live array: the retry below reads it after this scenario returned.
    fetchedList: fetched,
    firstOpen,
    aborted,
    reopened: text(reopened).replace(/\s+/gu, ' ').trim(),
    // Tree of the current (post-reopen) mount, whose hook slots are the live ones.
    reopenedTree: reopened,
    stored: String(stored.get('dsh-vendor-quota:snapshot') ?? ''),
    id: loaded.moduleId,
    inject: mod.inject,
    options: entry.options,
    entryComponent: entry.component,
  }
}

const failures = []
const check = (label, condition, detail) => {
  if (!condition) failures.push(label + (detail === undefined ? '' : ' — ' + detail))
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

/* ---------- the registration service ----------
 * The generic-panel contract: the panel publishes a real cordis service, a plugin
 * that injects it registers its own source, and unloading the panel withdraws both
 * the service and the row it produced.
 */
const service = real.ctx.get('vendorQuota')
check('publishes the vendorQuota service through ctx.provide', service !== undefined, typeof service)
check('the service is registered with ctx.provide, not by assignment', SOURCE.includes("ctx.provide('vendorQuota'"), 'client.js must register with ctx.provide')
check('the panel never calls ctx.plugin', !SOURCE.includes('ctx.plugin('), 'a second plugin would own the service')
check('built-in sources are registered', service?.list?.().length === 7, String(service?.list?.().length))

if (service !== undefined) {
  // A connector the panel was never taught: its own read shape, its own label.
  const off = service.register({ id: 'third-party', label: '三方厂商', read: async () => [{ credits: 123.4 }, { credits: 5 }] })
  check('register returns an unregister function', typeof off === 'function', typeof off)
  instances.clear()
  const third = await settle({ type: real.entryComponent, props: {} })
  const flatThird = text(third).replace(/\s+/gu, ' ').trim()
  console.log('rendered 3rd   :', flatThird)
  check('a registered third-party source renders its row', flatThird.includes('三方厂商') && flatThird.includes('128.4'), flatThird)
  off()
  check('unregistering removes the id', !service.list().includes('third-party'), JSON.stringify(service.list()))
}

/* ---------- unload ---------- */
const unloadable = await scenario('real', 'zh-CN')
check('service exists before unload', unloadable.ctx.get('vendorQuota') !== undefined)
unloadable.ctx.dispose()
check('unloading withdraws the vendorQuota service', unloadable.ctx.get('vendorQuota') === undefined, String(typeof unloadable.ctx.get('vendorQuota')))

/* ---------- a connector that never answers ----------
 * Regression: an unbounded read left the round pending forever, so inflight was
 * never cleared, Refresh stayed disabled, and every later read joined the dead
 * promise. The first round must now settle as a failure, and the next round must
 * read again and succeed.
 */
const hung = await scenario('hang-first', 'zh-CN')
console.log('rendered hung  :', hung.text)
check('a hung connector fails the round instead of hanging it', hung.text.includes('读取失败：CodeArts'), hung.text)
check('the hung request is aborted', hung.aborted.length === 1, JSON.stringify(hung.aborted))

// The button must come from the CURRENT mount: hooks are keyed by component
// identity, and the reopened mount owns the live hook slots.
const refresh = find(hung.reopenedTree, node => node?.props?.className === 'dsh-vq-refresh')
check('the refresh button is on screen', refresh !== undefined)
if (refresh !== undefined) {
  check('refresh is not stuck disabled after a hung round', refresh.props.disabled === false, String(refresh.props.disabled))
  // The button bumps the round counter on the mounted component, so the effect runs
  // again — exactly what a user clicking Refresh does.
  refresh.props.onClick()
  const recovered = await settle({ type: hung.entryComponent, props: {} })
  const flatRecovered = text(recovered).replace(/\s+/gu, ' ').trim()
  console.log('rendered retry :', flatRecovered)
  check('the next round reads the endpoints again', hung.fetchedList.length > 7, String(hung.fetchedList.length))
  check('a retry after a timeout shows the numbers', flatRecovered.includes('29,158.36') && !flatRecovered.includes('读取失败'), flatRecovered)
}

/* ---------- a connector that is not installed ----------
 * Regression: every non-2xx used to be one flat failure, so a user with a single
 * connector installed saw "6 个厂商读取失败" for the six they never had. A 404 is the
 * host saying the route does not exist, so the vendor is absent — no row, no count.
 */
const absent = await scenario('not-installed', 'zh-CN')
console.log('rendered absent:', absent.text)
check('an uninstalled connector is not reported as a failure', !absent.text.includes('读取失败'), absent.text)
check('the installed vendors still render', absent.text.includes('29,158.36'), absent.text)
check('the uninstalled vendors have no row', !absent.text.includes('Trae'), absent.text)
check('the 404 answers are not retried', absent.fetchedList.filter(url => url.startsWith('/plugins/dsh-connect-trae/')).length === 2,
  JSON.stringify(absent.fetchedList))

/* ---------- a figure that was really read, then could not be re-read ----------
 * Regression: one failed round erased the vendor even though its last figure was
 * perfectly good. The row now keeps that figure, dimmed, and says when it was read.
 */
const stale = await scenario('stale', 'zh-CN')
console.log('rendered stale0:', stale.text)
check('the first round reads the figure normally', stale.text.includes('29,158.36'), stale.text)

// A fresh snapshot is not re-read on its own, so the second round is a Refresh click —
// the same path a user takes when they want the numbers now.
const staleRefresh = find(stale.reopenedTree, node => node?.props?.className === 'dsh-vq-refresh')
check('the refresh button is on screen for the stale case', staleRefresh !== undefined)
let staleFlat = stale.text
let staleRow
if (staleRefresh !== undefined) {
  staleRefresh.props.onClick()
  const staleTree = await settle({ type: stale.entryComponent, props: {} })
  staleFlat = text(staleTree).replace(/\s+/gu, ' ').trim()
  console.log('rendered stale1 :', staleFlat)
  staleRow = find(staleTree, node => typeof node?.props?.className === 'string'
    && node.props.className.includes('dsh-vq-row-stale'))
}
check('a failed re-read keeps the last good figure', staleFlat.includes('29,158.36'), staleFlat)
check('the kept figure is marked stale', staleRow !== undefined)
check('the stale row says when it was read', /最后读取于 \d{2}:\d{2}/u.test(String(staleRow?.props?.title)),
  JSON.stringify(staleRow?.props?.title))
check('a kept figure is not counted as a failure', !staleFlat.includes('读取失败'), staleFlat)

/* ---------- a connector that is installed but signed out ----------
 * A 401/403 is not "not installed" and not a server fault: the vendor has a session
 * that is unusable, which the user fixes by signing in, so it gets its own line.
 */
const signedOut = await scenario('signed-out-401', 'zh-CN')
console.log('rendered 401   :', signedOut.text)
check('a signed-out connector is named, not counted as a failure',
  signedOut.text.includes('未登录：Qoder、Qoder CN'), signedOut.text)
check('a signed-out connector is not a read failure', !signedOut.text.includes('读取失败'), signedOut.text)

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
