// The Chromium of the scripts, with every render backend of the engine. Needs an installed `playwright`
// (npm install --no-save playwright, or a global one found through NODE_PATH); CHROMIUM_PATH picks another executable.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** `--name=value` flags and the other arguments of the command line. */
export function parseArgs(args = process.argv.slice(2)) {
    return {
        flags: Object.fromEntries(args.filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")).map(([k, v]) => [k, v ?? true])),
        values: args.filter((a) => !a.startsWith("--")),
    };
}

/** Software rendering by default, the same everywhere; `--gpu` uses the GPU of the machine. */
export function launch(flags) {
    const webgpu = ["--enable-unsafe-webgpu", "--enable-features=Vulkan"];
    return require("playwright").chromium.launch({
        executablePath: process.env.CHROMIUM_PATH || undefined,
        args: flags.gpu
            ? ["--enable-gpu", "--ignore-gpu-blocklist", ...webgpu]
            : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--use-vulkan=swiftshader", ...webgpu],
    });
}

/** Prints the errors and warnings of a page, without the driver's note about waiting for the GPU, which is on purpose. */
export function printProblems(page) {
    page.on("console", (m) => {
        if ((m.type() === "error" || m.type() === "warning") && !m.text().includes("GPU stall due to ReadPixels")) console.log(`[${m.type()}] ${m.text()}`);
    });
    page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
}
