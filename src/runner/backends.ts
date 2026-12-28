// The render backends a run can measure. The runner always asks for one by name and refuses to measure another, so a
// result says which backend drew it.
import { BrioRenderer, type BrioGame } from "@brio-js/core";

export type BackendId = "webgpu" | "webgl2" | "canvas2d";

/** Every backend, in the order of the engine's cascade (most capable first). */
export const BACKENDS: readonly BackendId[] = ["webgpu", "webgl2", "canvas2d"];

/** The backends that can draw the 3D scenes. The software renderer needs seconds for one frame of them. */
export const GPU_BACKENDS: readonly BackendId[] = ["webgpu", "webgl2"];

export const BACKEND_NAMES: Record<BackendId, string> = { webgpu: "WebGPU", webgl2: "WebGL2", canvas2d: "Canvas2D" };

export const BACKEND_COLORS: Record<BackendId, string> = { webgpu: "#7ad7ff", webgl2: "#ffb35c", canvas2d: "#b9a3ff" };

export const isBackendId = (value: unknown): value is BackendId => BACKENDS.some((id) => id === value);

export interface BackendSupport {
    id: BackendId;
    available: boolean;
    /** Why it cannot run here. */
    reason?: string;
}

/** Releases the WebGL context of a disposed backend at once: browsers cap the live ones, and `dispose()` leaves it to the GC. */
export function releaseContext(backend: object | undefined): void {
    if (!backend || !("context" in backend)) return;
    const context = backend.context;
    if (context instanceof WebGL2RenderingContext) context.getExtension("WEBGL_lose_context")?.loseContext();
}

async function probe(id: BackendId): Promise<BackendSupport> {
    if (!BrioRenderer.implementedBackends().includes(id)) return { id, available: false, reason: `Not in BrioJS ${__ENGINE_VERSION__}` };
    if (BrioRenderer.backendCandidates(id)[0] !== id) return { id, available: false, reason: `This browser has no ${BACKEND_NAMES[id]}` };
    // An API that exists may still fail to start (no adapter, blocked driver), and then the engine takes the next one
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const backend = await BrioRenderer.initBackend(canvas, id);
    const available = backend?.backendType === id;
    backend?.dispose();
    releaseContext(backend);
    return available ? { id, available } : { id, available, reason: `${BACKEND_NAMES[id]} does not start on this device` };
}

let support: Promise<BackendSupport[]> | null = null;

/** What each backend does on this device: started once per page and remembered. */
export function detectBackends(): Promise<BackendSupport[]> {
    support ??= (async () => {
        const out: BackendSupport[] = [];
        for (const id of BACKENDS) out.push(await probe(id));
        return out;
    })();
    return support;
}

/** The backend that draws a built game. A 2D game without one draws on its own 2D canvas. */
export function backendOf(game: BrioGame): BackendId {
    const type = game.renderBackend?.backendType;
    return isBackendId(type) ? type : "canvas2d";
}

/** The backend others are compared with: WebGL2, the one every device has, else the first measured. */
export function baselineBackend(backends: readonly BackendId[]): BackendId {
    return backends.includes("webgl2") ? "webgl2" : (backends[0] ?? "webgl2");
}
