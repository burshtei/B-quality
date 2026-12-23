# B.Quality

A Hebrew, right-to-left B.Quality storefront and local CMS v2 prototype. The storefront, price calculator, draft workflow, CSV tools, version history, and assistant run in the browser; state is persisted in `localStorage`.

## Run locally

```sh
npm run start
```

Then open <http://localhost:4173>. Node.js is required; no package installation or build step is needed. Heroku starts the app with the same `npm start` command and supplies its listening port through `PORT`.

## CMS

The management UI is available only to authenticated admins at `/admin`. Configure `ADMIN_PASSWORD` (and optionally `ADMIN_USERNAME`, default `admin`) before starting the server. The authenticated session lasts 12 hours.

Switch to **עריכת טיוטה** before changing content, matrix prices, or products. Preview the draft, publish it as a new version, or discard it. CSV imports require the exact header `height_cm,w120,w180,w240,w320` and strictly ascending, unique heights.

Prices use the next configured width and height tier (ceiling; dimensions above the final tier are capped). Estimates include product multipliers, a Somfy motor adjustment, and any clearance discount.

This is a front-end prototype, not a secured multi-user CMS: browser storage is device-local and should not be used as a production publishing backend.

The initial marketing copy and contact details are demo defaults; update them in the CMS before using the site publicly. The supplied reference site was unreachable from this environment.
