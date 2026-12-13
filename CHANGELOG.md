# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.0] - 2026-12-13

### Fixed

- `ctx.vendorQuota` is now published with `ctx.provide('vendorQuota', api)`
  from the plugin's own fiber. The previous code called
  `ctx.plugin(new VendorQuotaService(ctx))`, but a cordis plugin is a class, a
  function or an `{ apply }` object — never an instance — so that call threw and
  the panel fell back to assigning a plain property, which injecting plugins
  cannot see. The service now appears in `ctx.get('vendorQuota')`, works with
  `inject: ['vendorQuota']`, and is withdrawn when the plugin unloads.
- Every source read is bounded by an 8 s `AbortController` deadline. A connector
  that never answered used to keep the whole round pending, so `inflight` was
  never cleared, the Refresh button stayed disabled, and every later read joined
  the dead promise. A timed-out source is now aborted and counted as failed, and
  the next round reads again.
- Failures are classified instead of collapsed into one count. A `404` from a
  connector's endpoint means that connector is not installed, so its vendor is
  silently absent — previously a user with one connector installed saw
  "6 个厂商读取失败" for the six they never had. A `401`/`403` is reported
  separately as signed out. Only server, network and timeout faults count as read
  failures, and the footer now names the vendors instead of giving a number.
- `getJson` sends `cache: 'no-store'` and `credentials: 'same-origin'`
  explicitly, so Refresh can never paint a cached balance and the same-origin-only
  promise in the README is visible in the code.
- The single retry now runs inside the same 8 s deadline as the first attempt, so
  a failing source cannot take twice as long as a hung one, and a 4xx is never
  retried.
- `summarize` sums `credits` and `expiring` independently: an account that
  reports an expiry but no balance no longer loses its expiring figure. Both sums
  are rounded to two decimals at the source, so a stored snapshot cannot drift.
- A stored snapshot is validated on restore: rows need a string `id` and a
  plausible non-negative `credits`, a timestamp in the future is clamped, and a
  snapshot older than 24 hours is discarded instead of painted.
- Disabling the plugin now clears the module-scope state (snapshot, last-good
  rows, registry) so a re-enable starts from the built-in sources.
- A tab returning from the background re-reads immediately when its snapshot has
  aged past the TTL, instead of waiting for the next 45 s tick.
- A dimmed row now says when its figure was read, so a kept value is honest.

### Changed

- The data layer is now a declarative source registry instead of a hardcoded
  vendor list: each source is one `{ id, label, read() }` entry.
- Other plugins can register their own credit sources at runtime through the
  new `ctx.vendorQuota` cordis service (`.register(entry)` returns an
  unregister function; `.list()` enumerates ids). The four original connectors
  ship as built-in entries only.
- A snapshot is also considered stale when the registry membership changed
  since its round, so newly registered sources show up on the next refresh.
- `read(signal)` is the source contract: the signal is aborted when the source
  runs out of time, and a reader that ignores it is simply dropped from the round.
- The README registration example now shows the full plugin shape (`inject`,
  `apply`, `ctx.effect`) instead of a bare `ctx.vendorQuota.register()` call.

## [1.0.0] - 2026-12-02

### Added

- Vendor credits panel in the model selector's root menu: one line per vendor
  showing the sum of every account's remaining credits, the account count, and
  credits expiring soon.
- Support for Trae (CN / Global), CodeArts, WorkBuddy (CN / Global) and
  Qoder (Global / CN) via their connector plugins' local HTTP endpoints.
- Warm snapshot in memory + `localStorage` so the first menu open already has
  numbers; 30 s re-read threshold, 45 s background refresh, refresh button.
- English and Chinese UI copy, driven by the host locale.
- Offline test harness (`dev/vq-test.mjs`) with sanitized fixtures covering
  real, empty and hostile payload scenarios.
