# Telegram signal integration

This feature adds a signed, expiring link to the existing Manual Trader, not automatic order execution.

## Configure server environments

In the actual Circletool deployment configure secret, server-only variables:

- SIGNAL_SIGNING_SECRET: at least 32 random bytes
- TELEGRAM_SIGNAL_BOT_TOKEN: token from the user's Telegram bot, never commit or paste into a public message
- TELEGRAM_SIGNAL_CHANNEL: @derivcapitalcommunity (default)

Add the bot to Deriv Capital with only permission to post messages. Do not grant channel ownership, delete, invite or other admin permissions. Keep existing login protection. Verify OAuth preserves the signed query on return.

## Publishing

Only the scheduled main-branch GitHub Actions workflow and the owner-triggered on-demand workflow on the dedicated signal-on-demand branch can POST a verified SignalPayload to /api/signals/publish, authenticated with a short-lived GitHub OIDC identity token. Ordinary push and workflow-dispatch scans are dry runs. The on-demand workflow requires an explicit fresh signal-requests/current.json request, the repository owner's actor ID, and a first-attempt run; never trigger it without the owner's request. No repository secret or personal GitHub password is needed. SignalPayload uses milliseconds for issuedAt and expiresAt, maximum ten minutes validity. Supply measured validation sample/hits, live ask and payout. The scanner ranks one candidate on each complete, fresh six-market scan. The API independently recomputes its classification from both chronological samples and the quoted break-even. Validated = conservative bounds exceed break-even in both; low-confidence = both observed rates exceed break-even with at least 75 triggers each, but the conservative test failed; watch-only = no positive observed edge in both or insufficient sample. All three have a signed expiring link and truthful historical figures; watch-only disables signal execution, and low-confidence requires user acknowledgement. Ranking is exploratory and not an unbiased estimate of future performance. Use a unique signal ID; scheduled IDs use the EAT window, manual IDs identify the explicit request and expire ten minutes after issuance. check channel for duplicates before retrying an ambiguous publication. Do not publish a ranked setup if data/contract quote is stale or incomplete. Never classify a watch-only setup as an executable signal. Signing and Telegram secrets must remain server-only; never expose them in client code.

On open, the visitor sees the existing login gate if required and then the signal banner and prefilled controls. Opening the link does not place a trade. Expired/invalid links cannot prefill. A manual user click still has to meet signal settings, expiry and displayed last digit. Network latency means displayed digits are not execution guarantees.

## Checks

Run `node --experimental-strip-types scripts/test-signal-link.mjs` on Node 22.18+ or 24. Also run the project's full build, test login-return, successful/expired/tampered link, and verify a Telegram inline-button message in a non-production test channel before enabling live automatic posting. No live trade is needed.
