# B.Quality

A Hebrew, right-to-left storefront and server-backed content management system for B.Quality.

## Run locally

Requires Node.js 22.13 or newer.

```sh
npm install
npm run build
ADMIN_USERNAME=admin ADMIN_PASSWORD='a-long-local-password' npm start
```

Open <http://localhost:4173>. The local SQLite database is created in `./data/`. Set `DATA_DIR` to choose another writable data directory.

The build compiles the typed server and browser code to `dist/`. Heroku runs the same build with `heroku-postbuild`; `Procfile` starts the compiled server.

Run the automated server tests with:

```sh
npm test
```

## Production configuration

Use the platform's secret manager for configuration; never commit credentials. Production requires:

- `NODE_ENV=production`
- `ADMIN_PASSWORD` with at least 16 characters
- `PORT` if the platform assigns the listening port
- `TRUST_PROXY=true` only when the app is reachable exclusively through a trusted HTTPS reverse proxy that replaces forwarded headers. Leave it unset when TLS terminates in Node.

The app refuses to start in production without a strong admin password. When `DATA_DIR` is unset, it uses an absolute application-data directory, or `/tmp/bquality-data` on Heroku. Set `DATA_DIR` to an absolute path on a persistent writable volume for durable storage. It sets restrictive permissions on its data directory and database. Use the `/healthz` endpoint for platform health checks through the HTTPS proxy. Put TLS in front of the app; all production routes require HTTPS.

**Deployment topology:** The built-in SQLite store is designed for one app instance on a host with persistent disk. Do not run multiple replicas against separate local disks. Stop the app cleanly before copying the database file for a backup, and test restores. For horizontal scaling, high availability, or network-mounted storage, migrate the data layer to a managed PostgreSQL service before adding replicas.

**Heroku:** Set `ADMIN_PASSWORD` (at least 16 characters) in Heroku Config Vars. The app automatically trusts Heroku's HTTPS proxy headers on dynos. Heroku dyno disk, including `/tmp/bquality-data`, is ephemeral and is lost on restart or redeploy; use Heroku Postgres or an external SQLite-compatible persistent store before relying on published CMS data. The repository includes a `Procfile` that starts the app with `npm start`.

The app's sign-in throttle is process-local. Keep the app behind a trusted HTTPS edge and configure edge-level rate limiting for `/api/auth/login` before exposing it to the public internet.

## Admin and content management

Visit `/admin` and sign in with `ADMIN_USERNAME` (defaults to `admin`) and `ADMIN_PASSWORD`. The app derives a password verifier with scrypt at startup; the password is not stored in the content database. Successful sign-in creates a random, server-side 12-hour session. Session cookies are `HttpOnly`, `SameSite=Strict`, and `Secure` in production. Use **יציאה** to revoke the current session.

In the admin panel, choose **עריכת טיוטה**, update content, prices, or products, then preview and publish or discard. Publishing is performed by the server, creates an immutable version snapshot, and updates what public visitors receive. The server validates content, serializes writes, rejects stale concurrent edits, records an activity log, and requires same-origin plus CSRF-token checks for changes. CSV imports require the exact header `height_cm,w120,w180,w240,w320` and strictly ascending, unique heights.

Prices use the next configured width and height tier (ceiling; dimensions above the final tier are capped). Estimates include product multipliers, a Somfy motor adjustment, and any clearance discount.

The included business details and marketing copy are demo defaults. Confirm the phone number, address, hours, catalog, prices, and all claims in the admin before launch. Content saved by the earlier browser-only prototype in `localStorage` is not imported automatically; migrate any needed edits before switching over.
