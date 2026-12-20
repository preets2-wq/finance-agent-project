# The public site needs an access code and gives each visitor their own in-memory shop

CashSight can be put on the internet with `CASHSIGHT_PUBLIC=1` and `SITE_PASSWORD` (at least 12 characters). Visitors enter an access code; each login gets its own empty shop held in memory, deleted after 30 minutes without use, on logout, or when the site restarts. Nothing is written to disk. The server refuses to start without a strong enough access code, answers only to its own host names, adds the standard security headers, and refuses logins for ten minutes after ten wrong codes.

This deliberately goes against two Stage 1 decisions: "no login" and "one shop at a time for the whole server". A public address makes both unsafe, because one visitor could otherwise read or erase another's shop. The decision to hold data in memory only, never persist it, is kept.

## Considered Options

- **Keep one shared shop and no login**: rejected: with a public link, any visitor could see or clear anyone else's data.
- **Real user accounts with a database**: rejected for now: it needs stored retailer data, which breaks the in-memory-only decision and brings full DPDP duties (consent, retention, breach handling).
- **One shared access code with per-visit shops (chosen)**: small, nothing stored, and enough for a demo shared with a class or a pilot retailer.

## Consequences

- A free host that sleeps or restarts drops every visitor's shop; that is expected.
- Anyone with the access code can use the site, so it is not a substitute for real accounts.
- Uploading real retailers' records to a public site still needs the owner's permission and a privacy notice reviewed against the DPDP Rules before launch. The login page says so.

- Amendment (Dec 2026): `/healthz` answers on any Host. Render's health check reaches the service by its private address, so refusing it left every deploy unhealthy and the site never went live. The reply is `{"ok":true}` and holds no data; every other address still refuses an unknown Host.
