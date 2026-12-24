// The benchmark report: what a run produces, what is downloaded as JSON, kept in the local history and loaded back to
// compare. The format is versioned ("brio-bench/2"); every number in it is also explained in the site's README.
// Version 2 measures several render backends in one run: a scenario appears once per backend.
import { BACKENDS, isBackendId, type BackendId } from "./runner/backends";
import type { DeviceInfo } from "./runner/device";
import type { LoopMode, ScenarioResult } from "./runner/runner";
import { geometricMean, round } from "./runner/stats";

export const SCHEMA = "brio-bench/2";
/** Reports of one unnamed backend; `parseReport()` still opens them. */
const SCHEMA_1 = "brio-bench/1";

export interface RunSettings {
    mode: LoopMode;
    /** Rendered pixels (logical size × pixel ratio). */
    width: number;
    height: number;
    pixelRatio: number;
    resolution: string;
    /** Render backends asked for, in cascade order. */
    backends: BackendId[];
}

export interface ScenarioSummary {
    id: string;
    backend: BackendId;
    title: string;
    completed: boolean;
    avgFps: number;
    low1Fps: number;
    low01Fps: number;
    minFps: number;
    maxFps: number;
    medianFrameMs: number;
    p99FrameMs: number;
    stutters: number;
}

export interface BenchmarkReport {
    schema: typeof SCHEMA;
    id: string;
    createdAt: string;
    label: string;
    engine: { name: "BrioJS"; version: string; commit: string; branch: string; builtAt: string };
    device: DeviceInfo;
    settings: RunSettings;
    scores: BackendScore[];
    summary: ScenarioSummary[];
    scenarios: ScenarioResult[];
    /** Scenarios that could not run on a backend. */
    failures: RunFailure[];
}

export interface BackendScore {
    backend: BackendId;
    /** Geometric mean of the average FPS of the scenarios that every backend of the run completed (null when none did). */
    score: number | null;
    /** Ids of those scenarios. */
    scenarios: string[];
}

export interface RunFailure {
    id: string;
    title: string;
    backend: BackendId;
    message: string;
}

export function summarize(result: ScenarioResult): ScenarioSummary {
    return {
        id: result.id,
        backend: result.backend,
        title: result.title,
        completed: result.completed,
        avgFps: result.fps.average,
        low1Fps: result.fps.low1,
        low01Fps: result.fps.low01,
        minFps: result.fps.min,
        maxFps: result.fps.max,
        medianFrameMs: result.frameMs.median,
        p99FrameMs: result.frameMs.p99,
        stutters: result.pacing.stutters,
    };
}

/**
 * One score per measured backend, all over the same scenarios: a score over other scenes would not compare. Canvas2D has
 * one only when the run holds nothing it cannot draw.
 */
export function suiteScores(results: ScenarioResult[]): BackendScore[] {
    const done = results.filter((r) => r.completed && r.fps.average > 0);
    const drew = (id: string, backend: BackendId): boolean => results.some((r) => r.id === id && r.backend === backend);
    const backends = BACKENDS.filter((b) => results.some((r) => r.backend === b) && (b !== "canvas2d" || results.every((r) => drew(r.id, b))));
    const ids = [...new Set(done.map((r) => r.id))].filter((id) => backends.every((b) => done.some((r) => r.id === id && r.backend === b)));
    return backends.map((backend) => {
        const fps = done.filter((r) => r.backend === backend && ids.includes(r.id)).map((r) => r.fps.average);
        return { backend, score: fps.length ? geometricMean(fps) : null, scenarios: ids };
    });
}

export const scoreOf = (report: BenchmarkReport, backend: BackendId): BackendScore | undefined => report.scores.find((s) => s.backend === backend);

export function createReport(device: DeviceInfo, settings: RunSettings, results: ScenarioResult[], failures: RunFailure[] = []): BenchmarkReport {
    const createdAt = new Date().toISOString();
    return round(
        {
            schema: SCHEMA,
            id: crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
            createdAt,
            label: `${device.gpuRenderer || device.platform} · ${device.browser}`,
            engine: { name: "BrioJS", version: __ENGINE_VERSION__, commit: __SITE_COMMIT__, branch: __SITE_BRANCH__, builtAt: __BUILT_AT__ },
            device,
            settings,
            scores: suiteScores(results),
            summary: results.map(summarize),
            scenarios: results,
            failures,
        },
        3,
    );
}

export function reportFileName(report: BenchmarkReport): string {
    const date = report.createdAt.slice(0, 19).replace(/[:T]/g, "-");
    return `brio-bench-${report.engine.version}-${report.settings.backends.join("-")}-${report.settings.mode}-${date}.json`;
}

export function downloadReport(report: BenchmarkReport): void {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = reportFileName(report);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function copyReport(report: BenchmarkReport): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
        return true;
    } catch {
        return false;
    }
}

type Report1 = Omit<BenchmarkReport, "schema" | "scores" | "failures" | "settings"> & { schema: string; settings: Omit<RunSettings, "backends"> };

/**
 * A version 1 report as version 2; anything else unchanged. Version 1 did not name the backend: the scenes asked for
 * WebGL2, and 2D sprites used the 2D canvas until BrioJS 0.4.
 */
function upgrade(data: unknown): unknown {
    const old = data as Report1 | null;
    if (old?.schema !== SCHEMA_1 || !Array.isArray(old.scenarios) || !old.device || !old.settings) return data;
    const canvasSprites = /^0\.[0-3]\./.test(old.engine?.version ?? "");
    const scenarios = old.scenarios.map((s): ScenarioResult => ({ ...s, backend: !old.device.webgl2 || (canvasSprites && s.id === "sprites") ? "canvas2d" : "webgl2" }));
    const backends = BACKENDS.filter((b) => scenarios.some((s) => s.backend === b));
    // The old score covered every scenario together; it is kept under the backend that drew the 3D scenes
    const main: BackendId = backends.includes("webgl2") ? "webgl2" : "canvas2d";
    const { score, ...rest } = old as Report1 & { score?: number | null };
    const upgraded: BenchmarkReport = {
        ...rest,
        schema: SCHEMA,
        settings: { ...old.settings, backends },
        device: { ...old.device, webgpu: null, backends: [] },
        scores: [{ backend: main, score: score ?? null, scenarios: scenarios.filter((s) => s.completed).map((s) => s.id) }],
        summary: scenarios.map(summarize),
        scenarios,
        failures: [],
    };
    return upgraded;
}

/** Parses a downloaded report; throws a readable error for anything else. */
export function parseReport(text: string): BenchmarkReport {
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        throw new Error("This file is not JSON.");
    }
    const report = upgrade(data) as Partial<BenchmarkReport> | null;
    if (report?.schema !== SCHEMA) throw new Error(`Not a Brio Bench report (expected schema "${SCHEMA}").`);
    if (!Array.isArray(report.scenarios) || !report.device || !report.settings) throw new Error("The report is incomplete.");
    if (!Array.isArray(report.scores) || !Array.isArray(report.failures) || !report.scenarios.every((s) => isBackendId(s?.backend))) throw new Error("The report is incomplete.");
    return report as BenchmarkReport;
}

// ------------------------------------------------------------------------------------------------ local history
const HISTORY_KEY = "brio-bench/history";
const HISTORY_LIMIT = 12;

/** Saved reports, newest first. The raw frame series are dropped to keep localStorage small. */
export function loadHistory(): BenchmarkReport[] {
    try {
        const list = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]") as unknown;
        if (!Array.isArray(list)) return [];
        return list.map((entry) => upgrade(entry) as BenchmarkReport).filter((r) => r?.schema === SCHEMA);
    } catch {
        return [];
    }
}

export function saveToHistory(report: BenchmarkReport): void {
    const light: BenchmarkReport = {
        ...report,
        scenarios: report.scenarios.map((s) => ({ ...s, series: { frameMs: s.series.frameMs, cpuMs: [], gpuMs: [], drawCalls: [], triangles: [] } })),
    };
    const list = [light, ...loadHistory().filter((r) => r.id !== report.id)].slice(0, HISTORY_LIMIT);
    for (let n = list.length; n > 0; n--) {
        try {
            localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, n)));
            return;
        } catch {
            // Quota: keep fewer reports
        }
    }
}

export function removeFromHistory(id: string): void {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(loadHistory().filter((r) => r.id !== id)));
}
