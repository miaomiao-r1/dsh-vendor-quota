# Security Policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 1.x     | yes       |

## Reporting a vulnerability

Please report vulnerabilities privately via
[GitHub security advisories](https://github.com/miaomiao-r1/dsh-vendor-quota/security/advisories/new).

Do **not** open a public issue for anything security-sensitive. Include what you
found, how to reproduce it, and any logs — with account identifiers redacted.

## Scope notes

This plugin is deliberately narrow:

- It only reads same-origin local endpoints served by other DSH connector
  plugins already running in the same profile.
- It stores no credentials and makes no vendor-upstream requests.
- Its only persistence is a credits snapshot in `localStorage`.

Out of scope: vulnerabilities in the connector plugins themselves, in DSH, or
in your account credentials — report those to their respective maintainers.
