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
 * High-craft Studio 3D Turntable Showroom for inspecting, tweaking PBR materials,
 * testing animations, and capturing crisp thumbnails using the shared RendererBootstrap.
 */
export class StudioSceneManager {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 120);

  private turntable = new THREE.Group();
  private pedestalRingMat: THREE.MeshStandardMaterial;
  private animSystem = new AnimationSystem();
  private currentAsset: BuiltAsset | null = null;
  private currentKind: 'player' | 'item' = 'player';
  private currentState: AnimationState = 'idle';

  private yaw = 0.55;
  private pitch = 0.34;
  private distance = 4.6;
  private targetY = 1.05;
  private autoRotateSpeed = 0.32;
  private currentAura: THREE.Object3D | null = null;

  constructor() {
    this.scene.name = 'StudioScene';
    this.scene.background = new THREE.Color('#09111f');

    // Gradient studio backdrop dome (uniform-only ShaderMaterial)
    const bgGeo = new THREE.SphereGeometry(48, 32, 20);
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
    keyLight.position.set(5.5, 8.5, 6.0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 26;
    const d = 6;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;

    const rimLight = new THREE.DirectionalLight('#38bdf8', 1.65);
    rimLight.position.set(-5.5, 4.2, -5.8);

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
    this.scene.add(this.turntable);

    this.updateCameraTransform();
  }

  getScene(): THREE.Scene {
    return this.scene;
  }

  getCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  setPreviewBlueprint(
    bp: BlueprintEnvelope,
    registry: BlueprintRegistry,
    customGlbRoot?: THREE.Object3D,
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
      this.currentAsset = buildPlayerVisual(playerBp, equipped, customGlbRoot);
    } else if (bp.kind === 'item') {
      this.currentKind = 'item';
      const itemBp = registry.getItem(bp.id) ?? (bp.payload as unknown as ItemBlueprint);
      this.currentAsset = buildItemVisual(itemBp, customGlbRoot);
    } else {
      return;
    }

    this.currentAsset.root.position.y += 0.04;
    this.turntable.add(this.currentAsset.root);
    this.currentAura = this.currentAsset.auraMesh ?? null;

    // Auto-frame orbit distance from bounding sphere
    this.turntable.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.currentAsset.root);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(1.2, size.x, size.y, size.z);
    this.targetY = Math.max(0.55, center.y);
    this.distance = Math.max(2.6, Math.min(18, maxDim * 1.95));
    this.updateCameraTransform();
  }

  updateMaterialOverride(
    patch: Partial<PbrMaterialSpec>,
    scale?: number,
    auraElement?: ElementType | null,
  ): void {
    if (!this.currentAsset) return;
    this.currentAsset.updateMaterial(patch);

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
    this.distance = Math.max(1.8, Math.min(24, this.distance + delta * 0.004));
    this.updateCameraTransform();
  }

  resize(aspect: number): void {
    this.camera.aspect = Math.max(0.2, aspect);
    this.camera.updateProjectionMatrix();
  }

  private updateCameraTransform(): void {
    const x = Math.sin(this.yaw) * Math.cos(this.pitch) * this.distance;
    const y = this.targetY + Math.sin(this.pitch) * this.distance;
    const z = Math.cos(this.yaw) * Math.cos(this.pitch) * this.distance;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(0, this.targetY, 0);
  }

  update(dt: number, time: number): void {
    const step = Math.min(0.05, Math.max(0, dt));
    this.turntable.rotation.y += this.autoRotateSpeed * step;
    this.pedestalRingMat.emissiveIntensity = 0.85 + Math.sin(time * 2.5) * 0.18;

    if (this.currentAsset) {
      const speed =
        this.currentState === 'run' || this.currentState === 'gallop'
          ? 14
          : this.currentState === 'walk'
            ? 6
            : this.currentState === 'fly'
              ? 18
              : 0;
      this.animSystem.updateAssetAnimation(this.currentAsset, this.currentState, speed, step, time, 0, 0);
    }
  }

  capturePreviewDataUrl(renderer: RendererBootstrap, width = 320, height = 200): string {
    return renderer.captureThumbnail(this.scene, this.camera, width, height);
  }

  private clearCurrentAsset(): void {
    if (!this.currentAsset) return;
    this.turntable.remove(this.currentAsset.root);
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
