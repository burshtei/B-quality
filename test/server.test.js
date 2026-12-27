"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");

const root = path.resolve(__dirname, "..");
const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "bquality-test-"));
const adminPassword = "test-only-password-9274";
let serverProcess;
let baseUrl;

async function startServer() {
  serverProcess = spawn(process.execPath, ["dist/server.js"], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: "production",
      TRUST_PROXY: "true",
      DATA_DIR: dataDirectory,
      ADMIN_USERNAME: "editor",
      ADMIN_PASSWORD: adminPassword,
      PORT: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const started = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Server startup timed out: ${output}`)), 10000);
    serverProcess.stdout.on("data", (chunk) => {
      output += chunk.toString();
      const match = output.match(/B\.Quality listening on port (\d+)/);
      if (match) {
        clearTimeout(timeout);
        baseUrl = `http://127.0.0.1:${match[1]}`;
        resolve();
      }
    });
    serverProcess.stderr.on("data", (chunk) => { output += chunk.toString(); });
    serverProcess.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    serverProcess.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`Server exited (${code}): ${output}`));
    });
  });
  await started;
}

async function stopServer() {
  if (!serverProcess || serverProcess.exitCode !== null) return;
  const exited = once(serverProcess, "exit");
  serverProcess.kill("SIGTERM");
  await exited;
  serverProcess = undefined;
}

function secureHeaders(extra = {}) {
  return {
    Origin: `https://127.0.0.1:${new URL(baseUrl).port}`,
    "X-Forwarded-Proto": "https",
    ...extra,
  };
}

function bootstrapFrom(html) {
  const match = html.match(/window\.BQUALITY_BOOTSTRAP = (.*);/);
  assert(match, "page should include server-provided content");
  return JSON.parse(match[1]);
}

before(async () => startServer());
after(async () => {
  await stopServer();
  fs.rmSync(dataDirectory, { recursive: true, force: true });
});

test("admin login, server-side publishing, persistence, and session controls", async () => {
  const insecureAdminPage = await fetch(`${baseUrl}/admin`);
  assert.equal(insecureAdminPage.status, 426);
  const loginPage = await fetch(`${baseUrl}/admin`, { headers: secureHeaders() });
  assert.equal(loginPage.status, 200);
  assert.match(await loginPage.text(), /כניסת מנהל/);

  const publicBeforeLogin = await fetch(`${baseUrl}/`, { headers: secureHeaders() });
  const publicHtml = await publicBeforeLogin.text();
  assert.match(publicHtml, /window\.BQUALITY_ADMIN_AUTH = false/);
  assert.match(publicHtml, /type="module"/);
  assert.equal(bootstrapFrom(publicHtml).published.heroTitle, "אור, בדיוק|במידה שלכם.");
  assert.match(publicBeforeLogin.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(publicBeforeLogin.headers.get("strict-transport-security"), /max-age=/);
  const compiledApp = await fetch(`${baseUrl}/app.js`, { headers: secureHeaders() });
  assert.equal(compiledApp.status, 200);
  assert.match(compiledApp.headers.get("cache-control"), /no-cache/);
  assert.doesNotMatch(await compiledApp.text(), /\bexports\./);

  const wrongLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: secureHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ username: "editor", password: "wrong-password" }),
  });
  assert.equal(wrongLogin.status, 401);

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: secureHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ username: "editor", password: adminPassword }),
  });
  assert.equal(login.status, 200);
  const cookieHeader = login.headers.get("set-cookie");
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /SameSite=Strict/);
  assert.match(cookieHeader, /Secure/);
  const cookie = cookieHeader.split(";")[0];

  const unauthorized = await fetch(`${baseUrl}/api/admin/state`, { headers: secureHeaders() });
  assert.equal(unauthorized.status, 401);
  const adminPage = await fetch(`${baseUrl}/`, { headers: secureHeaders({ Cookie: cookie }) });
  const state = bootstrapFrom(await adminPage.text());
  assert.equal(state.csrfToken.length, 64);
  assert.equal(state.revision, 1);

  const csrfRejected = await fetch(`${baseUrl}/api/admin/draft`, {
    method: "PUT",
    headers: secureHeaders({ Cookie: cookie, "Content-Type": "application/json" }),
    body: JSON.stringify({ revision: 1, draft: state.draft }),
  });
  assert.equal(csrfRejected.status, 403);

  const draft = structuredClone(state.draft);
  draft.heroTitle = "אור מעוצב|בדיוק בשבילכם.";
  const savedDraft = await fetch(`${baseUrl}/api/admin/draft`, {
    method: "PUT",
    headers: secureHeaders({
      Cookie: cookie,
      "Content-Type": "application/json",
      "X-CSRF-Token": state.csrfToken,
    }),
    body: JSON.stringify({ revision: state.revision, draft, action: "שמירת תוכן", detail: "test" }),
  });
  assert.equal(savedDraft.status, 200);
  const updated = await savedDraft.json();
  assert.equal(updated.revision, 2);
  assert.equal(updated.published.heroTitle, state.published.heroTitle);

  const invalidDraft = structuredClone(draft);
  invalidDraft.matrix[0].prices[0] = -1;
  const rejectedDraft = await fetch(`${baseUrl}/api/admin/draft`, {
    method: "PUT",
    headers: secureHeaders({
      Cookie: cookie,
      "Content-Type": "application/json",
      "X-CSRF-Token": state.csrfToken,
    }),
    body: JSON.stringify({ revision: updated.revision, draft: invalidDraft }),
  });
  assert.equal(rejectedDraft.status, 400);

  const staleDraft = await fetch(`${baseUrl}/api/admin/draft`, {
    method: "PUT",
    headers: secureHeaders({
      Cookie: cookie,
      "Content-Type": "application/json",
      "X-CSRF-Token": state.csrfToken,
    }),
    body: JSON.stringify({ revision: state.revision, draft }),
  });
  assert.equal(staleDraft.status, 409);

  const published = await fetch(`${baseUrl}/api/admin/publish`, {
    method: "POST",
    headers: secureHeaders({
      Cookie: cookie,
      "Content-Type": "application/json",
      "X-CSRF-Token": state.csrfToken,
    }),
    body: JSON.stringify({ revision: updated.revision }),
  });
  assert.equal(published.status, 200);
  assert.equal((await published.json()).versionCounter, 2);
  const livePage = await fetch(`${baseUrl}/`, { headers: secureHeaders() });
  assert.equal(bootstrapFrom(await livePage.text()).published.heroTitle, draft.heroTitle);

  await stopServer();
  await startServer();
  const afterRestart = await fetch(`${baseUrl}/`, { headers: secureHeaders() });
  assert.equal(bootstrapFrom(await afterRestart.text()).published.heroTitle, draft.heroTitle);

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: "POST",
    headers: secureHeaders({
      Cookie: cookie,
      "Content-Type": "application/json",
      "X-CSRF-Token": state.csrfToken,
    }),
    body: "{}",
  });
  assert.equal(logout.status, 200);
  const sessionEnded = await fetch(`${baseUrl}/api/admin/state`, { headers: secureHeaders({ Cookie: cookie }) });
  assert.equal(sessionEnded.status, 401);
});

test("production Heroku startup falls back to writable ephemeral storage", async () => {
  const herokuEnv = { ...process.env };
  delete herokuEnv.DATA_DIR;
  delete herokuEnv.TRUST_PROXY;
  const herokuServer = spawn(process.execPath, ["dist/server.js"], {
    cwd: root,
    env: {
      ...herokuEnv,
      NODE_ENV: "production",
      DYNO: "web.1",
      ADMIN_USERNAME: "editor",
      ADMIN_PASSWORD: adminPassword,
      PORT: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let output = "";
  let errorOutput = "";
  const started = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Server startup timed out: ${output}`)), 10000);
    herokuServer.stdout.on("data", (chunk) => {
      output += chunk.toString();
      if (/B\.Quality listening on port \d+/.test(output)) {
        clearTimeout(timeout);
        resolve();
      }
    });
    herokuServer.stderr.on("data", (chunk) => {
      errorOutput += chunk.toString();
      output += chunk.toString();
    });
    herokuServer.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    herokuServer.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`Server exited (${code}): ${output}`));
    });
  });

  await started;
  assert.match(errorOutput, /ephemeral Heroku storage/);
  const port = Number(output.match(/B\.Quality listening on port (\d+)/)[1]);
  const healthCheck = await fetch(`http://127.0.0.1:${port}/healthz`, {
    headers: { "X-Forwarded-Proto": "https" },
  });
  assert.equal(healthCheck.status, 200);
  if (herokuServer.exitCode === null) {
    const exited = once(herokuServer, "exit");
    herokuServer.kill("SIGTERM");
    await exited;
  }
  fs.rmSync("/tmp/bquality-data", { recursive: true, force: true });
});
