import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { serveWebApp } from "../src/webapp.js";
import { errorHandler } from "../src/middleware/errorHandler.js";

describe("serving the built web app", () => {
  const dir = mkdtempSync(join(tmpdir(), "cc-web-"));
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "index.html"), '<html><head><script>window.x=1</script></head><body><script type="module" src="/assets/app.js"></script></body></html>');
  writeFileSync(join(dir, "assets", "app.js"), "console.log(1)");
  const app = express();
  app.get("/api/thing", (_req, res) => res.json({ api: true }));
  app.post("/api/echo", express.json({ limit: "1kb" }), (req, res) => res.json(req.body));
  serveWebApp(app, dir);
  app.use(errorHandler);

  it("serves index.html for app routes with a strict CSP that allows only the inline theme script by hash", async () => {
    const res = await request(app).get("/tasks/123");
    expect(res.status).toBe(200);
    expect(res.text).toContain("window.x=1");
    const csp = res.headers["content-security-policy"];
    expect(csp).toContain("script-src 'self' 'sha256-");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("style-src 'self';");
    expect(csp).not.toContain("unsafe-inline");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("caches hashed assets, 404s missing assets, and leaves /api alone", async () => {
    expect((await request(app).get("/assets/app.js")).headers["cache-control"]).toContain("immutable");
    const missing = await request(app).get("/assets/missing.js");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("not_found");
    expect((await request(app).get("/api/thing")).body).toEqual({ api: true });
    expect((await request(app).get("/api/unknown")).status).toBe(404);
  });

  it("returns 413, not 500, for a body over the size limit", async () => {
    const res = await request(app).post("/api/echo").set("content-type", "application/json").send(JSON.stringify({ x: "a".repeat(5000) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("too_large");
  });
});
