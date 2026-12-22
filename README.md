# SUNLESS

A Hebrew, right-to-left SUNLESS storefront and local CMS v2 prototype. The storefront, price calculator, draft workflow, CSV tools, version history, and assistant run in the browser; state is persisted in `localStorage`.

## Run locally

```sh
npm run start
```

Then open <http://localhost:4173>. No build step or package installation is required.

## CMS

Choose **ניהול אתר** to open the CMS. Switch to **עריכת טיוטה** before changing content, matrix prices, or products. Preview the draft, publish it as a new version, or discard it. CSV imports require the exact header `height_cm,w120,w180,w240,w320` and strictly ascending, unique heights.

Prices use the next configured width and height tier (ceiling; dimensions above the final tier are capped). Estimates include product multipliers, a Somfy motor adjustment, and any clearance discount.

This is a front-end prototype, not a secured multi-user CMS: browser storage is device-local and should not be used as a production publishing backend.

The initial marketing copy and contact details are demo defaults; update them in the CMS before using the site publicly. The supplied reference site was unreachable from this environment.
