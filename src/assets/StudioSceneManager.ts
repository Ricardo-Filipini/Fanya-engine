import * as THREE from 'three';
import type { BlueprintRegistry } from '../core/BlueprintRegistry';
import type {
  AnimationState,
  BlueprintEnvelope,
  ElementType,
  ItemBlueprint,
  PbrMaterialSpec,
  PlayerBlueprint,
} from '../core/schemas';
import { getProceduralTextureSet } from '../render/ProceduralTextures';
import type { RendererBootstrap } from '../render/RendererBootstrap';
import { ELEMENT_COLORS } from '../render/VfxPool';
import { AnimationSystem } from './AnimationSystem';
import { buildItemVisual, buildPlayerVisual, type BuiltAsset } from './ProceduralBuilder';

/**
 * High-craft Studio 3D Turntable Showroom & Playable Test Arena for inspecting,
 * tweaking PBR materials (with GLB texture preservation), raycast part picking,
 * T-pose overrides, animations, and crisp thumbnail capture via shared RendererBootstrap.
 */
export class StudioSceneManager {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 160);

  private turntable = new THREE.Group();
  private arenaGroup = new THREE.Group();
  private previewAnchor = new THREE.Group();
  private pedestalRingMat: THREE.MeshStandardMaterial;
  private animSystem = new AnimationSystem();
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();

  private currentAsset: BuiltAsset | null = null;
  private currentKind: 'player' | 'item' = 'player';
  private currentState: AnimationState = 'idle';
  private viewMode: 'inspect' | 'arena' = 'inspect';
  private tPoseOverride = false;
  private elapsedTime = 0;

  private yaw = 0.55;
  private pitch = 0.34;
  private distance = 4.6;
  private targetY = 1.05;
  private targetPos = new THREE.Vector3(0, 1.05, 0);
  private autoRotateSpeed = 0.32;
  private currentAura: THREE.Object3D | null = null;

  constructor() {
    this.scene.name = 'StudioScene';
    this.scene.background = new THREE.Color('#09111f');

    // Gradient studio backdrop dome (uniform-only ShaderMaterial)
    const bgGeo = new THREE.SphereGeometry(72, 32, 20);
    const bgMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color('#070d19') },
        uMid: { value: new THREE.Color('#132440') },
        uBottom: { value: new THREE.Color('#050911') },
      },
      vertexShader: /* glsl */ `
        varying vec3 vPos;
        void main() {
          vPos = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uBottom;
        varying vec3 vPos;
        void main() {
          float h = clamp(vPos.y, -1.0, 1.0);
          vec3 col = h >= 0.0
            ? mix(uMid, uTop, pow(h, 0.7))
            : mix(uMid, uBottom, pow(-h, 0.55));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(bgGeo, bgMat));

    // Crisp 3-point studio lighting: warm key (shadow), cool cyan rim, soft fill
    const keyLight = new THREE.DirectionalLight('#ffe8c4', 2.8);
    keyLight.position.set(8.5, 13.5, 9.0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 48;
    const d = 22;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;

    const rimLight = new THREE.DirectionalLight('#38bdf8', 1.65);
    rimLight.position.set(-7.5, 5.2, -8.8);

    const fillLight = new THREE.HemisphereLight('#8cb8e8', '#172033', 0.9);
    this.scene.add(keyLight, rimLight, fillLight);

    // Polished dark architectural turntable pedestal
    const metalTex = getProceduralTextureSet('brushed_metal');
    const pedTopMat = new THREE.MeshPhysicalMaterial({
      color: '#111b2d',
      map: metalTex.map,
      roughnessMap: metalTex.roughnessMap,
      metalness: 0.65,
      roughness: 0.28,
      clearcoat: 0.75,
      clearcoatRoughness: 0.16,
    });
    const pedRimMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      map: metalTex.map,
      metalness: 0.9,
      roughness: 0.24,
    });
    this.pedestalRingMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: new THREE.Color('#0ea5e9'),
      emissiveIntensity: 0.95,
      roughness: 0.2,
    });

    const base = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.75, 0.34, 48), pedRimMat);
    base.position.y = -0.17;
    base.receiveShadow = true;

    const disc = new THREE.Mesh(new THREE.CylinderGeometry(2.22, 2.22, 0.08, 48), pedTopMat);
    disc.position.y = 0.0;
    disc.receiveShadow = true;

    const glowRing = new THREE.Mesh(new THREE.TorusGeometry(2.25, 0.042, 10, 64), this.pedestalRingMat);
    glowRing.rotation.x = Math.PI * 0.5;
    glowRing.position.y = 0.03;

    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.018, 6, 48), pedRimMat);
    innerRing.rotation.x = Math.PI * 0.5;
    innerRing.position.y = 0.045;

    this.turntable.add(base, disc, glowRing, innerRing);
    this.turntable.add(this.previewAnchor);
    this.scene.add(this.turntable);

    // Build 44x44m playable test arena with concentric range rings (hidden in inspect mode)
    this.arenaGroup.name = 'StudioTestArena';
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#0e1726',
      map: metalTex.map,
      roughness: 0.72,
      metalness: 0.25,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(44, 44), floorMat);
    floor.rotation.x = -Math.PI * 0.5;
    floor.receiveShadow = true;
    this.arenaGroup.add(floor);

    const grid = new THREE.GridHelper(44, 22, '#1d4ed8', '#1e293b');
    grid.position.y = 0.01;
    this.arenaGroup.add(grid);

    const ringMatCyan = new THREE.MeshBasicMaterial({
      color: '#06b6d4',
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringMatAmber = new THREE.MeshBasicMaterial({
      color: '#f59e0b',
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (const r of [5, 10, 15, 20]) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(r, r === 20 ? 0.09 : 0.045, 8, 64),
        r === 10 || r === 20 ? ringMatCyan : ringMatAmber,
      );
      ring.rotation.x = Math.PI * 0.5;
      ring.position.y = 0.02;
      this.arenaGroup.add(ring);
    }

    // Perimeter low curb
    const curbMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.6, roughness: 0.4 });
    const curbGeoH = new THREE.BoxGeometry(44.4, 0.45, 0.4);
    const curbGeoV = new THREE.BoxGeometry(0.4, 0.45, 44.4);
    const nCurb = new THREE.Mesh(curbGeoH, curbMat);
    nCurb.position.set(0, 0.22, -22);
    const sCurb = new THREE.Mesh(curbGeoH, curbMat);
    sCurb.position.set(0, 0.22, 22);
    const eCurb = new THREE.Mesh(curbGeoV, curbMat);
    eCurb.position.set(22, 0.22, 0);
    const wCurb = new THREE.Mesh(curbGeoV, curbMat);
    wCurb.position.set(-22, 0.22, 0);
    this.arenaGroup.add(nCurb, sCurb, eCurb, wCurb);

    this.arenaGroup.visible = false;
    this.scene.add(this.arenaGroup);

    this.updateCameraTransform();
  }

  getScene(): THREE.Scene {
    return this.scene;
  }

  getCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  getArenaBounds(): number {
    return 21;
  }

  getArenaGroup(): THREE.Group {
    return this.arenaGroup;
  }

  setViewMode(mode: 'inspect' | 'arena'): void {
    if (this.viewMode === mode) return;
    this.viewMode = mode;

    if (mode === 'arena') {
      this.turntable.visible = false;
      this.arenaGroup.visible = true;
      this.scene.add(this.previewAnchor);
      this.previewAnchor.position.set(0, 0, 0);
      this.previewAnchor.rotation.set(0, 0, 0);
      this.targetPos.set(0, 1.1, 0);
      this.distance = Math.max(8.5, this.distance);
      this.pitch = Math.max(0.32, this.pitch);
    } else {
      this.arenaGroup.visible = false;
      this.turntable.visible = true;
      this.turntable.add(this.previewAnchor);
      this.previewAnchor.position.set(0, 0, 0);
      this.previewAnchor.rotation.set(0, 0, 0);
      this.targetPos.set(0, this.targetY, 0);
    }
    this.updateCameraTransform();
  }

  setTPoseOverride(enabled: boolean): void {
    this.tPoseOverride = enabled;
  }

  setPreviewTransform(pos: THREE.Vector3, rotY: number, animState: AnimationState): void {
    this.previewAnchor.position.copy(pos);
    this.previewAnchor.rotation.y = rotY;
    this.currentState = animState;
    if (this.viewMode === 'arena') {
      this.targetPos.set(pos.x, pos.y + Math.max(0.85, this.targetY * 0.85), pos.z);
      this.updateCameraTransform();
    }
  }

  pickPartAtNdc(ndcX: number, ndcY: number): string | null {
    if (!this.currentAsset) return null;
    this.ndc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.currentAsset.root, true);
    if (hits.length === 0) return null;

    let obj: THREE.Object3D | null = hits[0].object;
    while (obj) {
      const tagged = obj.userData?.partName as string | undefined;
      if (tagged) {
        if (tagged === 'accessory') return 'head';
        return tagged;
      }
      const lower = obj.name.toLowerCase();
      if (/ear/.test(lower)) return 'ears';
      if (/head|skull|helm|visor|crown|hat/.test(lower)) return 'head';
      if (/weapon|sword|axe|bow|gun|staff|shield|equipped_/.test(lower)) return 'weapon';
      if (/arm|hand|shoulder|pauldron|wrist/.test(lower)) return 'arms';
      if (/leg|thigh|calf|shin|foot|boot|knee|hip/.test(lower)) return 'legs';
      if (/torso|chest|spine|pelvis|cape/.test(lower)) return 'torso';
      if (obj === this.currentAsset.root) break;
      obj = obj.parent;
    }
    return 'body';
  }

  setPreviewBlueprint(
    bp: BlueprintEnvelope,
    registry: BlueprintRegistry,
    customGlbRoot?: THREE.Object3D,
    customGlbAnimations?: THREE.AnimationClip[],
  ): void {
    this.clearCurrentAsset();

    if (bp.kind === 'player') {
      this.currentKind = 'player';
      const playerBp = registry.getPlayer(bp.id) ?? (bp.payload as unknown as PlayerBlueprint);
      const equipped: ItemBlueprint[] = [];
      for (const itemId of playerBp.equippedItemIds ?? []) {
        const item = registry.getItem(itemId);
        if (item) equipped.push(item);
      }
      this.currentAsset = buildPlayerVisual(playerBp, equipped, customGlbRoot, customGlbAnimations);
    } else if (bp.kind === 'item') {
      this.currentKind = 'item';
      const itemBp = registry.getItem(bp.id) ?? (bp.payload as unknown as ItemBlueprint);
      this.currentAsset = buildItemVisual(itemBp, customGlbRoot, customGlbAnimations);
    } else {
      return;
    }

    if (this.viewMode === 'inspect') {
      this.currentAsset.root.position.y += 0.04;
    }
    this.previewAnchor.add(this.currentAsset.root);
    this.currentAura = this.currentAsset.auraMesh ?? null;

    // Auto-frame orbit distance from bounding sphere
    this.previewAnchor.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.currentAsset.root);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(1.2, size.x, size.y, size.z);
    this.targetY = Math.max(0.55, center.y - this.previewAnchor.position.y);
    this.targetPos.set(
      this.previewAnchor.position.x,
      this.previewAnchor.position.y + this.targetY,
      this.previewAnchor.position.z,
    );
    this.distance = Math.max(2.6, Math.min(18, maxDim * 1.95));
    this.updateCameraTransform();
  }

  updatePreviewMaterial(patch: Partial<PbrMaterialSpec>, forceTintGlb = false): void {
    if (!this.currentAsset) return;
    this.currentAsset.updateMaterial(patch, { forceTintGlb });
  }

  updateMaterialOverride(
    patch: Partial<PbrMaterialSpec>,
    scale?: number,
    auraElement?: ElementType | null,
    forceTintGlb = false,
  ): void {
    if (!this.currentAsset) return;
    this.currentAsset.updateMaterial(patch, { forceTintGlb });

    if (scale !== undefined && Number.isFinite(scale)) {
      const minScale = this.currentKind === 'player' ? 0.4 : 0.1;
      const maxScale = this.currentKind === 'player' ? 6.0 : 25.0;
      const s = Math.max(minScale, Math.min(maxScale, scale));
      this.currentAsset.root.scale.setScalar(s);
    }

    if (auraElement !== undefined) {
      if (this.currentAura && this.currentAura.parent) {
        this.currentAura.parent.remove(this.currentAura);
        this.currentAura.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) m.dispose();
          }
        });
        this.currentAura = null;
      }
      this.currentAsset.auraMesh = undefined;

      if (auraElement !== null) {
        const palette = ELEMENT_COLORS[auraElement] ?? ELEMENT_COLORS.arcane;
        const g = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({
          color: palette.glow,
          transparent: true,
          opacity: 0.56,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const r = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.05, 8, 36), mat);
        r.rotation.x = Math.PI * 0.5;
        r.position.y = 0.08;
        g.add(r);
        this.currentAsset.root.add(g);
        this.currentAsset.auraMesh = g;
        this.currentAura = g;
      }
    }
  }

  setAnimationState(state: AnimationState): void {
    this.currentState = state;
  }

  orbit(dx: number, dy: number): void {
    this.yaw -= dx * 0.009;
    this.pitch = Math.max(0.06, Math.min(1.22, this.pitch + dy * 0.007));
    this.updateCameraTransform();
  }

  zoom(delta: number): void {
    this.distance = Math.max(1.8, Math.min(34, this.distance + delta * 0.004));
    this.updateCameraTransform();
  }

  resize(aspect: number): void {
    this.camera.aspect = Math.max(0.2, aspect);
    this.camera.updateProjectionMatrix();
  }

  private updateCameraTransform(): void {
    const x = this.targetPos.x + Math.sin(this.yaw) * Math.cos(this.pitch) * this.distance;
    const y = this.targetPos.y + Math.sin(this.pitch) * this.distance;
    const z = this.targetPos.z + Math.cos(this.yaw) * Math.cos(this.pitch) * this.distance;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.targetPos);
  }

  update(dt: number, time?: number): void {
    const step = Math.min(0.05, Math.max(0, dt));
    this.elapsedTime = time !== undefined ? time : this.elapsedTime + step;

    if (this.viewMode === 'inspect') {
      this.turntable.rotation.y += this.autoRotateSpeed * step;
    }
    this.pedestalRingMat.emissiveIntensity = 0.85 + Math.sin(this.elapsedTime * 2.5) * 0.18;

    if (this.currentAsset) {
      const effectiveState: AnimationState = this.tPoseOverride ? 'tpose' : this.currentState;
      const speed =
        effectiveState === 'run' || effectiveState === 'gallop' || effectiveState === 'dodge_dash'
          ? 14
          : effectiveState === 'walk'
            ? 6
            : effectiveState === 'fly'
              ? 18
              : 0;
      this.animSystem.updateAssetAnimation(
        this.currentAsset,
        effectiveState,
        speed,
        step,
        this.elapsedTime,
        0,
        0,
      );
    }
  }

  capturePreviewDataUrl(renderer: RendererBootstrap, width = 320, height = 200): string {
    return renderer.captureThumbnail(this.scene, this.camera, width, height);
  }

  private clearCurrentAsset(): void {
    if (!this.currentAsset) return;
    this.previewAnchor.remove(this.currentAsset.root);
    this.currentAsset.dispose();
    this.currentAsset = null;
    this.currentAura = null;
  }

  dispose(): void {
    this.clearCurrentAsset();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
    this.scene.clear();
  }
}
