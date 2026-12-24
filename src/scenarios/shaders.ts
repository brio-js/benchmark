// Shader hooks shared by the scenarios (BrioShader: lighting, shadows, fog and tone mapping still run after them). Every
// hook is written twice, in GLSL for WebGL2 and in WGSL for WebGPU, and both must do the same work: the benchmark compares
// the two backends. `scripts/compare-backends.mjs` compares their pictures.
import { BrioShader } from "@brio-js/core";

/** One hook in both languages. */
export interface Hook {
    glsl: string;
    wgsl: string;
}

/** The part of a GPU particle hook that differs per effect, completed by `gpuParticleVertex`. */
export interface ParticleEffect extends Hook {
    /** The effect's own parameters, as fields of the WGSL parameter struct. */
    fields: string;
}

/** A shader of both variants. An engine without WebGPU reads the GLSL ones and ignores `wgsl`. */
export function hookShader(name: string, fragment: Hook, vertex?: Hook): BrioShader {
    const options = {
        fragment: fragment.glsl,
        ...(vertex ? { vertex: vertex.glsl } : {}),
        wgsl: { fragment: fragment.wgsl, ...(vertex ? { vertex: vertex.wgsl } : {}) },
    };
    return new BrioShader(name, options);
}

/** `hash` and `noise` of the GLSL hooks, with the two factors of their hash. */
const wgslNoise = (a: number, b: number): string => `
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(${a}, ${b}))) * 43758.5453); }
fn noise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x), u.y);
}`;

/** `fbm` of the GLSL hooks: `octaves` of noise, each scaled and shifted from the one before. */
const wgslFbm = (octaves: number, scale: number, shift: string): string => `
fn fbm(start: vec2f) -> f32 {
    var p = start;
    var v = 0.0;
    var a = 0.5;
    for (var i = 0; i < ${octaves}; i++) {
        v += a * noise(p);
        p = p * ${scale} + ${shift};
        a *= 0.5;
    }
    return v;
}`;

/** Open water: Gerstner-like waves in the vertex hook, depth tint, fresnel sky reflection and crest foam. */
export const WATER_FRAGMENT: Hook = {
    glsl: `
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uFoam;
uniform vec3 uSkyTint;
uniform float uLevel;

float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void surface(inout BrioSurface s) {
    vec3 toCamera = normalize(CAMERA_POSITION - s.worldPosition);
    // Small ripples on top of the geometric waves
    vec2 p = s.worldPosition.xz * 0.6;
    float n1 = noise(p + vec2(TIME * 0.35, TIME * 0.2));
    float n2 = noise(p * 2.3 - vec2(TIME * 0.25, -TIME * 0.4));
    vec3 normal = normalize(s.normal + vec3(n1 - 0.5, 0.0, n2 - 0.5) * 0.35);
    s.normal = normal;
    float facing = clamp(dot(toCamera, normal), 0.0, 1.0);
    float fresnel = pow(1.0 - facing, 4.0);
    float crest = smoothstep(0.25, 0.75, s.worldPosition.y - uLevel + (n1 - 0.5) * 0.3);
    vec3 color = mix(uShallow, uDeep, facing * 0.8);
    s.baseColor = mix(color, uFoam, crest * 0.7);
    s.emissive += uSkyTint * fresnel * 0.6;
    s.roughness = mix(0.08, 0.5, crest);
    s.metalness = 0.0;
}
`,
    wgsl: `
struct BrioParameters { uDeep: vec3f, uShallow: vec3f, uFoam: vec3f, uSkyTint: vec3f, uLevel: f32 };
${wgslNoise(41.3, 289.1)}
fn surface(s: ptr<function, BrioSurface>) {
    let toCamera = normalize(CAMERA_POSITION - (*s).worldPosition);
    let p = (*s).worldPosition.xz * 0.6;
    let n1 = noise(p + vec2f(TIME * 0.35, TIME * 0.2));
    let n2 = noise(p * 2.3 - vec2f(TIME * 0.25, -TIME * 0.4));
    let normal = normalize((*s).normal + vec3f(n1 - 0.5, 0.0, n2 - 0.5) * 0.35);
    (*s).normal = normal;
    let facing = clamp(dot(toCamera, normal), 0.0, 1.0);
    let fresnel = pow(1.0 - facing, 4.0);
    let crest = smoothstep(0.25, 0.75, (*s).worldPosition.y - parameters.uLevel + (n1 - 0.5) * 0.3);
    let color = mix(parameters.uShallow, parameters.uDeep, facing * 0.8);
    (*s).baseColor = mix(color, parameters.uFoam, crest * 0.7);
    (*s).emissive += parameters.uSkyTint * fresnel * 0.6;
    (*s).roughness = mix(0.08, 0.5, crest);
    (*s).metalness = 0.0;
}
`,
};

export const WATER_VERTEX: Hook = {
    glsl: `
uniform float uWaveHeight;
uniform float uWaveScale;

vec3 gerstner(vec2 p, vec2 dir, float k, float a, float speed) {
    float f = k * dot(dir, p) - TIME * speed;
    return vec3(dir.x * a * cos(f), a * sin(f), dir.y * a * cos(f));
}

vec3 waves(vec2 p) {
    vec3 w = gerstner(p, normalize(vec2(1.0, 0.35)), 0.18 * uWaveScale, 0.55, 1.1);
    w += gerstner(p, normalize(vec2(-0.4, 1.0)), 0.31 * uWaveScale, 0.28, 1.6);
    w += gerstner(p, normalize(vec2(0.8, -0.7)), 0.57 * uWaveScale, 0.12, 2.3);
    w += gerstner(p, normalize(vec2(-0.9, -0.2)), 1.1 * uWaveScale, 0.05, 3.1);
    return w * uWaveHeight;
}

void vertex(inout vec3 position, inout vec3 normal) {
    vec2 p = position.xz;
    const float e = 0.15;
    vec3 a = waves(p);
    vec3 b = waves(p + vec2(e, 0.0));
    vec3 c = waves(p + vec2(0.0, e));
    position += a;
    vec3 tx = vec3(e, 0.0, 0.0) + b - a;
    vec3 tz = vec3(0.0, 0.0, e) + c - a;
    normal = normalize(cross(tz, tx));
}
`,
    wgsl: `
struct BrioParameters { uWaveHeight: f32, uWaveScale: f32 };

fn gerstner(p: vec2f, dir: vec2f, k: f32, a: f32, speed: f32) -> vec3f {
    let f = k * dot(dir, p) - TIME * speed;
    return vec3f(dir.x * a * cos(f), a * sin(f), dir.y * a * cos(f));
}

fn waves(p: vec2f) -> vec3f {
    var w = gerstner(p, normalize(vec2f(1.0, 0.35)), 0.18 * parameters.uWaveScale, 0.55, 1.1);
    w += gerstner(p, normalize(vec2f(-0.4, 1.0)), 0.31 * parameters.uWaveScale, 0.28, 1.6);
    w += gerstner(p, normalize(vec2f(0.8, -0.7)), 0.57 * parameters.uWaveScale, 0.12, 2.3);
    w += gerstner(p, normalize(vec2f(-0.9, -0.2)), 1.1 * parameters.uWaveScale, 0.05, 3.1);
    return w * parameters.uWaveHeight;
}

fn vertex(position: ptr<function, vec3f>, normal: ptr<function, vec3f>) {
    let p = (*position).xz;
    const e = 0.15;
    let a = waves(p);
    let b = waves(p + vec2f(e, 0.0));
    let c = waves(p + vec2f(0.0, e));
    *position += a;
    let tx = vec3f(e, 0.0, 0.0) + b - a;
    let tz = vec3f(0.0, 0.0, e) + c - a;
    *normal = normalize(cross(tz, tx));
}
`,
};

/** Flames: GPU particles rising from a disc, hot core to red tips, used with gpuParticleVertex. */
export const FIRE_PARTICLE: ParticleEffect = {
    glsl: `
uniform vec3 uOrigin;
uniform float uHeight;
vec3 particle(vec3 seed, float rnd, out float life, out float size) {
    float speed = 0.7 + rnd * 0.6;
    life = fract(TIME * speed * 0.9 + rnd * 7.31);
    vec3 offset = seed - uOrigin;
    float sway = sin(TIME * 3.0 + rnd * 20.0) * 0.12 * life;
    vec3 p = uOrigin + vec3(offset.x * (1.0 - life * 0.8) + sway, life * uHeight * (0.6 + rnd * 0.5), offset.z * (1.0 - life * 0.8));
    size = mix(0.42, 0.08, life) * (0.7 + rnd * 0.6);
    return p;
}
`,
    fields: "uOrigin: vec3f, uHeight: f32",
    wgsl: `
fn particle(seed: vec3f, rnd: f32, life: ptr<function, f32>, size: ptr<function, f32>) -> vec3f {
    let speed = 0.7 + rnd * 0.6;
    let t = fract(TIME * speed * 0.9 + rnd * 7.31);
    let offset = seed - parameters.uOrigin;
    let sway = sin(TIME * 3.0 + rnd * 20.0) * 0.12 * t;
    *life = t;
    *size = mix(0.42, 0.08, t) * (0.7 + rnd * 0.6);
    return parameters.uOrigin + vec3f(offset.x * (1.0 - t * 0.8) + sway, t * parameters.uHeight * (0.6 + rnd * 0.5), offset.z * (1.0 - t * 0.8));
}
`,
};

export const FIRE_FRAGMENT: Hook = {
    glsl: `
uniform vec3 uCore;
uniform vec3 uTip;
void surface(inout BrioSurface s) {
    float life = clamp(s.normal.x / max(s.normal.y, 1e-3), 0.0, 1.0);
    vec2 c = s.uv * 2.0 - 1.0;
    float d = 1.0 - smoothstep(0.2, 1.0, length(c));
    vec3 color = mix(uCore, uTip, smoothstep(0.0, 0.75, life));
    s.baseColor = vec3(0.0);
    s.emissive = color * (3.4 - life * 2.4);
    s.opacity = d * (1.0 - life) * smoothstep(0.0, 0.08, life) * 0.7;
}
`,
    wgsl: `
struct BrioParameters { uCore: vec3f, uTip: vec3f };
fn surface(s: ptr<function, BrioSurface>) {
    let life = clamp((*s).normal.x / max((*s).normal.y, 1e-3), 0.0, 1.0);
    let c = (*s).uv * 2.0 - 1.0;
    let d = 1.0 - smoothstep(0.2, 1.0, length(c));
    let color = mix(parameters.uCore, parameters.uTip, smoothstep(0.0, 0.75, life));
    (*s).baseColor = vec3f(0.0);
    (*s).emissive = color * (3.4 - life * 2.4);
    (*s).opacity = d * (1.0 - life) * smoothstep(0.0, 0.08, life) * 0.7;
}
`,
};

/** Fireflies / magic motes: wandering points that pulse, used with gpuParticleVertex. */
export const MOTE_PARTICLE: ParticleEffect = {
    glsl: `
uniform float uWander;
vec3 particle(vec3 seed, float rnd, out float life, out float size) {
    float t = TIME * (0.25 + rnd * 0.35) + rnd * 40.0;
    vec3 p = seed + vec3(sin(t * 1.3 + rnd * 9.0), sin(t * 0.9) * 0.4, cos(t * 1.1 + rnd * 5.0)) * uWander;
    life = 0.5 + 0.5 * sin(TIME * (1.5 + rnd * 2.0) + rnd * 30.0);
    size = 0.08 + rnd * 0.06;
    return p;
}
`,
    fields: "uWander: f32",
    wgsl: `
fn particle(seed: vec3f, rnd: f32, life: ptr<function, f32>, size: ptr<function, f32>) -> vec3f {
    let t = TIME * (0.25 + rnd * 0.35) + rnd * 40.0;
    *life = 0.5 + 0.5 * sin(TIME * (1.5 + rnd * 2.0) + rnd * 30.0);
    *size = 0.08 + rnd * 0.06;
    return seed + vec3f(sin(t * 1.3 + rnd * 9.0), sin(t * 0.9) * 0.4, cos(t * 1.1 + rnd * 5.0)) * parameters.uWander;
}
`,
};

export const MOTE_FRAGMENT: Hook = {
    glsl: `
uniform vec3 uGlow;
void surface(inout BrioSurface s) {
    float pulse = clamp(s.normal.x / max(s.normal.y, 1e-3), 0.0, 1.0);
    vec2 c = s.uv * 2.0 - 1.0;
    float d = 1.0 - smoothstep(0.0, 1.0, length(c));
    s.baseColor = vec3(0.0);
    s.emissive = uGlow * (0.6 + pulse * 3.0);
    s.opacity = d * d * (0.25 + pulse * 0.75);
}
`,
    wgsl: `
struct BrioParameters { uGlow: vec3f };
fn surface(s: ptr<function, BrioSurface>) {
    let pulse = clamp((*s).normal.x / max((*s).normal.y, 1e-3), 0.0, 1.0);
    let c = (*s).uv * 2.0 - 1.0;
    let d = 1.0 - smoothstep(0.0, 1.0, length(c));
    (*s).baseColor = vec3f(0.0);
    (*s).emissive = parameters.uGlow * (0.6 + pulse * 3.0);
    (*s).opacity = d * d * (0.25 + pulse * 0.75);
}
`,
};

/** Soft round puff for CPU billboard particles (smoke, dust, steam); tinted by the material color. */
export const PUFF_FRAGMENT: Hook = {
    glsl: `
uniform float uSoftness;
void surface(inout BrioSurface s) {
    vec2 c = s.uv * 2.0 - 1.0;
    float r = length(c);
    float n = sin(atan(c.y, c.x) * 5.0 + TIME * 0.7) * 0.06;
    float d = 1.0 - smoothstep(uSoftness, 1.0, r + n);
    s.opacity *= d;
    s.normal = normalize(s.normal + vec3(c.x, c.y, 0.0) * 0.6);
}
`,
    wgsl: `
struct BrioParameters { uSoftness: f32 };
fn surface(s: ptr<function, BrioSurface>) {
    let c = (*s).uv * 2.0 - 1.0;
    let r = length(c);
    let n = sin(atan2(c.y, c.x) * 5.0 + TIME * 0.7) * 0.06;
    let d = 1.0 - smoothstep(parameters.uSoftness, 1.0, r + n);
    (*s).opacity *= d;
    (*s).normal = normalize((*s).normal + vec3f(c.x, c.y, 0.0) * 0.6);
}
`,
};

/** Glowing spark for CPU billboard particles (embers, sparks, fireworks). */
export const SPARK_FRAGMENT: Hook = {
    glsl: `
void surface(inout BrioSurface s) {
    vec2 c = s.uv * 2.0 - 1.0;
    float d = 1.0 - smoothstep(0.0, 1.0, length(c));
    s.emissive = s.baseColor * 3.0 * d;
    s.baseColor = vec3(0.0);
    s.opacity *= d * d;
}
`,
    wgsl: `
fn surface(s: ptr<function, BrioSurface>) {
    let c = (*s).uv * 2.0 - 1.0;
    let d = 1.0 - smoothstep(0.0, 1.0, length(c));
    (*s).emissive = (*s).baseColor * 3.0 * d;
    (*s).baseColor = vec3f(0.0);
    (*s).opacity *= d * d;
}
`,
};

/** Small flames over many emitters (torches, candles): each particle rises from its own seed, used with FIRE_FRAGMENT. */
export const TORCH_PARTICLE: ParticleEffect = {
    glsl: `
uniform float uHeight;
vec3 particle(vec3 seed, float rnd, out float life, out float size) {
    float speed = 0.9 + rnd * 0.7;
    life = fract(TIME * speed * 1.1 + rnd * 7.31);
    float sway = sin(TIME * 4.0 + rnd * 20.0) * 0.05 * life;
    vec3 p = seed + vec3(sway, life * uHeight * (0.6 + rnd * 0.5), sway * 0.5);
    size = mix(0.17, 0.03, life) * (0.7 + rnd * 0.6);
    return p;
}
`,
    fields: "uHeight: f32",
    wgsl: `
fn particle(seed: vec3f, rnd: f32, life: ptr<function, f32>, size: ptr<function, f32>) -> vec3f {
    let speed = 0.9 + rnd * 0.7;
    let t = fract(TIME * speed * 1.1 + rnd * 7.31);
    let sway = sin(TIME * 4.0 + rnd * 20.0) * 0.05 * t;
    *life = t;
    *size = mix(0.17, 0.03, t) * (0.7 + rnd * 0.6);
    return seed + vec3f(sway, t * parameters.uHeight * (0.6 + rnd * 0.5), sway * 0.5);
}
`,
};

/** Particles spiralling into a vertical portal (plane z = uCenter.z), used with MOTE_FRAGMENT. */
export const VORTEX_PARTICLE: ParticleEffect = {
    glsl: `
uniform vec3 uCenter;
uniform float uRadius;
vec3 particle(vec3 seed, float rnd, out float life, out float size) {
    float speed = 0.16 + rnd * 0.2;
    life = fract(TIME * speed + rnd * 17.0 + seed.x * 0.131);
    float r = uRadius * (1.0 - life) * (0.8 + 0.2 * fract(rnd * 7.0)) + 0.12;
    // Three spiral arms turning as a whole
    float arm = floor(fract(rnd * 3.7) * 3.0);
    float a = arm * 2.0944 + life * 7.0 + (fract(rnd * 31.0) - 0.5) * 0.7 + TIME * 0.6;
    vec3 p = uCenter + vec3(cos(a) * r, sin(a) * r * 0.92, (1.0 - life) * (seed.z - uCenter.z));
    size = 0.035 + 0.06 * fract(rnd * 13.0);
    return p;
}
`,
    fields: "uCenter: vec3f, uRadius: f32",
    wgsl: `
fn particle(seed: vec3f, rnd: f32, life: ptr<function, f32>, size: ptr<function, f32>) -> vec3f {
    let speed = 0.16 + rnd * 0.2;
    let t = fract(TIME * speed + rnd * 17.0 + seed.x * 0.131);
    let r = parameters.uRadius * (1.0 - t) * (0.8 + 0.2 * fract(rnd * 7.0)) + 0.12;
    let arm = floor(fract(rnd * 3.7) * 3.0);
    let a = arm * 2.0944 + t * 7.0 + (fract(rnd * 31.0) - 0.5) * 0.7 + TIME * 0.6;
    *life = t;
    *size = 0.035 + 0.06 * fract(rnd * 13.0);
    return parameters.uCenter + vec3f(cos(a) * r, sin(a) * r * 0.92, (1.0 - t) * (seed.z - parameters.uCenter.z));
}
`,
};

/** A swirling portal on a quad: two layers of domain-warped fbm in polar coordinates, a hot rim, translucent body. */
export const PORTAL_FRAGMENT: Hook = {
    glsl: `
uniform vec3 uInner;
uniform vec3 uOuter;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 6; i++) { v += a * noise(p); p = p * 2.07 + vec2(1.7, 9.2); a *= 0.5; }
    return v;
}

void surface(inout BrioSurface s) {
    vec2 c = s.uv * 2.0 - 1.0;
    float r = length(c);
    float a = atan(c.y, c.x);
    float swirl = a + r * 5.0 - TIME * 1.3;
    vec2 q = vec2(cos(swirl), sin(swirl)) * (0.4 + r * 2.6);
    float n = fbm(q + vec2(TIME * 0.25, 0.0));
    float n2 = fbm(q * 1.9 - vec2(0.0, TIME * 0.45) + n * 2.2);
    float body = 1.0 - smoothstep(0.72, 0.9, r + (n - 0.5) * 0.12);
    float rim = smoothstep(0.7, 0.86, r + (n2 - 0.5) * 0.1) * (1.0 - smoothstep(0.86, 0.98, r + (n2 - 0.5) * 0.1));
    vec3 color = mix(uInner, uOuter, clamp(r * 1.1 + (n2 - 0.5) * 0.8, 0.0, 1.0));
    s.baseColor = vec3(0.0);
    s.emissive = color * (0.2 + n2 * n2 * 2.4) * body + uOuter * rim * 4.0;
    s.opacity = clamp(body * (0.45 + n2 * 0.7) + rim, 0.0, 1.0);
}
`,
    wgsl: `
struct BrioParameters { uInner: vec3f, uOuter: vec3f };
${wgslNoise(127.1, 311.7)}
${wgslFbm(6, 2.07, "vec2f(1.7, 9.2)")}
fn surface(s: ptr<function, BrioSurface>) {
    let c = (*s).uv * 2.0 - 1.0;
    let r = length(c);
    let a = atan2(c.y, c.x);
    let swirl = a + r * 5.0 - TIME * 1.3;
    let q = vec2f(cos(swirl), sin(swirl)) * (0.4 + r * 2.6);
    let n = fbm(q + vec2f(TIME * 0.25, 0.0));
    let n2 = fbm(q * 1.9 - vec2f(0.0, TIME * 0.45) + n * 2.2);
    let body = 1.0 - smoothstep(0.72, 0.9, r + (n - 0.5) * 0.12);
    let rim = smoothstep(0.7, 0.86, r + (n2 - 0.5) * 0.1) * (1.0 - smoothstep(0.86, 0.98, r + (n2 - 0.5) * 0.1));
    let color = mix(parameters.uInner, parameters.uOuter, clamp(r * 1.1 + (n2 - 0.5) * 0.8, 0.0, 1.0));
    (*s).baseColor = vec3f(0.0);
    (*s).emissive = color * (0.2 + n2 * n2 * 2.4) * body + parameters.uOuter * rim * 4.0;
    (*s).opacity = clamp(body * (0.45 + n2 * 0.7) + rim, 0.0, 1.0);
}
`,
};

/** Island terrain: sand, grass and rock blended by height, slope and fbm patches, with a wet band that follows the tide. */
export const TERRAIN_FRAGMENT: Hook = {
    glsl: `
uniform vec3 uSand;
uniform vec3 uGrass;
uniform vec3 uRock;
uniform vec3 uWet;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(3.1, 1.7); a *= 0.5; }
    return v;
}

void surface(inout BrioSurface s) {
    vec2 xz = s.worldPosition.xz;
    float h = s.worldPosition.y;
    float slope = 1.0 - clamp(s.normal.y, 0.0, 1.0);
    float n = fbm(xz * 0.12);
    float fine = noise(xz * 2.1);
    float grass = smoothstep(0.8, 1.5, h + (n - 0.5) * 1.2);
    vec3 color = mix(uSand * (0.9 + fine * 0.15), uGrass * (0.75 + n * 0.5), grass);
    float rock = smoothstep(0.3, 0.55, slope + (n - 0.5) * 0.25);
    color = mix(color, uRock * (0.75 + n * 0.4 + fine * 0.1), rock);
    float tide = 0.35 + 0.25 * sin(TIME * 0.7 + xz.x * 0.05 + xz.y * 0.04);
    float wet = 1.0 - smoothstep(tide - 0.2, tide + 0.25, h);
    s.baseColor = mix(color, uWet, wet * 0.7);
    s.roughness = mix(0.95, 0.25, wet);
    s.metalness = 0.0;
}
`,
    wgsl: `
struct BrioParameters { uSand: vec3f, uGrass: vec3f, uRock: vec3f, uWet: vec3f };
${wgslNoise(127.1, 311.7)}
${wgslFbm(5, 2.03, "vec2f(3.1, 1.7)")}
fn surface(s: ptr<function, BrioSurface>) {
    let xz = (*s).worldPosition.xz;
    let h = (*s).worldPosition.y;
    let slope = 1.0 - clamp((*s).normal.y, 0.0, 1.0);
    let n = fbm(xz * 0.12);
    let fine = noise(xz * 2.1);
    let grass = smoothstep(0.8, 1.5, h + (n - 0.5) * 1.2);
    var color = mix(parameters.uSand * (0.9 + fine * 0.15), parameters.uGrass * (0.75 + n * 0.5), grass);
    let rock = smoothstep(0.3, 0.55, slope + (n - 0.5) * 0.25);
    color = mix(color, parameters.uRock * (0.75 + n * 0.4 + fine * 0.1), rock);
    let tide = 0.35 + 0.25 * sin(TIME * 0.7 + xz.x * 0.05 + xz.y * 0.04);
    let wet = 1.0 - smoothstep(tide - 0.2, tide + 0.25, h);
    (*s).baseColor = mix(color, parameters.uWet, wet * 0.7);
    (*s).roughness = mix(0.95, 0.25, wet);
    (*s).metalness = 0.0;
}
`,
};

/**
 * Grass blades bent by wind gusts: two noise fields scrolled by TIME, applied with the square of the height along the
 * blade. The base normal carries (tip factor, random, 0) and is replaced by the bent blade's normal.
 */
export const GRASS_VERTEX: Hook = {
    glsl: `
uniform float uWind;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void vertex(inout vec3 position, inout vec3 normal) {
    float tip = normal.x;
    float rnd = normal.y;
    vec2 p = position.xz;
    vec2 dir = normalize(vec2(1.0, 0.35));
    float gust = noise(p * 0.06 - dir * TIME * 0.9);
    float flutter = noise(p * 0.7 + vec2(TIME * 2.3, rnd * 10.0)) - 0.5;
    float bend = (gust * gust * 1.6 + 0.12 + flutter * 0.25) * uWind * tip * tip;
    position.xz += dir * bend * 0.6 + vec2(-dir.y, dir.x) * flutter * 0.08 * tip;
    position.y -= bend * bend * 0.12;
    normal = normalize(vec3(dir.x * bend * 0.7, 1.0, dir.y * bend * 0.7));
}
`,
    wgsl: `
struct BrioParameters { uWind: f32 };
${wgslNoise(127.1, 311.7)}
fn vertex(position: ptr<function, vec3f>, normal: ptr<function, vec3f>) {
    let tip = (*normal).x;
    let rnd = (*normal).y;
    let p = (*position).xz;
    let dir = normalize(vec2f(1.0, 0.35));
    let gust = noise(p * 0.06 - dir * TIME * 0.9);
    let flutter = noise(p * 0.7 + vec2f(TIME * 2.3, rnd * 10.0)) - 0.5;
    let bend = (gust * gust * 1.6 + 0.12 + flutter * 0.25) * parameters.uWind * tip * tip;
    let shift = dir * bend * 0.6 + vec2f(-dir.y, dir.x) * flutter * 0.08 * tip;
    *position += vec3f(shift.x, -bend * bend * 0.12, shift.y);
    *normal = normalize(vec3f(dir.x * bend * 0.7, 1.0, dir.y * bend * 0.7));
}
`,
};

export const GRASS_FRAGMENT: Hook = {
    glsl: `
uniform vec3 uRoot;
uniform vec3 uTip;
uniform vec3 uDry;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void surface(inout BrioSurface s) {
    float patches = noise(s.worldPosition.xz * 0.06) * 0.7 + noise(s.worldPosition.xz * 0.21) * 0.3;
    vec3 tip = mix(uTip, uDry, smoothstep(0.5, 0.78, patches));
    s.baseColor = mix(uRoot, tip, s.uv.y);
    s.roughness = 0.85;
    s.metalness = 0.0;
}
`,
    wgsl: `
struct BrioParameters { uRoot: vec3f, uTip: vec3f, uDry: vec3f };
${wgslNoise(127.1, 311.7)}
fn surface(s: ptr<function, BrioSurface>) {
    let patches = noise((*s).worldPosition.xz * 0.06) * 0.7 + noise((*s).worldPosition.xz * 0.21) * 0.3;
    let tip = mix(parameters.uTip, parameters.uDry, smoothstep(0.5, 0.78, patches));
    (*s).baseColor = mix(parameters.uRoot, tip, (*s).uv.y);
    (*s).roughness = 0.85;
    (*s).metalness = 0.0;
}
`,
};

/** A sky dome: vertical gradient, sun disc and glow, and slow procedural clouds (fbm). */
export const SKY_FRAGMENT: Hook = {
    glsl: `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uClouds;
// The dome sits at a fixed distance, so linear fog blends it by a constant amount: the hook pre-compensates it
uniform vec3 uSkyFogColor;
uniform float uSkyFogAmount;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
    return v;
}

void surface(inout BrioSurface s) {
    vec3 dir = normalize(s.worldPosition - CAMERA_POSITION);
    float h = dir.y;
    vec3 color = h > 0.0 ? mix(uHorizon, uTop, pow(clamp(h * 1.6, 0.0, 1.0), 0.6)) : mix(uHorizon, uGround, clamp(-h * 4.0, 0.0, 1.0));
    vec3 sunDir = normalize(uSunDir);
    float sun = max(dot(dir, sunDir), 0.0);
    color += uSunColor * (pow(sun, 900.0) * 6.0 + pow(sun, 12.0) * 0.35 + pow(sun, 3.0) * 0.12);
    if (uClouds > 0.0 && h > 0.0) {
        vec2 uv = dir.xz / (h + 0.12) * 1.4 + vec2(TIME * 0.012, TIME * 0.004);
        float c = smoothstep(0.48, 0.85, fbm(uv));
        vec3 cloudColor = mix(uHorizon * 1.08, vec3(1.0), 0.35) + uSunColor * pow(sun, 4.0) * 0.6;
        color = mix(color, cloudColor, c * uClouds * smoothstep(0.0, 0.25, h));
    }
    s.baseColor = max((color - uSkyFogColor * uSkyFogAmount) / max(1.0 - uSkyFogAmount, 0.05), vec3(0.0));
}
`,
    wgsl: `
struct BrioParameters {
    uTop: vec3f, uHorizon: vec3f, uGround: vec3f, uSunColor: vec3f, uSunDir: vec3f, uClouds: f32,
    uSkyFogColor: vec3f, uSkyFogAmount: f32,
};
${wgslNoise(127.1, 311.7)}
${wgslFbm(5, 2.03, "vec2f(0.0)")}
fn surface(s: ptr<function, BrioSurface>) {
    let dir = normalize((*s).worldPosition - CAMERA_POSITION);
    let h = dir.y;
    var color: vec3f;
    if (h > 0.0) { color = mix(parameters.uHorizon, parameters.uTop, pow(clamp(h * 1.6, 0.0, 1.0), 0.6)); }
    else { color = mix(parameters.uHorizon, parameters.uGround, clamp(-h * 4.0, 0.0, 1.0)); }
    let sun = max(dot(dir, normalize(parameters.uSunDir)), 0.0);
    color += parameters.uSunColor * (pow(sun, 900.0) * 6.0 + pow(sun, 12.0) * 0.35 + pow(sun, 3.0) * 0.12);
    if (parameters.uClouds > 0.0 && h > 0.0) {
        let uv = dir.xz / (h + 0.12) * 1.4 + vec2f(TIME * 0.012, TIME * 0.004);
        let c = smoothstep(0.48, 0.85, fbm(uv));
        let cloudColor = mix(parameters.uHorizon * 1.08, vec3f(1.0), 0.35) + parameters.uSunColor * pow(sun, 4.0) * 0.6;
        color = mix(color, cloudColor, c * parameters.uClouds * smoothstep(0.0, 0.25, h));
    }
    let amount = parameters.uSkyFogAmount;
    (*s).baseColor = max((color - parameters.uSkyFogColor * amount) / max(1.0 - amount, 0.05), vec3f(0.0));
}
`,
};

/**
 * The vertex hook of GPU particles: `particle(seed, random, life, size)` of the effect returns the world position and
 * writes the size and the life in [0, 1]. The quad faces the camera.
 */
export const gpuParticleVertex = (effect: ParticleEffect): Hook => ({
    glsl: `
uniform float uSize;
${effect.glsl}
void vertex(inout vec3 position, inout vec3 normal) {
    vec2 corner = normal.xy;
    float rnd = normal.z;
    float life;
    float size;
    vec3 center = particle(position, rnd, life, size);
    vec3 toCamera = normalize(CAMERA_POSITION - center);
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCamera));
    vec3 up = cross(toCamera, right);
    position = center + (right * corner.x + up * corner.y) * size * uSize;
    // Life packed as a direction for the fragment hook (normalized there): x / y = life
    normal = vec3(life, 1.0, rnd);
}
`,
    wgsl: `
struct BrioParameters { uSize: f32, ${effect.fields} };
${effect.wgsl}
fn vertex(position: ptr<function, vec3f>, normal: ptr<function, vec3f>) {
    let corner = (*normal).xy;
    let rnd = (*normal).z;
    var life: f32;
    var size: f32;
    let center = particle(*position, rnd, &life, &size);
    let toCamera = normalize(CAMERA_POSITION - center);
    let right = normalize(cross(vec3f(0.0, 1.0, 0.0), toCamera));
    let up = cross(toCamera, right);
    *position = center + (right * corner.x + up * corner.y) * size * parameters.uSize;
    *normal = vec3f(life, 1.0, rnd);
}
`,
});

/**
 * CPU billboard particles: a pool of quad objects whose orientation comes from two camera vectors shared by every
 * particle of a material (uniforms updated once per frame). Positions, sizes and fades are simulated in JavaScript, the
 * way small engines and most hand-written effects do it: one draw call per particle.
 */
export const BILLBOARD_VERTEX: Hook = {
    glsl: `
uniform vec3 uCamRight;
uniform vec3 uCamUp;
void vertex(inout vec3 position, inout vec3 normal) {
    position = uCamRight * position.x + uCamUp * position.y;
    normal = normalize(cross(uCamRight, uCamUp));
}
`,
    wgsl: `
struct BrioParameters { uCamRight: vec3f, uCamUp: vec3f };
fn vertex(position: ptr<function, vec3f>, normal: ptr<function, vec3f>) {
    *position = parameters.uCamRight * (*position).x + parameters.uCamUp * (*position).y;
    *normal = normalize(cross(parameters.uCamRight, parameters.uCamUp));
}
`,
};
