<p align="center">
    <a href="https://bm.briojs.gregorium.com"><img src="https://raw.githubusercontent.com/brio-js/.github/main/brand/covers/benchmark.jpg" alt="Real scenes, honest numbers. The six scenes of Brio Bench: Hearthvale, Kingdom, Hollow Vigil, Emberhold, Tidewater and Sprite Storm." width="100%"></a>
</p>

<h1 align="center">Brio Bench</h1>

<p align="center">
    <strong>The BrioJS benchmark: real game scenes, measured frame by frame on your own machine.</strong>
</p>

<p align="center">
    <a href="https://github.com/brio-js/benchmark/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/brio-js/benchmark/ci.yml?branch=main&label=CI&labelColor=241c15" alt="CI"></a>
    <a href="https://bm.briojs.gregorium.com"><img src="https://img.shields.io/badge/live-bm.briojs.gregorium.com-7a4fa3?labelColor=241c15" alt="Live site"></a>
    <a href="https://github.com/brio-js/benchmark/blob/main/LICENSE.txt"><img src="https://img.shields.io/badge/license-MIT-7a4fa3?labelColor=241c15" alt="License: MIT"></a>
</p>

<p align="center">
    <a href="https://bm.briojs.gregorium.com"><strong>Run it</strong></a> ·
    <a href="#how-it-measures"><strong>How it measures</strong></a> ·
    <a href="#scenarios"><strong>Scenarios</strong></a> ·
    <a href="#the-report-json"><strong>The report</strong></a>
</p>

---

A website that measures BrioJS in the browser with real game scenes built from openly licensed assets, and exports
every result as JSON. Deployed at <https://bm.briojs.gregorium.com>.

It complements [`benchmarks/run.mjs`](https://github.com/brio-js/core/tree/main/benchmarks) in the engine repository: that suite runs synthetic scenes headless in CI to catch
regressions; this site runs complete scenes on the player's own machine and GPU, the way a game runs, and reports
frame rate, frame times and pacing the way game benchmarks and frame-time tools do.

## Running it

```bash
bun install && bun run dev
```

Open <http://localhost:5180>. `bun run build` type-checks the site and builds `dist/`. The site measures the version of
`@brio-js/core` pinned in `package.json`; the version is shown in the footer and stored in every report. To measure a
local engine build, run `npm pack` in a checkout of [`brio-js/core`](https://github.com/brio-js/core) and then
`bun add --no-save <path to the .tgz>` here.

Development aids:

- `/?run=<ids or all>[&backends=webgpu,webgl2][&mode=unlocked][&resolution=1080p]` starts a run from the address.
- `/?preview=<id>&t=<seconds>[&backend=webgpu][&w=1280&h=720][&fine][&clean][&play]` renders one frame of a scenario at
  a given time (`fine` pre-rolls at 1/60 s instead of 0.1 s steps; `play` keeps it running).
- `node scripts/run.mjs <url> <report.json> [--run=sprites] [--backends=webgpu,webgl2] [--mode=unlocked] [--gpu]` runs
  scenarios from the command line and saves the report.
- `node scripts/compare-backends.mjs <url> <dir> [<id>@<t>,...]` draws the same frames with two backends and fails when
  the pictures differ beyond antialiasing. Run it after changing a shader.
- `node scripts/capture.mjs <url> <dir> <id>@<t>,... [--backend=webgpu] [--clean] [--poster] [--fine] [--gpu]` takes
  screenshots through the preview mode. The card posters in `public/posters/` come from `--clean --poster`.
- These three scripts use Playwright (set `CHROMIUM_PATH` to use a specific Chromium). Without `--gpu` they render on
  the CPU, where times say nothing about players' devices: WebGPU in particular is several times slower there.
- `node scripts/bake-characters.mjs <KayKit Adventurers folder> public/assets/characters` re-bakes the characters.

## Comparing render backends

The engine draws with WebGPU, WebGL2 or Canvas2D (its cascade, in that order). The site measures them apart:

- **Choose one to measure it alone, or several to compare them.** Each scenario then runs on every chosen backend in a
  row, and the order alternates between scenarios so a warming device does not favour one.
- **No silent fallback.** The runner asks for a backend by name and checks that it got it. A scenario that does not start
  on a backend, or that loses it halfway, is listed as not run; the others go on.
- **What the results show.** One score per backend, over the scenarios that all of them completed, and the difference to
  WebGL2 (or to the first backend, without WebGL2) in the table, the charts and every part. An opened report compares each
  backend with the same one of that report, when it has it.
- **Same work on both GPU backends.** Every scenario shader is written in GLSL and in WGSL (`src/scenarios/shaders.ts`),
  and `scripts/compare-backends.mjs` compares the pictures.
- **Canvas2D runs only `sprites`.** It is the software renderer: one frame of the 3D scenes takes it seconds, and without
  their shaders and shadows. For small 3D scenes on Canvas2D, use `benchmarks/run.mjs --backend canvas2d` of the engine.
- WebGPU needs a version of the engine that has it. Until the pinned one does, the option is shown as not available.

## How it measures

- **Same frames on every machine.** The runner owns the loop. Each frame calls the scenario's `update(time, dt)`
  and `game.step(1 / 60)`: camera paths, animations and effects are functions of the simulated time and every random
  number is seeded, so a slow device renders the same frames as a fast one.
- **Warm-up.** Each scenario renders 2 to 3 s before measuring. Build time (downloads, decoding), the first frame
  (shader compilation, uploads) and the slowest warm-up frame are reported apart.
- **Two pacing modes.** *Display-synced* (`vsync`) renders one frame per `requestAnimationFrame` and records the
  interval between frames: what a player sees, capped at the refresh rate. *Unlocked* renders frames back to back
  in tasks and waits for the GPU after each one (`RenderBackend.finish()`, a 1-pixel readback), so the frame time is
  the CPU plus GPU cost of the frame, above the refresh rate. A 2D canvas has no such wait, so there Canvas2D times
  cover the main thread only: compare it display-synced. Only compare runs of the same mode.
- **Segments.** Every scenario is cut into named parts measured on their own. The lighting, particle and sprite
  scenarios replay the same camera loop while the load grows, so the cost of one feature is the difference between
  two parts.

## Scenarios

| Id          | Title        | Stresses                                                    | Measured  |
| ----------- | ------------ | ----------------------------------------------------------- | --------- |
| `village`   | Hearthvale   | A complete game scene: buildings, ~90 characters, lights, particles, shaders, shadows | 50 s, 5 parts |
| `kingdom`   | Kingdom      | Thousands of objects: 2,791 tiles, ~6,500 objects, culling  | 36 s, 3 parts |
| `graveyard` | Hollow Vigil | Lights and shadows: 8 point and spot lights, moon shadow map off / 2048² / 4096² | 32 s, 4 parts |
| `vault`     | Emberhold    | Particles: GPU flames and dust, CPU sparks and smoke, a 20,000-particle vortex, overdraw | 32 s, 4 parts |
| `tidewater` | Tidewater    | Heavy shaders: Gerstner ocean, procedural terrain, 90,000 wind-blown grass blades, fbm sky | 30 s, 3 parts |
| `sprites`   | Sprite Storm | 2D: the classic bouncing-sprites test, 1,000 to 30,000 sprites | 30 s, 5 parts |

Each scenario definition (`src/scenarios/*.ts`) carries a `spec` with its workload in numbers (objects, lights,
shadow sizes, particle counts, shader work, camera), a `version` bumped whenever the workload changes, its segments
and its asset credits. These are what a port to another engine reproduces.

### Rebuilding a scenario in Godot or Unity

The assets are the same packs those engines use: the KayKit packs ship as Godot add-ons and as FBX/glTF for Unity,
and the Kenney sprites come from a Godot starter kit. To compare:

1. Import the same pack and place the objects as the scenario's `build()` does (positions are plain numbers; the
   hexagon helpers are in `src/scenarios/common.ts`: a tile is 2 × 2.31 units, axial `(q, r)` maps to
   `x = (q + r / 2) · 2 · S`, `z = r · √3 · S`).
2. Use one directional light with the listed shadow map size, the listed point and spot lights, AgX tone mapping
   and the listed fog.
3. Drive the camera with the keyframes of the scenario's `CameraPath` (Catmull-Rom through the keys, times in
   seconds) and advance the simulation by exactly 1/60 s per frame.
4. Measure the same segments, after the same warm-up, and compare average FPS, 1% lows and the frame time
   percentiles of the same pacing mode and resolution.

Characters: BrioJS has no skinning yet (package A-03), so the Adventurers are baked offline into posed meshes
(`scripts/bake-characters.mjs`: 8 walk frames, 4 idle, 4 cheer, 1 sitting) and a person swaps meshes as a flipbook.
A port can use the skinned originals; the draw count is the same (one per character).

## The report (JSON)

A run downloads as one file, `brio-bench-<engine version>-<backends>-<mode>-<date>.json`, schema
`brio-bench/2` (`src/report.ts`). Reports of `brio-bench/1` still open: they name no backend, so they are read as WebGL2
(Canvas2D for the sprites of BrioJS before 0.4, and on devices without WebGL2).

| Field                     | Content                                                                                       |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| `engine`                  | BrioJS version; commit, branch and build time of the site                                    |
| `device`                  | Browser, platform, CPU threads, memory class, GPU vendor and renderer, display size, pixel ratio and refresh rate, the backends that start on it, WebGPU adapter, GPU timer support |
| `settings`                | Pacing mode, backends, rendered resolution, pixel ratio                                                 |
| `scores[]`                | Per backend: geometric mean of the average FPS of the scenarios that every backend completed  |
| `summary[]`               | Per scenario and backend: average, 1% low, 0.1% low, minimum and peak FPS, median and p99 frame time, stutters |
| `scenarios[]`             | Everything the runner measured per scenario and backend (`ScenarioResult` in `src/runner/runner.ts`), below |
| `failures[]`              | Scenarios that did not run on a backend, and why                                              |

Per scenario and `backend`:

| Field              | Meaning                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| `fps`              | `average` (frames / wall time), `median`, `max` (peak), `min`, `low1` and `low01` (1000 / mean of the slowest 1% and 0.1% of frame times) |
| `frameMs`          | Frame time distribution: mean, standard deviation, min, p1, p5, p25, median, p75, p90, p95, p99, p99.9, max |
| `pacing`           | `jitterMs` (mean absolute change between consecutive frames) and its p95, `stutters` (frames over twice the mean of their 16 neighbours and 8 ms slower), `hitches` (frames over 50 ms), `stability` (share within 20% of the median), `within16ms`, `within33ms` |
| `cpu`              | Main-thread time per frame without the wait for the GPU (`stepMs`; reports of `brio-bench/1` include the wait in the unlocked mode) and the engine profiler's `updateMs` and `renderMs`                 |
| `gpuMs`            | GPU time of the 3D pass (`EXT_disjoint_timer_query_webgl2`, or `timestamp-query` on WebGPU), `null` where the browser hides it            |
| `rendering`        | Draw calls (3D GPU draws plus one per 2D object and tile chunk), triangles, objects drawn and culled      |
| `counters`         | Scenario workload per frame, such as live CPU particles, GPU particles, lights, sprites                   |
| `load`             | Build time, first frame, slowest warm-up frame (ms)                                                       |
| `memory`           | JS heap at start, end and peak (Chromium only)                                                            |
| `segments[]`       | The same summaries per part                                                                               |
| `series`           | Raw per-frame arrays: frame time, CPU time, GPU time, draw calls, triangles                               |

The site keeps the last runs in `localStorage` (without the raw series) and opens any report file to view it or to
compare it with another run.

## Assets and licenses

All assets allow free use, public display included. Each folder in `public/assets/` keeps its license file.

| Pack                          | Author                | License | Source                                                        |
| ----------------------------- | --------------------- | ------- | ------------------------------------------------------------- |
| Medieval Hexagon Pack         | Kay Lousberg (KayKit) | CC0 1.0 | <https://kaylousberg.itch.io/kaykit-medieval-hexagon>          |
| Adventurers Character Pack    | Kay Lousberg (KayKit) | CC0 1.0 | <https://kaylousberg.itch.io/kaykit-adventurers>               |
| Halloween Bits                | Kay Lousberg (KayKit) | CC0 1.0 | <https://kaylousberg.itch.io/halloween-bits>                   |
| Dungeon Remastered Pack       | Kay Lousberg (KayKit) | CC0 1.0 | <https://kaylousberg.itch.io/kaykit-dungeon-remastered>        |
| Starter Kit Match-3 sprites   | Kenney                | CC0 1.0 | <https://github.com/KenneyNL/Starter-Kit-Match-3>              |

## Deployment

Vercel builds every push: `main` is production, every other branch gets a preview. Production uses the pinned engine
version; previews use the `next` version of the engine when it is newer (`scripts/preview-engine.mjs`). A new engine
release arrives as a Dependabot pull request that raises the pinned version.

## The BrioJS family

| Repository | What it is |
| --- | --- |
| [![core](https://img.shields.io/badge/core-f19a32?style=flat-square)](https://github.com/brio-js/core) | The engine: 2D, 3D, ECS, WebGL2, audio, input and save states |
| [![xr](https://img.shields.io/badge/xr-b8436b?style=flat-square)](https://github.com/brio-js/xr) | Virtual reality through WebXR |
| [![mcp](https://img.shields.io/badge/mcp-2f5c40?style=flat-square)](https://github.com/brio-js/mcp) | The Model Context Protocol server, which connects AI agents to a game |
| [![playground](https://img.shields.io/badge/playground-2c7a7b?style=flat-square)](https://github.com/brio-js/playground) | The IDE in the browser, the player and the demo games |
| [![website](https://img.shields.io/badge/website-dc5a2a?style=flat-square)](https://github.com/brio-js/website) | The landing page |
| [![benchmark](https://img.shields.io/badge/benchmark-7a4fa3?style=flat-square)](https://github.com/brio-js/benchmark) | **Brio Bench: real game scenes, measured on your GPU** (you are here) |
| [![.github](https://img.shields.io/badge/.github-7c6b5a?style=flat-square)](https://github.com/brio-js/.github) | Shared workflows, templates and brand |

## License

The code is under the [MIT license](./LICENSE.txt). The assets keep their own licenses, listed above.
