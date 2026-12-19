import * as THREE from 'three';

export type ProceduralTexturePreset =
  | 'brushed_metal'
  | 'stone'
  | 'wood'
  | 'cloth'
  | 'runes'
  | 'scales'
  | 'carbon'
  | 'terrain'
  | 'water_normal'
  | 'none';

export interface ProceduralTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

const VALID_PRESETS = new Set<ProceduralTexturePreset>([
  'brushed_metal',
  'stone',
  'wood',
  'cloth',
  'runes',
  'scales',
  'carbon',
  'terrain',
  'water_normal',
  'none',
]);

const TEX_SIZE = 256;
const cache = new Map<ProceduralTexturePreset, ProceduralTextureSet>();

/** Deterministic PRNG (Mulberry32) so textures look consistent and tile cleanly. */
function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2d(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Seamless periodic value noise over period `p`. */
function tileNoise(u: number, v: number, p: number, seed: number): number {
  const x = u * p;
  const y = v * p;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % p) + p) % p;
  const x1 = (x0 + 1) % p;
  const y0 = ((iy % p) + p) % p;
  const y1 = (y0 + 1) % p;
  const a = hash2d(x0, y0, seed);
  const b = hash2d(x1, y0, seed);
  const c = hash2d(x0, y1, seed);
  const d = hash2d(x1, y1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(u, v, p, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function makeCanvas(size = TEX_SIZE): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function finalizeTexture(canvas: HTMLCanvasElement, srgb: boolean, repeat = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 4;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildFallbackSet(): ProceduralTextureSet {
  const c = typeof document !== 'undefined' ? makeCanvas(4) : ({ width: 4, height: 4 } as unknown as HTMLCanvasElement);
  const makeTex = (srgb: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return tex;
  };
  return { map: makeTex(true), bumpMap: makeTex(false), roughnessMap: makeTex(false) };
}

function drawPixels(
  fn: (u: number, v: number, x: number, y: number) => [number, number, number, number, number],
): ProceduralTextureSet {
  const mapC = makeCanvas();
  const bumpC = makeCanvas();
  const roughC = makeCanvas();
  const mapCtx = mapC.getContext('2d');
  const bumpCtx = bumpC.getContext('2d');
  const roughCtx = roughC.getContext('2d');
  if (!mapCtx || !bumpCtx || !roughCtx) {
    return buildFallbackSet();
  }

  const mapImg = mapCtx.createImageData(TEX_SIZE, TEX_SIZE);
  const bumpImg = bumpCtx.createImageData(TEX_SIZE, TEX_SIZE);
  const roughImg = roughCtx.createImageData(TEX_SIZE, TEX_SIZE);
  const md = mapImg.data;
  const bd = bumpImg.data;
  const rd = roughImg.data;

  for (let y = 0; y < TEX_SIZE; y++) {
    const v = y / TEX_SIZE;
    for (let x = 0; x < TEX_SIZE; x++) {
      const u = x / TEX_SIZE;
      const [r, g, b, bump, rough] = fn(u, v, x, y);
      const idx = (y * TEX_SIZE + x) * 4;
      md[idx] = clampByte(r);
      md[idx + 1] = clampByte(g);
      md[idx + 2] = clampByte(b);
      md[idx + 3] = 255;

      const bv = clampByte(bump);
      bd[idx] = bv;
      bd[idx + 1] = bv;
      bd[idx + 2] = bv;
      bd[idx + 3] = 255;

      const rv = clampByte(rough);
      rd[idx] = rv;
      rd[idx + 1] = rv;
      rd[idx + 2] = rv;
      rd[idx + 3] = 255;
    }
  }

  mapCtx.putImageData(mapImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  return {
    map: finalizeTexture(mapC, true),
    bumpMap: finalizeTexture(bumpC, false),
    roughnessMap: finalizeTexture(roughC, false),
  };
}

function buildBrushedMetal(): ProceduralTextureSet {
  return drawPixels((u, v, x, y) => {
    const streak = tileNoise(u * 0.25, v, 64, 11) * 0.65 + tileNoise(u * 0.5, v, 128, 23) * 0.35;
    const fine = tileFbm(u, v, 16, 3, 7);
    const seamY = y === 0 || y === 128 ? -28 : y === 1 || y === 129 ? 14 : 0;
    const seamX = x === 0 || x === 128 ? -20 : 0;
    const panel = Math.min(0, seamX + seamY);
    const lum = 222 + (streak - 0.5) * 32 + (fine - 0.5) * 14 + panel;
    const bump = 128 + (streak - 0.5) * 65 + panel * 2.2;
    const rough = 128 + (1 - streak) * 58 - panel * 1.4;
    return [lum - 2, lum, lum + 4, bump, rough];
  });
}

function buildStone(): ProceduralTextureSet {
  return drawPixels((u, v) => {
    const rows = 4;
    const rowF = v * rows;
    const row = Math.floor(rowF);
    const rv = rowF - row;
    const cols = 3;
    const offset = (row % 2) * 0.5;
    const colF = u * cols + offset;
    const col = Math.floor(colF);
    const cu = colF - col;

    const edgeDist = Math.min(cu, 1 - cu, rv, 1 - rv);
    const jitter = (tileFbm(u, v, 16, 2, 101) - 0.5) * 0.045;
    const mortar = edgeDist + jitter < 0.048 ? 1 : 0;
    const bevel = Math.min(1, Math.max(0, (edgeDist + jitter - 0.042) / 0.075));

    const blockTint = (hash2d(col % cols, row % rows, 77) - 0.5) * 26;
    const grain = tileFbm(u, v, 12, 4, 211);
    const speckle = tileNoise(u, v, 64, 307);

    const lum = mortar
      ? 145 + grain * 24
      : 205 + blockTint + (grain - 0.5) * 36 + (speckle - 0.5) * 18;
    const bump = mortar ? 35 + grain * 20 : 120 + bevel * 78 + (grain - 0.5) * 42;
    const rough = mortar ? 236 : 165 + (1 - grain) * 55;
    return [lum + 2, lum, lum - 3, bump, rough];
  });
}

function buildWood(): ProceduralTextureSet {
  return drawPixels((u, v, x) => {
    const plank = Math.floor(u * 4);
    const pu = (u * 4) % 1;
    const seam = pu < 0.035 || pu > 0.965 ? 1 : 0;
    const warp = tileFbm(u, v, 6, 3, 401 + plank * 19) * 1.4;
    const rings = Math.sin((pu * 14 + warp * 4.5 + plank * 1.7) * Math.PI * 2) * 0.5 + 0.5;
    const fibers = tileNoise(u, v * 0.25, 48, 509);
    const toneShift = (hash2d(plank, 3, 91) - 0.5) * 22;
    const rivet = (x % 64 === 10 || x % 64 === 54) && (Math.abs(v - 0.08) < 0.015 || Math.abs(v - 0.92) < 0.015);

    const lum = seam ? 118 : rivet ? 140 : 206 + toneShift + (rings - 0.5) * 34 + (fibers - 0.5) * 16;
    const bump = seam ? 24 : rivet ? 210 : 128 + (rings - 0.5) * 52 + (fibers - 0.5) * 26;
    const rough = seam ? 240 : rivet ? 95 : 178 + (1 - rings) * 45;
    return [lum + 6, lum, lum - 10, bump, rough];
  });
}

function buildCloth(): ProceduralTextureSet {
  return drawPixels((u, v) => {
    const wx = Math.sin(u * Math.PI * 2 * 48) * 0.5 + 0.5;
    const wy = Math.sin(v * Math.PI * 2 * 48) * 0.5 + 0.5;
    const twill = Math.sin((u + v) * Math.PI * 2 * 24) * 0.5 + 0.5;
    const macro = tileFbm(u, v, 8, 3, 601);
    const weave = wx * 0.4 + wy * 0.4 + twill * 0.2;
    const lum = 220 + (weave - 0.5) * 34 + (macro - 0.5) * 18;
    const bump = 100 + weave * 95;
    const rough = 195 + (1 - weave) * 40;
    return [lum, lum, lum, bump, rough];
  });
}

function buildRunes(): ProceduralTextureSet {
  const mapC = makeCanvas();
  const bumpC = makeCanvas();
  const roughC = makeCanvas();
  const mapCtx = mapC.getContext('2d');
  const bumpCtx = bumpC.getContext('2d');
  const roughCtx = roughC.getContext('2d');
  if (!mapCtx || !bumpCtx || !roughCtx) {
    return buildFallbackSet();
  }

  // Neutral stone/metal base so material.color tints cleanly without darkening blades.
  mapCtx.fillStyle = '#d4dbe6';
  mapCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  bumpCtx.fillStyle = '#707070';
  bumpCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  roughCtx.fillStyle = '#989898';
  roughCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Subtle metallic/stone micro-texture
  const rng = makeRng(2026);
  for (let i = 0; i < 600; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const w = 1 + rng() * 14;
    const shade = 190 + Math.floor(rng() * 48);
    mapCtx.fillStyle = `rgba(${shade},${shade + 2},${shade + 6},0.16)`;
    mapCtx.fillRect(x, y, w, 1.5);
  }

  // Engraved geometric runic circles & ley-lines
  const drawRune = (ctx: CanvasRenderingContext2D, stroke: string, width: number) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const cx = TEX_SIZE * 0.5;
    const cy = TEX_SIZE * 0.5;

    ctx.beginPath();
    ctx.arc(cx, cy, 86, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 56, 0, Math.PI * 2);
    ctx.stroke();

    // Diamond sigil
    ctx.beginPath();
    ctx.moveTo(cx, cy - 110);
    ctx.lineTo(cx + 86, cy);
    ctx.lineTo(cx, cy + 110);
    ctx.lineTo(cx - 86, cy);
    ctx.closePath();
    ctx.stroke();

    // Cross ley-lines (tileable)
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(TEX_SIZE, cy);
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, TEX_SIZE);
    ctx.stroke();

    // Angular arcane glyphs around ring
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const r1 = 56;
      const r2 = 86;
      const rMid = 71;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a + 0.14) * rMid, cy + Math.sin(a + 0.14) * rMid);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }
  };

  drawRune(mapCtx, '#ffffff', 4.5);
  drawRune(mapCtx, '#7dd3fc', 2.0);
  drawRune(bumpCtx, '#f0f0f0', 4.5);
  drawRune(roughCtx, '#1c1c1c', 5.0);

  return {
    map: finalizeTexture(mapC, true),
    bumpMap: finalizeTexture(bumpC, false),
    roughnessMap: finalizeTexture(roughC, false),
  };
}

function buildScales(): ProceduralTextureSet {
  return drawPixels((u, v) => {
    const cols = 10;
    const rows = 10;
    const ry = v * rows;
    const row = Math.floor(ry);
    const fy = ry - row;
    const shift = (row % 2) * 0.5;
    const rx = u * cols + shift;
    const col = Math.floor(rx);
    const fx = rx - col - 0.5;

    // Overlapping rounded dragon/serpent diamond scale shape
    const dist = Math.hypot(fx * 1.15, (fy - 0.35) * 1.05);
    const ridge = Math.max(0, 1 - Math.abs(fx) * 3.8) * (1 - fy) * 0.25;
    const scaleHeight = Math.max(0, Math.min(1, (0.62 - dist) / 0.26));
    const micro = tileFbm(u, v, 24, 2, 709);
    const shade = (hash2d(col % cols, row % rows, 88) - 0.5) * 18;

    const lum = 165 + scaleHeight * 75 + ridge * 38 + shade + (micro - 0.5) * 16;
    const bump = 40 + scaleHeight * 175 + ridge * 45;
    const rough = 210 - scaleHeight * 95 - ridge * 25;
    return [lum, lum, lum, bump, rough];
  });
}

function buildCarbon(): ProceduralTextureSet {
  return drawPixels((u, v) => {
    const cells = 16;
    const cx = Math.floor(u * cells);
    const cy = Math.floor(v * cells);
    const fx = (u * cells) % 1;
    const fy = (v * cells) % 1;
    // 2x2 diagonal twill weave
    const phase = (cx + cy) % 4;
    const horizontal = phase < 2;
    const strand = horizontal ? Math.sin(fy * Math.PI) : Math.sin(fx * Math.PI);
    const micro = horizontal ? Math.sin(fx * Math.PI * 2) * 0.08 : Math.sin(fy * Math.PI * 2) * 0.08;
    const val = strand + micro;

    const base = horizontal ? 185 : 225;
    const lum = base + val * 36;
    const bump = 95 + val * 115;
    const rough = horizontal ? 150 - val * 45 : 95 - val * 35;
    return [lum - 2, lum, lum + 5, bump, rough];
  });
}

function buildTerrain(): ProceduralTextureSet {
  return drawPixels((u, v) => {
    const macro = tileFbm(u, v, 8, 4, 907);
    const detail = tileFbm(u, v, 32, 3, 941);
    const grit = tileNoise(u, v, 96, 977);
    // Bright neutral multiplier so biome vertex colors stay vibrant & painterly
    const lum = 224 + (macro - 0.5) * 42 + (detail - 0.5) * 28 + (grit - 0.5) * 14;
    const bump = 128 + (macro - 0.5) * 70 + (detail - 0.5) * 65;
    const rough = 185 + (1 - detail) * 45;
    return [lum, lum, lum, bump, rough];
  });
}

function buildWaterNormal(): ProceduralTextureSet {
  return drawPixels((u, v) => {
    const w1 = tileFbm(u, v, 8, 4, 1201);
    const w2 = tileFbm(u + 0.37, v + 0.19, 12, 3, 1303);
    const ripple =
      Math.sin((u * 6 + v * 2 + w1 * 0.6) * Math.PI * 2) * 0.25 +
      Math.cos((v * 8 - u * 3 + w2 * 0.5) * Math.PI * 2) * 0.25 +
      0.5;
    const height = ripple * 0.55 + w1 * 0.25 + w2 * 0.2;
    const lum = 210 + height * 45;
    const bump = height * 255;
    const rough = 32 + (1 - height) * 54;
    return [lum - 16, lum - 4, lum, bump, rough];
  });
}

function buildNone(): ProceduralTextureSet {
  return drawPixels((u, v) => {
    const n = tileFbm(u, v, 12, 2, 17);
    const lum = 242 + (n - 0.5) * 14;
    const bump = 128 + (n - 0.5) * 18;
    const rough = 160 + (n - 0.5) * 20;
    return [lum, lum, lum, bump, rough];
  });
}

function generatePreset(preset: ProceduralTexturePreset): ProceduralTextureSet {
  if (typeof document === 'undefined') {
    return buildFallbackSet();
  }
  switch (preset) {
    case 'brushed_metal':
      return buildBrushedMetal();
    case 'stone':
      return buildStone();
    case 'wood':
      return buildWood();
    case 'cloth':
      return buildCloth();
    case 'runes':
      return buildRunes();
    case 'scales':
      return buildScales();
    case 'carbon':
      return buildCarbon();
    case 'terrain':
      return buildTerrain();
    case 'water_normal':
      return buildWaterNormal();
    case 'none':
    default:
      return buildNone();
  }
}

export function getProceduralTextureSet(preset: string): ProceduralTextureSet {
  const key: ProceduralTexturePreset = VALID_PRESETS.has(preset as ProceduralTexturePreset)
    ? (preset as ProceduralTexturePreset)
    : 'none';
  const existing = cache.get(key);
  if (existing) return existing;
  const created = generatePreset(key);
  created.map.userData = { ...created.map.userData, sharedCache: true };
  created.bumpMap.userData = { ...created.bumpMap.userData, sharedCache: true };
  created.roughnessMap.userData = { ...created.roughnessMap.userData, sharedCache: true };
  cache.set(key, created);
  return created;
}

export function disposeTextureCache(): void {
  for (const set of cache.values()) {
    set.map.dispose();
    set.bumpMap.dispose();
    set.roughnessMap.dispose();
  }
  cache.clear();
}
