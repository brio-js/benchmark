import { defineConfig } from "vite";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// A result names the engine it measured by its npm version, read from the installed package. The commit and branch
// compiled into the page are those of this site.
const manifest: unknown = JSON.parse(
    readFileSync(resolve(__dirname, "node_modules/@brio-js/core/package.json"), "utf8"),
);
const version: unknown =
    typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, "version") : undefined;
if (typeof version !== "string") throw new Error("the installed @brio-js/core has no version");

function git(command: string): string {
    try {
        return execSync(`git rev-parse ${command}`, { cwd: __dirname }).toString().trim();
    } catch {
        return "unknown";
    }
}

export default defineConfig({
    define: {
        __ENGINE_VERSION__: JSON.stringify(version),
        __SITE_COMMIT__: JSON.stringify(
            process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? git("--short HEAD"),
        ),
        __SITE_BRANCH__: JSON.stringify(
            process.env.VERCEL_GIT_COMMIT_REF ?? git("--abbrev-ref HEAD"),
        ),
        __BUILT_AT__: JSON.stringify(new Date().toISOString()),
    },
    build: { target: "es2022", assetsInlineLimit: 0 },
    server: { port: 5180 },
});
