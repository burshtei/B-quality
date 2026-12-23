"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = __dirname;
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};
const port = Number(process.env.PORT) || 4173;
const adminPassword = process.env.ADMIN_PASSWORD;
const adminUsername = process.env.ADMIN_USERNAME || "admin";
const authSecret = process.env.ADMIN_AUTH_SECRET || adminPassword;
const adminCookieName = "bquality_admin";

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));
  return leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function sign(value) {
  return crypto.createHmac("sha256", authSecret || "bquality-not-configured").update(value).digest("base64url");
}

function hasAdminCookie(request) {
  if (!authSecret) return false;
  const cookieHeader = request.headers.cookie || "";
  const cookie = cookieHeader.split(";").map((item) => item.trim()).find((item) => item.startsWith(`${adminCookieName}=`));
  if (!cookie) return false;
  const value = cookie.slice(adminCookieName.length + 1);
  const separator = value.lastIndexOf(".");
  if (separator < 1) return false;
  const issuedAt = value.slice(0, separator);
  const signature = value.slice(separator + 1);
  if (!/^\d+$/.test(issuedAt)) return false;
  if (Date.now() - Number(issuedAt) > 12 * 60 * 60 * 1000) return false;
  try {
    return safeEqual(signature, sign(issuedAt));
  } catch {
    return false;
  }
}

function unauthorized(response) {
  response.writeHead(401, { "WWW-Authenticate": 'Basic realm="B.Quality Admin", charset="UTF-8"' });
  response.end("Admin authentication required");
}

http.createServer((request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end("Method not allowed");
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  } catch {
    response.writeHead(400).end("Bad request");
    return;
  }

  if (pathname === "/admin" || pathname === "/admin/") {
    if (!adminPassword) {
      response.writeHead(503).end("Admin password is not configured");
      return;
    }
    const authorization = request.headers.authorization || "";
    const [scheme, encoded] = authorization.split(/\s+/);
    let username = "";
    let password = "";
    if (scheme?.toLowerCase() === "basic" && encoded) {
      try {
        [username, password] = Buffer.from(encoded, "base64").toString("utf8").split(/:(.*)/s);
      } catch {
        unauthorized(response);
        return;
      }
    }
    if (!safeEqual(username, adminUsername) || !safeEqual(password, adminPassword)) {
      unauthorized(response);
      return;
    }
    const issuedAt = String(Date.now());
    const cookieValue = `${issuedAt}.${sign(issuedAt)}`;
    response.writeHead(302, {
      Location: "/?admin=1",
      "Set-Cookie": `${adminCookieName}=${cookieValue}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${12 * 60 * 60}`,
    });
    response.end();
    return;
  }

  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.resolve(root, `.${requestedPath}`);
  const relativePath = path.relative(root, filePath);
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    response.writeHead(403).end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      const notFound = error.code === "ENOENT";
      response.writeHead(notFound ? 404 : 500).end(notFound ? "Not found" : "Internal server error");
      return;
    }

    if (filePath === path.join(root, "index.html")) {
      content = content.toString("utf8").replace(
        "window.BQUALITY_ADMIN_AUTH = false;",
        `window.BQUALITY_ADMIN_AUTH = ${hasAdminCookie(request)};`
      );
    }

    response.writeHead(200, {
      "Content-Type": contentTypes[path.extname(filePath)] || "application/octet-stream",
    });
    response.end(request.method === "HEAD" ? undefined : content);
  });
}).listen(port, "0.0.0.0");
