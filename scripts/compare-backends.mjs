// Checks that two backends draw the same scenarios: every shader here is written in GLSL and in WGSL, and a difference
// between them would make the benchmark compare two workloads. Saves both frames and their difference.
//   node scripts/compare-backends.mjs <base url> <out dir> [<scenario>@<seconds>,...] [--a=webgl2] [--b=webgpu] [--max=1]
//                                     [--w=1280 --h=720] [--gpu]
// The backends place their antialiasing samples differently, so single pixels at edges always differ. What counts is the
// average of each 8 x 8 block: exits with 1 when more than --max percent of the blocks differ by more than 8 of 255.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch, parseArgs, printProblems } from "./browser.mjs";

const DEFAULT = "village@6,village@30,kingdom@12,graveyard@20,vault@12,vault@28,tidewater@4,tidewater@22,sprites@4";
const { flags, values } = parseArgs();
const [base, out, list = DEFAULT] = values;
const a = flags.a ?? "webgl2";
const b = flags.b ?? "webgpu";
const width = Number(flags.w ?? 1280);
const height = Number(flags.h ?? 720);
const max = Number(flags.max ?? 1);
mkdirSync(out, { recursive: true });
const browser = await launch(flags);
try {
    const page = await browser.newPage({ viewport: { width, height } });
    printProblems(page);
    const capture = async (id, t, backend) => {
        await page.goto(`${base}/?preview=${id}&t=${t}&w=${width}&h=${height}&clean&backend=${backend}`, { waitUntil: "commit" });
        await page.waitForFunction(() => window.__previewReady === true, null, { timeout: 300000 });
        const used = await page.evaluate(() => window.__previewStats.backend);
        if (used !== backend) throw new Error(`${backend} did not start: the engine used ${used}`);
        const image = await page.screenshot({ timeout: 120000 });
        writeFileSync(join(out, `${id}-${t}-${backend}.png`), image);
        return image.toString("base64");
    };
    for (const item of list.split(",")) {
        const [id, t = "0"] = item.split("@");
        const images = [await capture(id, t, a), await capture(id, t, b)];
        const result = await page.evaluate(async (sources) => {
            const [one, two] = await Promise.all(
                sources.map(async (source) => {
                    const image = new Image();
                    image.src = `data:image/png;base64,${source}`;
                    await image.decode();
                    const canvas = new OffscreenCanvas(image.width, image.height);
                    const context = canvas.getContext("2d");
                    context.drawImage(image, 0, 0);
                    return { canvas, context, data: context.getImageData(0, 0, image.width, image.height) };
                }),
            );
            const { width, height } = one.data;
            let blocks = 0;
            let differentBlocks = 0;
            for (let top = 0; top + 8 <= height; top += 8)
                for (let left = 0; left + 8 <= width; left += 8) {
                    const sums = [0, 0, 0];
                    for (let y = top; y < top + 8; y++)
                        for (let x = left; x < left + 8; x++) {
                            const i = (y * width + x) * 4;
                            for (let c = 0; c < 3; c++) sums[c] += one.data.data[i + c] - two.data.data[i + c];
                        }
                    blocks++;
                    if (sums.some((sum) => Math.abs(sum) / 64 > 8)) differentBlocks++;
                }
            let different = 0;
            for (let i = 0; i < one.data.data.length; i += 4) {
                let largest = 0;
                for (let c = 0; c < 3; c++) largest = Math.max(largest, Math.abs(one.data.data[i + c] - two.data.data[i + c]));
                if (largest > 16) different++;
                // The difference, four times brighter
                for (let c = 0; c < 3; c++) one.data.data[i + c] = Math.abs(one.data.data[i + c] - two.data.data[i + c]) * 4;
            }
            one.context.putImageData(one.data, 0, 0);
            const bytes = new Uint8Array(await (await one.canvas.convertToBlob()).arrayBuffer());
            const pixels = one.data.data.length / 4;
            return { blocks: (differentBlocks / blocks) * 100, pixels: (different / pixels) * 100, image: Array.from(bytes) };
        }, images);
        writeFileSync(join(out, `${id}-${t}-difference.png`), Buffer.from(result.image));
        const failed = result.blocks > max;
        if (failed) process.exitCode = 1;
        console.log(`${failed ? "DIFFERENT" : "ok"} ${id}@${t}: ${result.blocks.toFixed(2)}% of the blocks differ (${result.pixels.toFixed(2)}% of the single pixels, mostly edges)`);
    }
} finally {
    await browser.close();
}
