import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  type AnimationState,
  type BlueprintEnvelope,
  type GlbImportReport,
  type ItemBlueprint,
  type PlayerBlueprint,
  type SocketName,
} from '../core/schemas';
import type { RendererBootstrap } from '../render/RendererBootstrap';

const MOBILE_MAX_BYTES = 8 * 1024 * 1024;
const MOBILE_MAX_TRIANGLES = 80_000;

const BONE_SOCKET_PATTERNS: Array<{ socket: SocketName; patterns: RegExp[] }> = [
  {
    socket: 'hand_right_socket',
    patterns: [/mixamorig:?righthand/i, /hand[._-]?r\b/i, /right[._-]?hand/i, /r[._-]?hand/i, /wrist[._-]?r/i],
  },
  {
    socket: 'hand_left_socket',
    patterns: [/mixamorig:?lefthand/i, /hand[._-]?l\b/i, /left[._-]?hand/i, /l[._-]?hand/i, /wrist[._-]?l/i],
  },
  {
    socket: 'head_socket',
    patterns: [/mixamorig:?head/i, /\bhead\b/i, /\bskull\b/i, /\bcranium\b/i],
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
    patterns: [/saddle/i, /mount/i, /pelvis/i, /hips/i],
  },
  {
    socket: 'pilot_socket',
    patterns: [/cockpit/i, /seat/i, /pilot/i, /cabin/i],
  },
];

const ANIM_STATE_PATTERNS: Array<{ state: AnimationState; patterns: RegExp[] }> = [
  { state: 'idle', patterns: [/idle/i, /stand/i, /breath/i, /rest/i] },
  { state: 'walk', patterns: [/walk/i, /march/i, /trot/i] },
  { state: 'run', patterns: [/run/i, /sprint/i, /jog/i] },
  { state: 'gallop', patterns: [/gallop/i, /canter/i] },
  { state: 'fly', patterns: [/fly/i, /flap/i, /glide/i, /hover/i] },
  { state: 'primary_attack', patterns: [/attack/i, /slash/i, /swing/i, /strike/i, /punch/i, /bite/i] },
  { state: 'hit_react', patterns: [/hit/i, /hurt/i, /damage/i, /stagger/i] },
  { state: 'death', patterns: [/death/i, /die/i, /fall/i, /dead/i] },
];

export interface InstantiatedGlbResult {
  root: THREE.Group;
  bones: string[];
  sockets: Partial<Record<SocketName, THREE.Object3D>>;
  animations: THREE.AnimationClip[];
}

function parseGlbBuffer(buffer: ArrayBuffer, dracoDecoderPath?: string): Promise<GLTF> {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    let draco: { dispose?: () => void } | null = null;
    const cleanup = () => {
      try {
        draco?.dispose?.();
      } finally {
        draco = null;
      }
    };
    const runParse = () => {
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

    if (dracoDecoderPath) {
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

function mapAnimations(clips: THREE.AnimationClip[]): Record<string, string> {
  const mapped: Record<string, string> = {};
  for (const clip of clips) {
    for (const rule of ANIM_STATE_PATTERNS) {
      if (mapped[rule.state]) continue;
      if (rule.patterns.some((re) => re.test(clip.name))) {
        mapped[rule.state] = clip.name;
      }
    }
  }
  return mapped;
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

/**
 * Instantiates a normalized GLB Group from a raw ArrayBuffer for live world spawning or Studio previews.
 */
export async function instantiateFromBuffer(buffer: ArrayBuffer): Promise<InstantiatedGlbResult> {
  const gltf = await parseGlbBuffer(buffer.slice(0));
  const { root } = normalizeModelTransform(gltf.scene, 1.9);
  const { bones, sockets } = detectBonesAndSockets(root);
  return {
    root,
    bones,
    sockets,
    animations: gltf.animations ?? [],
  };
}

/**
 * Safe offline-capable GLB/GLTF importer with mobile budget checks, auto-scaling,
 * heuristic bone->socket & clip->state binding, and thumbnail capture via RendererBootstrap.
 */
export class GlbImporter {
  private dracoDecoderPath?: string;

  constructor(dracoDecoderPath?: string) {
    this.dracoDecoderPath = dracoDecoderPath;
  }

  async importFile(
    file: File,
    renderer: RendererBootstrap,
    categoryHint: 'player' | 'vehicle' | 'item' = 'player',
  ): Promise<{ report: GlbImportReport; rawBuffer: ArrayBuffer }> {
    const rawBuffer = await file.arrayBuffer();
    const warnings: string[] = [];

    const HARD_MAX_BYTES = 10 * 1024 * 1024;
    if (rawBuffer.byteLength > HARD_MAX_BYTES) {
      throw new Error(
        `Arquivo .GLB muito grande (${(rawBuffer.byteLength / (1024 * 1024)).toFixed(1)} MB). Limite máximo: 10 MB.`,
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
    const { triangles, drawCalls } = measureSceneStats(gltf.scene);

    if (triangles > MOBILE_MAX_TRIANGLES) {
      warnings.push(`Contagem de triângulos (${triangles.toLocaleString()}) excede orçamento mobile (80.000).`);
    }

    const targetHeight = categoryHint === 'vehicle' ? 4.5 : categoryHint === 'player' ? 1.9 : 1.6;
    const { originalHeight, normalizedScale, root } = normalizeModelTransform(gltf.scene, targetHeight);
    const { bones, sockets } = detectBonesAndSockets(root);
    const mappedAnimations = mapAnimations(gltf.animations ?? []);

    // Render studio thumbnail using the shared renderer context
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

    const thumbnailUrl = renderer.captureThumbnail(thumbScene, cam, 320, 200);

    // Build Blueprint envelope so imported GLB is immediately forkable & serializable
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
    if (categoryHint === 'player') {
      const payload: PlayerBlueprint = {
        id,
        name: cleanName,
        archetype: 'custom',
        faction: 'allies',
        rigPreset: 'humanoid_v1',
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
      const isVeh = categoryHint === 'vehicle';
      const payload: ItemBlueprint = {
        id,
        name: cleanName,
        itemType: isVeh ? 'vehicle' : 'prop',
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
        tags: ['glb', 'importado', categoryHint],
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

    // Dispose preview geometries, materials, and embedded textures created for thumbnail parse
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
    thumbScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          const rec = m as unknown as Record<string, unknown>;
          for (const key of texKeys) {
            const tex = rec[key];
            if (tex instanceof THREE.Texture && !disposedTextures.has(tex)) {
              disposedTextures.add(tex);
              tex.dispose();
            }
          }
          m.dispose();
        }
      }
    });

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
        mappedSockets,
        mappedAnimations,
        warnings,
        blueprint,
      },
    };
  }
}
