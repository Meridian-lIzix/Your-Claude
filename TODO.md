# TODO

## Done

- Gemini (AGY / Antigravity) is the third provider (`?provider=agy`, `lib/agy.js`). The header logo menu switches Claude Code, Grok and Gemini. Gemini uses a Google Material light theme (`public/gemini.css`), a Google four-colour chart palette, an original sparkle logo, and a sparkle receipt mark (`GM_` receipt number).
- AGY custom prices stay in `data/agy-custom-pricing.json`. Built-in Gemini rates are estimates.
- `node test/agy-sessions.test.js` passed with the other two suites. A temporary server answered all three providers; real AGY data listed 7 sessions.

- Grok Build sessions use the existing conversation, transcript, dashboard, usage, custom pricing, receipt, live, and profile surfaces through `?provider=grok`.
- The header logo switches Claude Code and Grok. Grok uses a light xAI black-and-white theme and `public/grok-logo.png`.
- Grok receipts draw the grok.com mark with canvas paths, then `GROK`, `xAI`, and a `GK_` receipt number. Claude receipts keep the crab, `CLAUDE CODE`, and `ANTHROPIC`.
- Grok custom prices stay in `data/grok-custom-pricing.json`. Recorded `costUsdTicks` are used when custom pricing is off.
- `node test/grok-sessions.test.js` and `node test/local-data.test.js` passed. The running server was reloaded through the watchdog and answered both providers.

## Follow-ups

- The logo menu was not clicked through in a browser. No browser tool was available.
- Grok still has no official local quota file, so `/api/usage?provider=grok` stays on local session stats.
