# The server answers only on localhost, with an opt-in switch for a phone on the same Wi-Fi

The CashSight web server listens on 127.0.0.1 and refuses any other Host name. There is no login, one shop is held in memory, and uploads may one day be a retailer's records, so reaching it from another device would be unsafe by default. For demos on a phone, `CASHSIGHT_LAN=1` listens on all network interfaces and accepts this computer's own network addresses as well as localhost. Any other Host name (the DNS-rebinding protection) is still refused. It is off unless set, and the startup message says there is no login and to use made-up data only.

This deliberately relaxes the localhost-only rule behind the Stage 1 server.

## Considered Options

- **Stay localhost-only**: safest, but a demo on a phone then needs screen mirroring.
- **Always listen on the network**: rejected: anyone on the same Wi-Fi could read, upload or clear a shop, with no login.
- **Add a login first**: rejected for now: the approved MVP is one shop at a time with no login.
- **Opt-in switch (chosen)**: off by default, explicit, and the same Host check as before, now with the computer's own addresses added.
