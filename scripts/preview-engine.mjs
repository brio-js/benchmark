// Vercel previews run the engine of the "next" dist-tag, so an engine change can be seen here before it is released;
// production and every other build keep the version pinned in package.json. Run by the install command of vercel.json,
// after `bun install`, with Bun (it compares versions with Bun.semver).
import { $, semver } from "bun";

if (process.env.VERCEL_ENV === "preview") {
    const { version } = await Bun.file("node_modules/@brio-js/core/package.json").json();
    const response = await fetch("https://registry.npmjs.org/-/package/@brio-js%2fcore/dist-tags");
    if (!response.ok) throw new Error(`npm answered ${response.status} for the dist-tags of @brio-js/core`);
    const { next } = await response.json();
    // Right after a release, "next" is older than the version that was just pinned
    if (next && semver.order(next, version) > 0) {
        await $`bun add --no-save @brio-js/core@${next}`;
        console.log(`preview engine: ${next} (production uses ${version})`);
    } else console.log(`preview engine: ${version} (next is ${next ?? "not published"})`);
}
