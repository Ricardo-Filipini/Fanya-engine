/**
 * Pure deterministic terrain & ocean heightfield shared between Render (SkyOceanEnvironment)
 * and Physics (PhysicsWorld) to guarantee zero visual/collision divergence.
 */

export type WorldZone = 'land' | 'water' | 'air' | 'space';

function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * (valueNoise(x * freq, z * freq) * 2 - 1);
    freq *= 2.02;
    amp *= 0.5;
  }
  return value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Shared Gerstner-inspired ocean surface elevation at (x, z, time). */
export function sampleWaterHeight(x: number, z: number, time: number, roughness = 0.35): number {
  const amp = 0.25 + roughness * 1.1;
  const w1 = Math.sin(x * 0.14 + time * 1.35) * amp * 0.55;
  const w2 = Math.cos(z * 0.11 - time * 1.05 + x * 0.04) * amp * 0.45;
  const w3 = Math.sin((x - z) * 0.27 + time * 2.1) * amp * 0.18;
  return w1 + w2 + w3;
}

/** Deterministic ground elevation for each scenario biome. */
export function sampleTerrainHeight(scenarioId: string, x: number, z: number): number {
  if (scenarioId === 'sc_orbital_sector') {
    return -120;
  }

  if (scenarioId === 'sc_neon_alpine') {
    // Smooth alpine circuit loop (oval track centered at origin)
    const rx = x / 46;
    const rz = z / 60;
    const ellipseDist = Math.abs(Math.sqrt(rx * rx + rz * rz) - 1);
    const roadFlat = 1 - smoothstep(0.08, 0.24, ellipseDist);
    const hills = fbm(x * 0.022, z * 0.022, 4) * 14 + 3.2;
    const trackElevation = 2.0 + Math.sin(z * 0.045) * 1.4;
    const mountainRing = smoothstep(70, 125, Math.hypot(x, z)) * (16 + Math.max(0, fbm(x * 0.04, z * 0.04, 3)) * 24);
    return trackElevation * roadFlat + hills * (1 - roadFlat) + mountainRing;
  }

  if (scenarioId === 'sc_storm_archipelago') {
    // Dramatic ocean basin with volcanic islands
    const d1 = Math.hypot(x + 34, z + 20);
    const d2 = Math.hypot(x - 42, z + 38);
    const d3 = Math.hypot(x - 8, z + 56);
    const d4 = Math.hypot(x + 56, z - 28);
    const i1 = Math.max(0, 1 - d1 / 22) ** 2 * 14;
    const i2 = Math.max(0, 1 - d2 / 26) ** 2 * 22;
    const i3 = Math.max(0, 1 - d3 / 18) ** 2 * 12;
    const i4 = Math.max(0, 1 - d4 / 16) ** 2 * 9;
    const ridge = fbm(x * 0.05 + 4.1, z * 0.05 - 2.3, 3) * 3.2;
    return -5.8 + i1 + i2 + i3 + i4 + ridge * (Math.max(i1, i2, i3, i4) > 0.5 ? 1 : 0.25);
  }

  // Default: sc_vale_coast (Terra, Mar & Espaço seamless sandbox)
  // East side (+X > 26) slopes into harbor & open sea; north (-Z < -30) rises into dragon mountain;
  // Center plaza (0, 8) & launchpad (-30, 18) stay cleanly leveled.
  const baseNoise = fbm(x * 0.018 + 1.4, z * 0.018 - 0.8, 4) * 7.5;
  const harborSlope = smoothstep(14, 52, x) * -13.5;
  const northPeakDist = Math.hypot((x - 24) * 0.85, (z + 62) * 0.85);
  const dragonPeak = Math.max(0, 1 - northPeakDist / 48) ** 1.8 * 29;
  const westRidge = smoothstep(32, 95, -x) * (10 + Math.max(0, fbm(x * 0.03, z * 0.03, 3)) * 18);
  const southCoast = smoothstep(42, 85, z) * -10;

  let h = 3.2 + baseNoise * 0.45 + harborSlope + dragonPeak + westRidge + southCoast;

  // Flatten Solar Plaza & spawn area around (0, 6)
  const plazaBlend = 1 - smoothstep(10, 22, Math.hypot(x, z - 4));
  h = h * (1 - plazaBlend) + 3.0 * plazaBlend;

  // Flatten Orc camp (-6, -34)
  const campBlend = 1 - smoothstep(10, 20, Math.hypot(x + 6, z + 34));
  h = h * (1 - campBlend) + 4.4 * campBlend;

  // Flatten Starfighter Launchpad (-30, 18)
  const padBlend = 1 - smoothstep(8, 16, Math.hypot(x + 30, z - 18));
  h = h * (1 - padBlend) + 5.0 * padBlend;

  // Gently clear harbor channel around (44, 22)
  const harborBlend = 1 - smoothstep(14, 28, Math.hypot(x - 44, z - 22));
  h = h * (1 - harborBlend) + -4.5 * harborBlend;

  return h;
}

export function sampleTerrainNormal(scenarioId: string, x: number, z: number): [number, number, number] {
  const eps = 0.8;
  const hL = sampleTerrainHeight(scenarioId, x - eps, z);
  const hR = sampleTerrainHeight(scenarioId, x + eps, z);
  const hD = sampleTerrainHeight(scenarioId, x, z - eps);
  const hU = sampleTerrainHeight(scenarioId, x, z + eps);
  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

export function sampleZone(
  scenarioId: string,
  x: number,
  y: number,
  z: number,
  waterLevel = 0,
  spaceAltitude = 54,
): WorldZone {
  if (scenarioId === 'sc_orbital_sector' || y >= spaceAltitude) return 'space';
  const ground = sampleTerrainHeight(scenarioId, x, z);
  if (scenarioId !== 'sc_neon_alpine' && ground < waterLevel - 0.15 && y <= waterLevel + 1.2) {
    return 'water';
  }
  if (y > ground + 3.2) return 'air';
  return 'land';
}
