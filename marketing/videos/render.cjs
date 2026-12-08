// Renders each ad in ads.json to a 1080x1920 30 fps MP4 (H.264, silent: add a
// trending sound inside TikTok/Reels, which is licensed there).
// Usage: node render.cjs <outDir> [slug]
// Needs Playwright (Chromium) and ffmpeg. To use real product photos, add
// "image": "file:///path/to/photo.jpg" to an ad and it replaces the emoji.
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const FPS = 30;
const outDir = path.resolve(process.argv[2] || "out");
const only = process.argv[3];
const ads = JSON.parse(fs.readFileSync(path.join(__dirname, "ads.json"), "utf8")).filter((a) => !only || a.slug === only);
fs.mkdirSync(outDir, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  for (const ad of ads) {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
    await page.addInitScript((data) => { window.AD = data; }, ad);
    await page.goto("file://" + path.join(__dirname, "template.html"));
    await page.waitForFunction(() => window.READY === true);
    await page.evaluate(() => document.fonts.ready);
    const out = path.join(outDir, `${ad.slug}.mp4`);
    const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium", "-crf", "20", "-movflags", "+faststart", out], { stdio: ["pipe", "inherit", "inherit"] });
    const frames = Math.round(ad.duration * FPS);
    for (let i = 0; i < frames; i++) {
      await page.evaluate((t) => window.renderAt(t), i / FPS);
      const buf = await page.screenshot({ type: "jpeg", quality: 92 });
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
    }
    ff.stdin.end();
    await new Promise((r, j) => ff.on("close", (c) => (c === 0 ? r() : j(new Error(`ffmpeg exited ${c}`)))));
    await page.screenshot({ path: path.join(outDir, `${ad.slug}-cover.jpg`), type: "jpeg", quality: 90 }).catch(() => {});
    console.log("wrote", out);
    await page.close();
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
