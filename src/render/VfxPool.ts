import * as THREE from 'three';
import type { ElementType } from '../core/schemas';

export type ElementalReactionKind =
  | 'vapor_explosivo'
  | 'eletrocucao'
  | 'estilhacar'
  | 'choque_termico';

export const ELEMENT_COLORS: Record<ElementType, { core: string; glow: string }> = {
  physical: { core: '#f8fafc', glow: '#94a3b8' },
  fire: { core: '#ffedd5', glow: '#f97316' },
  water: { core: '#e0f2fe', glow: '#0ea5e9' },
  ice: { core: '#f0f9ff', glow: '#38bdf8' },
  lightning: { core: '#ecfeff', glow: '#22d3ee' },
  solar: { core: '#fef3c7', glow: '#f59e0b' },
  shadow: { core: '#e9d5ff', glow: '#9333ea' },
  arcane: { core: '#dbeafe', glow: '#6366f1' },
};

interface ParticleSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  maxAge: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  drag: number;
  startScale: number;
  endScale: number;
  spinX: number;
  spinY: number;
}

interface RingSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  riseSpeed: number;
  spinSpeed: number;
}

interface SlashSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  maxAge: number;
  startRotZ: number;
  sweep: number;
}

interface ProjectileEntry {
  group: THREE.Group;
  core: THREE.Mesh;
  halo: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  haloMat: THREE.MeshBasicMaterial;
  pulsePhase: number;
}

interface MeteorEntry {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  target: THREE.Vector3;
  startPos: THREE.Vector3;
  age: number;
  duration: number;
  delay: number;
  radius: number;
  color: string;
  impacted: boolean;
}

interface BeamEntry {
  group: THREE.Group;
  outerMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

interface AfterimageEntry {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

const MAX_PARTICLES = 180;
const MAX_RINGS = 28;
const MAX_SLASHES = 12;

/**
 * Pre-allocated zero-GC-spike VFX pool for slashes, elemental bursts, elemental reactions,
 * hot-reload confirmation halos, projectiles, meteor strikes, laser beams, and dash afterimages.
 */
export class VfxPool {
  readonly group = new THREE.Group();

  private particles: ParticleSlot[] = [];
  private rings: RingSlot[] = [];
  private slashes: SlashSlot[] = [];
  private projectiles = new Map<string, ProjectileEntry>();
  private meteors: MeteorEntry[] = [];
  private beams: BeamEntry[] = [];
  private afterimages: AfterimageEntry[] = [];

  private particleGeoShard: THREE.OctahedronGeometry;
  private particleGeoSpark: THREE.SphereGeometry;
  private ringGeo: THREE.TorusGeometry;
  private slashGeo: THREE.RingGeometry;
  private projCoreGeo: THREE.SphereGeometry;
  private projHaloGeo: THREE.SphereGeometry;
  private beamGeo: THREE.CylinderGeometry;
  private afterimageGeo: THREE.CapsuleGeometry;

  private elapsed = 0;

  constructor() {
    this.group.name = 'VfxPool';

    this.particleGeoShard = new THREE.OctahedronGeometry(0.24, 0);
    this.particleGeoSpark = new THREE.SphereGeometry(0.16, 6, 5);
    this.ringGeo = new THREE.TorusGeometry(1.0, 0.085, 8, 40);
    this.ringGeo.rotateX(Math.PI * 0.5);

    this.slashGeo = new THREE.RingGeometry(1.35, 2.55, 28, 1, -Math.PI * 0.42, Math.PI * 0.84);
    this.slashGeo.rotateX(-Math.PI * 0.5);

    this.projCoreGeo = new THREE.SphereGeometry(1, 12, 10);
    this.projHaloGeo = new THREE.SphereGeometry(1.65, 12, 10);
    this.beamGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    this.beamGeo.rotateX(Math.PI * 0.5);
    this.beamGeo.translate(0, 0, 0.5);
    this.afterimageGeo = new THREE.CapsuleGeometry(0.42, 0.95, 6, 10);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const geo = i % 2 === 0 ? this.particleGeoShard : this.particleGeoSpark;
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.particles.push({
        mesh,
        mat,
        active: false,
        age: 0,
        maxAge: 0.6,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 0,
        drag: 0.96,
        startScale: 1,
        endScale: 0.1,
        spinX: 0,
        spinY: 0,
      });
    }

    for (let i = 0; i < MAX_RINGS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.ringGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.rings.push({
        mesh,
        mat,
        active: false,
        age: 0,
        maxAge: 0.65,
        startScale: 0.4,
        endScale: 3.6,
        riseSpeed: 0,
        spinSpeed: 2,
      });
    }

    for (let i = 0; i < MAX_SLASHES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.slashGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.slashes.push({
        mesh,
        mat,
        active: false,
        age: 0,
        maxAge: 0.28,
        startRotZ: 0,
        sweep: 1.8,
      });
    }
  }

  private nextParticle(): ParticleSlot | null {
    for (const p of this.particles) {
      if (!p.active) return p;
    }
    // Recycle oldest particle gracefully
    let oldest = this.particles[0];
    for (const p of this.particles) {
      if (p.age > oldest.age) oldest = p;
    }
    return oldest ?? null;
  }

  private nextRing(): RingSlot | null {
    for (const r of this.rings) {
      if (!r.active) return r;
    }
    return this.rings[0] ?? null;
  }

  private nextSlash(): SlashSlot | null {
    for (const s of this.slashes) {
      if (!s.active) return s;
    }
    return this.slashes[0] ?? null;
  }

  private emitRing(
    pos: THREE.Vector3,
    colorHex: string,
    startScale: number,
    endScale: number,
    maxAge: number,
    riseSpeed = 0,
    tiltX = 0,
    tiltZ = 0,
    spinSpeed = 2.0,
  ): void {
    const slot = this.nextRing();
    if (!slot) return;
    slot.active = true;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.riseSpeed = riseSpeed;
    slot.spinSpeed = spinSpeed;
    slot.mat.color.set(colorHex);
    slot.mat.opacity = 0.95;
    slot.mesh.position.copy(pos);
    slot.mesh.rotation.set(tiltX, Math.random() * Math.PI * 2, tiltZ);
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.visible = true;
  }

  private emitParticle(
    pos: THREE.Vector3,
    colorHex: string,
    vx: number,
    vy: number,
    vz: number,
    gravity: number,
    drag: number,
    startScale: number,
    endScale: number,
    maxAge: number,
    additive = true,
  ): void {
    const slot = this.nextParticle();
    if (!slot) return;
    slot.active = true;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.gravity = gravity;
    slot.drag = drag;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.spinX = (Math.random() - 0.5) * 9;
    slot.spinY = (Math.random() - 0.5) * 9;
    slot.mat.color.set(colorHex);
    slot.mat.blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    slot.mat.opacity = additive ? 0.95 : 0.72;
    slot.mesh.position.copy(pos);
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.visible = true;
  }

  spawnSlash(pos: THREE.Vector3, rotY: number, element: ElementType): void {
    const palette = ELEMENT_COLORS[element] ?? ELEMENT_COLORS.physical;
    const slot = this.nextSlash();
    if (slot) {
      slot.active = true;
      slot.age = 0;
      slot.maxAge = 0.28;
      slot.startRotZ = (Math.random() - 0.5) * 0.45;
      slot.sweep = 2.0;
      slot.mat.color.set(palette.glow);
      slot.mat.opacity = 0.92;
      slot.mesh.position.set(pos.x, pos.y + 1.15, pos.z);
      slot.mesh.rotation.set(0.18, rotY - 0.85, slot.startRotZ);
      slot.mesh.scale.setScalar(0.85);
      slot.mesh.visible = true;
    }

    // Crisp trailing elemental sparks along slash arc
    const forward = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY));
    for (let i = 0; i < 10; i++) {
      const spread = (i / 9 - 0.5) * 1.4;
      const sx = Math.sin(rotY + spread) * 2.1;
      const sz = Math.cos(rotY + spread) * 2.1;
      const pPos = new THREE.Vector3(pos.x + sx, pos.y + 1.1 + (Math.random() - 0.5) * 0.4, pos.z + sz);
      this.emitParticle(
        pPos,
        i % 2 === 0 ? palette.core : palette.glow,
        forward.x * (3 + Math.random() * 4) + (Math.random() - 0.5) * 2,
        1.5 + Math.random() * 2.5,
        forward.z * (3 + Math.random() * 4) + (Math.random() - 0.5) * 2,
        -6,
        0.92,
        0.75,
        0.06,
        0.38,
      );
    }
  }

  spawnBurst(pos: THREE.Vector3, element: ElementType, count = 16): void {
    const palette = ELEMENT_COLORS[element] ?? ELEMENT_COLORS.physical;
    this.emitRing(pos, palette.glow, 0.35, 3.2, 0.45, 0.4);
    const n = Math.min(48, Math.max(4, count));
    for (let i = 0; i < n; i++) {
      const theta = Math.random() * Math.PI * 2;
      const elev = Math.random() * 0.85 + 0.1;
      const speed = 3.5 + Math.random() * 8.5;
      this.emitParticle(
        pos,
        i % 3 === 0 ? palette.core : palette.glow,
        Math.cos(theta) * speed * Math.cos(elev),
        Math.sin(elev) * speed + 1.5,
        Math.sin(theta) * speed * Math.cos(elev),
        element === 'water' || element === 'physical' ? -11 : -4,
        0.94,
        0.8 + Math.random() * 0.65,
        0.08,
        0.48 + Math.random() * 0.35,
      );
    }
  }

  spawnReaction(pos: THREE.Vector3, reaction: ElementalReactionKind): void {
    switch (reaction) {
      case 'vapor_explosivo': {
        // Inner fiery shockwave + billowing warm steam plume
        this.emitRing(pos, '#fb923c', 0.4, 6.2, 0.55, 0.8);
        this.emitRing(pos, '#e2e8f0', 0.7, 7.6, 0.82, 2.2);
        for (let i = 0; i < 28; i++) {
          const a = Math.random() * Math.PI * 2;
          const r = 1.5 + Math.random() * 5.2;
          const isSteam = i % 2 === 0;
          this.emitParticle(
            new THREE.Vector3(pos.x, pos.y + 0.4, pos.z),
            isSteam ? '#f1f5f9' : '#f97316',
            Math.cos(a) * r,
            isSteam ? 4.5 + Math.random() * 6.5 : 2.5 + Math.random() * 5.5,
            Math.sin(a) * r,
            isSteam ? 1.8 : -7,
            0.93,
            isSteam ? 1.6 : 0.9,
            isSteam ? 3.2 : 0.12,
            isSteam ? 0.95 : 0.55,
            !isSteam,
          );
        }
        break;
      }
      case 'eletrocucao': {
        // Crackling triple tilted cyan electric rings + violent arcs
        this.emitRing(pos, '#22d3ee', 0.3, 6.8, 0.42, 0.2, 0, 0, 12);
        this.emitRing(pos, '#e0f2fe', 0.2, 5.2, 0.38, 0.4, 0.85, 0.35, -14);
        this.emitRing(pos, '#38bdf8', 0.25, 4.6, 0.48, 0.6, -0.75, 0.6, 16);
        for (let i = 0; i < 26; i++) {
          const a = Math.random() * Math.PI * 2;
          const spd = 6 + Math.random() * 11;
          this.emitParticle(
            new THREE.Vector3(pos.x, pos.y + 0.8, pos.z),
            i % 3 === 0 ? '#ffffff' : '#22d3ee',
            Math.cos(a) * spd,
            (Math.random() - 0.1) * 9,
            Math.sin(a) * spd,
            -2,
            0.88,
            0.95,
            0.05,
            0.36 + Math.random() * 0.2,
          );
        }
        break;
      }
      case 'estilhacar': {
        // Shattering translucent crystal shards + icy mist halo
        this.emitRing(pos, '#7dd3fc', 0.4, 5.8, 0.52, 0.2);
        this.emitRing(pos, '#ffffff', 0.2, 3.8, 0.35, 0.5);
        for (let i = 0; i < 30; i++) {
          const a = Math.random() * Math.PI * 2;
          const spd = 5 + Math.random() * 12;
          this.emitParticle(
            new THREE.Vector3(pos.x, pos.y + 0.9, pos.z),
            i % 3 === 0 ? '#f0f9ff' : '#38bdf8',
            Math.cos(a) * spd,
            4 + Math.random() * 8,
            Math.sin(a) * spd,
            -16,
            0.96,
            1.35 + Math.random() * 0.7,
            0.15,
            0.65 + Math.random() * 0.35,
          );
        }
        break;
      }
      case 'choque_termico': {
        // Opposing thermal wave: molten orange + glacial cyan rings
        this.emitRing(pos, '#f97316', 0.5, 6.4, 0.56, 0.3);
        this.emitRing(pos, '#06b6d4', 0.3, 7.2, 0.68, 1.3, 0.28, -0.22);
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * Math.PI * 2;
          const hot = i % 2 === 0;
          this.emitParticle(
            new THREE.Vector3(pos.x, pos.y + 0.8, pos.z),
            hot ? '#fb923c' : '#38bdf8',
            Math.cos(a) * 9,
            2.5 + Math.random() * 5,
            Math.sin(a) * 9,
            hot ? -3 : -10,
            0.93,
            1.1,
            0.08,
            0.58,
          );
        }
        break;
      }
    }
  }

  spawnHotReloadRing(pos: THREE.Vector3, color = '#22d3ee'): void {
    this.emitRing(new THREE.Vector3(pos.x, pos.y + 0.25, pos.z), color, 0.5, 4.4, 0.85, 2.8, 0, 0, 3.2);
    this.emitRing(new THREE.Vector3(pos.x, pos.y + 0.5, pos.z), '#fbbf24', 0.3, 3.4, 0.72, 3.6, 0, 0, -4.0);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.emitParticle(
        new THREE.Vector3(pos.x + Math.cos(a) * 1.1, pos.y + 0.3, pos.z + Math.sin(a) * 1.1),
        i % 2 === 0 ? color : '#fbbf24',
        Math.cos(a) * 1.6,
        3.5 + Math.random() * 3.0,
        Math.sin(a) * 1.6,
        0.5,
        0.95,
        0.6,
        0.05,
        0.78,
      );
    }
  }

  spawnMeteorStrike(target: THREE.Vector3, radius: number, color: string, count = 3): void {
    const n = Math.max(1, Math.min(8, Math.round(count)));
    for (let i = 0; i < n; i++) {
      const spreadA = (i / Math.max(1, n)) * Math.PI * 2 + Math.random() * 0.6;
      const spreadR = n === 1 ? 0 : Math.random() * Math.max(0.8, radius * 0.7);
      const impact = new THREE.Vector3(
        target.x + Math.cos(spreadA) * spreadR,
        target.y,
        target.z + Math.sin(spreadA) * spreadR,
      );
      const startPos = new THREE.Vector3(
        impact.x + (Math.random() - 0.5) * 9,
        impact.y + 22 + Math.random() * 8,
        impact.z + (Math.random() - 0.5) * 9,
      );
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.projCoreGeo, mat);
      mesh.scale.setScalar(Math.max(0.55, Math.min(1.6, radius * 0.2)));
      mesh.visible = false;
      this.group.add(mesh);
      this.meteors.push({
        mesh,
        mat,
        target: impact,
        startPos,
        age: 0,
        duration: 0.48 + Math.random() * 0.14,
        delay: i * 0.14,
        radius: Math.max(1.5, radius),
        color,
        impacted: false,
      });
      // Warning impact ring on the ground
      this.emitRing(new THREE.Vector3(impact.x, impact.y + 0.15, impact.z), color, 0.4, Math.max(1.8, radius * 0.62), 0.75 + i * 0.14);
    }
  }

  spawnLaserBeam(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    width: number,
    color: string,
  ): void {
    const group = new THREE.Group();
    group.position.copy(origin);
    const norm = dir.clone().normalize();
    if (norm.lengthSq() > 0.001) {
      group.lookAt(origin.clone().add(norm));
    }

    const outerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const len = Math.max(1, length);
    const w = Math.max(0.18, width * 0.5);
    const outer = new THREE.Mesh(this.beamGeo, outerMat);
    outer.scale.set(w, w, len);
    const core = new THREE.Mesh(this.beamGeo, coreMat);
    core.scale.set(w * 0.36, w * 0.36, len);
    group.add(outer, core);
    this.group.add(group);
    this.beams.push({ group, outerMat, coreMat, age: 0, maxAge: 0.36 });

    // Muzzle & tip sparks
    const tip = origin.clone().addScaledVector(norm, len);
    this.emitRing(origin, color, 0.2, w * 2.2, 0.28);
    this.emitRing(tip, color, 0.2, w * 3.0, 0.32);
  }

  spawnDashAfterimage(origin: THREE.Vector3, color: string): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.afterimageGeo, mat);
    mesh.position.set(origin.x, origin.y + 0.95, origin.z);
    this.group.add(mesh);
    this.afterimages.push({ mesh, mat, age: 0, maxAge: 0.34 });
    this.emitRing(new THREE.Vector3(origin.x, origin.y + 0.25, origin.z), color, 0.35, 1.8, 0.28);
  }

  spawnProjectileMesh(id: string, element: ElementType, radius = 0.6): void {
    this.removeProjectileMesh(id);
    const palette = ELEMENT_COLORS[element] ?? ELEMENT_COLORS.arcane;
    const group = new THREE.Group();
    const r = Math.max(0.25, Math.min(3.5, radius));

    const coreMat = new THREE.MeshBasicMaterial({ color: palette.core });
    const haloMat = new THREE.MeshBasicMaterial({
      color: palette.glow,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const core = new THREE.Mesh(this.projCoreGeo, coreMat);
    core.scale.setScalar(r * 0.55);
    const halo = new THREE.Mesh(this.projHaloGeo, haloMat);
    halo.scale.setScalar(r * 0.75);

    group.add(core, halo);
    this.group.add(group);
    this.projectiles.set(id, { group, core, halo, coreMat, haloMat, pulsePhase: Math.random() * Math.PI * 2 });
  }

  updateProjectileMesh(id: string, pos: THREE.Vector3): void {
    const entry = this.projectiles.get(id);
    if (!entry) return;
    entry.group.position.copy(pos);
  }

  removeProjectileMesh(id: string): void {
    const entry = this.projectiles.get(id);
    if (!entry) return;
    this.group.remove(entry.group);
    entry.coreMat.dispose();
    entry.haloMat.dispose();
    this.projectiles.delete(id);
  }

  update(dt: number): void {
    const step = Math.min(0.05, Math.max(0, dt));
    this.elapsed += step;

    for (const p of this.particles) {
      if (!p.active) continue;
      p.age += step;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const t = p.age / p.maxAge;
      const damp = Math.pow(p.drag, step * 60);
      p.vx *= damp;
      p.vy = p.vy * damp + p.gravity * step;
      p.vz *= damp;
      p.mesh.position.x += p.vx * step;
      p.mesh.position.y += p.vy * step;
      p.mesh.position.z += p.vz * step;
      p.mesh.rotation.x += p.spinX * step;
      p.mesh.rotation.y += p.spinY * step;
      const scale = p.startScale + (p.endScale - p.startScale) * t;
      p.mesh.scale.setScalar(Math.max(0.01, scale));
      p.mat.opacity = (1 - t * t) * (p.mat.blending === THREE.AdditiveBlending ? 0.95 : 0.68);
    }

    for (const r of this.rings) {
      if (!r.active) continue;
      r.age += step;
      if (r.age >= r.maxAge) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const t = r.age / r.maxAge;
      const ease = 1 - Math.pow(1 - t, 3);
      const scale = r.startScale + (r.endScale - r.startScale) * ease;
      r.mesh.scale.setScalar(scale);
      r.mesh.position.y += r.riseSpeed * step;
      r.mesh.rotation.y += r.spinSpeed * step;
      r.mat.opacity = (1 - t) * 0.92;
    }

    for (const s of this.slashes) {
      if (!s.active) continue;
      s.age += step;
      if (s.age >= s.maxAge) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const t = s.age / s.maxAge;
      s.mesh.rotation.y += s.sweep * step * 6.5;
      s.mesh.scale.setScalar(0.88 + t * 0.52);
      s.mat.opacity = Math.sin((1 - t) * Math.PI * 0.5) * 0.92;
    }

    for (const entry of this.projectiles.values()) {
      const pulse = 1 + Math.sin(this.elapsed * 18 + entry.pulsePhase) * 0.16;
      entry.halo.scale.setScalar(entry.core.scale.x * 2.15 * pulse);
    }

    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.age += step;
      if (m.age < m.delay) continue;
      const t = Math.min(1, (m.age - m.delay) / m.duration);
      m.mesh.visible = true;
      m.mesh.position.lerpVectors(m.startPos, m.target, t * t);
      if (Math.random() < 0.65) {
        this.emitParticle(m.mesh.position, m.color, (Math.random() - 0.5) * 2, 2.2, (Math.random() - 0.5) * 2, -2, 0.9, 0.7, 0.05, 0.24);
      }
      if (t >= 1 && !m.impacted) {
        m.impacted = true;
        this.emitRing(new THREE.Vector3(m.target.x, m.target.y + 0.2, m.target.z), m.color, 0.4, m.radius * 0.95, 0.52);
        this.emitRing(new THREE.Vector3(m.target.x, m.target.y + 0.4, m.target.z), '#fef3c7', 0.25, m.radius * 0.65, 0.36);
        for (let k = 0; k < 14; k++) {
          const a = Math.random() * Math.PI * 2;
          const spd = 4 + Math.random() * 8;
          this.emitParticle(m.target, k % 2 === 0 ? '#fef3c7' : m.color, Math.cos(a) * spd, 4 + Math.random() * 7, Math.sin(a) * spd, -14, 0.94, 0.95, 0.08, 0.52);
        }
        this.group.remove(m.mesh);
        m.mat.dispose();
        this.meteors.splice(i, 1);
      }
    }

    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.age += step;
      if (b.age >= b.maxAge) {
        this.group.remove(b.group);
        b.outerMat.dispose();
        b.coreMat.dispose();
        this.beams.splice(i, 1);
        continue;
      }
      const t = b.age / b.maxAge;
      const shrink = Math.max(0.05, 1 - t * 0.85);
      b.group.scale.set(shrink, shrink, 1);
      b.outerMat.opacity = (1 - t) * 0.72;
      b.coreMat.opacity = (1 - t * t) * 0.96;
    }

    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      const a = this.afterimages[i];
      a.age += step;
      if (a.age >= a.maxAge) {
        this.group.remove(a.mesh);
        a.mat.dispose();
        this.afterimages.splice(i, 1);
        continue;
      }
      const t = a.age / a.maxAge;
      a.mat.opacity = (1 - t) * 0.5;
      a.mesh.scale.setScalar(1 + t * 0.16);
    }
  }

  clear(): void {
    for (const p of this.particles) {
      p.active = false;
      p.mesh.visible = false;
    }
    for (const r of this.rings) {
      r.active = false;
      r.mesh.visible = false;
    }
    for (const s of this.slashes) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const id of Array.from(this.projectiles.keys())) {
      this.removeProjectileMesh(id);
    }
    for (const m of this.meteors) {
      this.group.remove(m.mesh);
      m.mat.dispose();
    }
    this.meteors = [];
    for (const b of this.beams) {
      this.group.remove(b.group);
      b.outerMat.dispose();
      b.coreMat.dispose();
    }
    this.beams = [];
    for (const a of this.afterimages) {
      this.group.remove(a.mesh);
      a.mat.dispose();
    }
    this.afterimages = [];
  }

  dispose(): void {
    this.clear();
    for (const p of this.particles) {
      this.group.remove(p.mesh);
      p.mat.dispose();
    }
    for (const r of this.rings) {
      this.group.remove(r.mesh);
      r.mat.dispose();
    }
    for (const s of this.slashes) {
      this.group.remove(s.mesh);
      s.mat.dispose();
    }
    this.particles = [];
    this.rings = [];
    this.slashes = [];
    this.particleGeoShard.dispose();
    this.particleGeoSpark.dispose();
    this.ringGeo.dispose();
    this.slashGeo.dispose();
    this.projCoreGeo.dispose();
    this.projHaloGeo.dispose();
    this.beamGeo.dispose();
    this.afterimageGeo.dispose();
  }
}
