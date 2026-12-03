window.__ModuleLoader__.load({
  id: 'dsh-vendor-quota',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** Locale namespace owned by this plugin. */
    const NS = 'vendorQuota';

    const ZH = {
      title: '厂商额度',
      accounts: '{n} 账号',
      expiring: '即将过期 {n}',
      refresh: '刷新',
      loading: '读取额度…',
      error: '额度读取失败',
      failed: '{n} 个厂商读取失败',
    };
    const EN = {
      title: 'Vendor credits',
      accounts: '{n} accounts',
      expiring: 'expiring {n}',
      refresh: 'Refresh',
      loading: 'Reading credits…',
      error: 'Credits unavailable',
      failed: '{n} vendors failed',
    };

    /* ---------- the source registry ----------
     * Every data source is one declarative entry: an id, the label it takes in the
     * menu, and a read() that resolves per-account rows { credits?, expiring? }.
     * The four connectors this panel was born with ship as built-in entries; any
     * other plugin adds its own through ctx.vendorQuota.register(), so a new
     * connector needs zero changes here.
     */
    const registry = new Map();
    /** Bumped whenever registry membership changes, so rounds notice it. */
    let generation = 0;
    /** Generation the last completed round read; a mismatch forces a fresh round. */
    let lastRoundGeneration = -1;

    /** Coerce a wire number, treating anything else as an absent balance. */
    function num(value) {
      return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    }

    /* ---------- bounded reads ----------
     * Every source gets its own deadline. One connector that never answers must not
     * own the whole round: without this its promise stays pending forever, the round
     * never settles, inflight is never cleared, and every later read (Refresh
     * included) joins that same dead promise.
     */
    /** Per-source ceiling; a source that has not answered by then counts as failed. */
    const READ_TIMEOUT_MS = 8000;
    /** Upper bound on the timer so an absurd value can never overflow. */
    const MAX_TIMER_MS = 2147483647;

    /** One request-scoped abort controller, or undefined where the runtime has none. */
    function newController() {
      try {
        if (typeof AbortController === 'function') return new AbortController();
      } catch { /* an older runtime: the timer alone still bounds the round */ }
      return undefined;
    }

    /**
     * Run one reader under a deadline. read(signal) may use the signal to cancel its
     * own request; a reader that ignores it still loses the race, so the round
     * settles either way.
     */
    function withTimeout(read, controller) {
      const signal = controller === undefined ? undefined : controller.signal;
      return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          // Cancel the request itself (abort lives on the controller, not the signal);
          // a reader that ignores the signal still loses the race below.
          try {
            if (controller !== undefined) controller.abort();
          } catch { /* an abort that throws still ends the race */ }
          reject(new Error('timeout after ' + READ_TIMEOUT_MS + 'ms'));
        }, Math.min(READ_TIMEOUT_MS, MAX_TIMER_MS));
        Promise.resolve()
          .then(() => read(signal))
          .then(value => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
          }, error => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(error);
          });
      });
    }

    /** Same-origin JSON read; a non-2xx answer makes that vendor a reported failure. */
    async function getJson(url, signal) {
      const response = await fetch(url, signal === undefined
        ? { headers: { accept: 'application/json' } }
        : { headers: { accept: 'application/json' }, signal });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.json();
    }

    /* ---- read shapes shared by the built-in adapters ---- */

    /** Trae's pool report; a signed-out or absent connector answers without a pool. */
    async function poolOf(url, signal) {
      const body = await getJson(url, signal);
      const accounts = body?.pool?.accounts;
      if (!Array.isArray(accounts)) return [];
      return accounts.map(row => ({ credits: num(row?.credits), expiring: num(row?.expiringSoon) }));
    }

    /** CodeArts keeps its per-account balances under creditsByAccount[].credits. */
    async function codeartsOf(signal) {
      const body = await getJson('/api/codearts/status', signal);
      const rows = Array.isArray(body?.creditsByAccount) ? body.creditsByAccount : [];
      return rows.map(row => {
        const total = row?.credits?.credits?.total;
        return { credits: num(total?.remain), expiring: num(total?.expiring) };
      });
    }

    /** WorkBuddy's account-credits report: { accounts: [{ credits, expiringSoon }] }. */
    async function accountCreditsOf(url, signal) {
      const body = await getJson(url, signal);
      const rows = Array.isArray(body?.accounts) ? body.accounts : [];
      return rows.map(row => ({ credits: num(row?.credits), expiring: num(row?.expiringSoon) }));
    }

    /** Qoder answers a bare array of per-account rows. */
    async function arrayCreditsOf(url, signal) {
      const body = await getJson(url, signal);
      const rows = Array.isArray(body) ? body : Array.isArray(body?.accounts) ? body.accounts : [];
      return rows.map(row => ({ credits: num(row?.credits), expiring: num(row?.expiringSoon) }));
    }

    /** Built-in adapters for the connectors this panel understands out of the box. */
    const BUILT_INS = [
      { id: 'trae-cn', label: 'Trae', read: signal => poolOf('/plugins/dsh-connect-trae/usage?region=cn&detail=fast', signal) },
      { id: 'trae-ai', label: 'Trae Global', read: signal => poolOf('/plugins/dsh-connect-trae/usage?region=ai&detail=fast', signal) },
      { id: 'codearts', label: 'CodeArts', read: codeartsOf },
      { id: 'workbuddy-cn', label: 'WorkBuddy', read: signal => accountCreditsOf('/plugins/dsh-connect-workbuddy/account-credits?region=cn', signal) },
      { id: 'workbuddy-global', label: 'WorkBuddy Global', read: signal => accountCreditsOf('/plugins/dsh-connect-workbuddy/account-credits?region=global', signal) },
      { id: 'qoder-global', label: 'Qoder', read: signal => arrayCreditsOf('/plugins/dsh-connect-qoder/account-credits?region=global', signal) },
      { id: 'qoder-cn', label: 'Qoder CN', read: signal => arrayCreditsOf('/plugins/dsh-connect-qoder/account-credits?region=cn', signal) },
    ];

    /**
     * Add one source. Shape: { id, label, read(signal?) }; reusing an id replaces the
     * entry, so a connector can re-register after sign-in. Invalid entries are ignored
     * rather than thrown, so a bad registration never breaks the panel.
     * @returns an unregister function.
     */
    function addSource(entry) {
      if (entry === null || typeof entry !== 'object') return () => {};
      const id = typeof entry.id === 'string' && entry.id !== '' ? entry.id : undefined;
      if (id === undefined) return () => {};
      const source = {
        id,
        label: typeof entry.label === 'string' && entry.label !== '' ? entry.label : id,
        read: typeof entry.read === 'function' ? entry.read : undefined,
      };
      if (source.read === undefined) return () => {};
      registry.set(id, source);
      generation += 1;
      return () => {
        if (registry.get(id) !== source) return;
        registry.delete(id);
        generation += 1;
      };
    }

    for (const entry of BUILT_INS) addSource(entry);

    /* ---------- the open registration service ----------
     * ctx.vendorQuota is the service other plugins register credit sources through.
     * It is a real cordis service: apply() calls ctx.provide('vendorQuota', api), so
     * a consumer declares inject: ['vendorQuota'] and the registration disappears
     * with this plugin's fiber.
     * Rounds read whatever the registry holds when they start, so a registration made
     * after activation joins the next refresh (menu open past the cache TTL, the 45s
     * tick, or the Refresh button).
     */
    const vendorQuotaApi = {
      /** Register one credit source; returns an unregister function. */
      register: addSource,
      /** Snapshot of the source ids registered right now (diagnostics, tests). */
      list: () => [...registry.keys()],
    };

    /**
     * Aggregate one vendor's accounts. An account whose balance cannot be read still
     * counts as an account — that is what makes a total look smaller than expected —
     * but it never contributes a number, so the row can say how many of them it read.
     */
    function summarize(rows) {
      if (!Array.isArray(rows) || rows.length === 0) return undefined;
      let credits = 0;
      let expiring = 0;
      let read = 0;
      for (const row of rows) {
        if (row?.credits === undefined) continue;
        read += 1;
        credits += row.credits;
        if (row.expiring !== undefined) expiring += row.expiring;
      }
      if (read === 0) return undefined;
      return { credits, expiring, accounts: rows.length, read };
    }

    /** One readable amount: at most two decimals, thousands grouped, no trailing zeros. */
    function formatCredits(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
      const rounded = Math.round(value * 100) / 100;
      return rounded.toLocaleString('en-US', {
        minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
        maximumFractionDigits: 2,
      });
    }

    /** Fill {n}-style placeholders without a locale-runtime dependency. */
    function fill(template, values) {
      return String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
    }

    /** Active UI language, read from the locale service and falling back to the document. */
    function languageOf(ctx) {
      let id;
      try {
        const snapshot = ctx.get('locale')?.getLocale?.();
        id = snapshot?.id ?? snapshot?.locale;
      } catch { /* the service answered nothing usable; fall through */ }
      if (typeof id !== 'string' || id === '') {
        id = typeof document === 'undefined' ? '' : document.documentElement.lang;
      }
      return /^zh/i.test(String(id)) ? 'zh' : 'en';
    }

    const CSS = `
.dsh-vq{display:flex;flex-direction:column;gap:2px;margin:2px 0 4px;padding:6px 7px 7px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);box-sizing:border-box;min-width:0}
.dsh-vq-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 1px 2px}
.dsh-vq-title{font-size:11px;line-height:16px;font-weight:600;color:var(--dsw-alias-label-secondary);letter-spacing:.02em}
.dsh-vq-refresh{border:none;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:11px;line-height:16px;padding:0 2px;border-radius:4px;cursor:pointer}
.dsh-vq-refresh:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.dsh-vq-refresh:disabled{opacity:.5;cursor:default}
.dsh-vq-row{display:flex;align-items:baseline;gap:8px;min-width:0;padding:1px}
.dsh-vq-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary)}
.dsh-vq-count{flex:0 0 auto;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.dsh-vq-expiring{flex:0 0 auto;font-size:10px;line-height:14px;color:var(--dsw-alias-state-warn-primary);font-variant-numeric:tabular-nums}
.dsh-vq-amount{flex:0 0 auto;font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.dsh-vq-note{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.dsh-vq-note-error{color:var(--dsw-alias-state-error-primary)}
`;

    /* ---------- the shared snapshot ---------- */
    /**
     * The host unmounts this slot entry every time the model menu closes, so anything
     * kept in the component is gone by the next click and every open would start from
     * a loading line while every source is read again. The last good round therefore
     * lives at module scope, with a copy in storage so a reload starts warm.
     */
    const CACHE_KEY = 'dsh-vendor-quota:snapshot';
    /** A snapshot younger than this paints without touching the network at all. */
    const CACHE_TTL = 30000;
    let snapshot;
    /** The round already running, shared by a prefetch and a menu opening behind it. */
    let inflight;

    /** Read the stored snapshot. Anything unreadable or hand-edited is simply absent. */
    function restore() {
      try {
        const raw = window.localStorage?.getItem?.(CACHE_KEY);
        if (typeof raw !== 'string') return undefined;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed?.rows)) return undefined;
        const rows = parsed.rows.filter(row => typeof row?.name === 'string' && num(row?.credits) !== undefined);
        if (rows.length === 0) return undefined;
        return { rows, failed: num(parsed.failed) ?? 0, at: num(parsed.at) ?? 0 };
      } catch {
        return undefined;
      }
    }

    /** Store a snapshot; a storage that refuses (private mode, quota) is not fatal. */
    function remember(next) {
      try {
        window.localStorage?.setItem?.(CACHE_KEY, JSON.stringify(next));
      } catch { /* the memory copy still serves this page */ }
    }

    /**
     * One read round over every registered source. Concurrent callers join the round
     * already in flight, so warming the cache at activation and opening the menu a
     * moment later costs one set of requests instead of two. Every source is bounded
     * by READ_TIMEOUT_MS, so the round always settles and inflight is always cleared.
     */
    function readAll() {
      if (inflight !== undefined) return inflight;
      const roundGeneration = generation;
      const sources = [...registry.values()];
      const settle = (next, error) => {
        inflight = undefined;
        if (error !== undefined) throw error;
        return next;
      };
      inflight = Promise.allSettled(sources.map(async source => {
        const controller = newController();
        const summary = summarize(await withTimeout(source.read, controller));
        return { id: source.id, name: source.label, summary };
      })).then(results => {
        const rows = [];
        let failed = 0;
        results.forEach(result => {
          if (result.status === 'rejected') {
            failed += 1;
            return;
          }
          if (result.value.summary !== undefined) rows.push({ id: result.value.id, name: result.value.name, ...result.value.summary });
        });
        rows.sort((a, b) => b.credits - a.credits);
        snapshot = { rows, failed, at: Date.now() };
        lastRoundGeneration = roundGeneration;
        remember(snapshot);
        return snapshot;
      }).then(next => settle(next, undefined), error => settle(undefined, error));
      return inflight;
    }

    /** First paint: the warm snapshot when there is one, otherwise the loading line. */
    function seedState() {
      if (snapshot === undefined) snapshot = restore();
      if (snapshot === undefined) return { status: 'loading', rows: [], failed: 0 };
      return { status: 'ready', rows: snapshot.rows, failed: snapshot.failed };
    }

    /** The snapshot is stale when it aged past the TTL or the registry changed since its round. */
    function snapshotIsStale() {
      if (snapshot === undefined) return true;
      if (generation !== lastRoundGeneration) return true;
      return Date.now() - snapshot.at >= CACHE_TTL;
    }

    /**
     * The readout itself. It paints whatever the shared snapshot already holds — with
     * no loading line in front of the user — and re-reads behind it: on mount only when
     * the snapshot has gone stale, on Refresh, and every 45 seconds while this entry is
     * mounted and the page is visible. The host unmounts the entry when the menu closes,
     * so the tick only runs while the menu is open.
     */
    function VendorQuota(props) {
      const copy = languageOf(props.ctx) === 'zh' ? ZH : EN;
      const [state, setState] = React.useState(seedState);
      const [busy, setBusy] = React.useState(false);
      const [round, setRound] = React.useState(0);

      React.useEffect(() => {
        let live = true;
        // Numbers from the last few seconds are already on screen; reopening the menu
        // is not a reason to re-read every endpoint.
        if (round === 0 && !snapshotIsStale()) {
          return () => { live = false; };
        }
        setBusy(true);
        readAll().then(next => {
          if (!live) return;
          setBusy(false);
          setState({ status: 'ready', rows: next.rows, failed: next.failed });
        }, () => {
          if (!live) return;
          setBusy(false);
        });
        return () => { live = false; };
      }, [round]);

      React.useEffect(() => {
        const timer = setInterval(() => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          setRound(value => value + 1);
        }, 45000);
        return () => { clearInterval(timer); };
      }, []);

      const { rows } = state;
      if (state.status === 'loading' && rows.length === 0) {
        return h('div', { className: 'dsh-vq', role: 'group', 'aria-label': copy.title },
          h('div', { className: 'dsh-vq-note' }, copy.loading));
      }
      // Nothing readable and nothing failed: no source this readout understands is
      // installed, so the menu shows no empty box at all.
      if (rows.length === 0 && state.failed === 0) return null;

      return h('div', { className: 'dsh-vq', role: 'group', 'aria-label': copy.title },
        h('div', { className: 'dsh-vq-head' },
          h('span', { className: 'dsh-vq-title' }, copy.title),
          h('button', {
            type: 'button',
            className: 'dsh-vq-refresh',
            disabled: busy,
            onClick: () => { setRound(value => value + 1); },
          }, copy.refresh)),
        rows.length === 0
          ? h('div', { className: 'dsh-vq-note dsh-vq-note-error' }, copy.error)
          : rows.map(row => h('div', { className: 'dsh-vq-row', key: row.id ?? row.name },
            h('span', { className: 'dsh-vq-name', title: row.name }, row.name),
            h('span', { className: 'dsh-vq-count' },
              fill(copy.accounts, { n: row.read === row.accounts ? row.accounts : row.read + '/' + row.accounts })),
            row.expiring > 0
              ? h('span', { className: 'dsh-vq-expiring' }, fill(copy.expiring, { n: formatCredits(row.expiring) }))
              : null,
            h('span', { className: 'dsh-vq-amount' }, formatCredits(row.credits)))),
        state.failed > 0 ? h('div', { className: 'dsh-vq-note' }, fill(copy.failed, { n: state.failed })) : null);
    }

    /** One panel per plugin lifetime; the ctx stays reachable for locale and theme lookups. */
    function VendorQuotaEntry(props) {
      return h(VendorQuota, { ctx: props.ctx });
    }

    return {
      // The service is provided from this plugin's own fiber, so the slot work below
      // relies on the same context instead of publishing through a second plugin.
      inject: ['slots'],
      apply(ctx) {
        // Dictionaries belong to the locale service; without it, the copy above is
        // still complete, so this stays a no-op rather than an activation failure.
        ctx.effect(() => {
          const locale = ctx.get('locale');
          if (typeof locale?.register !== 'function') return () => {};
          return locale.register(NS, { zh: ZH, en: EN });
        }, 'dsh-vendor-quota: dictionaries');

        // The open registration face: a real cordis service under ctx.vendorQuota, so
        // another plugin reaches it the standard way — inject: ['vendorQuota'], then
        // ctx.vendorQuota.register({ id, label, read }). ctx.provide is the documented
        // service registration and the effect undoes it on unload, so no stale property
        // is left behind. A plugin registration takes a class, a function or an
        // { apply } object — never an instance, which is what this used to pass.
        ctx.effect(() => ctx.provide('vendorQuota', vendorQuotaApi), 'dsh-vendor-quota: registration service');

        // Warm the readout at activation. The menu mounts this entry fresh on every
        // open and a cold round takes seconds, so the first numbers are fetched here
        // rather than in front of the user.
        ctx.effect(() => {
          readAll().catch(() => {});
          return () => {};
        }, 'dsh-vendor-quota: prefetch');

        // Stylesheet inserted once for the document and removed with this client run.
        if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css="dsh-vendor-quota"]') === null) {
          const tag = document.createElement('style');
          tag.dataset.plugin = 'dsh-vendor-quota';
          tag.dataset.pluginCss = 'dsh-vendor-quota';
          tag.textContent = CSS;
          document.head.appendChild(tag);
          ctx.effect(() => () => { tag.remove(); }, 'dsh-vendor-quota: stylesheet');
        }

        // Rendered in the model menu's root pane, after the Model and Effort cells,
        // so the figures sit beside the provider-grouped list they describe without
        // taking over the host's own selector.
        ctx.slots.inject('conversation.input.model.options', () => ctx.slots.register({
          name: 'conversation.input.model.options',
          id: 'dsh-vendor-quota',
          order: -10,
          // Read per projection so the label follows the active language without
          // re-registering the slot when the user switches locales.
          label: () => (languageOf(ctx) === 'zh' ? ZH.title : EN.title),
        }, function Entry() {
          return h(VendorQuotaEntry, { ctx });
        }));
      },
    };
  },
});
