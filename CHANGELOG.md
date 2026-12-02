# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
