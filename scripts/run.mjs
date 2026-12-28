// Runs scenarios from the command line and saves the report, for repeated or unattended comparisons of backends.
//   node scripts/run.mjs <base url> <report.json> [--run=sprites,kingdom] [--backends=webgpu,webgl2] [--mode=unlocked]
//                        [--resolution=720p] [--gpu]
// Without --run, the whole suite. Exits with 1 when a scenario did not run on a backend.
import { writeFileSync } from "node:fs";
import { launch, parseArgs, printProblems } from "./browser.mjs";

const { flags, values } = parseArgs();
const [base, out] = values;
const query = new URLSearchParams({ run: flags.run ?? "all", backends: flags.backends ?? "webgpu,webgl2", mode: flags.mode ?? "unlocked", resolution: flags.resolution ?? "720p" });
const browser = await launch(flags);
try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    printProblems(page);
    await page.goto(`${base}/?${query}`);
    await page.waitForFunction(() => window.__report !== undefined, null, { timeout: 0 });
    const report = await page.evaluate(() => window.__report);
    if (!report) throw new Error("nothing ran: check the names of the scenarios and the backends");
    writeFileSync(out, JSON.stringify(report, null, 2));
    for (const s of report.scenarios) {
        const gpu = s.gpuMs ? `, GPU ${s.gpuMs.median.toFixed(2)} ms` : "";
        console.log(`${s.id} on ${s.backend}: ${s.fps.average.toFixed(1)} fps, median ${s.frameMs.median.toFixed(2)} ms, 1% low ${s.fps.low1.toFixed(1)} fps${gpu}${s.completed ? "" : " (incomplete)"}`);
    }
    for (const s of report.scores) console.log(`score on ${s.backend}: ${s.score?.toFixed(1) ?? "-"} (${s.scenarios.join(", ")})`);
    for (const f of report.failures) console.log(`${f.id} did not run on ${f.backend}: ${f.message}`);
    if (report.failures.length) process.exitCode = 1;
} finally {
    await browser.close();
}
