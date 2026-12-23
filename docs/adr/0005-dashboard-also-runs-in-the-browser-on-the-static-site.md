# The dashboard also runs in the browser on the static site

The static site (Vercel, `landing/`) now has the whole dashboard: Overview, Cash Flow Forecast, Data Upload, Shortfall Alerts, Scenarios and Forecast vs Actual. There is no server behind it. `scripts/build-site.ts` turns the same `src/` code that the Render server runs (the web API and everything it imports) into browser files under `landing/engine/lib/`, and copies the dashboard files from `web/` next to the landing pages. A small script (`landing/engine/boot.js`) answers the dashboard's `/api/...` calls inside the page. The Render dashboard is unchanged.

This follows ADR 0001: the same code still computes every number, and a test checks that the browser build gives exactly the same forecast as the server code from the same Excel workbook.

## Considered Options

- **Vercel serverless functions**: rejected: a public upload endpoint with no access code goes against ADR 0003, and the static-only Vercel setup would have to change.
- **Show the Render upload on the Vercel site**: rejected: Render keeps each visitor's shop private in server memory (ADR 0003), and browsers block the cross-site cookies that would be needed.
- **Run the forecasting code in the browser (chosen)**: records never leave the visitor's computer, so ADR 0003's privacy points (in memory only, never stored or shared) hold without an access code.

## Consequences

- The generated files are committed. `test/site-build.test.ts` fails if they are out of date; run `node scripts/build-site.ts` after changing `src/` or `web/`.
- Records live in the open tab: reloading or closing it forgets them. There is no logout and no 30-minute timer because nothing is kept anywhere else.
- The Claude helper and "Ask Claude" are not available here, because they need a secret key that cannot be put in a public page. Standard wording still works.
- The sample shop on this site is the Shree Ganesh Kirana Store workbook, labelled as made-up data.
- DEFLATE (the compression inside .xlsx files) is read by a small decoder in `landing/engine/shims/zlib.js`, tested against Node's own.
