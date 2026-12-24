// What the result was measured on. Collected once per session, before the first run.
import { detectBackends, type BackendSupport } from "./backends";

/** What the browser tells about the WebGPU adapter. Browsers leave out most names. */
export interface WebGPUInfo {
    vendor: string;
    architecture: string;
    description: string;
    /** `timestamp-query`: GPU times are recorded only when the adapter has it. */
    gpuTimer: boolean;
}

export interface DeviceInfo {
    userAgent: string;
    browser: string;
    platform: string;
    mobile: boolean;
    cpuThreads: number | null;
    /** Approximate RAM in GiB (`navigator.deviceMemory`, Chromium only, capped at 8 by the browser). */
    memoryGiB: number | null;
    gpuVendor: string;
    gpuRenderer: string;
    webgl2: boolean;
    /** The WebGPU adapter, `null` without one. */
    webgpu: WebGPUInfo | null;
    /** The render backends of the engine, and whether they start on this device. */
    backends: BackendSupport[];
    maxTextureSize: number | null;
    /** `EXT_disjoint_timer_query_webgl2`: GPU times are recorded only when the browser exposes it. */
    gpuTimer: boolean;
    screen: { width: number; height: number; devicePixelRatio: number };
    /** Display refresh rate estimated from requestAnimationFrame intervals (Hz). */
    refreshRateHz: number;
    language: string;
    timezone: string;
}

function browserName(ua: string): string {
    const rules: [RegExp, string][] = [
        [/Edg\/([\d.]+)/, "Edge"],
        [/OPR\/([\d.]+)/, "Opera"],
        [/Firefox\/([\d.]+)/, "Firefox"],
        [/Chrome\/([\d.]+)/, "Chrome"],
        [/Version\/([\d.]+).*Safari/, "Safari"],
    ];
    for (const [re, name] of rules) {
        const m = ua.match(re);
        if (m) return `${name} ${m[1]}`;
    }
    return "Unknown";
}

function gpuInfo(): Pick<DeviceInfo, "gpuVendor" | "gpuRenderer" | "webgl2" | "maxTextureSize" | "gpuTimer"> {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return { gpuVendor: "unknown", gpuRenderer: "unknown", webgl2: false, maxTextureSize: null, gpuTimer: false };
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const info = {
        gpuVendor: String(debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)),
        gpuRenderer: String(debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)),
        webgl2: true,
        maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
        gpuTimer: gl.getExtension("EXT_disjoint_timer_query_webgl2") !== null,
    };
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return info;
}

interface AdapterLike {
    info?: { vendor?: string; architecture?: string; description?: string };
    features?: { has(name: string): boolean };
}

async function webgpuInfo(): Promise<WebGPUInfo | null> {
    const { gpu } = navigator as Navigator & { gpu?: { requestAdapter(): Promise<AdapterLike | null> } };
    try {
        const adapter = await gpu?.requestAdapter();
        if (!adapter) return null;
        return {
            vendor: adapter.info?.vendor || "unknown",
            architecture: adapter.info?.architecture || "unknown",
            description: adapter.info?.description ?? "",
            gpuTimer: adapter.features?.has("timestamp-query") ?? false,
        };
    } catch {
        return null;
    }
}

/** Median requestAnimationFrame interval over `frames` frames. */
export function measureRefreshRate(frames = 40): Promise<number> {
    return new Promise((resolve) => {
        const times: number[] = [];
        const tick = (t: number): void => {
            times.push(t);
            if (times.length <= frames) requestAnimationFrame(tick);
            else {
                const d = times.slice(1).map((v, i) => v - times[i]).sort((a, b) => a - b);
                const median = d[Math.floor(d.length / 2)] || 16.67;
                resolve(Math.round(1000 / median));
            }
        };
        requestAnimationFrame(tick);
    });
}

export async function collectDevice(): Promise<DeviceInfo> {
    const nav = navigator as Navigator & {
        deviceMemory?: number;
        userAgentData?: { platform?: string; mobile?: boolean };
    };
    const ua = nav.userAgent;
    return {
        userAgent: ua,
        browser: browserName(ua),
        platform: nav.userAgentData?.platform || nav.platform || "unknown",
        mobile: nav.userAgentData?.mobile ?? /Mobi|Android|iPhone|iPad/.test(ua),
        cpuThreads: nav.hardwareConcurrency ?? null,
        memoryGiB: nav.deviceMemory ?? null,
        ...gpuInfo(),
        webgpu: await webgpuInfo(),
        backends: await detectBackends(),
        screen: { width: screen.width, height: screen.height, devicePixelRatio: window.devicePixelRatio },
        refreshRateHz: await measureRefreshRate(),
        language: nav.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
}
