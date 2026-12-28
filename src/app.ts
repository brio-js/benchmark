// Brio Bench: the site. Home (scenarios, settings, history), the run view (full-screen scene with a live HUD) and
// the results (score, per-scenario metrics, charts, segments, device, JSON export and comparison).
import { BACKENDS, BACKEND_COLORS, BACKEND_NAMES, GPU_BACKENDS, baselineBackend, detectBackends, isBackendId, type BackendId, type BackendSupport } from "./runner/backends";
import { collectDevice, type DeviceInfo } from "./runner/device";
import { runScenario, type LoopMode, type RunProgress, type ScenarioResult } from "./runner/runner";
import { SCENARIOS } from "./scenarios";
import type { ScenarioDefinition } from "./scenarios/types";
import {
    copyReport,
    createReport,
    downloadReport,
    loadHistory,
    parseReport,
    removeFromHistory,
    saveToHistory,
    scoreOf,
    type BenchmarkReport,
    type RunFailure,
    type RunSettings,
} from "./report";
import { frameTimeChart, histogram, sparkline } from "./ui/charts";
import { fmt, h } from "./ui/dom";

type Resolution = "720p" | "1080p" | "native";
/** What a run measures: every scenario on every backend, with one pacing mode and resolution. */
interface RunRequest {
    mode: LoopMode;
    resolution: Resolution;
    backends: BackendId[];
}
interface Preferences {
    mode: LoopMode;
    resolution: Resolution;
    selected: string[];
    /** Backends to measure; `null` for the one the engine picks on this device. */
    backends: BackendId[] | null;
}

const PREFS_KEY = "brio-bench/preferences";
const REPO = "https://github.com/brio-js/benchmark";
const app = document.getElementById("app")!;
let device: DeviceInfo | null = null;
let comparison: BenchmarkReport | null = null;

function loadPreferences(): Preferences {
    const fallback: Preferences = { mode: "vsync", resolution: "720p", selected: SCENARIOS.map((s) => s.id), backends: null };
    try {
        const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<Preferences> | null;
        if (!saved) return fallback;
        return {
            mode: saved.mode === "unlocked" ? "unlocked" : "vsync",
            resolution: saved.resolution === "1080p" || saved.resolution === "native" ? saved.resolution : "720p",
            selected: Array.isArray(saved.selected) ? saved.selected.filter((id) => SCENARIOS.some((s) => s.id === id)) : fallback.selected,
            backends: Array.isArray(saved.backends) && saved.backends.some(isBackendId) ? BACKENDS.filter((b) => saved.backends?.includes(b)) : null,
        };
    } catch {
        return fallback;
    }
}
const prefs = loadPreferences();
const savePreferences = (): void => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

function resolutionSize(resolution: Resolution): { width: number; height: number; label: string } {
    if (resolution === "1080p") return { width: 1920, height: 1080, label: "1920 × 1080" };
    if (resolution === "native") {
        const dpr = window.devicePixelRatio || 1;
        const width = Math.round(window.innerWidth * dpr);
        const height = Math.round(window.innerHeight * dpr);
        return { width, height, label: `${width} × ${height} (native)` };
    }
    return { width: 1280, height: 720, label: "1280 × 720" };
}

const resolutionOf = (settings: RunSettings): Resolution => (settings.width === 1280 && settings.height === 720 ? "720p" : settings.width === 1920 && settings.height === 1080 ? "1080p" : "native");

/** The chosen backends that can run a scenario. */
const backendsFor = (def: ScenarioDefinition, chosen: readonly BackendId[]): BackendId[] => chosen.filter((b) => (def.backends ?? GPU_BACKENDS).includes(b));
const totalSeconds = (defs: ScenarioDefinition[], chosen: readonly BackendId[]): number => defs.reduce((sum, d) => sum + (d.duration + d.warmup + 4) * backendsFor(d, chosen).length, 0);
const modeName = (mode: LoopMode): string => (mode === "vsync" ? "Display-synced" : "Unlocked");
const backendNames = (backends: readonly BackendId[]): string => backends.map((b) => BACKEND_NAMES[b]).join(" vs ");
const chip = (backend: BackendId): HTMLElement => h("span.chip", { style: { "--chip": BACKEND_COLORS[backend] } }, BACKEND_NAMES[backend]);

/** The chosen backends that start on this device, or the first of the cascade when none was chosen. */
function chosenBackends(support: BackendSupport[]): BackendId[] {
    const available = support.filter((s) => s.available).map((s) => s.id);
    const chosen = available.filter((id) => prefs.backends?.includes(id));
    return chosen.length ? chosen : available.slice(0, 1);
}
const minutes = (seconds: number): string => (seconds < 90 ? `${Math.round(seconds)} s` : `≈${Math.round(seconds / 60)} min`);

// ------------------------------------------------------------------------------------------------ shared chrome
function brand(): HTMLElement {
    return h("a.brand", { href: "/", onclick: (e: Event) => (e.preventDefault(), renderHome()) }, h("img", { src: "/favicon.svg", alt: "" }), h("span", "Brio", h("b", "Bench")));
}

function topbar(...right: (Node | string)[]): HTMLElement {
    return h("header.topbar", h("div.wrap", brand(), h("nav", ...right)));
}

function footer(): HTMLElement {
    return h(
        "footer.footer",
        h(
            "div.wrap",
            h("span", `BrioJS ${__ENGINE_VERSION__} · site ${__SITE_COMMIT__} · built ${__BUILT_AT__.slice(0, 10)}`),
            h("a", { href: REPO, target: "_blank", rel: "noopener" }, "Source on GitHub"),
        ),
    );
}

function segmented<T extends string>(name: string, options: [T, string, string][], value: T, onChange: (v: T) => void): HTMLElement {
    const group = h("div.segmented", { role: "radiogroup", "aria-label": name });
    for (const [v, label, hint] of options) {
        const button = h("button", { type: "button", role: "radio", "aria-checked": String(v === value), title: hint, class: v === value ? "on" : "" }, label);
        button.addEventListener("click", () => {
            for (const b of group.querySelectorAll("button")) {
                b.classList.remove("on");
                b.setAttribute("aria-checked", "false");
            }
            button.classList.add("on");
            button.setAttribute("aria-checked", "true");
            onChange(v);
        });
        group.append(button);
    }
    return group;
}

/** Toggles of the render backends: one measures it alone, several compare them. */
function backendPicker(onChange: (backends: BackendId[]) => void): HTMLElement {
    const group = h("div.segmented", { role: "group", "aria-label": "Render backends" }, h("button", { type: "button", disabled: true }, "Checking…"));
    void detectBackends().then((support) => {
        let chosen = chosenBackends(support);
        const buttons = support.map((s) => {
            const on = chosen.includes(s.id);
            const hint = s.available ? `Measure with ${BACKEND_NAMES[s.id]}${s.id === "canvas2d" ? ": the software renderer, only for the 2D scene" : ""}` : s.reason;
            const button = h("button", { type: "button", disabled: !s.available, title: hint, "aria-pressed": String(on), class: on ? "on" : "" }, BACKEND_NAMES[s.id]);
            button.addEventListener("click", () => {
                const next = chosen.includes(s.id) ? chosen.filter((id) => id !== s.id) : BACKENDS.filter((id) => id === s.id || chosen.includes(id));
                if (!next.length) return;
                chosen = next;
                button.classList.toggle("on", chosen.includes(s.id));
                button.setAttribute("aria-pressed", String(chosen.includes(s.id)));
                prefs.backends = chosen;
                savePreferences();
                onChange(chosen);
            });
            return button;
        });
        group.replaceChildren(...buttons);
        onChange(chosen);
    });
    return group;
}

function toast(message: string): void {
    const el = h("div.toast", message);
    document.body.append(el);
    setTimeout(() => el.classList.add("show"), 10);
    setTimeout(() => {
        el.classList.remove("show");
        setTimeout(() => el.remove(), 400);
    }, 2600);
}

function pickJson(onReport: (report: BenchmarkReport) => void): void {
    const input = h("input", { type: "file", accept: "application/json,.json" });
    input.addEventListener("change", async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
            onReport(parseReport(await file.text()));
        } catch (error) {
            toast((error as Error).message);
        }
    });
    input.click();
}

// ------------------------------------------------------------------------------------------------ home
function renderHome(): void {
    document.body.className = "home";
    window.scrollTo(0, 0);
    const selected = (): ScenarioDefinition[] => SCENARIOS.filter((s) => prefs.selected.includes(s.id));
    const runButton = h("button.primary.big", { type: "button" });
    let backends: BackendId[] = [];
    const request = (): RunRequest => ({ mode: prefs.mode, resolution: prefs.resolution, backends });
    const updateRunButton = (): void => {
        const defs = selected();
        const seconds = totalSeconds(defs, backends);
        runButton.disabled = seconds === 0;
        runButton.replaceChildren(
            defs.length === SCENARIOS.length ? "Run the full suite" : defs.length ? `Run ${defs.length} scenario${defs.length > 1 ? "s" : ""}` : "Select a scenario",
            h("small", seconds ? `${backendNames(backends)} · ${minutes(seconds)}` : defs.length && backends.length ? `${backendNames(backends)} runs only 2D scenes` : ""),
        );
    };
    runButton.addEventListener("click", () => void runSuite(selected(), request()));
    updateRunButton();

    const hero = h(
        "section.hero",
        h(
            "div.wrap.hero-grid",
            h(
                "div.hero-copy",
                h("p.eyebrow", "BrioJS engine benchmark"),
                h("h1", "Real game scenes,", h("br"), "measured frame by frame."),
                h(
                    "p.lead",
                    "Six scenes built from real, openly licensed game assets: a living village, a 2,800-tile kingdom, a night of lights and shadows, a hall of particles, an island of heavy shaders and a 2D sprite storm. Every run renders the exact same frames, so results compare across machines, browsers and engine versions, and export as JSON.",
                ),
                h(
                    "div.controls",
                    h(
                        "label.control",
                        h("span", "Frame pacing"),
                        segmented<LoopMode>(
                            "Frame pacing",
                            [
                                ["vsync", "Display-synced", "One frame per display refresh, as a game runs: shows pacing and stutter. Capped at the refresh rate."],
                                ["unlocked", "Unlocked", "Frames back to back, waiting for the GPU after each: measures the full cost of a frame, uncapped."],
                            ],
                            prefs.mode,
                            (v) => ((prefs.mode = v), savePreferences()),
                        ),
                    ),
                    h(
                        "label.control",
                        h("span", "Resolution"),
                        segmented<Resolution>(
                            "Resolution",
                            [
                                ["720p", "1280 × 720", "The reference resolution"],
                                ["1080p", "1920 × 1080", "Full HD"],
                                ["native", "Native", "The window size at the device pixel ratio"],
                            ],
                            prefs.resolution,
                            (v) => ((prefs.resolution = v), savePreferences()),
                        ),
                    ),
                    h(
                        "div.control",
                        h("span", "Render backends"),
                        backendPicker((chosen) => {
                            backends = chosen;
                            updateRunButton();
                        }),
                    ),
                ),
                h("div.cta", runButton, h("a.ghost", { href: "#scenarios" }, "Choose scenarios")),
                h("p.note", "Choose one backend to measure it alone, or several to compare them on the same scenes. Keep this tab visible and plugged in while it runs. Press Esc to stop."),
            ),
            h("div.hero-art", h("img", { src: SCENARIOS[0].poster, alt: "The Hearthvale village scene at golden hour" }), h("span.hero-caption", "Hearthvale · the complete game scene")),
        ),
    );

    const cards = SCENARIOS.map((def) => {
        const toggle = h("input", { type: "checkbox", checked: prefs.selected.includes(def.id), "aria-label": `Include ${def.title}` });
        const card = h(
            "article.card",
            { style: { "--accent": def.accent } },
            h("div.poster", h("img", { src: def.poster, alt: "", loading: "lazy" }), h("span.duration", `${def.duration} s · ${def.segments.length} parts`)),
            h(
                "div.card-body",
                h("p.kicker", def.subtitle),
                h("h3", def.title),
                h("p", def.description),
                h("ul.tags", def.tags.map((t) => h("li", t))),
                h(
                    "div.card-actions",
                    h("label.include", toggle, h("span", "In the suite")),
                    h("button.secondary", { type: "button", onclick: () => (backendsFor(def, backends).length ? void runSuite([def], request()) : toast(`${def.title} does not run on ${backendNames(backends)}.`)) }, "Run only this"),
                ),
            ),
        );
        toggle.addEventListener("change", () => {
            prefs.selected = toggle.checked ? [...new Set([...prefs.selected, def.id])] : prefs.selected.filter((id) => id !== def.id);
            card.classList.toggle("off", !toggle.checked);
            savePreferences();
            updateRunButton();
        });
        card.classList.toggle("off", !toggle.checked);
        return card;
    });

    const history = loadHistory();
    const historyList = history.length
        ? h(
              "div.history",
              history.map((report) =>
                  h(
                      "div.history-row",
                      h("span.history-score", fmt.fps(bestScore(report)?.score), h("small", "score")),
                      h(
                          "span.history-meta",
                          h("b", new Date(report.createdAt).toLocaleString()),
                          h("span", `${backendNames(report.settings.backends)} · ${modeName(report.settings.mode)} · ${report.settings.resolution} · ${new Set(report.summary.map((s) => s.id)).size} scenario(s) · BrioJS ${report.engine.version}`),
                          h("span.muted", report.label),
                      ),
                      h("button.secondary", { type: "button", onclick: () => renderResults(report) }, "Open"),
                      h("button.icon", { type: "button", title: "Delete", "aria-label": "Delete", onclick: () => (removeFromHistory(report.id), renderHome()) }, "×"),
                  ),
              ),
          )
        : h("p.muted", "Your runs appear here, kept in this browser. Download a run as JSON to keep it or share it.");

    const drop = h("div.drop", h("b", "Open a report"), h("span", "Drop a Brio Bench JSON file here, or "), h("button.link", { type: "button", onclick: () => pickJson(renderResults) }, "choose a file"));
    drop.addEventListener("dragover", (e) => (e.preventDefault(), drop.classList.add("over")));
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", async (e) => {
        e.preventDefault();
        drop.classList.remove("over");
        const file = e.dataTransfer?.files?.[0];
        if (!file) return;
        try {
            renderResults(parseReport(await file.text()));
        } catch (error) {
            toast((error as Error).message);
        }
    });

    const credits = new Map<string, { what: string; author: string; url: string; license: string; used: string[] }>();
    for (const def of SCENARIOS)
        for (const c of def.credits) {
            const entry = credits.get(c.what) ?? { ...c, used: [] };
            entry.used.push(def.title);
            credits.set(c.what, entry);
        }

    app.replaceChildren(
        topbar(h("a", { href: "#scenarios" }, "Scenarios"), h("a", { href: "#results" }, "Results"), h("a", { href: "#method" }, "Method"), h("a", { href: "#credits" }, "Credits")),
        hero,
        h("section#scenarios.section", h("div.wrap", h("div.section-head", h("h2", "Scenarios"), h("p", "Each scene stresses something a real game does. Untick a scene to leave it out of the suite.")), h("div.grid", cards))),
        h("section#results.section", h("div.wrap", h("div.section-head", h("h2", "Results"), h("p", "Open a past run or a report someone sent you, and compare two runs side by side.")), h("div.results-home", historyList, drop))),
        methodology(),
        h(
            "section#credits.section",
            h(
                "div.wrap",
                h("div.section-head", h("h2", "Credits and licenses"), h("p", "Every asset is free to use, publicly shown included. The scenes are built for BrioJS; the assets come from these packs.")),
                h(
                    "ul.credits",
                    [...credits.values()].map((c) =>
                        h("li", h("a", { href: c.url, target: "_blank", rel: "noopener" }, c.what), h("span", ` by ${c.author}`), h("span.license", c.license), h("span.muted", `Used in ${c.used.join(", ")}`)),
                    ),
                ),
            ),
        ),
        footer(),
    );
}

function methodology(): HTMLElement {
    const items: [string, string][] = [
        ["Same frames everywhere", "The benchmark owns the loop: each frame advances the scene by exactly 1/60 s, camera paths and effects are functions of time and every random number is seeded. A slow machine renders the same frames as a fast one, just slower."],
        ["Warm-up excluded", "Each scene renders 2 to 3 seconds before measuring, so shader compilation and buffer uploads are reported separately (first frame, slowest warm-up frame, build time) instead of polluting the averages."],
        ["Two pacing modes", "Display-synced measures the interval between displayed frames, as players feel it: pacing, stutters and hitches. Unlocked renders back to back and waits for the GPU after each frame: the real cost of a frame, above the refresh rate. Compare runs of the same mode."],
        ["Render backends", "WebGPU, WebGL2 and Canvas2D draw the same frames of the same scenes. Pick one to measure it alone or several to compare them: each scene then runs on every backend in a row, in alternating order so heat does not favour one. Canvas2D is the software renderer and runs only the 2D scene. A run never falls back silently: a scene that cannot start on a backend is listed as not run."],
        ["What is reported", "Average FPS (frames / wall time), median, peak, minimum, 1% and 0.1% lows (the slowest 1% and 0.1% of frames), the frame time distribution (p1 to p99.9, standard deviation), pacing (frame-to-frame jitter, stutters against the local average, hitches over 50 ms, share of frames near the median), CPU time split into update and render, GPU time where the browser exposes a timer, draw calls, triangles, objects drawn and culled, heap memory and load times."],
        ["Segments", "Every scene is split into named parts measured on their own. The lighting, particle and sprite scenes replay the same camera loop while the load grows, so the cost of each feature is the difference between two parts."],
        ["JSON for everything", "A run downloads as one JSON file (schema brio-bench/2) with the device, settings, engine commit, every summary above and the raw per-frame series. Load it here to view or compare, or process it with any tool."],
        ["Private by design", "Nothing is uploaded. Results stay in this browser until you download them; the device details are what the browser itself reports (GPU name, threads, display), and only end up where you send the file."],
        ["Other engines", "The scenes use public KayKit and Kenney packs that also ship for Godot and Unity. Each scene lists its workload (objects, lights, particles, shaders, camera path) so it can be rebuilt elsewhere; the README in the repository describes them in full."],
    ];
    return h(
        "section#method.section",
        h("div.wrap", h("div.section-head", h("h2", "How it measures"), h("p", "Built after the methods of game benchmarks and frame-time tools: fixed workloads, warm-up, percentiles over averages.")), h("div.method", items.map(([t, d]) => h("div", h("h4", t), h("p", d))))),
    );
}

// ------------------------------------------------------------------------------------------------ running
/** Runs every scenario on every backend and shows the report, which is also returned (`null` when nothing ran). */
async function runSuite(defs: ScenarioDefinition[], request: RunRequest): Promise<BenchmarkReport | null> {
    const size = resolutionSize(request.resolution);
    // The backends of a scenario run one after the other, in turn first, so a warming device does not favour one
    const jobs = defs.flatMap((def, i) => {
        const backends = backendsFor(def, request.backends);
        return (i % 2 ? backends.reverse() : backends).map((backend) => ({ def, backend }));
    });
    if (!jobs.length) return null;
    const settings: RunSettings = { mode: request.mode, backends: request.backends, width: size.width, height: size.height, pixelRatio: 1, resolution: size.label };
    document.body.className = "running";
    const controller = new AbortController();
    const stage = h("div.stage");
    const title = h("h2");
    const segment = h("p.segment");
    const bar = h("div.bar-fill");
    const fps = h("b.fps-value", "–");
    const frame = h("span");
    const extra = h("span");
    const spark = h("canvas.spark");
    const counter = h("span.counter");
    const loader = h("div.loader", h("div.loader-card", h("div.spinner"), h("p", "Preparing")));
    const hud = h(
        "div.hud",
        h("div.hud-left", counter, title, segment, h("div.bar", bar)),
        h("div.hud-right", h("div.fps", fps, h("small", "fps")), spark, h("div.hud-stats", frame, extra)),
    );
    const stop = h("button.stop", { type: "button", onclick: () => controller.abort() }, "Stop (Esc)");
    const view = h("div.run", stage, hud, loader, stop);
    app.replaceChildren(view);
    const onKey = (e: KeyboardEvent): void => {
        if (e.key === "Escape") controller.abort();
    };
    const onHide = (): void => {
        if (document.hidden) controller.abort();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onHide);
    const fit = (): void => {
        const scale = Math.min(window.innerWidth / size.width, window.innerHeight / size.height);
        stage.style.width = `${Math.floor(size.width * scale)}px`;
        stage.style.height = `${Math.floor(size.height * scale)}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    try {
        await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
    } catch {
        // Fullscreen is optional
    }

    if (!device) {
        loader.querySelector("p")!.textContent = "Measuring the display";
        device = await collectDevice();
    }
    const results: ScenarioResult[] = [];
    const failures: RunFailure[] = [];
    for (let i = 0; i < jobs.length && !controller.signal.aborted; i++) {
        const { def, backend } = jobs[i];
        view.style.setProperty("--accent", def.accent);
        counter.replaceChildren(`Run ${i + 1} of ${jobs.length}`, chip(backend));
        title.textContent = def.title;
        segment.textContent = "Loading";
        loader.style.backgroundImage = `url(${def.poster})`;
        loader.querySelector("p")!.textContent = `Loading ${def.title} on ${BACKEND_NAMES[backend]}`;
        loader.classList.remove("hidden");
        let shown = false;
        try {
            const result = await runScenario(def, {
                mode: settings.mode,
                settings: { width: size.width, height: size.height, pixelRatio: 1, container: stage, backend },
                signal: controller.signal,
                onProgress: (p: RunProgress) => {
                    if (!shown && p.phase !== "loading") {
                        shown = true;
                        loader.classList.add("hidden");
                    }
                    segment.textContent = p.segment;
                    bar.style.width = `${(p.progress * 100).toFixed(1)}%`;
                    fps.textContent = p.phase === "measuring" ? fmt.fps(p.fps) : "–";
                    frame.textContent = `${fmt.ms(p.frameMs)} ms frame`;
                    extra.textContent = p.drawCalls ? `${fmt.int(p.drawCalls)} draws${p.triangles ? ` · ${fmt.compact(p.triangles)} tris` : ""}` : `${fmt.ms(p.cpuMs)} ms CPU`;
                    sparkline(spark, p.recent, def.accent);
                },
            });
            results.push(result);
        } catch (error) {
            console.error(error);
            // The other scenarios and backends still run
            failures.push({ id: def.id, title: def.title, backend, message: error instanceof Error ? error.message : String(error) });
            stage.replaceChildren();
        }
    }
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", fit);
    document.removeEventListener("visibilitychange", onHide);
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
    if (failures.length) toast(`${failures[0].title} did not run on ${BACKEND_NAMES[failures[0].backend]}: ${failures[0].message}`);
    if (!results.length) {
        renderHome();
        if (controller.signal.aborted) toast(document.hidden ? "Stopped: the tab was hidden." : "Stopped.");
        return null;
    }
    // In suite and cascade order, whatever the order they ran in
    const place = (r: ScenarioResult): number => defs.findIndex((d) => d.id === r.id) * BACKENDS.length + BACKENDS.indexOf(r.backend);
    results.sort((a, b) => place(a) - place(b));
    const report = createReport(device, settings, results, failures);
    saveToHistory(report);
    renderResults(report);
    if (controller.signal.aborted) toast("Stopped early: the last scene is marked incomplete.");
    return report;
}

// ------------------------------------------------------------------------------------------------ results
function metric(label: string, value: string, unit = "", hint?: string, tone = ""): HTMLElement {
    return h("div.metric", { title: hint, class: `metric ${tone}` }, h("span.metric-label", label), h("b", value, unit ? h("small", unit) : null));
}

/** The highest score of a report. */
const bestScore = (report: BenchmarkReport): BenchmarkReport["scores"][number] | undefined => [...report.scores].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];

function renderResults(report: BenchmarkReport): void {
    document.body.className = "results";
    window.scrollTo(0, 0);
    const defs = new Map(SCENARIOS.map((s) => [s.id, s]));
    const base = comparison && comparison.id !== report.id ? comparison : null;
    // A result compares with the opened report (the same backend when it has it), or with the baseline backend of this run
    const measured = BACKENDS.filter((b) => report.scenarios.some((s) => s.backend === b));
    const several = measured.length > 1;
    const baseline = baselineBackend(measured);
    const baseOf = (s: ScenarioResult): ScenarioResult | undefined => {
        if (base) return base.scenarios.find((x) => x.id === s.id && x.backend === s.backend) ?? base.scenarios.find((x) => x.id === s.id);
        return s.backend === baseline ? undefined : report.scenarios.find((x) => x.id === s.id && x.backend === baseline);
    };
    const compares = !!base || several;
    const charts: (() => void)[] = [];

    const vsync = report.settings.mode === "vsync";
    const capped = vsync && report.scenarios.some((s) => s.fps.average > report.device.refreshRateHz * 0.95);
    const summaryRows = report.scenarios.map((s) => {
        const b = baseOf(s);
        return h(
            "tr",
            h("td", h("a", { href: `#scn-${s.id}-${s.backend}` }, s.title), chip(s.backend), s.completed ? null : h("span.badge.warn", "incomplete")),
            h("td.num.strong", fmt.fps(s.fps.average), b ? h("span.delta", { class: `delta ${s.fps.average >= b.fps.average ? "up" : "down"}` }, fmt.delta(s.fps.average, b.fps.average)) : null),
            h("td.num", fmt.fps(s.fps.low1)),
            h("td.num", fmt.fps(s.fps.low01)),
            h("td.num", fmt.fps(s.fps.min)),
            h("td.num", fmt.fps(s.fps.max)),
            h("td.num", fmt.ms(s.frameMs.median)),
            h("td.num", fmt.ms(s.frameMs.p99)),
            h("td.num", fmt.ms(s.cpu.stepMs.median)),
            h("td.num", s.gpuMs ? fmt.ms(s.gpuMs.median) : "–"),
            h("td.num", fmt.int(s.pacing.stutters)),
            compares ? h("td.num.muted", b ? `${fmt.fps(b.fps.average)}${b.backend === s.backend ? "" : ` ${BACKEND_NAMES[b.backend]}`}` : "–") : null,
        );
    });

    const actions = h(
        "div.actions",
        h("button.primary", { type: "button", onclick: () => downloadReport(report) }, "Download JSON"),
        h("button.secondary", { type: "button", onclick: async () => toast((await copyReport(report)) ? "Report copied to the clipboard." : "The clipboard is not available here.") }, "Copy JSON"),
        h(
            "button.secondary",
            {
                type: "button",
                onclick: () =>
                    pickJson((other) => {
                        comparison = other;
                        renderResults(report);
                        toast(`Comparing with the run of ${new Date(other.createdAt).toLocaleString()}.`);
                    }),
            },
            base ? "Change comparison" : "Compare with a report",
        ),
        base ? h("button.secondary", { type: "button", onclick: () => ((comparison = null), renderResults(report)) }, "Clear comparison") : null,
        h(
            "button.secondary",
            {
                type: "button",
                onclick: async () => {
                    const available = (await detectBackends()).filter((s) => s.available).map((s) => s.id);
                    const backends = report.settings.backends.filter((b) => available.includes(b));
                    if (!backends.length) return toast(`${backendNames(report.settings.backends)} cannot run here.`);
                    await runSuite(SCENARIOS.filter((d) => report.summary.some((s) => s.id === d.id)), { mode: report.settings.mode, resolution: resolutionOf(report.settings), backends });
                },
            },
            "Run again",
        ),
    );

    const summary = h(
        "section.result-hero",
        h(
            "div.wrap",
            h(
                "div.score",
                { class: several ? "score several" : "score" },
                h("span.score-label", "Suite score"),
                report.scores.map((s) => {
                    const other = base ? (scoreOf(base, s.backend) ?? bestScore(base)) : s.backend === baseline ? undefined : scoreOf(report, baseline);
                    return h(
                        "div.score-row",
                        h("b", fmt.fps(s.score)),
                        chip(s.backend),
                        other?.score && s.score ? h("span", { class: `delta ${s.score >= other.score ? "up" : "down"}` }, `${fmt.delta(s.score, other.score)} vs ${base ? "comparison" : BACKEND_NAMES[other.backend]} (${fmt.fps(other.score)}${base && other.backend !== s.backend ? ` ${BACKEND_NAMES[other.backend]}` : ""})`) : null,
                    );
                }),
                h("span.score-unit", "fps, geometric mean of average FPS"),
            ),
            h(
                "div.run-meta",
                h("p", h("b", new Date(report.createdAt).toLocaleString()), ` · BrioJS ${report.engine.version} (${report.engine.commit.slice(0, 7)}, ${report.engine.branch})`),
                h("p", `${backendNames(report.settings.backends)} · ${modeName(report.settings.mode)} · ${report.settings.resolution} · ${report.device.browser} · ${report.device.gpuRenderer || "unknown GPU"}`),
                base ? h("p.muted", `Compared with: ${new Date(base.createdAt).toLocaleString()} · ${backendNames(base.settings.backends)} · ${modeName(base.settings.mode)} · ${base.settings.resolution} · ${base.label}`) : null,
                capped ? h("p.notice", `Some scenes reached the display refresh rate (${report.device.refreshRateHz} Hz), which caps display-synced runs. Run in Unlocked mode to measure the headroom.`) : null,
                base && base.settings.mode !== report.settings.mode ? h("p.notice", "The comparison was run in another pacing mode: its numbers are not comparable.") : null,
                report.failures.map((f) => h("p.notice", `${f.title} did not run on ${BACKEND_NAMES[f.backend]}: ${f.message}.`)),
                /swiftshader|llvmpipe|basic render/i.test(report.device.gpuRenderer) ? h("p.notice", "This browser draws in software, without the GPU: the times say nothing about how the backends compare on real hardware.") : null,
                !vsync && several && measured.includes("canvas2d") ? h("p.notice", "In Unlocked mode, Canvas2D times cover the main thread only: the browser does not let the page wait for a 2D canvas. Compare it in Display-synced mode.") : null,
                actions,
            ),
            h(
                "div.table-wrap",
                h(
                    "table.summary",
                    h(
                        "thead",
                        h(
                            "tr",
                            h("th", "Scenario"),
                            h("th.num", "Avg FPS"),
                            h("th.num", { title: "1000 / mean of the slowest 1% frame times" }, "1% low"),
                            h("th.num", "0.1% low"),
                            h("th.num", "Min"),
                            h("th.num", "Peak"),
                            h("th.num", "Median ms"),
                            h("th.num", "p99 ms"),
                            h("th.num", { title: "Median main-thread time per frame" }, "CPU ms"),
                            h("th.num", { title: "Median GPU time per frame, where the browser exposes a timer" }, "GPU ms"),
                            h("th.num", "Stutters"),
                            compares ? h("th.num", "Compared") : null,
                        ),
                    ),
                    h("tbody", summaryRows),
                ),
            ),
        ),
    );

    const sections = report.scenarios.map((s) => {
        const def = defs.get(s.id);
        const accent = def?.accent ?? "#8ab4ff";
        const b = baseOf(s);
        const frameCanvas = h("canvas.chart");
        const histCanvas = h("canvas.chart");
        const bands = s.segments.reduce<{ start: number; end: number; name: string }[]>((list, seg) => {
            const start = list.length ? list[list.length - 1].end : 0;
            list.push({ start, end: start + seg.frames, name: seg.name });
            return list;
        }, []);
        charts.push(() => {
            const series: { values: (number | null)[]; color: string; width?: number; fill?: boolean }[] = [];
            if (b?.series.frameMs.length) series.push({ values: b.series.frameMs, color: "rgba(255, 255, 255, 0.35)", width: 1 });
            if (s.series.cpuMs.length) series.push({ values: s.series.cpuMs, color: "rgba(140, 160, 190, 0.55)", width: 1 });
            series.push({ values: s.series.frameMs, color: accent, width: 1.4, fill: true });
            frameTimeChart(frameCanvas, series, bands, s.series.frameMs.length || s.frames);
            histogram(histCanvas, s.series.frameMs, accent, [
                { label: "median", value: s.frameMs.median },
                { label: "p99", value: s.frameMs.p99 },
            ]);
        });
        const d = (v: number, bv: number | undefined): HTMLElement | null =>
            bv !== undefined ? h("span", { class: `delta ${v >= bv ? "up" : "down"}` }, fmt.delta(v, bv)) : null;
        const counters = Object.entries(s.counters);
        return h(
            "section.scenario-result",
            { id: `scn-${s.id}-${s.backend}`, style: { "--accent": accent } },
            h(
                "div.wrap",
                h(
                    "header.scn-head",
                    def ? h("img", { src: def.poster, alt: "" }) : null,
                    h("div", h("p.kicker", def?.subtitle ?? ""), h("h2", s.title, chip(s.backend), s.completed ? null : h("span.badge.warn", "incomplete")), h("p.muted", `${fmt.int(s.frames)} frames in ${(s.wallMs / 1000).toFixed(1)} s · version ${s.version}`)),
                ),
                h(
                    "div.metrics",
                    h("div.metric.hero-metric", h("span.metric-label", "Average"), h("b", fmt.fps(s.fps.average), h("small", "fps")), d(s.fps.average, b?.fps.average)),
                    metric("1% low", fmt.fps(s.fps.low1), "fps", "1000 / mean of the slowest 1% of frame times"),
                    metric("0.1% low", fmt.fps(s.fps.low01), "fps", "1000 / mean of the slowest 0.1% of frame times"),
                    metric("Minimum", fmt.fps(s.fps.min), "fps", "The slowest frame"),
                    metric("Peak", fmt.fps(s.fps.max), "fps", "The fastest frame"),
                    metric("Median frame", fmt.ms(s.frameMs.median), "ms"),
                    metric("p99 frame", fmt.ms(s.frameMs.p99), "ms", "99% of frames were faster"),
                    metric("Std. deviation", fmt.ms(s.frameMs.stdev), "ms"),
                    metric("Jitter", fmt.ms(s.pacing.jitterMs), "ms", "Mean absolute change between consecutive frame times"),
                    metric("Stutters", fmt.int(s.pacing.stutters), "", "Frames over twice the local average and 8 ms slower", s.pacing.stutters > 0 ? "warn" : ""),
                    metric("Hitches", fmt.int(s.pacing.hitches), "", "Frames over 50 ms", s.pacing.hitches > 0 ? "bad" : ""),
                    metric("Stable frames", fmt.pct(s.pacing.stability), "", "Frames within 20% of the median"),
                    metric("Worst frame", fmt.ms(s.frameMs.max), "ms", "The longest frame time"),
                ),
                h("div.chart-card", h("div.chart-title", h("b", "Frame time"), h("span.legend", h("i", { style: { background: accent } }), "frame", h("i.cpu"), "CPU", b ? [h("i.cmp"), base ? "comparison" : BACKEND_NAMES[b.backend]] : null)), frameCanvas),
                h(
                    "div.two",
                    h("div.chart-card", h("div.chart-title", h("b", "Distribution")), histCanvas),
                    h(
                        "div.chart-card.facts",
                        h("div.chart-title", h("b", "Cost and workload")),
                        h(
                            "dl",
                            h("dt", "CPU per frame"),
                            h("dd", `${fmt.ms(s.cpu.stepMs.median)} ms median · ${fmt.ms(s.cpu.stepMs.p99)} ms p99`),
                            h("dt", "Update / render"),
                            h("dd", `${fmt.ms(s.cpu.updateMs.median)} / ${fmt.ms(s.cpu.renderMs.median)} ms (median)`),
                            h("dt", "GPU per frame"),
                            h("dd", s.gpuMs ? `${fmt.ms(s.gpuMs.median)} ms median · ${fmt.ms(s.gpuMs.p99)} ms p99` : "not exposed by this browser"),
                            h("dt", "Draw calls"),
                            h("dd", `${fmt.int(s.rendering.drawCalls.mean)} avg · ${fmt.int(s.rendering.drawCalls.max)} max`),
                            h("dt", "Triangles"),
                            h("dd", `${fmt.compact(s.rendering.triangles.mean)} avg · ${fmt.compact(s.rendering.triangles.max)} max`),
                            h("dt", "Objects drawn / culled"),
                            h("dd", `${fmt.int(s.rendering.objectsDrawn.mean)} / ${fmt.int(s.rendering.objectsCulled.mean)} avg`),
                            counters.map(([name, v]) => [h("dt", name.replace(/([A-Z])/g, " $1").toLowerCase()), h("dd", `${fmt.int(v.mean)} avg · ${fmt.int(v.max)} max`)]),
                            h("dt", "Load"),
                            h("dd", `${fmt.int(s.load.buildMs)} ms build · ${fmt.int(s.load.firstFrameMs)} ms first frame · ${fmt.int(s.load.warmupMaxMs)} ms slowest warm-up`),
                            s.memory ? [h("dt", "JS heap"), h("dd", `${s.memory.heapStartMB.toFixed(0)} → ${s.memory.heapEndMB.toFixed(0)} MB · ${s.memory.heapPeakMB.toFixed(0)} MB peak`)] : null,
                        ),
                    ),
                ),
                h(
                    "div.table-wrap",
                    h(
                        "table.segments",
                        h(
                            "thead",
                            h(
                                "tr",
                                h("th", "Part"),
                                h("th.num", "Avg FPS"),
                                h("th.num", "1% low"),
                                h("th.num", "Median ms"),
                                h("th.num", "p99 ms"),
                                h("th.num", "CPU ms"),
                                h("th.num", "GPU ms"),
                                h("th.num", "Draws"),
                                h("th.num", "Triangles"),
                                b ? h("th.num", base ? "Compared" : BACKEND_NAMES[b.backend]) : null,
                            ),
                        ),
                        h(
                            "tbody",
                            s.segments.map((seg) => {
                                const bs = b?.segments.find((x) => x.name === seg.name);
                                return h(
                                    "tr",
                                    h("td", h("b", seg.name), seg.detail ? h("span.detail", seg.detail) : null),
                                    h("td.num.strong", fmt.fps(seg.fps.average), bs ? d(seg.fps.average, bs.fps.average) : null),
                                    h("td.num", fmt.fps(seg.fps.low1)),
                                    h("td.num", fmt.ms(seg.frameMs.median)),
                                    h("td.num", fmt.ms(seg.frameMs.p99)),
                                    h("td.num", fmt.ms(seg.cpuMs.median)),
                                    h("td.num", seg.gpuMs ? fmt.ms(seg.gpuMs.median) : "–"),
                                    h("td.num", fmt.int(seg.drawCalls.mean)),
                                    h("td.num", fmt.compact(seg.triangles.mean)),
                                    b ? h("td.num.muted", bs ? fmt.fps(bs.fps.average) : "–") : null,
                                );
                            }),
                        ),
                    ),
                ),
            ),
        );
    });

    const dv = report.device;
    const deviceSection = h(
        "section.section.device",
        h(
            "div.wrap",
            h("div.section-head", h("h2", "Device")),
            h(
                "dl.device-grid",
                [
                    ["Browser", dv.browser],
                    ["Platform", `${dv.platform}${dv.mobile ? " (mobile)" : ""}`],
                    ["GPU", dv.gpuRenderer || "unknown"],
                    ["GPU vendor", dv.gpuVendor || "unknown"],
                    ["CPU threads", dv.cpuThreads ?? "unknown"],
                    ["Memory", dv.memoryGiB ? `≥ ${dv.memoryGiB} GiB` : "unknown"],
                    ["Display", `${dv.screen.width} × ${dv.screen.height} @ ${dv.screen.devicePixelRatio}x · ${dv.refreshRateHz} Hz`],
                    ["Render backends", dv.backends.length ? dv.backends.map((b) => `${BACKEND_NAMES[b.id]}: ${b.available ? "yes" : (b.reason ?? "no")}`).join(" · ") : "not recorded"],
                    ["WebGPU adapter", dv.webgpu ? [dv.webgpu.vendor, dv.webgpu.architecture, dv.webgpu.description].filter(Boolean).join(" ") : "none"],
                    ["GPU timer", `WebGL2 ${dv.gpuTimer ? "yes" : "no"} · WebGPU ${dv.webgpu?.gpuTimer ? "yes" : "no"}`],
                    ["Max texture", dv.maxTextureSize ?? "unknown"],
                    ["Report id", report.id],
                ].map(([k, v]) => [h("dt", String(k)), h("dd", String(v))]),
            ),
        ),
    );

    app.replaceChildren(
        topbar(h("button.link", { type: "button", onclick: renderHome }, "← All scenarios"), h("button.link", { type: "button", onclick: () => downloadReport(report) }, "Download JSON")),
        summary,
        ...sections,
        deviceSection,
        footer(),
    );
    const draw = (): void => charts.forEach((c) => c());
    requestAnimationFrame(draw);
    let resizeTimer = 0;
    const onResize = (): void => {
        clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => {
            if (document.body.className === "results") draw();
            else window.removeEventListener("resize", onResize);
        }, 150);
    };
    window.addEventListener("resize", onResize);
}

export function start(): void {
    renderHome();
}

declare global {
    interface Window {
        /** The report of a run started from the address, for `scripts/run.mjs`; `null` when nothing ran. */
        __report?: BenchmarkReport | null;
    }
}

/**
 * Starts a run from the address: ?run=<ids|all>[&backends=webgpu,webgl2][&mode=unlocked][&resolution=1080p]
 * A name that does not exist stops it, and a backend that does not start is reported, never replaced.
 */
export async function startFromAddress(params: URLSearchParams): Promise<void> {
    renderHome();
    const list = (name: string): string[] => (params.get(name) ?? "").split(",").filter(Boolean);
    const ids = list("run");
    const defs = ids.includes("all") || !ids.length ? SCENARIOS : SCENARIOS.filter((s) => ids.includes(s.id));
    const asked = list("backends");
    const unknown = [...ids.filter((id) => id !== "all" && !SCENARIOS.some((s) => s.id === id)), ...asked.filter((b) => !isBackendId(b))];
    if (unknown.length) {
        toast(`Unknown in the address: ${unknown.join(", ")}`);
        window.__report = null;
        return;
    }
    const resolution = params.get("resolution");
    window.__report = await runSuite(defs, {
        mode: params.get("mode") === "unlocked" ? "unlocked" : "vsync",
        resolution: resolution === "1080p" || resolution === "native" ? resolution : "720p",
        backends: asked.length ? BACKENDS.filter((b) => asked.includes(b)) : chosenBackends(await detectBackends()),
    });
}
