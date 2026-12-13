# Vendor quota summary

> Historical file: the maintained English README is [README.md](README.md), which
also documents the open `ctx.vendorQuota` registration service.

A read-only credits panel inside the model selector's root menu: one line per vendor showing the sum of every account's remaining credits, how many accounts that total covers, and the credits expiring soon.

## Where it appears

Open the model dropdown in the composer. In its root pane the Vendor credits panel sits after the Model and Effort cells and before the Agent Teams switch. It registers through the official `conversation.input.model.options` slot and does not take over the host's selector: search, keyboard navigation, reasoning effort and check marks stay the host's. If a future release moves or removes that slot, the panel may stop drawing; the selector's own controls remain implemented by the host.

## Where the numbers come from

It reads only the HTTP endpoints the already-running connector plugins serve for their own panels. No vendor upstream is contacted and no new credential is stored; the plugin does not modify vendor or account data. Its only local persistence is the credits snapshot in `localStorage`.

| Label | Source | Field |
| --- | --- | --- |
| Trae | `/plugins/dsh-connect-trae/usage?region=cn` | `pool.accounts[].credits`, `expiringSoon` |
| Trae Global | the same, `region=ai` | the same |
| CodeArts | `/api/codearts/status` | `creditsByAccount[].credits.credits.total.remain`, `total.expiring` |
| WorkBuddy | `/plugins/dsh-connect-workbuddy/account-credits?region=cn` | `accounts[].credits`, `expiringSoon` |
| WorkBuddy Global | the same, `region=global` | the same |
| Qoder | `/plugins/dsh-connect-qoder/account-credits?region=global` | `[].credits` |
| Qoder CN | the same, `region=cn` | the same |

WorkBuddy deliberately does not read its `usage` endpoint: `credits` is frequently absent from `pool.accounts[]` in the global region, while `account-credits` reports a balance for every account.

A vendor that is signed out, not installed, or answering something unexpected simply loses its line. When nothing is readable and nothing failed, the panel does not render at all, so the menu never shows an empty box.

The account count reads `n accounts`; when some accounts have no readable balance it reads `read/total accounts` and the total covers only the readable ones, so a total that looks too small has a visible reason instead of a silent omission.

## Refresh

The plugin reads one round when it loads and keeps it in memory (plus a copy in `localStorage`, so a full page reload starts warm), which usually means the first menu open already has numbers. After that, opening the menu re-reads only when the snapshot is older than 30 seconds, and even then the previous values stay on screen until the new ones land — no “Reading credits…” line in front of the user. Refresh in the panel's header rereads immediately, and an automatic read every 45 seconds is skipped while the page is hidden.

The host unmounts this slot entry every time the menu closes, so the snapshot lives at module scope rather than in component state; otherwise every open would wait on seven endpoints again. Concurrent reads join one round, so the warm-up at activation and the menu opening behind it cost a single set of requests.

## Known limitations

- The panel is one slot entry in the host menu, pinned after the Model and Effort cells. It cannot be placed above them, and it cannot put a figure beside a provider heading: that heading is drawn by the host component and exposes no slot.
- CodeArts' `/api/codearts/status` answers roughly 13 KB in about a second, slower than the other vendors. Each read round waits for all vendor requests to settle before updating the rows, so a slow CodeArts response delays the whole round.
- Remaining credits only: no conversion to money and no estimate of how many requests remain.
- Totals merge across accounts regardless of quarantine or expiry state — any account whose balance the endpoint still reports is counted.
