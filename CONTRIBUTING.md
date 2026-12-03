# Contributing to dsh-vendor-quota

Thanks for your interest in improving this plugin!

## Ways to help

- **Bug reports** — open an [issue](https://github.com/miaomiao-r1/dsh-vendor-quota/issues) with your DSH version, the connector plugins installed, and what the panel showed (or did not). Never paste real account identifiers, emails, phone numbers or token values into an issue; screenshots of the numbers alone are fine.
- **New vendor support** — the cleanest contributions: add a row to `VENDORS` in `client.js` with a reader over the connector's existing local endpoint, plus a fixture and test expectations in `dev/vq-test.mjs`.
- **Fixes and copy improvements** — keep the degradation contract: a failing read must never break the model selector.

## Ground rules

1. `npm test` and `npm run test:cordis` must pass. The harness is offline; never make it hit the network. `test:cordis` loads the client half into a real cordis `Context` (devDependency) and checks the service lifecycle; it skips with a note when cordis is not installed.
2. Fixtures under `dev/fixtures/` are synthetic. Real captured payloads must be sanitized (emails → `user-n`, ids → `acct-x`, local paths removed) before committing.
3. No new credentials, no vendor-upstream requests, no writes outside `localStorage`.
4. UI uses the host theme tokens (`--dsw-alias-*`) only; no literal colors except artwork, no host Client packages imported as modules.
5. Keep `README.md` (English) and `README.zh.md` (Chinese) in sync — same sections, same facts.

## Workflow

1. Fork, create a branch from `main`.
2. Make the change; add or adjust harness checks for it.
3. `npm test` locally.
4. Open a PR against `main` describing what changed and why.

## Release

Maintainers bump `package.json`, update `CHANGELOG.md`, tag, and publish to npm. No other process touches the published artifact.

## Code of Conduct

By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).
