import type { EcsWorld, EntityRecord } from '../core/ecs/EcsWorld';
import type { ElementType, Faction, ScenarioBlueprint } from '../core/schemas';
import {
  sampleTerrainHeight,
  sampleTerrainNormal,
  sampleWaterHeight,
  sampleZone,
  type WorldZone,
} from './TerrainHeightfield';

export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.05;
const MAX_TICKS_PER_FRAME = 4;

export interface PhysicsEntityInput {
  /** Desired world-space or forward/right movement (-1..1). */
  moveX: number;
  moveZ: number;
  /** Optional turning input (-1 right .. +1 left, or -1 left .. +1 right depending on caller; here +1 = turn left / CCW, -1 = turn right / CW). */
  steer?: number;
  /** Optional throttle (-1..1) for vehicles. */
  throttle?: number;
  /** Optional vertical thrust (-1..1) for flying players & spaceships. */
  vertical?: number;
  /** Jump / ascend button held. */
  jump: boolean;
  /** Sprint / boost / turbo held. */
  boost: boolean;
  /** Optional explicit facing yaw override for camera-aligned human movement. */
  desiredYaw?: number;
  /** Optional brake / drift state for wheeled vehicles. */
  drift?: boolean;
}

export interface BoostPad {
  x: number;
  z: number;
  radius: number;
  boostSpeed: number;
  dirX?: number;
  dirZ?: number;
}

export interface Projectile {
  id: string;
  ownerId: string;
  faction: Faction;
  element: ElementType;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  damage: number;
  ttl: number;
  maxTtl: number;
  gravityScale: number;
  isHeavyImpact: boolean;
  color?: string;
}

export interface ProjectileHit {
  projectile: Projectile;
  targetId: string | null;
  x: number;
  y: number;
  z: number;
  surface: 'entity' | 'terrain' | 'water';
}

export interface PhysicsStepResult {
  ticks: number;
  hits: ProjectileHit[];
  boostedEntityIds: string[];
  zones: Map<string, WorldZone>;
}

/** O(1) uniform spatial hash grid for broadphase neighbor and CCD queries. */
export class SpatialGrid {
  readonly cellSize: number;
  private buckets = new Map<string, string[]>();

  constructor(cellSize = 12) {
    this.cellSize = Math.max(2, cellSize);
  }

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  clear(): void {
    this.buckets.clear();
  }

  insert(id: string, x: number, z: number, radius = 0): void {
    const minX = Math.floor((x - radius) / this.cellSize);
    const maxX = Math.floor((x + radius) / this.cellSize);
    const minZ = Math.floor((z - radius) / this.cellSize);
    const maxZ = Math.floor((z + radius) / this.cellSize);
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        const k = this.key(cx, cz);
        let list = this.buckets.get(k);
        if (!list) {
          list = [];
          this.buckets.set(k, list);
        }
        list.push(id);
      }
    }
  }

  queryRadius(x: number, z: number, radius: number): string[] {
    const minX = Math.floor((x - radius) / this.cellSize);
    const maxX = Math.floor((x + radius) / this.cellSize);
    const minZ = Math.floor((z - radius) / this.cellSize);
    const maxZ = Math.floor((z + radius) / this.cellSize);
    const seen = new Set<string>();
    const out: string[] = [];
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        const list = this.buckets.get(this.key(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const id = list[i];
          if (!seen.has(id)) {
            seen.add(id);
            out.push(id);
          }
        }
      }
    }
    return out;
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

function normalizeAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

function lerpAngle(a: number, b: number, t: number): number {
  return normalizeAngle(a + normalizeAngle(b - a) * clamp(t, 0, 1));
}

function isFriendly(a: Faction, b: Faction): boolean {
  if (a === b) return true;
  if (a === 'allies' && b === 'neutral') return true;
  if (b === 'allies' && a === 'neutral') return true;
  return false;
}

function segmentPointDistSq(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  px: number,
  py: number,
  pz: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq < 1e-8) {
    return (px - ax) ** 2 + (py - ay) ** 2 + (pz - az) ** 2;
  }
  const t = clamp(((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / lenSq, 0, 1);
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const cz = az + abz * t;
  return (px - cx) ** 2 + (py - cy) ** 2 + (pz - cz) ** 2;
}

export class PhysicsWorld {
  readonly fixedDt = FIXED_DT;
  readonly maxFrameDt = MAX_FRAME_DT;
  readonly grid = new SpatialGrid(12);

  private accumulator = 0;
  private simTime = 0;
  private projectiles: Projectile[] = [];
  private boostPads: BoostPad[] = [];
  private projSeq = 0;

  reset(): void {
    this.accumulator = 0;
    this.simTime = 0;
    this.projectiles = [];
    this.boostPads = [];
    this.grid.clear();
  }

  getSimTime(): number {
    return this.simTime;
  }

  setBoostPads(pads: BoostPad[]): void {
    this.boostPads = pads.map((p) => ({ ...p }));
  }

  getBoostPads(): readonly BoostPad[] {
    return this.boostPads;
  }

  /** Builds default boost pads for scenarios (such as the Neon Alpine oval track). */
  configureForScenario(scenario: ScenarioBlueprint): void {
    if (scenario.id === 'sc_neon_alpine') {
      const pads: BoostPad[] = [];
      const count = 8;
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        const x = Math.cos(angle) * 46;
        const z = Math.sin(angle) * 60;
        const tx = -Math.sin(angle) * 46;
        const tz = Math.cos(angle) * 60;
        const len = Math.hypot(tx, tz) || 1;
        pads.push({ x, z, radius: 5.2, boostSpeed: 48, dirX: tx / len, dirZ: tz / len });
      }
      this.boostPads = pads;
    } else if (scenario.id === 'sc_vale_coast') {
      this.boostPads = [{ x: -30, z: 18, radius: 6.5, boostSpeed: 32 }];
    } else {
      this.boostPads = [];
    }
  }

  spawnProjectile(spec: Omit<Projectile, 'id'> & { id?: string }): Projectile {
    const proj: Projectile = {
      ...spec,
      id: spec.id ?? `proj_${++this.projSeq}`,
    };
    this.projectiles.push(proj);
    return proj;
  }

  getProjectiles(): readonly Projectile[] {
    return this.projectiles;
  }

  clearProjectiles(): void {
    this.projectiles = [];
  }

  queryNearby(x: number, z: number, radius: number): string[] {
    return this.grid.queryRadius(x, z, radius);
  }

  step(
    ecs: EcsWorld,
    rawDt: number,
    scenario: ScenarioBlueprint,
    getInput: (entity: EntityRecord) => PhysicsEntityInput | null,
    onProjectileHit?: (hit: ProjectileHit) => void,
  ): PhysicsStepResult {
    const clampedDt = Number.isFinite(rawDt) ? clamp(rawDt, 0, this.maxFrameDt) : 0;
    this.accumulator += clampedDt;

    let ticks = 0;
    const hits: ProjectileHit[] = [];
    const boostedSet = new Set<string>();
    const zones = new Map<string, WorldZone>();

    while (this.accumulator >= this.fixedDt && ticks < MAX_TICKS_PER_FRAME) {
      this.accumulator -= this.fixedDt;
      this.simTime += this.fixedDt;
      const tickRes = this.fixedStep(ecs, this.fixedDt, scenario, getInput);
      for (const h of tickRes.hits) {
        hits.push(h);
        onProjectileHit?.(h);
      }
      for (const id of tickRes.boostedEntityIds) {
        boostedSet.add(id);
      }
      ticks++;
    }

    // Clamp excess accumulator so paused tabs don't backlog forever
    if (this.accumulator > this.fixedDt * MAX_TICKS_PER_FRAME) {
      this.accumulator = 0;
    }

    const waterLevel = ecs.worldLore.physics.waterLevel;
    const spaceAltitude = ecs.worldLore.physics.spaceAltitude;
    for (const entity of ecs.getAllEntities()) {
      zones.set(
        entity.id,
        sampleZone(scenario.id, entity.transform.x, entity.transform.y, entity.transform.z, waterLevel, spaceAltitude),
      );
    }

    return { ticks, hits, boostedEntityIds: Array.from(boostedSet), zones };
  }

  private fixedStep(
    ecs: EcsWorld,
    dt: number,
    scenario: ScenarioBlueprint,
    getInput: (entity: EntityRecord) => PhysicsEntityInput | null,
  ): { hits: ProjectileHit[]; boostedEntityIds: string[] } {
    const entities = ecs.getAllEntities();
    const boostedEntityIds: string[] = [];

    // 1. Rebuild SpatialGrid for O(1) broadphase queries
    this.grid.clear();
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e.kind === 'loot' || e.kind === 'prop') continue;
      if (e.mount?.ridingId) continue;
      if (e.stats && !e.stats.alive) continue;
      this.grid.insert(e.id, e.transform.x, e.transform.z, e.radius);
    }

    const waterLevel = ecs.worldLore.physics.waterLevel;
    const spaceAltitude = ecs.worldLore.physics.spaceAltitude;
    const baseGravity = ecs.worldLore.physics.gravity * scenario.gravityMultiplier;
    const halfBound = Math.max(40, scenario.size * 0.48);
    const maxAltitude = scenario.id === 'sc_orbital_sector' ? 120 : spaceAltitude + 88;
    const minSpaceAlt = scenario.id === 'sc_orbital_sector' ? -999 : spaceAltitude - 12;

    // 2. Integrate each entity according to its physical class & medium
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e.kind === 'prop') continue;

      if (e.kind === 'loot') {
        this.stepLoot(e, dt, scenario, waterLevel, ecs.atmosphere.seaRoughness);
        continue;
      }

      if (e.mount?.ridingId) {
        // Rider follows its mount in pass 4
        continue;
      }

      if (e.stats && !e.stats.alive) {
        this.stepCorpse(e, dt, scenario, baseGravity, waterLevel);
        continue;
      }

      const input = getInput(e);
      const spaceFactor =
        scenario.id === 'sc_orbital_sector'
          ? 1
          : clamp((e.transform.y - minSpaceAlt) / 14, 0, 1);
      const effGravity = baseGravity * (1 - spaceFactor);

      const vehicleClass = e.mount?.vehicleClass;
      if (vehicleClass === 'ship' || e.archetype === 'pirate') {
        this.stepShip(e, dt, input, scenario, waterLevel, ecs.atmosphere.seaRoughness);
      } else if (vehicleClass === 'spaceship' || e.archetype === 'drone') {
        this.stepSpaceship(e, dt, input, scenario, waterLevel, spaceFactor);
      } else if (vehicleClass === 'car' || e.archetype === 'pilot') {
        const hitPad = this.stepCar(e, dt, input, scenario, effGravity, waterLevel);
        if (hitPad) boostedEntityIds.push(e.id);
      } else if (e.canFly) {
        this.stepWingedActor(e, dt, input, scenario, effGravity, waterLevel, spaceFactor);
      } else if (e.kind === 'player') {
        this.stepGroundActor(e, dt, input, scenario, effGravity, waterLevel, spaceFactor);
      } else {
        this.stepStaticItem(e, dt, scenario, effGravity, waterLevel);
      }

      // World boundary clamping
      if (e.transform.x > halfBound) {
        e.transform.x = halfBound;
        e.velocity.vx = Math.min(0, e.velocity.vx);
      } else if (e.transform.x < -halfBound) {
        e.transform.x = -halfBound;
        e.velocity.vx = Math.max(0, e.velocity.vx);
      }
      if (e.transform.z > halfBound) {
        e.transform.z = halfBound;
        e.velocity.vz = Math.min(0, e.velocity.vz);
      } else if (e.transform.z < -halfBound) {
        e.transform.z = -halfBound;
        e.velocity.vz = Math.max(0, e.velocity.vz);
      }
      if (e.transform.y > maxAltitude) {
        e.transform.y = maxAltitude;
        e.velocity.vy = Math.min(0, e.velocity.vy);
      }
      if (scenario.id === 'sc_orbital_sector' && e.transform.y < -60) {
        e.transform.y = -60;
        e.velocity.vy = Math.max(0, e.velocity.vy);
      }
    }

    // 3. Capsule/sphere separation between living actors so characters don't overlap
    this.resolveActorSeparation(ecs, entities, scenario, waterLevel);

    // 4. Sync riders onto mount/vehicle sockets
    this.syncMountedRiders(ecs, entities);

    // 5. Refresh SpatialGrid after positions settle for accurate CCD hit checks
    this.grid.clear();
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e.kind === 'loot' || e.kind === 'prop') continue;
      if (e.mount?.ridingId) continue;
      if (e.stats && !e.stats.alive) continue;
      this.grid.insert(e.id, e.transform.x, e.transform.z, e.radius);
    }

    // 6. CCD sub-stepped projectile simulation
    const hits = this.stepProjectiles(ecs, dt, scenario, waterLevel, baseGravity);

    return { hits, boostedEntityIds };
  }

  private stepLoot(
    e: EntityRecord,
    dt: number,
    scenario: ScenarioBlueprint,
    waterLevel: number,
    roughness: number,
  ): void {
    const groundY = sampleTerrainHeight(scenario.id, e.transform.x, e.transform.z);
    const inSea = scenario.waterEnabled && groundY < waterLevel - 0.1;
    const baseSurface =
      scenario.id === 'sc_orbital_sector'
        ? e.transform.y
        : inSea
          ? sampleWaterHeight(e.transform.x, e.transform.z, this.simTime, roughness) + waterLevel
          : groundY;
    const phase = e.id.charCodeAt(e.id.length - 1) * 0.7;
    if (scenario.id !== 'sc_orbital_sector') {
      e.transform.y = baseSurface + 0.78 + Math.sin(this.simTime * 3.1 + phase) * 0.22;
    } else {
      e.transform.y += Math.sin(this.simTime * 2.2 + phase) * 0.008;
    }
    e.transform.rotY = normalizeAngle(e.transform.rotY + dt * 1.5);
    if (e.loot) {
      e.loot.ttlSec = Math.max(0, e.loot.ttlSec - dt);
    }
  }

  private stepCorpse(
    e: EntityRecord,
    dt: number,
    scenario: ScenarioBlueprint,
    gravity: number,
    waterLevel: number,
  ): void {
    e.velocity.vx *= Math.exp(-8 * dt);
    e.velocity.vz *= Math.exp(-8 * dt);
    e.velocity.vy -= gravity * dt;
    e.transform.x += e.velocity.vx * dt;
    e.transform.y += e.velocity.vy * dt;
    e.transform.z += e.velocity.vz * dt;
    const groundY = sampleTerrainHeight(scenario.id, e.transform.x, e.transform.z);
    const floor = scenario.waterEnabled ? Math.max(groundY, waterLevel - 0.4) : groundY;
    if (e.transform.y < floor) {
      e.transform.y = floor;
      e.velocity.vy = 0;
      e.velocity.onGround = true;
    }
  }

  private stepStaticItem(
    e: EntityRecord,
    dt: number,
    scenario: ScenarioBlueprint,
    gravity: number,
    waterLevel: number,
  ): void {
    if (scenario.id === 'sc_orbital_sector') {
      e.velocity.vx *= Math.exp(-0.5 * dt);
      e.velocity.vy *= Math.exp(-0.5 * dt);
      e.velocity.vz *= Math.exp(-0.5 * dt);
      return;
    }
    e.velocity.vy -= gravity * dt;
    e.transform.y += e.velocity.vy * dt;
    const groundY = sampleTerrainHeight(scenario.id, e.transform.x, e.transform.z);
    const floor = scenario.waterEnabled ? Math.max(groundY, waterLevel) : groundY;
    if (e.transform.y <= floor) {
      e.transform.y = floor;
      e.velocity.vy = 0;
      e.velocity.onGround = true;
    }
  }

  private stepShip(
    e: EntityRecord,
    dt: number,
    input: PhysicsEntityInput | null,
    scenario: ScenarioBlueprint,
    waterLevel: number,
    roughness: number,
  ): void {
    const t = e.transform;
    const v = e.velocity;
    const maxSpeed = (e.mount?.maxSpeed ?? e.stats?.speed ?? 20) * (input?.boost ? 1.45 : 1);

    // Steering + forward thrust
    let steer = 0;
    let throttle = 0;
    if (input) {
      if (input.steer !== undefined || input.throttle !== undefined) {
        steer = input.steer ?? 0;
        throttle = input.throttle ?? 0;
      } else if (input.desiredYaw !== undefined && Math.hypot(input.moveX, input.moveZ) > 0.08) {
        const diff = normalizeAngle(input.desiredYaw - t.rotY);
        steer = clamp(diff * 1.4, -1, 1);
        throttle = clamp(Math.hypot(input.moveX, input.moveZ), 0, 1);
      } else {
        steer = -input.moveX;
        throttle = -input.moveZ;
      }
    }

    const fwdX = Math.sin(t.rotY);
    const fwdZ = Math.cos(t.rotY);
    const forwardSpeed = v.vx * fwdX + v.vz * fwdZ;

    const turnFactor = 0.55 + Math.min(0.65, Math.abs(forwardSpeed) / 14);
    t.rotY = normalizeAngle(t.rotY + steer * 1.35 * turnFactor * dt);

    const nFwdX = Math.sin(t.rotY);
    const nFwdZ = Math.cos(t.rotY);
    const thrustAccel = throttle >= 0 ? throttle * 16 * (input?.boost ? 1.4 : 1) : throttle * 9;
    v.vx += nFwdX * thrustAccel * dt;
    v.vz += nFwdZ * thrustAccel * dt;

    // Water drag & lateral keel resistance
    const drag = Math.exp(-1.55 * dt);
    v.vx *= drag;
    v.vz *= drag;
    const newFwd = v.vx * nFwdX + v.vz * nFwdZ;
    const rightX = -nFwdZ;
    const rightZ = nFwdX;
    const lat = (v.vx * rightX + v.vz * rightZ) * Math.exp(-5.0 * dt);
    const clampedFwd = clamp(newFwd, -maxSpeed * 0.45, maxSpeed);
    v.vx = nFwdX * clampedFwd + rightX * lat;
    v.vz = nFwdZ * clampedFwd + rightZ * lat;

    const nextX = t.x + v.vx * dt;
    const nextZ = t.z + v.vz * dt;
    const nextGround = sampleTerrainHeight(scenario.id, nextX, nextZ);

    // Avoid running ship deep onto dry land
    if (scenario.waterEnabled && nextGround < waterLevel - 0.1) {
      t.x = nextX;
      t.z = nextZ;
    } else if (nextGround < sampleTerrainHeight(scenario.id, t.x, t.z)) {
      // Allow moving toward deeper water
      t.x = nextX;
      t.z = nextZ;
    } else {
      v.vx *= -0.25;
      v.vz *= -0.25;
    }

    // Multi-point buoyancy (bow, stern, port, starboard)
    const halfLen = 3.2 * Math.max(0.7, t.scale * 0.65);
    const halfWid = 1.6 * Math.max(0.7, t.scale * 0.65);
    const hBow = waterLevel + sampleWaterHeight(t.x + nFwdX * halfLen, t.z + nFwdZ * halfLen, this.simTime, roughness);
    const hStern = waterLevel + sampleWaterHeight(t.x - nFwdX * halfLen, t.z - nFwdZ * halfLen, this.simTime, roughness);
    const hStarboard = waterLevel + sampleWaterHeight(t.x + rightX * halfWid, t.z + rightZ * halfWid, this.simTime, roughness);
    const hPort = waterLevel + sampleWaterHeight(t.x - rightX * halfWid, t.z - rightZ * halfWid, this.simTime, roughness);
    const avgWater = (hBow + hStern + hStarboard + hPort) * 0.25;

    const targetY = avgWater + 0.18;
    const springForce = (targetY - t.y) * 24 - v.vy * 4.8;
    v.vy += springForce * dt;
    t.y += v.vy * dt;

    // Pitch & roll response to ocean slope + slight rudder heel
    const targetPitch = clamp(Math.atan2(hStern - hBow, halfLen * 2), -0.35, 0.35);
    const targetRoll = clamp(Math.atan2(hPort - hStarboard, halfWid * 2) - steer * 0.08, -0.38, 0.38);
    t.rotX = lerp(t.rotX, targetPitch, 7.5 * dt);
    t.rotZ = lerp(t.rotZ, targetRoll, 7.5 * dt);

    v.inWater = true;
    v.onGround = false;
  }

  private stepSpaceship(
    e: EntityRecord,
    dt: number,
    input: PhysicsEntityInput | null,
    scenario: ScenarioBlueprint,
    waterLevel: number,
    spaceFactor: number,
  ): void {
    const t = e.transform;
    const v = e.velocity;
    const baseMax = e.mount?.maxSpeed ?? e.stats?.speed ?? 48;
    const boostMult = input?.boost ? 1.75 : 1.0;
    const maxSpeed = baseMax * boostMult;

    let steer = 0;
    let thrust = 0;
    let vert = 0;
    if (input) {
      steer = input.steer !== undefined ? input.steer : -input.moveX;
      thrust = input.throttle !== undefined ? input.throttle : -input.moveZ;
      vert = input.vertical !== undefined ? input.vertical : input.jump ? 1 : 0;
      if (input.desiredYaw !== undefined && Math.hypot(input.moveX, input.moveZ) > 0.1 && input.steer === undefined) {
        steer = clamp(normalizeAngle(input.desiredYaw - t.rotY) * 1.8, -1, 1);
        thrust = Math.max(thrust, Math.hypot(input.moveX, input.moveZ) * 0.9);
      }
    }

    t.rotY = normalizeAngle(t.rotY + steer * 2.15 * dt);
    const fwdX = Math.sin(t.rotY);
    const fwdZ = Math.cos(t.rotY);

    const accel = (34 + spaceFactor * 16) * boostMult;
    v.vx += fwdX * thrust * accel * dt;
    v.vz += fwdZ * thrust * accel * dt;
    v.vy += vert * (24 + spaceFactor * 12) * boostMult * dt;

    // Smooth transition to zero-G low drag at spaceAltitude / orbital sector
    const horizDrag = lerp(2.2, 0.42, spaceFactor);
    const vertDrag = lerp(2.4, 0.55, spaceFactor);
    v.vx *= Math.exp(-horizDrag * dt);
    v.vz *= Math.exp(-horizDrag * dt);
    v.vy *= Math.exp(-vertDrag * dt);

    const speed = Math.hypot(v.vx, v.vy, v.vz);
    if (speed > maxSpeed) {
      const s = maxSpeed / speed;
      v.vx *= s;
      v.vy *= s;
      v.vz *= s;
    }

    t.x += v.vx * dt;
    t.y += v.vy * dt;
    t.z += v.vz * dt;

    // Floor clamping in planetary atmosphere so ship never burrows underground
    if (scenario.id !== 'sc_orbital_sector') {
      const groundY = sampleTerrainHeight(scenario.id, t.x, t.z);
      const floor = Math.max(groundY, scenario.waterEnabled ? waterLevel + 0.5 : groundY) + 1.3;
      if (t.y < floor) {
        t.y = floor;
        v.vy = Math.max(0, v.vy);
        v.onGround = true;
      } else {
        v.onGround = false;
      }
    } else {
      v.onGround = false;
    }

    v.inWater = false;
    const targetRoll = clamp(-steer * 0.52, -0.65, 0.65);
    const targetPitch = clamp(-v.vy * 0.025, -0.45, 0.45);
    t.rotZ = lerp(t.rotZ, targetRoll, 7 * dt);
    t.rotX = lerp(t.rotX, targetPitch, 7 * dt);
  }

  private stepCar(
    e: EntityRecord,
    dt: number,
    input: PhysicsEntityInput | null,
    scenario: ScenarioBlueprint,
    gravity: number,
    waterLevel: number,
  ): boolean {
    const t = e.transform;
    const v = e.velocity;
    const maxSpeed = (e.mount?.maxSpeed ?? e.stats?.speed ?? 38) * (input?.boost ? 1.38 : 1);

    let steer = 0;
    let throttle = 0;
    if (input) {
      if (input.steer !== undefined || input.throttle !== undefined) {
        steer = input.steer ?? 0;
        throttle = input.throttle ?? 0;
      } else if (input.desiredYaw !== undefined && Math.hypot(input.moveX, input.moveZ) > 0.1) {
        steer = clamp(normalizeAngle(input.desiredYaw - t.rotY) * 1.9, -1, 1);
        throttle = clamp(Math.hypot(input.moveX, input.moveZ), 0, 1);
      } else {
        steer = -input.moveX;
        throttle = -input.moveZ;
      }
    }

    const fwdX = Math.sin(t.rotY);
    const fwdZ = Math.cos(t.rotY);
    const rightX = -fwdZ;
    const rightZ = fwdX;
    let fwdSpeed = v.vx * fwdX + v.vz * fwdZ;
    let latSpeed = v.vx * rightX + v.vz * rightZ;

    // Arcade drift steering
    const speedNorm = clamp(Math.abs(fwdSpeed) / 14, 0, 1);
    const steerDir = fwdSpeed >= -0.5 ? 1 : -1;
    const isDrifting = Boolean(input?.drift || (input?.boost && Math.abs(steer) > 0.5 && Math.abs(fwdSpeed) > 12));
    const turnRate = (isDrifting ? 2.85 : 2.25) * (0.25 + 0.75 * speedNorm);
    t.rotY = normalizeAngle(t.rotY + steer * turnRate * steerDir * dt);

    const nFwdX = Math.sin(t.rotY);
    const nFwdZ = Math.cos(t.rotY);
    const nRightX = -nFwdZ;
    const nRightZ = nFwdX;

    const accel = throttle >= 0 ? 32 * (input?.boost ? 1.5 : 1) : 24;
    fwdSpeed += throttle * accel * dt;

    // Boost pads!
    let hitPad = false;
    for (let i = 0; i < this.boostPads.length; i++) {
      const pad = this.boostPads[i];
      if (Math.hypot(t.x - pad.x, t.z - pad.z) <= pad.radius) {
        fwdSpeed = Math.max(fwdSpeed, pad.boostSpeed);
        hitPad = true;
      }
    }

    const rollingDrag = Math.abs(throttle) < 0.05 ? 2.6 : 0.85;
    fwdSpeed *= Math.exp(-rollingDrag * dt);
    const grip = isDrifting ? 2.8 : 9.2;
    latSpeed *= Math.exp(-grip * dt);
    fwdSpeed = clamp(fwdSpeed, -maxSpeed * 0.4, maxSpeed);

    v.vx = nFwdX * fwdSpeed + nRightX * latSpeed;
    v.vz = nFwdZ * fwdSpeed + nRightZ * latSpeed;

    // Water resistance on coastal sandbars
    const groundY = sampleTerrainHeight(scenario.id, t.x, t.z);
    if (scenario.waterEnabled && groundY < waterLevel - 0.35) {
      v.vx *= Math.exp(-3.2 * dt);
      v.vz *= Math.exp(-3.2 * dt);
      v.inWater = true;
    } else {
      v.inWater = false;
    }

    if (input?.jump && v.onGround) {
      v.vy = 7.5;
      v.onGround = false;
    }

    v.vy -= gravity * dt;
    t.x += v.vx * dt;
    t.y += v.vy * dt;
    t.z += v.vz * dt;

    const newGround = sampleTerrainHeight(scenario.id, t.x, t.z);
    const floorY = scenario.waterEnabled && newGround < waterLevel - 0.4 ? waterLevel - 0.35 : newGround;
    if (t.y <= floorY + 0.05) {
      t.y = floorY;
      v.vy = 0;
      v.onGround = true;
    } else {
      v.onGround = false;
    }

    // Align chassis pitch/roll with terrain normal
    const [nx, ny, nz] = sampleTerrainNormal(scenario.id, t.x, t.z);
    const slopeFwd = -(nx * nFwdX + nz * nFwdZ) / Math.max(0.2, ny);
    const slopeRight = (nx * nRightX + nz * nRightZ) / Math.max(0.2, ny);
    t.rotX = lerp(t.rotX, clamp(Math.atan(slopeFwd), -0.45, 0.45), 10 * dt);
    t.rotZ = lerp(t.rotZ, clamp(Math.atan(slopeRight) - steer * (isDrifting ? 0.14 : 0.07), -0.45, 0.45), 10 * dt);

    return hitPad;
  }

  private stepWingedActor(
    e: EntityRecord,
    dt: number,
    input: PhysicsEntityInput | null,
    scenario: ScenarioBlueprint,
    gravity: number,
    waterLevel: number,
    spaceFactor: number,
  ): void {
    const t = e.transform;
    const v = e.velocity;
    const maxSpeed = (e.mount?.maxSpeed ?? e.stats?.speed ?? 22) * (input?.boost ? 1.55 : 1);

    const mx = input?.moveX ?? 0;
    const mz = input?.moveZ ?? 0;
    const moveLen = Math.hypot(mx, mz);
    const groundY = sampleTerrainHeight(scenario.id, t.x, t.z);
    const floorY = scenario.waterEnabled ? Math.max(groundY, waterLevel + 0.2) : groundY;
    const airborne = t.y > floorY + 1.4 || scenario.id === 'sc_orbital_sector';

    if (moveLen > 0.05) {
      const targetYaw = input?.desiredYaw ?? Math.atan2(mx, mz);
      t.rotY = lerpAngle(t.rotY, targetYaw, (airborne ? 5.2 : 8.5) * dt);
      const speedTarget = maxSpeed * Math.min(1, moveLen);
      v.vx = lerp(v.vx, (mx / moveLen) * speedTarget, 5.5 * dt);
      v.vz = lerp(v.vz, (mz / moveLen) * speedTarget, 5.5 * dt);
    } else {
      const drag = airborne ? lerp(2.8, 0.55, spaceFactor) : 9.0;
      v.vx *= Math.exp(-drag * dt);
      v.vz *= Math.exp(-drag * dt);
    }

    const vertInput = input?.vertical !== undefined ? input.vertical : input?.jump ? 1 : 0;
    if (vertInput > 0.05 || airborne) {
      // Smooth powered flight
      const climbRate = maxSpeed * 0.65 * (input?.boost ? 1.35 : 1);
      if (Math.abs(vertInput) > 0.05) {
        v.vy = lerp(v.vy, vertInput * climbRate, 4.5 * dt);
      } else {
        // Hover damping in air/space instead of plummeting
        const hoverDrag = lerp(3.4, 0.6, spaceFactor);
        v.vy *= Math.exp(-hoverDrag * dt);
        if (spaceFactor < 0.4) {
          v.vy -= Math.max(0, gravity * 0.08) * dt;
        }
      }
      v.onGround = false;
    } else {
      v.vy -= gravity * dt;
    }

    t.x += v.vx * dt;
    t.y += v.vy * dt;
    t.z += v.vz * dt;

    if (scenario.id !== 'sc_orbital_sector') {
      const newGround = sampleTerrainHeight(scenario.id, t.x, t.z);
      const newFloor = scenario.waterEnabled ? Math.max(newGround, waterLevel + 0.1) : newGround;
      if (t.y <= newFloor) {
        t.y = newFloor;
        v.vy = 0;
        v.onGround = true;
      }
    }

    v.inWater = scenario.waterEnabled && scenario.id !== 'sc_orbital_sector' && groundY < waterLevel - 0.1 && t.y <= waterLevel + 0.6;

    const lateralTurn = input?.steer ?? 0;
    t.rotX = lerp(t.rotX, airborne ? clamp(-v.vy * 0.025, -0.4, 0.4) : 0, 7 * dt);
    t.rotZ = lerp(t.rotZ, airborne ? clamp(-lateralTurn * 0.35, -0.45, 0.45) : 0, 7 * dt);
  }

  private stepGroundActor(
    e: EntityRecord,
    dt: number,
    input: PhysicsEntityInput | null,
    scenario: ScenarioBlueprint,
    gravity: number,
    waterLevel: number,
    spaceFactor: number,
  ): void {
    const t = e.transform;
    const v = e.velocity;
    const baseSpeed = e.mount?.maxSpeed ?? e.stats?.speed ?? 9.5;
    const sprintMult = input?.boost ? 1.55 : 1.0;
    const groundHere = sampleTerrainHeight(scenario.id, t.x, t.z);
    const inConductiveWater =
      scenario.waterEnabled &&
      scenario.id !== 'sc_orbital_sector' &&
      groundHere < waterLevel - 0.18 &&
      t.y <= waterLevel + 0.65;
    const swimMult = inConductiveWater ? 0.68 : 1.0;
    const maxSpeed = baseSpeed * sprintMult * swimMult;

    const mx = input?.moveX ?? 0;
    const mz = input?.moveZ ?? 0;
    const moveLen = Math.hypot(mx, mz);

    if (moveLen > 0.05) {
      const dirX = mx / moveLen;
      const dirZ = mz / moveLen;
      const targetYaw = input?.desiredYaw ?? Math.atan2(dirX, dirZ);
      t.rotY = lerpAngle(t.rotY, targetYaw, 11.5 * dt);

      // Slope clamping: slow climbing on steep cliffs (> 50 deg)
      let slopeMult = 1.0;
      if (scenario.id !== 'sc_orbital_sector' && !inConductiveWater && spaceFactor < 0.3) {
        const aheadY = sampleTerrainHeight(scenario.id, t.x + dirX * 1.1, t.z + dirZ * 1.1);
        const slope = (aheadY - groundHere) / 1.1;
        if (slope > 1.35) {
          slopeMult = 0.08;
        } else if (slope > 0.6) {
          slopeMult = lerp(1.0, 0.35, (slope - 0.6) / 0.75);
        }
      }

      const desiredSpeed = maxSpeed * Math.min(1, moveLen) * slopeMult;
      const accel = v.onGround || inConductiveWater ? 14 : 6.5;
      v.vx = lerp(v.vx, dirX * desiredSpeed, accel * dt);
      v.vz = lerp(v.vz, dirZ * desiredSpeed, accel * dt);
    } else {
      const friction = spaceFactor > 0.5 ? 1.0 : v.onGround ? 12.0 : inConductiveWater ? 5.0 : 2.5;
      v.vx *= Math.exp(-friction * dt);
      v.vz *= Math.exp(-friction * dt);
    }

    if (spaceFactor > 0.5) {
      // Zero-G float motion when player enters orbital sector / spaceAltitude
      const vertInput = input?.vertical !== undefined ? input.vertical : input?.jump ? 1 : 0;
      v.vy = lerp(v.vy, vertInput * 12, 3.0 * dt);
      v.vy *= Math.exp(-0.9 * dt);
      v.onGround = false;
    } else if (inConductiveWater) {
      // Swim buoyancy keeps player at water surface
      const targetSwimY = waterLevel - 0.45;
      v.vy += ((targetSwimY - t.y) * 18 - v.vy * 4.5) * dt;
      if (input?.jump) {
        v.vy = Math.max(v.vy, 6.2);
      }
      v.onGround = false;
    } else {
      if (input?.jump && v.onGround) {
        v.vy = 9.2;
        v.onGround = false;
      }
      v.vy -= gravity * dt;
    }

    t.x += v.vx * dt;
    t.y += v.vy * dt;
    t.z += v.vz * dt;

    if (scenario.id !== 'sc_orbital_sector') {
      const newGround = sampleTerrainHeight(scenario.id, t.x, t.z);
      if (t.y <= newGround) {
        t.y = newGround;
        v.vy = 0;
        v.onGround = true;
      } else {
        v.onGround = false;
      }
    } else {
      v.onGround = false;
    }

    v.inWater =
      scenario.waterEnabled &&
      scenario.id !== 'sc_orbital_sector' &&
      sampleTerrainHeight(scenario.id, t.x, t.z) < waterLevel - 0.15 &&
      t.y <= waterLevel + 0.55;

    t.rotX = lerp(t.rotX, 0, 10 * dt);
    t.rotZ = lerp(t.rotZ, 0, 10 * dt);
  }

  private resolveActorSeparation(
    ecs: EcsWorld,
    entities: EntityRecord[],
    scenario: ScenarioBlueprint,
    waterLevel: number,
  ): void {
    const processed = new Set<string>();
    for (let i = 0; i < entities.length; i++) {
      const a = entities[i];
      if (a.kind === 'loot' || a.kind === 'prop') continue;
      if (a.mount?.ridingId) continue;
      if (a.stats && !a.stats.alive) continue;

      const neighbors = this.grid.queryRadius(a.transform.x, a.transform.z, a.radius + 5.0);
      for (let j = 0; j < neighbors.length; j++) {
        const nid = neighbors[j];
        if (nid === a.id) continue;
        const pairKey = a.id < nid ? `${a.id}|${nid}` : `${nid}|${a.id}`;
        if (processed.has(pairKey)) continue;
        processed.add(pairKey);

        const b = ecs.getEntity(nid);
        if (!b || b.mount?.ridingId) continue;
        if (b.stats && !b.stats.alive) continue;

        // Vertical separation check so flyers pass cleanly over ground actors
        const vertGap = Math.abs(a.transform.y + a.height * 0.5 - (b.transform.y + b.height * 0.5));
        if (vertGap > Math.max(a.height, b.height) * 0.95) continue;

        const dx = b.transform.x - a.transform.x;
        const dz = b.transform.z - a.transform.z;
        const dist = Math.hypot(dx, dz);
        const minDist = a.radius + b.radius;
        if (dist >= minDist) continue;

        const nx = dist > 0.001 ? dx / dist : 1;
        const nz = dist > 0.001 ? dz / dist : 0;
        const overlap = minDist - dist;

        const aHeavy = a.mount?.isVehicle ? 0.15 : 0.5;
        const bHeavy = b.mount?.isVehicle ? 0.15 : 0.5;
        const total = aHeavy + bHeavy;
        const pushA = (aHeavy / total) * overlap;
        const pushB = (bHeavy / total) * overlap;

        a.transform.x -= nx * pushA;
        a.transform.z -= nz * pushA;
        b.transform.x += nx * pushB;
        b.transform.z += nz * pushB;

        // Re-snap grounded units smoothly after separation
        if (a.velocity.onGround && scenario.id !== 'sc_orbital_sector') {
          const gy = sampleTerrainHeight(scenario.id, a.transform.x, a.transform.z);
          a.transform.y = Math.max(gy, scenario.waterEnabled ? Math.min(a.transform.y, Math.max(gy, waterLevel)) : gy);
        }
        if (b.velocity.onGround && scenario.id !== 'sc_orbital_sector') {
          const gy = sampleTerrainHeight(scenario.id, b.transform.x, b.transform.z);
          b.transform.y = Math.max(gy, scenario.waterEnabled ? Math.min(b.transform.y, Math.max(gy, waterLevel)) : gy);
        }
      }
    }
  }

  private syncMountedRiders(ecs: EcsWorld, entities: EntityRecord[]): void {
    for (let i = 0; i < entities.length; i++) {
      const rider = entities[i];
      const mountId = rider.mount?.ridingId;
      if (!mountId) continue;
      const mount = ecs.getEntity(mountId);
      if (!mount) {
        rider.mount!.ridingId = null;
        continue;
      }
      const fwdX = Math.sin(mount.transform.rotY);
      const fwdZ = Math.cos(mount.transform.rotY);
      const seatOffset =
        mount.mount?.seatSocket === 'pilot_socket'
          ? { y: mount.height * 0.45, fwd: mount.mount.vehicleClass === 'car' ? -0.1 : 0.25 }
          : { y: mount.height * 0.68, fwd: 0.05 };

      rider.transform.x = mount.transform.x + fwdX * seatOffset.fwd;
      rider.transform.y = mount.transform.y + seatOffset.y;
      rider.transform.z = mount.transform.z + fwdZ * seatOffset.fwd;
      rider.transform.rotY = mount.transform.rotY;
      rider.transform.rotX = mount.transform.rotX * 0.5;
      rider.transform.rotZ = mount.transform.rotZ * 0.5;
      rider.velocity.vx = mount.velocity.vx;
      rider.velocity.vy = mount.velocity.vy;
      rider.velocity.vz = mount.velocity.vz;
      rider.velocity.onGround = mount.velocity.onGround;
      rider.velocity.inWater = mount.velocity.inWater;
    }
  }

  private stepProjectiles(
    ecs: EcsWorld,
    dt: number,
    scenario: ScenarioBlueprint,
    waterLevel: number,
    baseGravity: number,
  ): ProjectileHit[] {
    const hits: ProjectileHit[] = [];
    const friendlyFire = ecs.worldLore.physics.friendlyFire;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      proj.ttl -= dt;
      if (proj.ttl <= 0) {
        this.projectiles.splice(i, 1);
        continue;
      }

      const speed = Math.hypot(proj.vx, proj.vy, proj.vz);
      const subSteps = Math.max(1, Math.min(4, Math.ceil((speed * dt) / Math.max(0.45, proj.radius * 0.75))));
      const subDt = dt / subSteps;
      let impacted = false;

      for (let s = 0; s < subSteps && !impacted; s++) {
        const prevX = proj.x;
        const prevY = proj.y;
        const prevZ = proj.z;

        if (scenario.id !== 'sc_orbital_sector' && proj.gravityScale > 0) {
          proj.vy -= baseGravity * proj.gravityScale * subDt;
        }
        proj.x += proj.vx * subDt;
        proj.y += proj.vy * subDt;
        proj.z += proj.vz * subDt;

        // Broadphase neighbor query along swept step
        const midX = (prevX + proj.x) * 0.5;
        const midZ = (prevZ + proj.z) * 0.5;
        const sweepHalf = Math.hypot(proj.x - prevX, proj.z - prevZ) * 0.5;
        const candidates = this.grid.queryRadius(midX, midZ, sweepHalf + proj.radius + 3.2);

        for (let c = 0; c < candidates.length; c++) {
          const target = ecs.getEntity(candidates[c]);
          if (!target || target.id === proj.ownerId) continue;
          if (target.stats && !target.stats.alive) continue;
          if (target.mount?.riderId === proj.ownerId) continue;
          if (!friendlyFire && isFriendly(proj.faction, target.faction)) continue;
          if (target.kind === 'item' && !target.mount?.isVehicle) continue;

          const hitRadius = target.radius + proj.radius + 0.35;
          const distSq = segmentPointDistSq(
            prevX,
            prevY,
            prevZ,
            proj.x,
            proj.y,
            proj.z,
            target.transform.x,
            target.transform.y + target.height * 0.5,
            target.transform.z,
          );
          if (distSq <= hitRadius * hitRadius) {
            hits.push({
              projectile: proj,
              targetId: target.id,
              x: proj.x,
              y: proj.y,
              z: proj.z,
              surface: 'entity',
            });
            impacted = true;
            break;
          }
        }

        if (impacted) break;

        // Terrain / water collision
        if (scenario.id !== 'sc_orbital_sector') {
          const groundY = sampleTerrainHeight(scenario.id, proj.x, proj.z);
          if (proj.y <= groundY + 0.18) {
            hits.push({
              projectile: proj,
              targetId: null,
              x: proj.x,
              y: groundY + 0.15,
              z: proj.z,
              surface: 'terrain',
            });
            impacted = true;
            break;
          }
          if (scenario.waterEnabled && groundY < waterLevel - 0.15 && proj.y <= waterLevel + 0.1) {
            hits.push({
              projectile: proj,
              targetId: null,
              x: proj.x,
              y: waterLevel + 0.12,
              z: proj.z,
              surface: 'water',
            });
            impacted = true;
            break;
          }
        }
      }

      if (impacted) {
        this.projectiles.splice(i, 1);
      }
    }

    return hits;
  }
}
