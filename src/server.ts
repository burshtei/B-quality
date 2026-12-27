"use strict";

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SiteSnapshot, SiteState } from "./types";

const root = path.resolve(__dirname, "..");
const isProduction = process.env.NODE_ENV === "production";
const isHeroku = Boolean(process.env.DYNO);
const trustProxy = process.env.TRUST_PROXY === "true" || isHeroku;
const port = process.env.PORT === undefined ? 4173 : Number(process.env.PORT);
const adminUsername = process.env.ADMIN_USERNAME || "admin";
const adminPassword = process.env.ADMIN_PASSWORD || "";
const cookieName = isProduction ? "__Host-bquality_admin" : "bquality_admin";
const cookieSecure = isProduction;
const sessionLifetimeMs = 12 * 60 * 60 * 1000;
const requestLimit = 256 * 1024;
const widths = [120, 180, 240, 320];
const contentTypes: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};
const adminActions = new Set([
  "שמירת תוכן",
  "עדכון מחירון",
  "עריכת מוצר",
  "מחיקת מוצר",
  "הוספת מוצר",
  "ייבוא CSV",
]);
const loginAttempts = new Map();

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

if (isProduction) {
  if (adminPassword.length < 16) {
    throw new Error("Production requires ADMIN_PASSWORD to contain at least 16 characters.");
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("PORT must be an integer between 0 and 65535.");
  }
  if (process.env.DATA_DIR && !path.isAbsolute(process.env.DATA_DIR)) {
    throw new Error("DATA_DIR must be an absolute path.");
  }
}

const dataDirectory = process.env.DATA_DIR
  || (isHeroku ? "/tmp/bquality-data" : path.join(root, "data"));
if (isProduction && !process.env.DATA_DIR) {
  console.warn(isHeroku
    ? "DATA_DIR is not set; using ephemeral Heroku storage at /tmp/bquality-data."
    : "DATA_DIR is not set; using local application storage.");
}
fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
fs.chmodSync(dataDirectory, 0o700);
const databasePath = path.join(dataDirectory, "bquality.sqlite");
const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS site_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL,
    state_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    csrf_token TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS admin_sessions_expiry ON admin_sessions(expires_at);
`);
try {
  fs.chmodSync(databasePath, 0o600);
} catch (error) {
  if (!isNodeError(error) || error.code !== "ENOENT") throw error;
}

const defaultSnapshot = JSON.parse(fs.readFileSync(path.join(root, "site-defaults.json"), "utf8")) as SiteSnapshot;
const existingState = database.prepare("SELECT id FROM site_state WHERE id = 1").get();
if (!existingState) {
  const initialState = {
    revision: 1,
    versionCounter: 1,
    published: defaultSnapshot,
    draft: structuredClone(defaultSnapshot),
    versions: [{ ver: 1, at: new Date().toISOString(), note: "גרסה ראשונית", snap: structuredClone(defaultSnapshot) }],
    audit: [`${new Date().toISOString()} · יצירת מערכת · גרסה ראשונית`],
  };
  database.prepare("INSERT INTO site_state (id, revision, state_json, updated_at) VALUES (1, ?, ?, ?)").run(
    initialState.revision,
    JSON.stringify(initialState),
    new Date().toISOString(),
  );
}

const passwordSalt = crypto.randomBytes(16);
const adminPasswordKey = adminPassword
  ? crypto.scryptSync(adminPassword, passwordSalt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
  : null;

class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function safeEqual(left: unknown, right: unknown): boolean {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function sendJson(
  response: http.ServerResponse,
  status: number,
  value: unknown,
  extraHeaders: http.OutgoingHttpHeaders = {},
): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  response.end(JSON.stringify(value));
}

function readBody(request: http.IncomingMessage): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const contentType = String(request.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") {
      reject(new HttpError(415, "Content-Type must be application/json."));
      return;
    }

    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
      if (Buffer.byteLength(body) > requestLimit) {
        reject(new HttpError(413, "Request body is too large."));
        request.destroy();
      }
    });
    request.on("end", () => {
      try {
        const parsed: unknown = JSON.parse(body);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(new HttpError(400, "Invalid JSON body."));
          return;
        }
        resolve(parsed as Record<string, any>);
      } catch {
        reject(new HttpError(400, "Invalid JSON body."));
      }
    });
    request.on("error", reject);
  });
}

function getRequestProtocol(request: http.IncomingMessage): "http" | "https" {
  if ("encrypted" in request.socket && request.socket.encrypted) return "https";
  if (trustProxy && request.headers["x-forwarded-proto"] === "https") return "https";
  return "http";
}

function requireSameOrigin(request: http.IncomingMessage): void {
  const origin = request.headers.origin;
  if (!origin) throw new HttpError(403, "Request origin is required.");
  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw new HttpError(403, "Invalid request origin.");
  }
  if (parsedOrigin.host !== request.headers.host || parsedOrigin.protocol !== `${getRequestProtocol(request)}:`) {
    throw new HttpError(403, "Cross-origin requests are not allowed.");
  }
  if (isProduction && getRequestProtocol(request) !== "https") {
    throw new HttpError(403, "Admin access requires HTTPS.");
  }
}

function requestAddress(request: http.IncomingMessage): string {
  if (trustProxy && typeof request.headers["x-forwarded-for"] === "string") {
    return request.headers["x-forwarded-for"].split(",")[0].trim().slice(0, 80);
  }
  return request.socket.remoteAddress || "unknown";
}

function checkLoginRate(request: http.IncomingMessage): string {
  const address = requestAddress(request);
  const now = Date.now();
  const attempt = loginAttempts.get(address);
  if (attempt && now - attempt.startedAt < 15 * 60 * 1000 && attempt.count >= 10) {
    throw new HttpError(429, "Too many sign-in attempts. Try again in 15 minutes.");
  }
  if (!attempt || now - attempt.startedAt >= 15 * 60 * 1000) {
    loginAttempts.set(address, { startedAt: now, count: 0 });
  }
  return address;
}

function noteFailedLogin(address: string): void {
  const attempt = loginAttempts.get(address);
  loginAttempts.set(address, attempt ? { ...attempt, count: attempt.count + 1 } : { startedAt: Date.now(), count: 1 });
}

async function verifyPassword(value: unknown): Promise<boolean> {
  if (!adminPasswordKey || typeof value !== "string" || value.length > 1024) return false;
  const candidate = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(value, passwordSalt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
  return crypto.timingSafeEqual(candidate, adminPasswordKey);
}

function readCookies(request: http.IncomingMessage): Record<string, string> {
  return Object.fromEntries(String(request.headers.cookie || "").split(";").map((item: string) => {
    const separator = item.indexOf("=");
    if (separator < 0) return ["", ""];
    return [item.slice(0, separator).trim(), item.slice(separator + 1).trim()];
  }));
}

function loadSession(request: http.IncomingMessage): { tokenHash: string; csrfToken: string } | null {
  const token = readCookies(request)[cookieName];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const session = database.prepare("SELECT token_hash, csrf_token, expires_at FROM admin_sessions WHERE token_hash = ?").get(tokenHash) as
    { token_hash: string; csrf_token: string; expires_at: number } | undefined;
  if (!session) return null;
  if (session.expires_at <= Date.now()) {
    database.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }
  return { tokenHash, csrfToken: session.csrf_token };
}

function requireCsrf(request: http.IncomingMessage, session: { csrfToken: string }): void {
  requireSameOrigin(request);
  const token = request.headers["x-csrf-token"];
  if (!safeEqual(token, session.csrfToken)) throw new HttpError(403, "Invalid CSRF token.");
}

function loadStoredState(): SiteState {
  const row = database.prepare("SELECT revision, state_json FROM site_state WHERE id = 1").get();
  if (!row) throw new Error("Site content has not been initialized.");
  return JSON.parse(String(row.state_json)) as SiteState;
}

function publicState(state: SiteState): SiteState {
  const snapshot = structuredClone(state.published);
  return {
    revision: state.revision,
    versionCounter: state.versionCounter,
    published: snapshot,
    draft: structuredClone(snapshot),
    versions: [],
    audit: [],
    csrfToken: null,
  };
}

function validateSnapshot(snapshot: unknown): SiteSnapshot {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    throw new HttpError(400, "Invalid site content.");
  }
  const content = snapshot as Record<string, any>;
  const textLimits = {
    banner: 300,
    heroTitle: 120,
    heroSubtitle: 1000,
    aboutText: 2000,
    address: 300,
    hours: 300,
    phone: 30,
  };
  for (const [key, limit] of Object.entries(textLimits)) {
    if (typeof content[key] !== "string" || content[key].length > limit) {
      throw new HttpError(400, `Invalid content field: ${key}.`);
    }
  }
  if (!/^[+0-9 ()-]{7,30}$/.test(content.phone)) throw new HttpError(400, "Invalid phone number.");
  if (!Array.isArray(content.matrix) || content.matrix.length < 1 || content.matrix.length > 20) {
    throw new HttpError(400, "The price matrix must contain 1–20 height rows.");
  }
  let previousHeight = 0;
  for (const row of content.matrix) {
    if (!row || !Number.isInteger(row.height) || row.height <= previousHeight || row.height > 1000 ||
      !Array.isArray(row.prices) || row.prices.length !== widths.length ||
      row.prices.some((price: number) => !Number.isFinite(price) || price < 0 || price > 10000000)) {
      throw new HttpError(400, "Invalid price matrix.");
    }
    previousHeight = row.height;
  }
  if (!Array.isArray(content.products) || content.products.length > 100) {
    throw new HttpError(400, "The product catalog is invalid.");
  }
  const productIds = new Set();
  for (const product of content.products) {
    if (!product || !Number.isSafeInteger(product.id) || product.id <= 0 || productIds.has(product.id) ||
      typeof product.name !== "string" || !product.name.trim() || product.name.length > 100 ||
      typeof product.room !== "string" || !product.room.trim() || product.room.length > 100 ||
      !Number.isFinite(product.mult) || product.mult < 0.1 || product.mult > 10 ||
      typeof product.clearance !== "boolean" ||
      !Number.isFinite(product.clearanceDiscountPct || 0) || (product.clearanceDiscountPct || 0) < 0 ||
      (product.clearanceDiscountPct || 0) > 90) {
      throw new HttpError(400, "Invalid catalog product.");
    }
    productIds.add(product.id);
  }
  return {
    banner: content.banner,
    heroTitle: content.heroTitle,
    heroSubtitle: content.heroSubtitle,
    aboutText: content.aboutText,
    address: content.address,
    hours: content.hours,
    phone: content.phone,
    matrix: content.matrix.map((row) => ({ height: row.height, prices: [...row.prices] })),
    products: content.products.map((product) => ({
      id: product.id,
      name: product.name.trim(),
      room: product.room.trim(),
      mult: product.mult,
      clearance: product.clearance,
      clearanceDiscountPct: product.clearanceDiscountPct || 0,
    })),
  };
}

function addAudit(state: SiteState, action: string, detail: unknown = ""): void {
  const safeDetail = String(detail).replace(/[\r\n\u0000-\u001f]/g, " ").trim().slice(0, 120);
  state.audit.unshift(`${new Date().toISOString()} · ${action}${safeDetail ? ` · ${safeDetail}` : ""}`);
  state.audit = state.audit.slice(0, 80);
}

function updateState(expectedRevision: unknown, mutate: (state: SiteState) => void): SiteState {
  database.exec("BEGIN IMMEDIATE");
  try {
    const current = loadStoredState();
    if (!Number.isSafeInteger(expectedRevision) || current.revision !== expectedRevision) {
      throw new HttpError(409, "Content changed in another admin session. Reload the page and try again.");
    }
    mutate(current);
    current.revision += 1;
    database.prepare("UPDATE site_state SET revision = ?, state_json = ?, updated_at = ? WHERE id = 1").run(
      current.revision,
      JSON.stringify(current),
      new Date().toISOString(),
    );
    database.exec("COMMIT");
    return current;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function safeSerialize(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function setSecurityHeaders(response: http.ServerResponse, nonce: string): void {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.setHeader("Content-Security-Policy", `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'`);
  if (isProduction) response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
}

function adminCookie(token: string): string {
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(sessionLifetimeMs / 1000)}${cookieSecure ? "; Secure" : ""}`;
}

function clearAdminCookie(): string {
  return `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${cookieSecure ? "; Secure" : ""}`;
}

async function handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
  const nonce = crypto.randomBytes(18).toString("base64");
  setSecurityHeaders(response, nonce);
  let url;
  try {
    url = new URL(request.url || "/", "http://localhost");
  } catch {
    response.writeHead(400).end("Bad request");
    return;
  }
  const pathname = url.pathname;
  if (isProduction && getRequestProtocol(request) !== "https") {
    response.writeHead(426, { "Cache-Control": "no-store" }).end("HTTPS is required.");
    return;
  }

  if (request.method === "GET" && pathname === "/healthz") {
    database.prepare("SELECT 1").get();
    sendJson(response, 200, { status: "ok" });
    return;
  }

  if (request.method === "GET" && pathname === "/") {
    const session = loadSession(request);
    let state = publicState(loadStoredState());
    if (session) {
      state = { ...loadStoredState(), csrfToken: session.csrfToken };
    }
    const content = fs.readFileSync(path.join(root, "index.html"), "utf8");
    const html = content
      .replaceAll("__CSP_NONCE__", nonce)
      .replace("__BQUALITY_ADMIN_AUTH__", String(Boolean(session)))
      .replace("__BQUALITY_BOOTSTRAP__", safeSerialize(state));
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    response.end(html);
    return;
  }

  if (request.method === "GET" && (pathname === "/admin" || pathname === "/admin/")) {
    if (!adminPasswordKey) {
      response.writeHead(503, { "Cache-Control": "no-store" }).end("Admin sign-in is not configured.");
      return;
    }
    if (loadSession(request)) {
      response.writeHead(302, { Location: "/", "Cache-Control": "no-store" }).end();
      return;
    }
    const content = fs.readFileSync(path.join(root, "login.html"), "utf8")
      .replace("__CSP_NONCE__", nonce);
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    response.end(content);
    return;
  }

  if (request.method === "POST" && pathname === "/api/auth/login") {
    requireSameOrigin(request);
    if (!adminPasswordKey) throw new HttpError(503, "Admin sign-in is not configured.");
    const address = checkLoginRate(request);
    const body = await readBody(request);
    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";
    const usernameMatches = safeEqual(username, adminUsername);
    const passwordMatches = await verifyPassword(password);
    if (!usernameMatches || !passwordMatches) {
      noteFailedLogin(address);
      throw new HttpError(401, "The username or password is incorrect.");
    }

    loginAttempts.delete(address);
    const token = crypto.randomBytes(32).toString("hex");
    const csrfToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const now = Date.now();
    database.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").run(now);
    database.prepare("INSERT INTO admin_sessions (token_hash, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?)").run(
      tokenHash,
      csrfToken,
      now,
      now + sessionLifetimeMs,
    );
    sendJson(response, 200, { ok: true }, { "Set-Cookie": adminCookie(token) });
    return;
  }

  if (pathname.startsWith("/api/admin/") || pathname === "/api/auth/logout") {
    const session = loadSession(request);
    if (!session) throw new HttpError(401, "Admin session expired. Sign in again.");
    if (request.method !== "GET") requireCsrf(request, session);

    if (request.method === "POST" && pathname === "/api/auth/logout") {
      database.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(session.tokenHash);
      sendJson(response, 200, { ok: true }, { "Set-Cookie": clearAdminCookie() });
      return;
    }
    if (request.method === "GET" && pathname === "/api/admin/state") {
      sendJson(response, 200, { ...loadStoredState(), csrfToken: session.csrfToken });
      return;
    }
    if (request.method === "PUT" && pathname === "/api/admin/draft") {
      const body = await readBody(request);
      const draft = validateSnapshot(body.draft);
      const action = adminActions.has(body.action) ? body.action : "עדכון טיוטה";
      const updated = updateState(body.revision, (state) => {
        state.draft = draft;
        addAudit(state, action, body.detail);
      });
      sendJson(response, 200, { ...updated, csrfToken: null });
      return;
    }
    if (request.method === "POST" && pathname === "/api/admin/publish") {
      const body = await readBody(request);
      const updated = updateState(body.revision, (state) => {
        state.published = structuredClone(state.draft);
        state.versionCounter += 1;
        state.versions.push({
          ver: state.versionCounter,
          at: new Date().toISOString(),
          note: "פרסום טיוטה",
          snap: structuredClone(state.published),
        });
        state.versions = state.versions.slice(-50);
        addAudit(state, "פרסום", `גרסה v${state.versionCounter}`);
      });
      sendJson(response, 200, { ...updated, csrfToken: null });
      return;
    }
    if (request.method === "POST" && pathname === "/api/admin/discard") {
      const body = await readBody(request);
      const updated = updateState(body.revision, (state) => {
        state.draft = structuredClone(state.published);
        addAudit(state, "ביטול טיוטה", `חזרה לגרסה v${state.versionCounter}`);
      });
      sendJson(response, 200, { ...updated, csrfToken: null });
      return;
    }
    if (request.method === "POST" && pathname === "/api/admin/restore") {
      const body = await readBody(request);
      const updated = updateState(body.revision, (state) => {
        const version = state.versions.find((item) => item.ver === body.version);
        if (!version) throw new HttpError(404, "Version not found.");
        state.published = structuredClone(version.snap);
        state.draft = structuredClone(version.snap);
        state.versionCounter += 1;
        state.versions.push({
          ver: state.versionCounter,
          at: new Date().toISOString(),
          note: `שחזור v${body.version}`,
          snap: structuredClone(state.published),
        });
        state.versions = state.versions.slice(-50);
        addAudit(state, "שחזור גרסה", `v${body.version} שוחזרה כ־v${state.versionCounter}`);
      });
      sendJson(response, 200, { ...updated, csrfToken: null });
      return;
    }
    throw new HttpError(404, "Admin API route not found.");
  }

  if (request.method === "GET" || request.method === "HEAD") {
    const isAllowedStaticPath = ["/app.js", "/styles.css", "/login.js"].includes(pathname) ||
      /^\/assets\/[a-z0-9-]+\.svg$/i.test(pathname);
    if (!isAllowedStaticPath) {
      response.writeHead(404, { "Cache-Control": "no-store" }).end("Not found");
      return;
    }
    const filePath = pathname.endsWith(".js")
      ? path.join(root, "dist", path.basename(pathname))
      : path.resolve(root, `.${pathname}`);
    if (!filePath.startsWith(`${root}${path.sep}`)) {
      response.writeHead(403, { "Cache-Control": "no-store" }).end("Forbidden");
      return;
    }
    try {
      const content = fs.readFileSync(filePath);
      response.writeHead(200, {
        "Content-Type": contentTypes[path.extname(filePath)] || "application/octet-stream",
        "Cache-Control": pathname.endsWith(".js") ? "no-cache" : "public, max-age=3600",
      });
      response.end(request.method === "HEAD" ? undefined : content);
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") response.writeHead(404).end("Not found");
      else throw error;
    }
    return;
  }

  response.writeHead(405, { Allow: "GET, HEAD, POST, PUT" }).end("Method not allowed");
}

const server = http.createServer((request: http.IncomingMessage, response: http.ServerResponse) => {
  handleRequest(request, response).catch((error) => {
    if (response.headersSent) {
      response.destroy();
      return;
    }
    if (error instanceof HttpError) {
      sendJson(response, error.status, { error: error.message });
      return;
    }
    console.error("Request failed:", error);
    sendJson(response, 500, { error: "An internal server error occurred." });
  });
});

server.listen(port, "0.0.0.0", () => {
  const address = server.address();
  console.log(`B.Quality listening on port ${typeof address === "object" && address ? address.port : address}`);
});

function shutdown() {
  server.close(() => {
    database.close();
    process.exit(0);
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
