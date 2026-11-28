# PanelProof — Used Solar Panel Field Check

Mobile-first offline web app for assessing second-hand solar panels on site.
**Field estimate only — not a certified STC test or safety certificate.**

## Stack
Static PWA. Plain HTML/CSS/ES modules, no build step, no framework.
- Storage: IndexedDB in the browser (records, photos, settings). No account, analytics or uploads.
- Offline: service worker (`sw.js`) caches the app shell on first load.
- Vendored (MIT): `vendor/qrcode.js` (qrcode-generator 1.4.4), `vendor/jspdf.umd.min.js` (jsPDF 2.5.1).

## Run locally
```
npm start        # serves on http://localhost:8765
npm test         # calculator unit tests (Node 18+)
npm run e2e      # phone-viewport walkthrough (needs Python Playwright + Chrome)
```

## Deploy
GitHub Pages from the `main` branch root. When you change any file, bump `VERSION` in `sw.js` so phones pick up the update.

## Calculation
Estimated reference-condition power = Pmax × (1000 ÷ G) ÷ [1 + γ × (T − 25)].
First-order field estimate only — not IEC 60891, not a lab STC measurement.

## Layout
- `js/calc.js` — pure calculation, tester-limit, quality and inspection logic
- `js/app.js` — router and screens
- `js/sticker.js` — sticker HTML (true mm), QR summary, PDF
- `js/io.js` — JSON backup/import, CSV export
- `js/equipment.js` — equipment presets (retailer-published values only, checked 28 Nov 2026)
- `img/` — original SVG technical figures A–E
