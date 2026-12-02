# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The data layer is now a declarative source registry instead of a hardcoded
  vendor list: each source is one `{ id, label, read() }` entry.
- Other plugins can register their own credit sources at runtime through the
  new `ctx.vendorQuota` cordis service (`.register(entry)` returns an
  unregister function; `.list()` enumerates ids). The four original connectors
  ship as built-in entries only.
- A snapshot is also considered stale when the registry membership changed
  since its round, so newly registered sources show up on the next refresh.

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
