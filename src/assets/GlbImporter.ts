import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  type BlueprintEnvelope,
  type GlbImportReport,
  type ItemBlueprint,
  type PlayerBlueprint,
  type SocketName,
} from '../core/schemas';
import type { RendererBootstrap } from '../render/RendererBootstrap';
import {
  detectRigId,
  retargetClipsToSkeleton,
  scoreAndMapAnimations,
  stripHorizontalRootMotion,
} from './AnimationRetargeter';
import { SHARED_HUMANOID_ANIM_LIBRARY } from './curatedCatalog';

export const MAX_GLB_SIZE_BYTES = 25 * 1024 * 1024;
const MOBILE_MAX_BYTES = 8 * 1024 * 1024;
const MOBILE_MAX_TRIANGLES = 80_000;
const DEFAULT_DRACO_PATH = '/draco/';

const BONE_SOCKET_PATTERNS: Array<{ socket: SocketName; patterns: RegExp[] }> = [
  {
    socket: 'hand_right_socket',
    patterns: [/mixamorig:?righthand/i, /handslot[._-]?r/i, /hand[._-]?r\b/i, /right[._-]?hand/i, /r[._-]?hand/i, /wrist[._-]?r/i, /mao[._-]?dir|mao[._-]?d\b/i],
  },
  {
    socket: 'hand_left_socket',
    patterns: [/mixamorig:?lefthand/i, /handslot[._-]?l/i, /hand[._-]?l\b/i, /left[._-]?hand/i, /l[._-]?hand/i, /wrist[._-]?l/i, /mao[._-]?esq|mao[._-]?e\b/i],
  },
  {
    socket: 'head_socket',
    patterns: [/mixamorig:?head/i, /\bhead\b/i, /\bskull\b/i, /\bcranium\b/i, /cabeca/i],
  },
  {
    socket: 'chest_socket',
    patterns: [/mixamorig:?spine2/i, /mixamorig:?chest/i, /\bchest\b/i, /\bupperchest\b/i, /\btorso\b/i],
  },
  {
    socket: 'back_socket',
    patterns: [/mixamorig:?spine1/i, /mixamorig:?spine\b/i, /\bspine\b/i, /\bback\b/i],
  },
  {
    socket: 'saddle_socket',
    patterns: [/saddle/i, /mount/i, /pelvis/i, /hips/i, /sela|montaria/i],
  },
  {
    socket: 'pilot_socket',
    patterns: [/cockpit/i, /seat/i, /pilot/i, /cabin/i, /banco|cabine|volante|assento|porta[._-]?e/i],
  },
];

export type GlbCategory = 'player' | 'item' | 'vehicle' | 'prop';

export interface InstantiatedGlbResult {
  root: THREE.Group;
  bones: string[];
  sockets: Partial<Record<SocketName, THREE.Object3D>>;
  animations: THREE.AnimationClip[];
  mappedAnimations: Record<string, string>;
  detectedRigId?: string;
  hasSkeleton: boolean;
  rootMotionStripped: boolean;
}

export interface LoadedGlbAsset {
  root: THREE.Group;
  animations: THREE.AnimationClip[];
  hasSkeleton: boolean;
  rawAnimations: string[];
  detectedRigId?: string;
  rootMotionStripped: boolean;
}

interface CachedGlbTemplate {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
  hasSkeleton: boolean;
  rawAnimations: string[];
  detectedRigId?: string;
  rootMotionStripped: boolean;
}

const glbTemplateCache = new Map<string, Promise<CachedGlbTemplate>>();
const animLibCache = new Map<string, Promise<THREE.AnimationClip[]>>();

function disposeTemplateTree(root: THREE.Object3D): void {
  const disposedTextures = new Set<THREE.Texture>();
  const texKeys = [
    'map',
    'normalMap',
    'roughnessMap',
    'metalnessMap',
    'emissiveMap',
    'aoMap',
    'bumpMap',
    'alphaMap',
    'lightMap',
  ] as const;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        const rec = m as unknown as Record<string, unknown>;
        for (const keyName of texKeys) {
          const tex = rec[keyName];
          if (tex instanceof THREE.Texture && !disposedTextures.has(tex)) {
            disposedTextures.add(tex);
            tex.dispose();
          }
        }
        m.dispose();
      }
    }
  });
}

/** Clears cached GLB templates and animation libraries and disposes settled GPU resources. */
export function clearGlbCaches(): void {
  const pendingTemplates = Array.from(glbTemplateCache.values());
  glbTemplateCache.clear();
  animLibCache.clear();
  for (const promise of pendingTemplates) {
    void promise.then(
      (tpl) => disposeTemplateTree(tpl.scene),
      () => {
        // Ignore rejected cache entries during teardown
      },
    );
  }
}

function resolveCategoryHeight(categoryOrHeight?: GlbCategory | number): number {
  if (typeof categoryOrHeight === 'number' && Number.isFinite(categoryOrHeight)) {
    return Math.max(0.1, categoryOrHeight);
  }
  switch (categoryOrHeight) {
    case 'item':
      return 1.1;
    case 'vehicle':
      return 2.6;
    case 'prop':
      return 3.0;
    case 'player':
    default:
      return 1.9;
  }
}

function tagGlbTextures(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    let hasTex = false;
    for (const m of mats) {
      if (m instanceof THREE.MeshStandardMaterial) {
        if (m.map) {
          hasTex = true;
          if (!m.userData.originalMap) m.userData.originalMap = m.map;
          m.userData.isGlbTexture = true;
        }
        if (!m.userData.originalColor) m.userData.originalColor = m.color.clone();
      }
    }
    if (hasTex) {
      obj.userData.isGlbTexture = true;
    }
  });
}

function hasAnySkeleton(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh || obj instanceof THREE.Bone || obj.type === 'Bone') {
      found = true;
    }
  });
  return found;
}

function parseGlbBuffer(buffer: ArrayBuffer, dracoDecoderPath = DEFAULT_DRACO_PATH): Promise<GLTF> {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    try {
      if (MeshoptDecoder) {
        loader.setMeshoptDecoder(MeshoptDecoder);
      }
    } catch {
      // Safe fallback if Meshopt WASM isn't supported in the runtime
    }

    let draco: { dispose?: () => void } | null = null;
    const cleanup = () => {
      try {
        draco?.dispose?.();
      } finally {
        draco = null;
      }
    };

    const runParse = () => {
      const start = () => {
        try {
          loader.parse(
            buffer,
            '',
            (gltf) => {
              cleanup();
              resolve(gltf);
            },
            (err) => {
              cleanup();
              reject(err instanceof Error ? err : new Error(String(err)));
            },
          );
        } catch (err) {
          cleanup();
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      };

      try {
        const ready = (MeshoptDecoder as { ready?: Promise<unknown> } | undefined)?.ready;
        if (ready && typeof ready.then === 'function') {
          ready.then(start, start);
        } else {
          start();
        }
      } catch {
        start();
      }
    };

    if (dracoDecoderPath && typeof window !== 'undefined') {
      import('three/examples/jsm/loaders/DRACOLoader.js')
        .then(({ DRACOLoader }) => {
          const instance = new DRACOLoader();
          draco = instance;
          instance.setDecoderPath(dracoDecoderPath);
          loader.setDRACOLoader(instance);
          runParse();
        })
        .catch(() => {
          cleanup();
          runParse();
        });
    } else {
      runParse();
    }
  });
}

function detectBonesAndSockets(root: THREE.Object3D): {
  bones: string[];
  sockets: Partial<Record<SocketName, THREE.Object3D>>;
} {
  const bones: string[] = [];
  const sockets: Partial<Record<SocketName, THREE.Object3D>> = {};

  root.traverse((obj) => {
    if (obj instanceof THREE.Bone || obj.type === 'Bone') {
      bones.push(obj.name);
      for (const rule of BONE_SOCKET_PATTERNS) {
        if (sockets[rule.socket]) continue;
        if (rule.patterns.some((re) => re.test(obj.name))) {
          const socketNode = new THREE.Object3D();
          socketNode.name = rule.socket;
          obj.add(socketNode);
          sockets[rule.socket] = socketNode;
        }
      }
    }
  });

  // Fallback standard root-relative sockets when model has no matching rig bones
  const ensureSocket = (name: SocketName, x: number, y: number, z: number) => {
    if (!sockets[name]) {
      const s = new THREE.Object3D();
      s.name = name;
      s.position.set(x, y, z);
      root.add(s);
      sockets[name] = s;
    }
  };
  ensureSocket('hand_right_socket', 0.45, 1.0, 0.2);
  ensureSocket('hand_left_socket', -0.45, 1.0, 0.2);
  ensureSocket('head_socket', 0, 1.85, 0);
  ensureSocket('chest_socket', 0, 1.25, 0.2);
  ensureSocket('back_socket', 0, 1.25, -0.2);

  return { bones, sockets };
}

function measureSceneStats(root: THREE.Object3D): { triangles: number; drawCalls: number } {
  let triangles = 0;
  let drawCalls = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      drawCalls += 1;
      obj.castShadow = true;
      obj.receiveShadow = true;
      const geo = obj.geometry;
      if (geo.index) {
        triangles += Math.round(geo.index.count / 3);
      } else {
        const pos = geo.getAttribute('position');
        if (pos) triangles += Math.round(pos.count / 3);
      }
    }
  });
  return { triangles, drawCalls };
}

function normalizeModelTransform(
  model: THREE.Object3D,
  targetHeight: number,
): { originalHeight: number; normalizedScale: number; root: THREE.Group } {
  const wrapper = new THREE.Group();
  wrapper.add(model);
  wrapper.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(wrapper);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const originalHeight = Math.max(0.01, size.y);
  const scale = targetHeight / originalHeight;
  model.scale.multiplyScalar(scale);
  model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  wrapper.updateMatrixWorld(true);

  return { originalHeight, normalizedScale: scale, root: wrapper };
}

function cloneTemplate(template: CachedGlbTemplate): THREE.Group {
  const cloned = template.hasSkeleton
    ? (skeletonClone(template.scene) as THREE.Group)
    : (template.scene.clone(true) as THREE.Group);

  cloned.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry) {
        obj.geometry.userData.sharedGlb = true;
      }
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map((m) => m.clone());
      } else if (obj.material) {
        obj.material = obj.material.clone();
      }
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
  tagGlbTextures(cloned);
  return cloned;
}

/**
 * Loads & caches a GLB animation library, stripping horizontal XZ root motion from all clips.
 */
export function loadAnimationLibrary(url: string): Promise<THREE.AnimationClip[]> {
  const existing = animLibCache.get(url);
  if (existing) return existing;

  const promise = (async () => {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Falha ao carregar biblioteca de animações (${res.status}): ${url}`);
    }
    const buf = await res.arrayBuffer();
    const gltf = await parseGlbBuffer(buf);
    return (gltf.animations ?? []).map((clip) => stripHorizontalRootMotion(clip).clip);
  })().catch((err) => {
    animLibCache.delete(url);
    throw err;
  });

  animLibCache.set(url, promise);
  return promise;
}

/**
 * Loads & caches a GLB asset from URL (Draco + Meshopt enabled), cloning skinned hierarchies
 * via `SkeletonUtils.clone` so multiple entities animate completely independently.
 */
export async function loadGlbFromUrl(url: string): Promise<LoadedGlbAsset> {
  let templatePromise = glbTemplateCache.get(url);
  if (!templatePromise) {
    templatePromise = (async (): Promise<CachedGlbTemplate> => {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`Falha ao carregar GLB (${res.status}): ${url}`);
      }
      const buf = await res.arrayBuffer();
      const gltf = await parseGlbBuffer(buf);
      tagGlbTextures(gltf.scene);
      const { bones } = detectBonesAndSockets(gltf.scene);
      const hasSkeleton = hasAnySkeleton(gltf.scene) || bones.length > 0;
      const detectedRigId = detectRigId(bones);
      const rawClips = gltf.animations ?? [];
      const rawAnimations = rawClips.map((c) => c.name);

      let strippedAny = false;
      const processedClips = rawClips.map((clip) => {
        const resStrip = stripHorizontalRootMotion(clip);
        if (resStrip.strippedTracks > 0) strippedAny = true;
        return resStrip.clip;
      });

      return {
        scene: gltf.scene,
        animations: processedClips,
        hasSkeleton,
        rawAnimations,
        detectedRigId,
        rootMotionStripped: strippedAny,
      };
    })().catch((err) => {
      glbTemplateCache.delete(url);
      throw err;
    });
    glbTemplateCache.set(url, templatePromise);
  }

  const template = await templatePromise;
  return {
    root: cloneTemplate(template),
    animations: template.animations.map((c) => c.clone()),
    hasSkeleton: template.hasSkeleton,
    rawAnimations: [...template.rawAnimations],
    detectedRigId: template.detectedRigId,
    rootMotionStripped: template.rootMotionStripped,
  };
}

/**
 * Instantiates a normalized GLB Group from a raw ArrayBuffer for live world spawning or Studio previews.
 * Backwards-compatible: accepts either a category hint or an explicit numeric height in meters.
 */
export async function instantiateFromBuffer(
  buffer: ArrayBuffer,
  categoryOrTargetHeight?: GlbCategory | number,
): Promise<InstantiatedGlbResult> {
  const gltf = await parseGlbBuffer(buffer.slice(0));
  tagGlbTextures(gltf.scene);
  const targetHeight = resolveCategoryHeight(categoryOrTargetHeight);
  const { root } = normalizeModelTransform(gltf.scene, targetHeight);
  const { bones, sockets } = detectBonesAndSockets(root);
  const hasSkeleton = hasAnySkeleton(root) || bones.length > 0;
  const detectedRigId = detectRigId(bones);

  let strippedAny = false;
  const rawClips = gltf.animations ?? [];
  for (const clip of rawClips) {
    if (stripHorizontalRootMotion(clip).strippedTracks > 0) {
      strippedAny = true;
    }
  }
  const retargeted = retargetClipsToSkeleton(rawClips, root);
  const finalClips = retargeted.length > 0 ? retargeted : rawClips.map((c) => stripHorizontalRootMotion(c).clip);
  const mappedAnimations = scoreAndMapAnimations(finalClips);

  return {
    root,
    bones,
    sockets,
    animations: finalClips,
    mappedAnimations,
    detectedRigId,
    hasSkeleton,
    rootMotionStripped: strippedAny || finalClips.length > 0,
  };
}

/**
 * Safe offline-capable GLB/GLTF importer with Draco + Meshopt support, magic-header check,
 * 25 MB hard cap, auto-scaling, skeleton/rig detection, horizontal root-motion stripping,
 * automatic shared humanoid animation library binding, and thumbnail capture via RendererBootstrap.
 */
export class GlbImporter {
  private dracoDecoderPath: string;

  constructor(dracoDecoderPath = DEFAULT_DRACO_PATH) {
    this.dracoDecoderPath = dracoDecoderPath;
  }

  async importFromFile(
    file: File,
    kind: GlbCategory = 'player',
    renderer?: RendererBootstrap,
  ): Promise<{ report: GlbImportReport; rawBuffer: ArrayBuffer }> {
    const rawBuffer = await file.arrayBuffer();
    const warnings: string[] = [];

    if (rawBuffer.byteLength > MAX_GLB_SIZE_BYTES) {
      throw new Error(
        `Arquivo .GLB muito grande (${(rawBuffer.byteLength / (1024 * 1024)).toFixed(1)} MB). Limite máximo: 25 MB.`,
      );
    }
    if (file.name.toLowerCase().endsWith('.glb')) {
      if (rawBuffer.byteLength < 12) {
        throw new Error('Arquivo .GLB inválido (cabeçalho truncado).');
      }
      const magic = new DataView(rawBuffer).getUint32(0, true);
      if (magic !== 0x46546c67) {
        throw new Error('Arquivo .GLB inválido (magic header "glTF" ausente).');
      }
    }

    if (rawBuffer.byteLength > MOBILE_MAX_BYTES) {
      warnings.push(
        `Tamanho ${(rawBuffer.byteLength / (1024 * 1024)).toFixed(1)} MB excede orçamento mobile recomendado (8 MB).`,
      );
    }

    const gltf = await parseGlbBuffer(rawBuffer.slice(0), this.dracoDecoderPath);
    tagGlbTextures(gltf.scene);
    const { triangles, drawCalls } = measureSceneStats(gltf.scene);

    if (triangles > MOBILE_MAX_TRIANGLES) {
      warnings.push(`Contagem de triângulos (${triangles.toLocaleString()}) excede orçamento mobile (80.000).`);
    }

    const targetHeight = resolveCategoryHeight(kind);
    const { originalHeight, normalizedScale, root } = normalizeModelTransform(gltf.scene, targetHeight);
    const { bones, sockets } = detectBonesAndSockets(root);
    const hasSkeleton = hasAnySkeleton(root) || bones.length > 0;
    const detectedRigId = detectRigId(bones);

    const rawClips = gltf.animations ?? [];
    const rawAnimations = rawClips.map((c) => c.name);
    let rootMotionStripped = false;
    let finalClips = rawClips.map((c) => {
      const s = stripHorizontalRootMotion(c);
      if (s.strippedTracks > 0) rootMotionStripped = true;
      return s.clip;
    });

    let retargetedFromLibrary: string | undefined;
    if (hasSkeleton && rawAnimations.length === 0) {
      try {
        const libClips = await loadAnimationLibrary(SHARED_HUMANOID_ANIM_LIBRARY.glbUrl);
        const retargeted = retargetClipsToSkeleton(libClips, root);
        if (retargeted.length > 0) {
          finalClips = retargeted;
          retargetedFromLibrary = SHARED_HUMANOID_ANIM_LIBRARY.id;
          rootMotionStripped = true;
        }
      } catch {
        warnings.push('Biblioteca compartilhada de animações indisponível offline; fallback procedural ativo.');
      }
    }

    const mappedAnimations = scoreAndMapAnimations(finalClips);

    // Optional studio thumbnail capture via shared renderer context
    let thumbnailUrl = '';
    if (renderer) {
      const thumbScene = new THREE.Scene();
      thumbScene.background = new THREE.Color('#0c1424');
      thumbScene.add(new THREE.HemisphereLight('#b3d4fc', '#2b3140', 1.1));
      const key = new THREE.DirectionalLight('#fff2dc', 2.4);
      key.position.set(4, 6, 5);
      const rim = new THREE.DirectionalLight('#38bdf8', 1.2);
      rim.position.set(-4, 3, -5);
      thumbScene.add(key, rim);
      thumbScene.add(root);

      const box = new THREE.Box3().setFromObject(root);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const radius = Math.max(0.8, size.length() * 0.52);

      const cam = new THREE.PerspectiveCamera(38, 320 / 200, 0.05, 200);
      cam.position.set(center.x + radius * 1.45, center.y + radius * 0.58, center.z + radius * 1.85);
      cam.lookAt(center);

      thumbnailUrl = renderer.captureThumbnail(thumbScene, cam, 320, 200);

      const disposeTreeWithTextures = (target: THREE.Object3D) => {
        const disposedTextures = new Set<THREE.Texture>();
        const texKeys = [
          'map',
          'normalMap',
          'roughnessMap',
          'metalnessMap',
          'emissiveMap',
          'aoMap',
          'bumpMap',
          'alphaMap',
          'lightMap',
        ] as const;
        target.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              const rec = m as unknown as Record<string, unknown>;
              for (const keyName of texKeys) {
                const tex = rec[keyName];
                if (tex instanceof THREE.Texture && !disposedTextures.has(tex)) {
                  disposedTextures.add(tex);
                  tex.dispose();
                }
              }
              m.dispose();
            }
          }
        });
      };
      disposeTreeWithTextures(thumbScene);
    } else {
      const disposedTextures = new Set<THREE.Texture>();
      const texKeys = [
        'map',
        'normalMap',
        'roughnessMap',
        'metalnessMap',
        'emissiveMap',
        'aoMap',
        'bumpMap',
        'alphaMap',
        'lightMap',
      ] as const;
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            const rec = m as unknown as Record<string, unknown>;
            for (const keyName of texKeys) {
              const tex = rec[keyName];
              if (tex instanceof THREE.Texture && !disposedTextures.has(tex)) {
                disposedTextures.add(tex);
                tex.dispose();
              }
            }
            m.dispose();
          }
        }
      });
    }

    const now = new Date().toISOString();
    const cleanName = file.name.replace(/\.(glb|gltf)$/i, '').replace(/[_-]+/g, ' ').trim() || 'GLB Importado';
    const idSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24) || 'asset';
    const id = `glb_${idSlug}_${Math.random().toString(36).slice(2, 6)}`;

    const baseMaterial = {
      albedo: '#cbd5e1',
      secondaryColor: '#334155',
      accentColor: '#38bdf8',
      metalness: 0.45,
      roughness: 0.42,
      clearcoat: 0.15,
      emissive: '#000000',
      emissiveIntensity: 0,
      fresnelRim: 0.35,
      wearEdge: 0.15,
      texturePreset: 'none' as const,
      materialGraph: [],
    };

    let blueprint: BlueprintEnvelope;
    if (kind === 'player') {
      const payload: PlayerBlueprint = {
        id,
        name: cleanName,
        archetype: 'custom',
        faction: 'allies',
        rigPreset: 'humanoid_v1',
        rigId: detectedRigId,
        scale: 1.0,
        mountable: false,
        canFly: false,
        glbAssetId: id,
        material: baseMaterial,
        extraParts: [],
        stats: { maxHp: 220, maxEnergy: 100, attack: 26, defense: 10, speed: 9.5 },
        equippedItemIds: [],
        abilityIds: ['ab_solar_slash', 'ab_hero_dash'],
        dropItemIds: [],
        decisionModel: {
          archetype: 'guardian_ally',
          aggression: 0.65,
          caution: 0.35,
          loyalty: 0.9,
          curiosity: 0.4,
          preferredRange: 3.5,
          elementalFocus: 'physical',
          retreatHpRatio: 0.2,
        },
      };
      blueprint = {
        id,
        kind: 'player',
        name: cleanName,
        description: `Modelo GLB importado (${triangles.toLocaleString()} tris, ${bones.length} ossos detectados).`,
        tags: ['glb', 'importado', 'custom'],
        parentId: null,
        ownerId: 'local-creator',
        visibility: 'public',
        license: 'CC0',
        thumbnailUrl: thumbnailUrl || undefined,
        createdAt: now,
        updatedAt: now,
        payload: payload as unknown as Record<string, unknown>,
      };
    } else {
      const isVeh = kind === 'vehicle';
      const payload: ItemBlueprint = {
        id,
        name: cleanName,
        itemType: isVeh ? 'vehicle' : kind === 'prop' ? 'prop' : 'weapon',
        vehicleClass: isVeh ? 'car' : undefined,
        rigPreset: isVeh ? 'vehicle_wheel_v1' : 'prop_static',
        socket: isVeh ? 'pilot_socket' : undefined,
        element: 'physical',
        scale: 1.0,
        glbAssetId: id,
        material: baseMaterial,
        parts: [],
        modifiers: {
          attackBonus: 0,
          defenseBonus: 0,
          speedBonus: isVeh ? 12 : 0,
          maxHpBonus: 0,
          isHeavyImpact: isVeh,
        },
        grantedAbilityIds: isVeh ? ['ab_hero_dash'] : [],
        stackable: false,
        healAmount: 0,
        maxSpeed: isVeh ? 32 : 10,
      };
      blueprint = {
        id,
        kind: 'item',
        name: cleanName,
        description: `Asset GLB importado (${triangles.toLocaleString()} tris).`,
        tags: ['glb', 'importado', kind],
        parentId: null,
        ownerId: 'local-creator',
        visibility: 'public',
        license: 'CC0',
        thumbnailUrl: thumbnailUrl || undefined,
        createdAt: now,
        updatedAt: now,
        payload: payload as unknown as Record<string, unknown>,
      };
    }

    const mappedSockets = Object.keys(sockets) as SocketName[];

    return {
      rawBuffer,
      report: {
        fileName: file.name,
        fileSizeBytes: rawBuffer.byteLength,
        triangleCount: triangles,
        drawCallCount: drawCalls,
        originalHeight,
        normalizedScale,
        detectedBones: bones,
        rawAnimations,
        detectedRigId,
        hasSkeleton,
        rootMotionStripped,
        retargetedFromLibrary,
        mappedSockets,
        mappedAnimations,
        warnings,
        blueprint,
      },
    };
  }

  /** Backwards-compatible V1 wrapper delegating to `importFromFile`. */
  async importFile(
    file: File,
    renderer: RendererBootstrap,
    categoryHint: 'player' | 'vehicle' | 'item' = 'player',
  ): Promise<{ report: GlbImportReport; rawBuffer: ArrayBuffer }> {
    return this.importFromFile(file, categoryHint, renderer);
  }
}
