// Screenshots of scenario frames through the preview mode, for visual checks and for the posters.
//   node scripts/capture.mjs <base url> <out dir> <scenario>@<seconds>[,...] [--backend=webgpu --w=1280 --h=720 --gpu --clean --poster]
// --poster writes <scenario>.jpg (the cards' posters: node scripts/capture.mjs <url> public/posters ... --clean --poster).
// Without --backend, the first backend of the engine's cascade that starts. See scripts/browser.mjs for the browser.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, parseArgs, printProblems } from "./browser.mjs";

const { flags, values } = parseArgs();
const [base, out, list] = values;
const width = Number(flags.w ?? 1280);
const height = Number(flags.h ?? 720);
mkdirSync(out, { recursive: true });
const browser = await launch(flags);
const page = await browser.newPage({ viewport: { width, height } });
printProblems(page);
for (const item of list.split(",")) {
    const [id, t] = item.split("@");
    const url = `${base}/?preview=${id}&t=${t ?? 0}&w=${width}&h=${height}${flags.clean ? "&clean" : ""}${flags.fine ? "&fine" : ""}${flags.backend ? `&backend=${flags.backend}` : ""}`;
    const started = Date.now();
    await page.goto(url, { waitUntil: "commit" });
    await page.waitForFunction(() => window.__previewReady === true, null, { timeout: 300000 });
    const stats = await page.evaluate(() => window.__previewStats);
    const file = join(out, flags.poster ? `${id}.jpg` : `${id}-${t ?? 0}.png`);
    await page.screenshot(flags.poster ? { path: file, type: "jpeg", quality: 84, timeout: 120000 } : { path: file, timeout: 120000 });
    console.log(`${file} ${Date.now() - started} ms draws=${stats.drawCalls3D} tris=${stats.triangles3D} drawn=${stats.objects3DDrawn} backend=${stats.backend}`);
}
await browser.close();
