# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
