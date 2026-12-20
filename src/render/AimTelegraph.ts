import * as THREE from 'three';
import type { AimShape } from '../core/schemas';

export interface AimTelegraphOptions {
  shape: AimShape;
  origin: THREE.Vector3;
  dirX: number;
  dirZ: number;
  range: number;
  coneAngleDeg?: number;
  aoeRadius?: number;
  beamWidth?: number;
  targetPoint?: THREE.Vector3;
  color?: string;
  sampleHeight?: (x: number, z: number) => number;
  pulseTime?: number;
}

const DEFAULT_COLOR = '#22d3ee';
const Y_OFFSET = 0.14;

/**
 * MOBA-style 3D ground aim telegraph conforming smoothly to terrain height.
 * Supports: cone, circle_self, circle_ground, line_beam, dash_arrow, and instant.
 */
export class AimTelegraph {
  private readonly group = new THREE.Group();
  private fillMat: THREE.MeshBasicMaterial;
  private rimMat: THREE.MeshBasicMaterial;

  private fillMesh: THREE.Mesh;
  private rimLine: THREE.LineLoop;
  private fillGeo: THREE.BufferGeometry;
  private rimGeo: THREE.BufferGeometry;

  private targetFillMesh: THREE.Mesh;
  private targetRimLine: THREE.LineLoop;
  private targetFillGeo: THREE.BufferGeometry;
  private targetRimGeo: THREE.BufferGeometry;

  private lastColor = '';

  constructor() {
    this.group.name = 'AimTelegraph';
    this.group.visible = false;
    this.group.renderOrder = 12;

    this.fillMat = new THREE.MeshBasicMaterial({
      color: DEFAULT_COLOR,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.rimMat = new THREE.MeshBasicMaterial({
      color: DEFAULT_COLOR,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const lineMat = new THREE.LineBasicMaterial({
      color: DEFAULT_COLOR,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });

    this.fillGeo = new THREE.BufferGeometry();
    this.rimGeo = new THREE.BufferGeometry();
    this.fillMesh = new THREE.Mesh(this.fillGeo, this.fillMat);
    this.rimLine = new THREE.LineLoop(this.rimGeo, lineMat);
    this.fillMesh.frustumCulled = false;
    this.rimLine.frustumCulled = false;

    this.targetFillGeo = new THREE.BufferGeometry();
    this.targetRimGeo = new THREE.BufferGeometry();
    this.targetFillMesh = new THREE.Mesh(this.targetFillGeo, this.fillMat);
    this.targetRimLine = new THREE.LineLoop(this.targetRimGeo, lineMat.clone());
    this.targetFillMesh.frustumCulled = false;
    this.targetRimLine.frustumCulled = false;

    this.group.add(this.fillMesh, this.rimLine, this.targetFillMesh, this.targetRimLine);
  }

  getObject(): THREE.Group {
    return this.group;
  }

  private setColor(colorHex: string): void {
    if (this.lastColor === colorHex) return;
    this.lastColor = colorHex;
    this.fillMat.color.set(colorHex);
    this.rimMat.color.set(colorHex);
    (this.rimLine.material as THREE.LineBasicMaterial).color.set(colorHex);
    (this.targetRimLine.material as THREE.LineBasicMaterial).color.set(colorHex);
  }

  private terrainY(
    x: number,
    z: number,
    fallbackY: number,
    sampleHeight?: (x: number, z: number) => number,
  ): number {
    return (sampleHeight ? sampleHeight(x, z) : fallbackY) + Y_OFFSET;
  }

  private buildCircle(
    targetFill: THREE.BufferGeometry,
    targetRim: THREE.BufferGeometry,
    cx: number,
    cz: number,
    baseY: number,
    radius: number,
    sampleHeight?: (x: number, z: number) => number,
    segs = 36,
  ): void {
    const positions: number[] = [];
    const rimPts: number[] = [];
    const cy = this.terrainY(cx, cz, baseY, sampleHeight);

    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const x0 = cx + Math.cos(a0) * radius;
      const z0 = cz + Math.sin(a0) * radius;
      const y0 = this.terrainY(x0, z0, baseY, sampleHeight);
      const x1 = cx + Math.cos(a1) * radius;
      const z1 = cz + Math.sin(a1) * radius;
      const y1 = this.terrainY(x1, z1, baseY, sampleHeight);

      positions.push(cx, cy, cz, x0, y0, z0, x1, y1, z1);
      rimPts.push(x0, y0 + 0.02, z0);
    }

    targetFill.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    targetFill.computeVertexNormals();
    targetRim.setAttribute('position', new THREE.Float32BufferAttribute(rimPts, 3));
  }

  update(opts: AimTelegraphOptions): void {
    const {
      shape,
      origin,
      range,
      coneAngleDeg = 70,
      aoeRadius = 6,
      beamWidth = 2.2,
      targetPoint,
      color = DEFAULT_COLOR,
      sampleHeight,
      pulseTime = 0,
    } = opts;

    this.group.visible = true;
    this.setColor(color);
    const pulse = 0.2 + (Math.sin(pulseTime * 5.2) * 0.5 + 0.5) * 0.14;
    this.fillMat.opacity = shape === 'instant' ? pulse * 0.65 : pulse;

    const len = Math.hypot(opts.dirX, opts.dirZ) || 1;
    const fx = opts.dirX / len;
    const fz = opts.dirZ / len;
    const rx = fz;
    const rz = -fx;

    this.targetFillMesh.visible = false;
    this.targetRimLine.visible = false;

    const r = Math.max(1, range);

    if (shape === 'circle_self' || shape === 'instant') {
      const rad = shape === 'instant' ? Math.min(2.6, r * 0.35) : Math.max(1.5, aoeRadius || r);
      this.buildCircle(this.fillGeo, this.rimGeo, origin.x, origin.z, origin.y, rad, sampleHeight);
      return;
    }

    if (shape === 'circle_ground') {
      // Subtle range indicator around caster + bright AoE circle at target point
      this.buildCircle(this.fillGeo, this.rimGeo, origin.x, origin.z, origin.y, r, sampleHeight, 40);
      const tx = targetPoint ? targetPoint.x : origin.x + fx * Math.min(r, 12);
      const tz = targetPoint ? targetPoint.z : origin.z + fz * Math.min(r, 12);
      this.targetFillMesh.visible = true;
      this.targetRimLine.visible = true;
      this.buildCircle(
        this.targetFillGeo,
        this.targetRimGeo,
        tx,
        tz,
        origin.y,
        Math.max(1.2, aoeRadius),
        sampleHeight,
        32,
      );
      return;
    }

    if (shape === 'cone') {
      const halfRad = (Math.max(15, Math.min(160, coneAngleDeg)) * Math.PI) / 360;
      const baseAngle = Math.atan2(fx, fz);
      const segs = 20;
      const positions: number[] = [];
      const rimPts: number[] = [];
      const oy = this.terrainY(origin.x, origin.z, origin.y, sampleHeight);
      rimPts.push(origin.x, oy + 0.02, origin.z);

      for (let i = 0; i < segs; i++) {
        const a0 = baseAngle - halfRad + (i / segs) * halfRad * 2;
        const a1 = baseAngle - halfRad + ((i + 1) / segs) * halfRad * 2;
        const x0 = origin.x + Math.sin(a0) * r;
        const z0 = origin.z + Math.cos(a0) * r;
        const y0 = this.terrainY(x0, z0, origin.y, sampleHeight);
        const x1 = origin.x + Math.sin(a1) * r;
        const z1 = origin.z + Math.cos(a1) * r;
        const y1 = this.terrainY(x1, z1, origin.y, sampleHeight);
        positions.push(origin.x, oy, origin.z, x0, y0, z0, x1, y1, z1);
        rimPts.push(x0, y0 + 0.02, z0);
        if (i === segs - 1) rimPts.push(x1, y1 + 0.02, z1);
      }

      this.fillGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      this.fillGeo.computeVertexNormals();
      this.rimGeo.setAttribute('position', new THREE.Float32BufferAttribute(rimPts, 3));
      return;
    }

    if (shape === 'line_beam' || shape === 'dash_arrow') {
      const halfW = Math.max(0.35, beamWidth * 0.5);
      const isArrow = shape === 'dash_arrow';
      const shaftLen = isArrow ? Math.max(1.0, r - 1.8) : r;
      const segs = 10;
      const positions: number[] = [];
      const leftPts: number[] = [];
      const rightPts: number[] = [];

      for (let i = 0; i <= segs; i++) {
        const d = (i / segs) * shaftLen;
        const cx = origin.x + fx * d;
        const cz = origin.z + fz * d;
        const lx = cx - rx * halfW;
        const lz = cz - rz * halfW;
        const rpx = cx + rx * halfW;
        const rpz = cz + rz * halfW;
        const ly = this.terrainY(lx, lz, origin.y, sampleHeight);
        const ry = this.terrainY(rpx, rpz, origin.y, sampleHeight);
        leftPts.push(lx, ly, lz);
        rightPts.push(rpx, ry, rpz);
      }

      for (let i = 0; i < segs; i++) {
        const k = i * 3;
        positions.push(
          leftPts[k], leftPts[k + 1], leftPts[k + 2],
          rightPts[k], rightPts[k + 1], rightPts[k + 2],
          rightPts[k + 3], rightPts[k + 4], rightPts[k + 5],
          leftPts[k], leftPts[k + 1], leftPts[k + 2],
          rightPts[k + 3], rightPts[k + 4], rightPts[k + 5],
          leftPts[k + 3], leftPts[k + 4], leftPts[k + 5],
        );
      }

      const rimPts: number[] = [];
      for (let i = 0; i <= segs; i++) {
        rimPts.push(leftPts[i * 3], leftPts[i * 3 + 1] + 0.02, leftPts[i * 3 + 2]);
      }

      if (isArrow) {
        const headW = halfW * 2.15;
        const baseX = origin.x + fx * shaftLen;
        const baseZ = origin.z + fz * shaftLen;
        const tipX = origin.x + fx * r;
        const tipZ = origin.z + fz * r;
        const hlx = baseX - rx * headW;
        const hlz = baseZ - rz * headW;
        const hrx = baseX + rx * headW;
        const hrz = baseZ + rz * headW;
        const hly = this.terrainY(hlx, hlz, origin.y, sampleHeight);
        const hry = this.terrainY(hrx, hrz, origin.y, sampleHeight);
        const tipY = this.terrainY(tipX, tipZ, origin.y, sampleHeight);
        positions.push(hlx, hly, hlz, hrx, hry, hrz, tipX, tipY, tipZ);
        rimPts.push(hlx, hly + 0.02, hlz, tipX, tipY + 0.02, tipZ, hrx, hry + 0.02, hrz);
      }

      for (let i = segs; i >= 0; i--) {
        rimPts.push(rightPts[i * 3], rightPts[i * 3 + 1] + 0.02, rightPts[i * 3 + 2]);
      }

      this.fillGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      this.fillGeo.computeVertexNormals();
      this.rimGeo.setAttribute('position', new THREE.Float32BufferAttribute(rimPts, 3));
    }
  }

  hide(): void {
    this.group.visible = false;
  }

  dispose(): void {
    this.fillGeo.dispose();
    this.rimGeo.dispose();
    this.targetFillGeo.dispose();
    this.targetRimGeo.dispose();
    this.fillMat.dispose();
    this.rimMat.dispose();
    (this.rimLine.material as THREE.Material).dispose();
    (this.targetRimLine.material as THREE.Material).dispose();
    this.group.clear();
  }
}
