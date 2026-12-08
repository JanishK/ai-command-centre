// Renders every ad (or one: node render.mjs out star-projector) to H.264 MP4.
// Uses the Chromium at CHROME_PATH if set (Remotion downloads its own otherwise).
import path from "node:path";
import { bundle } from "@remotion/bundler";
import { getCompositions, renderMedia, renderStill } from "@remotion/renderer";

const outDir = path.resolve(process.argv[2] || "out");
const only = process.argv[3];
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts") });
const common = {
  serveUrl,
  browserExecutable: process.env.CHROME_PATH || null,
  // WebGL in headless Chrome: software ANGLE works without a GPU.
  chromiumOptions: { gl: process.env.REMOTION_GL || "swangle" },
};
const compositions = (await getCompositions(serveUrl, common)).filter((c) => !only || c.id === only);
for (const composition of compositions) {
  const id = composition.id;
  const outputLocation = path.join(outDir, `${id}.mp4`);
  await renderMedia({ ...common, composition, codec: "h264", crf: 20, outputLocation, concurrency: Number(process.env.CONCURRENCY || 2) });
  await renderStill({ ...common, composition, frame: Math.round(composition.durationInFrames * 0.32), output: path.join(outDir, `${id}-cover.jpg`), imageFormat: "jpeg" });
  console.log("wrote", outputLocation);
}
