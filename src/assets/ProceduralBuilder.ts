import * as THREE from 'three';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type {
  ElementType,
  ItemBlueprint,
  PbrMaterialSpec,
  PlayerBlueprint,
  ProceduralPartSpec,
  RigPreset,
  SocketName,
} from '../core/schemas';
import { createPbrMaterial, updateMaterialUniforms } from '../render/MaterialFactory';
import { ELEMENT_COLORS } from '../render/VfxPool';
import {
  detectRigId,
  retargetClipsToSkeleton,
  scoreAndMapAnimations,
} from './AnimationRetargeter';

export interface BuiltAsset {
  root: THREE.Group;
  sockets: Partial<Record<SocketName, THREE.Object3D>>;
  parts: Record<string, THREE.Object3D>;
  rigPreset: RigPreset;
  mixer?: THREE.AnimationMixer;
  clips?: Record<string, THREE.AnimationAction>;
  mappedAnimations?: Record<string, string>;
  hasExternalGlb?: boolean;
  hasSkeleton?: boolean;
  closedCockpit?: boolean;
  auraMesh?: THREE.Object3D;
  updateMaterial(spec: Partial<PbrMaterialSpec>, opts?: { forceTintGlb?: boolean }): void;
  dispose(): void;
}

function tagPartName(obj: THREE.Object3D, partName: string): void {
  obj.userData.partName = partName;
  obj.traverse((child) => {
    if (!child.userData.partName) {
      child.userData.partName = partName;
    }
  });
}

function markColorSlot<T extends THREE.Material>(mat: T, slot: string): T {
  mat.userData.colorSlot = slot;
  if (mat instanceof THREE.MeshStandardMaterial) {
    mat.userData.originalColor = mat.color.clone();
    if (mat.map) mat.userData.originalMap = mat.map;
  }
  return mat;
}

function makeMaterialBundle(spec: PbrMaterialSpec) {
  const primary = markColorSlot(
    createPbrMaterial({
      ...spec,
      emissiveIntensity: Math.min(0.24, spec.emissiveIntensity * 0.12),
    }),
    'albedo',
  );
  const secondary = markColorSlot(
    createPbrMaterial({
      ...spec,
      albedo: spec.secondaryColor,
      emissiveIntensity: Math.min(0.22, spec.emissiveIntensity * 0.1),
      metalness: Math.max(0.08, spec.metalness * 0.55),
      roughness: Math.min(0.95, spec.roughness + 0.14),
    }),
    'secondaryColor',
  );
  const accent = markColorSlot(
    createPbrMaterial({
      ...spec,
      albedo: spec.accentColor,
      emissive: spec.accentColor,
      emissiveIntensity: Math.min(0.85, Math.max(0.25, spec.emissiveIntensity * 0.35)),
      metalness: 0.72,
      roughness: 0.2,
    }),
    'accentColor',
  );
  const emissive = markColorSlot(
    createPbrMaterial({
      ...spec,
      albedo: spec.emissive !== '#000000' ? spec.emissive : spec.accentColor,
      emissive: spec.emissive !== '#000000' ? spec.emissive : spec.accentColor,
      emissiveIntensity: Math.max(1.1, Math.min(2.6, spec.emissiveIntensity > 0 ? spec.emissiveIntensity * 0.95 : 1.7)),
      metalness: 0.2,
      roughness: 0.12,
      texturePreset: 'none',
    }),
    'emissive',
  );
  const darkMetal = markColorSlot(
    createPbrMaterial({
      ...spec,
      albedo: '#1e293b',
      emissive: '#000000',
      emissiveIntensity: 0,
      metalness: 0.85,
      roughness: 0.34,
      texturePreset: 'brushed_metal',
    }),
    'darkMetal',
  );
  const glass = markColorSlot(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#0f172a'),
      metalness: 0.15,
      roughness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      transparent: true,
      opacity: 0.72,
      emissive: new THREE.Color(spec.accentColor),
      emissiveIntensity: 0.22,
    }),
    'glass',
  );
  return { primary, secondary, accent, emissive, darkMetal, glass };
}

type MaterialBundle = ReturnType<typeof makeMaterialBundle>;

function addShadowMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  name?: string,
): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = true;
  m.receiveShadow = true;
  if (name) m.name = name;
  parent.add(m);
  return m;
}

function makeSocket(parent: THREE.Object3D, name: SocketName, x: number, y: number, z: number): THREE.Object3D {
  const s = new THREE.Object3D();
  s.name = name;
  s.position.set(x, y, z);
  parent.add(s);
  return s;
}

function buildBladeGeometry(length = 1.15, width = 0.14): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(width * 0.52, length * 0.08);
  shape.lineTo(width * 0.42, length * 0.78);
  shape.lineTo(0, length);
  shape.lineTo(-width * 0.42, length * 0.78);
  shape.lineTo(-width * 0.52, length * 0.08);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.014,
    bevelThickness: 0.014,
  });
  geo.translate(0, 0, -0.016);
  geo.computeVertexNormals();
  return geo;
}

function buildWingGeometry(span = 3.2, chord = 1.45): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(span * 0.35, chord * 0.75, span * 0.58, chord * 0.55);
  shape.quadraticCurveTo(span * 0.85, chord * 0.42, span, chord * 0.1);
  shape.quadraticCurveTo(span * 0.78, -chord * 0.18, span * 0.62, -chord * 0.55);
  shape.quadraticCurveTo(span * 0.44, -chord * 0.12, span * 0.28, -chord * 0.62);
  shape.quadraticCurveTo(span * 0.12, -chord * 0.22, 0, -chord * 0.48);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.05,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.018,
    bevelThickness: 0.018,
  });
  geo.translate(0, 0, -0.025);
  geo.computeVertexNormals();
  return geo;
}

function buildSailGeometry(width = 3.6, height = 3.4): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 10, 8);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = x / (width * 0.5);
    const ny = y / (height * 0.5);
    // Billowing forward wind curve (+Z)
    const bulge = (1 - nx * nx * 0.55) * (1 - ny * ny * 0.65) * 0.72;
    pos.setZ(i, bulge);
  }
  geo.computeVertexNormals();
  return geo;
}

function createAuraGroup(element: ElementType, radius = 1.25): THREE.Group {
  const palette = ELEMENT_COLORS[element] ?? ELEMENT_COLORS.arcane;
  const g = new THREE.Group();
  g.name = 'aura_group';

  const ringMat = new THREE.MeshBasicMaterial({
    color: palette.glow,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const baseRing = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.055, 8, 36), ringMat);
  baseRing.rotation.x = Math.PI * 0.5;
  baseRing.position.y = 0.08;
  g.add(baseRing);

  const haloMat = new THREE.MeshBasicMaterial({
    color: palette.core,
    transparent: true,
    opacity: 0.28,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const verticalRing = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.76, 0.03, 6, 28), haloMat);
  verticalRing.rotation.x = Math.PI * 0.36;
  verticalRing.position.y = 0.78;
  g.add(verticalRing);

  const moteGeo = new THREE.OctahedronGeometry(0.085, 0);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const mote = new THREE.Mesh(moteGeo, ringMat);
    mote.position.set(Math.cos(a) * radius * 0.92, 0.55 + (i % 2) * 0.45, Math.sin(a) * radius * 0.92);
    g.add(mote);
  }
  return g;
}

function createCustomPartGeometry(shape: ProceduralPartSpec['shape']): THREE.BufferGeometry {
  switch (shape) {
    case 'box':
      return new THREE.BoxGeometry(0.45, 0.45, 0.45);
    case 'sphere':
      return new THREE.SphereGeometry(0.28, 16, 12);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.2, 0.22, 0.6, 12);
    case 'cone':
      return new THREE.ConeGeometry(0.24, 0.65, 10);
    case 'capsule':
      return new THREE.CapsuleGeometry(0.18, 0.35, 6, 10);
    case 'torus':
      return new THREE.TorusGeometry(0.28, 0.07, 8, 20);
    case 'lathe': {
      const pts = [
        new THREE.Vector2(0.01, 0),
        new THREE.Vector2(0.24, 0.12),
        new THREE.Vector2(0.16, 0.36),
        new THREE.Vector2(0.26, 0.58),
        new THREE.Vector2(0.01, 0.68),
      ];
      return new THREE.LatheGeometry(pts, 14);
    }
    case 'extrude_blade':
      return buildBladeGeometry(0.85, 0.14);
    case 'tube': {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 0.25, 0.15),
        new THREE.Vector3(0, 0.5, 0.05),
      ]);
      return new THREE.TubeGeometry(curve, 12, 0.06, 8, false);
    }
    case 'wing':
      return buildWingGeometry(1.4, 0.65);
    case 'sail':
      return buildSailGeometry(1.1, 1.1);
  }
}

function attachCustomParts(
  customParts: ProceduralPartSpec[],
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  partsMap: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  for (const spec of customParts) {
    const mat =
      spec.colorSlot === 'secondaryColor'
        ? mats.secondary
        : spec.colorSlot === 'accentColor'
          ? mats.accent
          : spec.colorSlot === 'emissive'
            ? mats.emissive
            : mats.primary;
    const parent = (spec.socket && sockets[spec.socket]) || root;
    const geo = createCustomPartGeometry(spec.shape);
    const mesh = addShadowMesh(parent, geo, mat, spec.name);
    mesh.position.set(spec.position[0], spec.position[1], spec.position[2]);
    mesh.rotation.set(spec.rotation[0], spec.rotation[1], spec.rotation[2]);
    mesh.scale.set(spec.scale[0], spec.scale[1], spec.scale[2]);
    partsMap[spec.name] = mesh;

    if (spec.mirrorX && Math.abs(spec.position[0]) > 0.001) {
      const mirror = addShadowMesh(parent, geo, mat, `${spec.name}_mirror`);
      mirror.position.set(-spec.position[0], spec.position[1], spec.position[2]);
      mirror.rotation.set(spec.rotation[0], -spec.rotation[1], -spec.rotation[2]);
      mirror.scale.set(-spec.scale[0], spec.scale[1], spec.scale[2]);
      partsMap[`${spec.name}_mirror`] = mirror;
    }
  }
}

function buildHumanoid(
  bp: PlayerBlueprint,
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  const arch = bp.archetype;
  const isOrc = arch === 'orc' || arch === 'boss_orc' || arch === 'troll' || arch === 'giant';
  const isBoss = arch === 'boss_orc' || arch === 'giant';
  const isMage = arch === 'mage';
  const isRobot = arch === 'robot' || arch === 'mech';
  const isNinja = arch === 'ninja';
  const isElf = arch === 'elf' || arch === 'archer';
  const isDemon = arch === 'demon';
  const isCyber = arch === 'cyberpunk' || arch === 'sport';
  const isSkeleton = arch === 'skeleton';
  const shoulderW = isOrc ? 0.39 : isRobot ? 0.38 : 0.31;
  const torsoW = isOrc ? 0.56 : isRobot ? 0.54 : 0.44;
  const hipY = 0.88;

  // Pelvis / waist tassets
  const pelvis = new THREE.Group();
  pelvis.position.set(0, hipY, 0);
  root.add(pelvis);
  parts.pelvis = pelvis;

  const waist = addShadowMesh(pelvis, new THREE.CylinderGeometry(torsoW * 0.42, torsoW * 0.46, 0.24, 10), mats.secondary);
  waist.position.y = 0.06;
  const belt = addShadowMesh(pelvis, new THREE.TorusGeometry(torsoW * 0.44, 0.04, 6, 16), mats.accent);
  belt.rotation.x = Math.PI * 0.5;
  belt.position.y = 0.05;

  // Layered armored tassets
  const tassetGeo = new THREE.BoxGeometry(0.18, 0.28, 0.06);
  for (const side of [-1, 1]) {
    const tasset = addShadowMesh(pelvis, tassetGeo, isOrc ? mats.secondary : mats.primary);
    tasset.position.set(side * (torsoW * 0.46), -0.06, 0.04);
    tasset.rotation.z = side * 0.22;
  }

  // Legs (articulated hip pivots)
  for (const [side, key] of [
    [-1, 'leg_left'],
    [1, 'leg_right'],
  ] as const) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.14, 0, 0);
    pelvis.add(hip);
    parts[key] = hip;

    const thigh = addShadowMesh(hip, new THREE.CapsuleGeometry(isOrc ? 0.105 : 0.088, 0.28, 6, 10), mats.secondary);
    thigh.position.y = -0.22;
    const knee = addShadowMesh(hip, new THREE.SphereGeometry(0.085, 10, 8), mats.accent);
    knee.position.set(0, -0.44, 0.03);
    const shin = addShadowMesh(hip, new THREE.CylinderGeometry(0.082, 0.098, 0.34, 10), mats.primary);
    shin.position.y = -0.62;
    const boot = addShadowMesh(hip, new THREE.BoxGeometry(0.15, 0.13, 0.28), mats.darkMetal);
    boot.position.set(0, -0.81, 0.05);
    tagPartName(hip, 'legs');
  }

  // Torso cuirass
  const torso = new THREE.Group();
  torso.position.set(0, 0.16, 0);
  pelvis.add(torso);
  parts.torso = torso;

  const chestPts = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(torsoW * 0.44, 0.04),
    new THREE.Vector2(torsoW * 0.54, 0.28),
    new THREE.Vector2(torsoW * 0.58, 0.48),
    new THREE.Vector2(torsoW * 0.34, 0.58),
    new THREE.Vector2(0.01, 0.6),
  ];
  const cuirass = addShadowMesh(torso, new THREE.LatheGeometry(chestPts, 12), mats.primary);
  cuirass.scale.set(1.05, 1, isOrc ? 0.85 : 0.72);
  cuirass.position.y = 0.0;

  // Glowing chest emblem core
  const emblem = addShadowMesh(torso, new THREE.OctahedronGeometry(0.095, 0), mats.emissive);
  emblem.position.set(0, 0.36, isOrc ? 0.24 : 0.21);
  emblem.scale.set(0.85, 1.25, 0.45);

  sockets.chest_socket = makeSocket(torso, 'chest_socket', 0, 0.34, 0.22);
  sockets.back_socket = makeSocket(torso, 'back_socket', 0, 0.44, -0.2);

  // Flowing cloth cape on knights / mages / boss orc
  if (!isOrc || isBoss) {
    const capePivot = new THREE.Group();
    capePivot.position.set(0, 0.54, -0.18);
    torso.add(capePivot);
    parts.cape = capePivot;

    const capeGeo = new THREE.PlaneGeometry(0.56, 1.12, 4, 8);
    const cPos = capeGeo.getAttribute('position');
    for (let i = 0; i < cPos.count; i++) {
      const y = cPos.getY(i);
      const t = (0.56 - y) / 1.12;
      cPos.setX(i, cPos.getX(i) * (0.72 + t * 0.52));
      cPos.setZ(i, -t * 0.14 + Math.sin(t * Math.PI) * 0.08);
    }
    capeGeo.translate(0, -0.56, 0);
    capeGeo.computeVertexNormals();
    const capeMat = createPbrMaterial({
      ...bp.material,
      albedo: isBoss ? '#7f1d1d' : isMage ? '#4c1d95' : bp.material.secondaryColor,
      emissive: '#000000',
      emissiveIntensity: 0,
      metalness: 0.06,
      roughness: 0.85,
      texturePreset: 'cloth',
    });
    capeMat.side = THREE.DoubleSide;
    addShadowMesh(capePivot, capeGeo, capeMat, 'cape_cloth');
  }

  // Head & sculpted helm / orc tusks
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.62, isOrc ? 0.05 : 0);
  torso.add(headPivot);
  parts.head = headPivot;

  const neck = addShadowMesh(headPivot, new THREE.CylinderGeometry(0.09, 0.11, 0.14, 10), mats.darkMetal);
  neck.position.y = 0.04;

  if (isOrc) {
    const skull = addShadowMesh(headPivot, new THREE.DodecahedronGeometry(0.19, 1), mats.primary);
    skull.position.y = 0.22;
    skull.scale.set(1.06, 1.0, 1.05);
    const brow = addShadowMesh(headPivot, new THREE.BoxGeometry(0.28, 0.075, 0.18), mats.primary);
    brow.position.set(0, 0.26, 0.11);
    const jaw = addShadowMesh(headPivot, new THREE.BoxGeometry(0.24, 0.11, 0.16), mats.primary);
    jaw.position.set(0, 0.13, 0.12);
    const tuskGeo = new THREE.ConeGeometry(0.028, 0.12, 6);
    const tuskMat = new THREE.MeshStandardMaterial({ color: '#f5f0e1', roughness: 0.35 });
    for (const side of [-1, 1]) {
      const tusk = addShadowMesh(headPivot, tuskGeo, tuskMat);
      tusk.position.set(side * 0.08, 0.17, 0.2);
      tusk.rotation.set(0.35, 0, -side * 0.25);
      const eye = addShadowMesh(headPivot, new THREE.SphereGeometry(0.024, 8, 6), mats.emissive);
      eye.position.set(side * 0.068, 0.23, 0.17);
    }
    if (isBoss) {
      const crown = addShadowMesh(headPivot, new THREE.CylinderGeometry(0.19, 0.17, 0.12, 8), mats.darkMetal);
      crown.position.y = 0.34;
      const hornGeo = new THREE.ConeGeometry(0.045, 0.28, 7);
      for (const side of [-1, 1]) {
        const horn = addShadowMesh(headPivot, hornGeo, mats.accent);
        horn.position.set(side * 0.18, 0.42, 0.0);
        horn.rotation.z = -side * 0.58;
      }
    }
  } else if (isRobot) {
    // Sleek armored robot / mech head with glowing panoramic visor & twin antennae
    const helm = addShadowMesh(headPivot, new THREE.BoxGeometry(0.28, 0.26, 0.28), mats.primary);
    helm.position.y = 0.22;
    const faceplate = addShadowMesh(headPivot, new THREE.BoxGeometry(0.25, 0.09, 0.12), mats.darkMetal);
    faceplate.position.set(0, 0.22, 0.12);
    const visor = addShadowMesh(headPivot, new THREE.BoxGeometry(0.24, 0.06, 0.06), mats.emissive);
    visor.position.set(0, 0.24, 0.17);
    const coreDot = addShadowMesh(torso, new THREE.CylinderGeometry(0.1, 0.1, 0.06, 16), mats.emissive);
    coreDot.rotation.x = Math.PI * 0.5;
    coreDot.position.set(0, 0.36, 0.24);
    for (const side of [-1, 1]) {
      const ant = addShadowMesh(headPivot, new THREE.CylinderGeometry(0.014, 0.02, 0.22, 6), mats.accent);
      ant.position.set(side * 0.13, 0.4, -0.02);
      ant.rotation.z = -side * 0.18;
      const vent = addShadowMesh(torso, new THREE.BoxGeometry(0.12, 0.16, 0.18), mats.darkMetal);
      vent.position.set(side * 0.24, 0.52, -0.18);
    }
  } else if (isNinja) {
    const hood = addShadowMesh(headPivot, new THREE.SphereGeometry(0.165, 12, 10), mats.secondary);
    hood.position.y = 0.22;
    const mask = addShadowMesh(headPivot, new THREE.BoxGeometry(0.24, 0.12, 0.2), mats.darkMetal);
    mask.position.set(0, 0.16, 0.06);
    for (const side of [-1, 1]) {
      const eye = addShadowMesh(headPivot, new THREE.BoxGeometry(0.06, 0.025, 0.04), mats.emissive);
      eye.position.set(side * 0.06, 0.25, 0.155);
      const ribbon = addShadowMesh(headPivot, new THREE.BoxGeometry(0.06, 0.02, 0.32), mats.accent);
      ribbon.position.set(side * 0.05, 0.28, -0.24);
      ribbon.rotation.x = -0.35;
    }
  } else if (isElf) {
    const face = addShadowMesh(headPivot, new THREE.SphereGeometry(0.145, 12, 10), mats.primary);
    face.position.y = 0.22;
    const circlet = addShadowMesh(headPivot, new THREE.TorusGeometry(0.152, 0.018, 6, 18), mats.accent);
    circlet.rotation.x = Math.PI * 0.5;
    circlet.position.y = 0.29;
    const earGroup = new THREE.Group();
    earGroup.position.set(0, 0.23, 0);
    headPivot.add(earGroup);
    parts.ears = earGroup;
    for (const side of [-1, 1]) {
      const ear = addShadowMesh(earGroup, new THREE.ConeGeometry(0.036, 0.22, 6), mats.primary);
      ear.position.set(side * 0.2, 0.02, -0.02);
      ear.rotation.z = -side * 1.18;
      ear.rotation.y = side * 0.25;
      const eye = addShadowMesh(headPivot, new THREE.SphereGeometry(0.022, 8, 6), mats.emissive);
      eye.position.set(side * 0.055, 0.22, 0.13);
    }
    tagPartName(earGroup, 'ears');
    const quiver = addShadowMesh(torso, new THREE.CylinderGeometry(0.065, 0.055, 0.48, 8), mats.secondary);
    quiver.position.set(0.14, 0.36, -0.22);
    quiver.rotation.z = 0.38;
  } else if (isDemon) {
    const skull = addShadowMesh(headPivot, new THREE.DodecahedronGeometry(0.175, 1), mats.primary);
    skull.position.y = 0.22;
    for (const side of [-1, 1]) {
      const horn = addShadowMesh(headPivot, new THREE.ConeGeometry(0.048, 0.36, 7), mats.darkMetal);
      horn.position.set(side * 0.14, 0.42, -0.03);
      horn.rotation.z = -side * 0.55;
      horn.rotation.x = -0.35;
      const eye = addShadowMesh(headPivot, new THREE.SphereGeometry(0.028, 8, 6), mats.emissive);
      eye.position.set(side * 0.065, 0.23, 0.16);
    }
  } else if (isCyber) {
    const head = addShadowMesh(headPivot, new THREE.SphereGeometry(0.15, 12, 10), mats.primary);
    head.position.y = 0.22;
    const shades = addShadowMesh(headPivot, new THREE.BoxGeometry(0.28, 0.065, 0.1), mats.emissive);
    shades.position.set(0, 0.24, 0.13);
    const collar = addShadowMesh(torso, new THREE.TorusGeometry(0.22, 0.045, 6, 16), mats.accent);
    collar.rotation.x = Math.PI * 0.5;
    collar.position.y = 0.54;
  } else if (isSkeleton) {
    const boneMat = markColorSlot(
      new THREE.MeshStandardMaterial({ color: '#e7e2d5', roughness: 0.65, metalness: 0.08 }),
      'albedo',
    );
    const skull = addShadowMesh(headPivot, new THREE.SphereGeometry(0.155, 10, 8), boneMat);
    skull.position.y = 0.23;
    const jaw = addShadowMesh(headPivot, new THREE.BoxGeometry(0.14, 0.09, 0.12), boneMat);
    jaw.position.set(0, 0.11, 0.06);
    for (const side of [-1, 1]) {
      const sock = addShadowMesh(headPivot, new THREE.SphereGeometry(0.035, 8, 6), mats.darkMetal);
      sock.position.set(side * 0.055, 0.24, 0.135);
      const glint = addShadowMesh(headPivot, new THREE.SphereGeometry(0.015, 6, 6), mats.emissive);
      glint.position.set(side * 0.055, 0.24, 0.162);
    }
    for (let i = 0; i < 3; i++) {
      const rib = addShadowMesh(torso, new THREE.TorusGeometry(0.17, 0.02, 5, 12), boneMat);
      rib.rotation.x = Math.PI * 0.5;
      rib.position.y = 0.24 + i * 0.11;
    }
  } else if (bp.archetype === 'mage') {
    const face = addShadowMesh(headPivot, new THREE.SphereGeometry(0.145, 12, 10), mats.darkMetal);
    face.position.y = 0.2;
    const eyeGeo = new THREE.SphereGeometry(0.022, 8, 6);
    for (const side of [-1, 1]) {
      const eye = addShadowMesh(headPivot, eyeGeo, mats.emissive);
      eye.position.set(side * 0.055, 0.21, 0.125);
    }
    const brim = addShadowMesh(headPivot, new THREE.CylinderGeometry(0.29, 0.33, 0.032, 16), mats.secondary);
    brim.position.y = 0.31;
    brim.rotation.x = -0.14;
    const band = addShadowMesh(headPivot, new THREE.TorusGeometry(0.165, 0.022, 8, 16), mats.emissive);
    band.rotation.x = Math.PI * 0.5 - 0.14;
    band.position.y = 0.34;
    const hatCone = addShadowMesh(headPivot, new THREE.ConeGeometry(0.17, 0.48, 12), mats.secondary);
    hatCone.position.set(0, 0.54, -0.05);
    hatCone.rotation.x = -0.34;
    const robeSkirt = addShadowMesh(torso, new THREE.CylinderGeometry(0.22, 0.36, 0.72, 12, 1, true), mats.secondary);
    robeSkirt.position.set(0, -0.38, 0);
    const floatingOrb = addShadowMesh(torso, new THREE.OctahedronGeometry(0.075, 0), mats.emissive);
    floatingOrb.position.set(-0.44, 0.62, 0.12);
    parts.mage_orb = floatingOrb;
  } else {
    const helmPts = [
      new THREE.Vector2(0.01, 0),
      new THREE.Vector2(0.145, 0.02),
      new THREE.Vector2(0.175, 0.16),
      new THREE.Vector2(0.16, 0.3),
      new THREE.Vector2(0.08, 0.38),
      new THREE.Vector2(0.01, 0.4),
    ];
    const helm = addShadowMesh(headPivot, new THREE.LatheGeometry(helmPts, 12), mats.primary);
    helm.position.y = 0.06;
    // Glowing visor slit
    const visor = addShadowMesh(headPivot, new THREE.BoxGeometry(0.22, 0.045, 0.1), mats.emissive);
    visor.position.set(0, 0.24, 0.14);
    // Swept knight crest plume
    const crest = addShadowMesh(headPivot, new THREE.BoxGeometry(0.055, 0.18, 0.34), mats.accent);
    crest.position.set(0, 0.42, -0.04);
    crest.rotation.x = -0.25;
  }
  tagPartName(torso, 'torso');
  tagPartName(headPivot, 'head');
  sockets.head_socket = makeSocket(headPivot, 'head_socket', 0, 0.45, 0);

  // Shoulders, Pauldrons & Arms
  for (const [side, key] of [
    [-1, 'arm_left'],
    [1, 'arm_right'],
  ] as const) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * shoulderW, 0.48, 0);
    torso.add(shoulder);
    parts[key] = shoulder;

    // Layered pauldron
    const pauldron = addShadowMesh(
      shoulder,
      new THREE.SphereGeometry(isOrc ? 0.185 : 0.155, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.65),
      mats.primary,
    );
    pauldron.position.set(side * 0.04, 0.04, 0);
    pauldron.rotation.z = -side * 0.35;
    const trim = addShadowMesh(shoulder, new THREE.TorusGeometry(isOrc ? 0.17 : 0.145, 0.022, 6, 16), mats.accent);
    trim.rotation.x = Math.PI * 0.5;
    trim.position.set(side * 0.04, 0.01, 0);

    if (isOrc) {
      const spike = addShadowMesh(shoulder, new THREE.ConeGeometry(0.036, 0.18, 6), mats.darkMetal);
      spike.position.set(side * 0.13, 0.16, 0);
      spike.rotation.z = -side * 0.5;
    }

    const upperArm = addShadowMesh(shoulder, new THREE.CapsuleGeometry(isOrc ? 0.088 : 0.072, 0.22, 6, 10), mats.secondary);
    upperArm.position.set(side * 0.04, -0.18, 0);
    const forearm = addShadowMesh(shoulder, new THREE.CylinderGeometry(0.078, 0.068, 0.28, 10), mats.primary);
    forearm.position.set(side * 0.05, -0.44, 0.06);
    forearm.rotation.x = -0.35;
    const gauntlet = addShadowMesh(shoulder, new THREE.SphereGeometry(0.075, 8, 8), mats.darkMetal);
    gauntlet.position.set(side * 0.05, -0.58, 0.14);

    if (side === 1) {
      sockets.hand_right_socket = makeSocket(shoulder, 'hand_right_socket', 0.05, -0.58, 0.18);
    } else {
      sockets.hand_left_socket = makeSocket(shoulder, 'hand_left_socket', -0.05, -0.56, 0.16);
    }
    tagPartName(shoulder, 'arms');
  }
}

function buildMech(
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 1.12, 0);
  root.add(pelvis);
  parts.pelvis = pelvis;
  // Armored waist block + hip hydraulic bar
  addShadowMesh(pelvis, new THREE.BoxGeometry(0.82, 0.28, 0.58), mats.darkMetal);
  addShadowMesh(pelvis, new THREE.BoxGeometry(0.32, 0.34, 0.62), mats.secondary).position.set(0, -0.05, 0.04);
  const hipAxle = addShadowMesh(pelvis, new THREE.CylinderGeometry(0.11, 0.11, 0.98, 10), mats.darkMetal);
  hipAxle.rotation.z = Math.PI * 0.5;
  hipAxle.position.y = -0.06;

  for (const [side, key] of [
    [-1, 'leg_left'],
    [1, 'leg_right'],
  ] as const) {
    const leg = new THREE.Group();
    leg.position.set(side * 0.4, -0.02, 0);
    pelvis.add(leg);
    parts[key] = leg;
    // Upper thigh armor + hydraulic side guard
    addShadowMesh(leg, new THREE.BoxGeometry(0.28, 0.52, 0.34), mats.primary).position.set(0, -0.28, 0);
    addShadowMesh(leg, new THREE.BoxGeometry(0.12, 0.36, 0.24), mats.accent).position.set(side * 0.14, -0.24, 0.04);
    // Knee actuator + guard plate
    const knee = addShadowMesh(leg, new THREE.CylinderGeometry(0.11, 0.11, 0.32, 10), mats.darkMetal);
    knee.rotation.z = Math.PI * 0.5;
    knee.position.set(0, -0.54, 0.04);
    addShadowMesh(leg, new THREE.BoxGeometry(0.24, 0.18, 0.16), mats.accent).position.set(0, -0.52, 0.2);
    // Angled armored shin
    const shin = addShadowMesh(leg, new THREE.BoxGeometry(0.26, 0.54, 0.3), mats.secondary);
    shin.position.set(0, -0.78, -0.04);
    shin.rotation.x = 0.08;
    // Twin stabilizer foot + heel spur
    addShadowMesh(leg, new THREE.BoxGeometry(0.36, 0.14, 0.52), mats.darkMetal).position.set(0, -1.03, 0.08);
    addShadowMesh(leg, new THREE.BoxGeometry(0.24, 0.1, 0.18), mats.primary).position.set(0, -1.0, 0.28);
    addShadowMesh(leg, new THREE.BoxGeometry(0.18, 0.1, 0.2), mats.darkMetal).position.set(0, -1.03, -0.22);
  }

  const torso = new THREE.Group();
  torso.position.set(0, 0.36, 0);
  pelvis.add(torso);
  parts.torso = torso;

  // Main chassis core + waist pistons
  addShadowMesh(torso, new THREE.BoxGeometry(1.18, 0.86, 0.88), mats.primary).position.y = 0.36;
  // Upper sloped breastplate & high protective collar
  addShadowMesh(torso, new THREE.BoxGeometry(1.26, 0.38, 0.96), mats.secondary).position.set(0, 0.62, 0.04);
  addShadowMesh(torso, new THREE.BoxGeometry(0.68, 0.16, 0.54), mats.darkMetal).position.set(0, 0.84, -0.04);
  // Recessed cockpit canopy glass framed by dark metal
  addShadowMesh(torso, new THREE.BoxGeometry(0.66, 0.3, 0.14), mats.darkMetal).position.set(0, 0.44, 0.41);
  addShadowMesh(torso, new THREE.BoxGeometry(0.56, 0.22, 0.12), mats.glass).position.set(0, 0.44, 0.45);
  // Circular chest arc reactor core + housing ring
  const reactorRing = addShadowMesh(torso, new THREE.TorusGeometry(0.15, 0.036, 8, 18), mats.darkMetal);
  reactorRing.position.set(0, 0.66, 0.52);
  const reactorCore = addShadowMesh(torso, new THREE.CylinderGeometry(0.11, 0.11, 0.05, 16), mats.emissive);
  reactorCore.rotation.x = Math.PI * 0.5;
  reactorCore.position.set(0, 0.66, 0.53);

  // Twin rear jump-thruster pack + exhaust nozzles
  addShadowMesh(torso, new THREE.BoxGeometry(0.84, 0.64, 0.32), mats.secondary).position.set(0, 0.46, -0.52);
  for (const side of [-1, 1] as const) {
    const nozzle = addShadowMesh(torso, new THREE.CylinderGeometry(0.12, 0.17, 0.28, 10), mats.darkMetal);
    nozzle.position.set(side * 0.3, 0.22, -0.62);
    nozzle.rotation.x = 0.25;
    const glowTip = addShadowMesh(torso, new THREE.CylinderGeometry(0.08, 0.11, 0.06, 10), mats.emissive);
    glowTip.position.set(side * 0.3, 0.09, -0.65);
    glowTip.rotation.x = 0.25;
  }

  // Distinct armored mecha head with glowing visor slit & comms antennae
  const head = new THREE.Group();
  head.position.set(0, 0.94, 0.06);
  torso.add(head);
  parts.head = head;
  addShadowMesh(head, new THREE.BoxGeometry(0.46, 0.34, 0.42), mats.primary).position.y = 0.14;
  addShadowMesh(head, new THREE.BoxGeometry(0.38, 0.1, 0.12), mats.emissive).position.set(0, 0.15, 0.19);
  addShadowMesh(head, new THREE.BoxGeometry(0.5, 0.08, 0.3), mats.accent).position.set(0, 0.3, 0.08);
  for (const side of [-1, 1] as const) {
    const ant = addShadowMesh(head, new THREE.CylinderGeometry(0.018, 0.024, 0.34, 6), mats.darkMetal);
    ant.position.set(side * 0.22, 0.36, -0.06);
    ant.rotation.z = -side * 0.14;
  }

  // Shoulder plasma / missile pods flanking torso
  for (const side of [-1, 1] as const) {
    const pod = new THREE.Group();
    pod.position.set(side * 0.56, 0.88, -0.08);
    torso.add(pod);
    addShadowMesh(pod, new THREE.BoxGeometry(0.28, 0.22, 0.36), mats.darkMetal);
    addShadowMesh(pod, new THREE.BoxGeometry(0.08, 0.06, 0.06), mats.emissive).position.set(-0.06, 0.03, 0.18);
    addShadowMesh(pod, new THREE.BoxGeometry(0.08, 0.06, 0.06), mats.emissive).position.set(0.06, 0.03, 0.18);
  }

  sockets.pilot_socket = makeSocket(torso, 'pilot_socket', 0, 0.45, 0.15);
  sockets.thruster_left = makeSocket(torso, 'thruster_left', -0.32, 0.25, -0.64);
  sockets.thruster_right = makeSocket(torso, 'thruster_right', 0.32, 0.25, -0.64);
  sockets.turret_top = makeSocket(torso, 'turret_top', 0, 1.32, -0.04);

  for (const [side, key] of [
    [-1, 'arm_left'],
    [1, 'arm_right'],
  ] as const) {
    const arm = new THREE.Group();
    arm.position.set(side * 0.78, 0.58, 0);
    torso.add(arm);
    parts[key] = arm;
    // Angled heavy shoulder pauldron
    const pauldron = addShadowMesh(arm, new THREE.BoxGeometry(0.42, 0.36, 0.48), mats.accent);
    pauldron.position.set(side * 0.04, 0.14, 0);
    pauldron.rotation.z = -side * 0.16;
    // Upper arm actuator
    addShadowMesh(arm, new THREE.BoxGeometry(0.2, 0.34, 0.22), mats.secondary).position.set(side * 0.04, -0.14, 0.02);
    // Forearm cannon gauntlet + twin darkMetal barrels
    addShadowMesh(arm, new THREE.BoxGeometry(0.28, 0.38, 0.42), mats.primary).position.set(side * 0.04, -0.4, 0.14);
    const barrel = addShadowMesh(arm, new THREE.CylinderGeometry(0.06, 0.075, 0.46, 10), mats.darkMetal);
    barrel.rotation.x = Math.PI * 0.5;
    barrel.position.set(side * 0.04, -0.42, 0.46);
    if (side === 1) sockets.hand_right_socket = makeSocket(arm, 'hand_right_socket', 0.04, -0.42, 0.66);
    else sockets.hand_left_socket = makeSocket(arm, 'hand_left_socket', -0.04, -0.42, 0.66);
  }
}

function buildQuadruped(
  bp: PlayerBlueprint,
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  const isWolf = bp.archetype === 'wolf';
  const bodyY = isWolf ? 0.86 : 1.12;
  const body = new THREE.Group();
  body.position.set(0, bodyY, 0);
  root.add(body);
  parts.body = body;

  // Sculpted torso
  const barrel = addShadowMesh(body, new THREE.CapsuleGeometry(isWolf ? 0.28 : 0.34, isWolf ? 0.85 : 0.96, 8, 12), mats.primary);
  barrel.rotation.x = Math.PI * 0.5;
  barrel.scale.set(0.95, 1.0, isWolf ? 1.02 : 1.12);

  // Chest fur ruff (wolf) or barding blanket (horse)
  if (isWolf) {
    const ruff = addShadowMesh(body, new THREE.DodecahedronGeometry(0.36, 0), mats.secondary);
    ruff.position.set(0, 0.08, 0.42);
    ruff.scale.set(1.05, 0.95, 0.88);
    // Crystalline dorsal ice spines
    for (let i = 0; i < 4; i++) {
      const crystal = addShadowMesh(body, new THREE.ConeGeometry(0.055, 0.24 - i * 0.02, 5), mats.emissive);
      crystal.position.set(0, 0.34, 0.24 - i * 0.22);
      crystal.rotation.x = -0.38;
    }
  } else {
    const blanket = addShadowMesh(body, new THREE.CylinderGeometry(0.38, 0.38, 0.72, 12, 1, true, 0, Math.PI * 1.15), mats.secondary);
    blanket.rotation.z = Math.PI * 0.5;
    blanket.rotation.y = Math.PI * 0.5;
    blanket.position.set(0, 0.08, -0.05);
  }

  // Ornate saddle
  const saddle = addShadowMesh(body, new THREE.BoxGeometry(0.46, 0.14, 0.5), mats.darkMetal);
  saddle.position.set(0, 0.35, -0.02);
  const trim = addShadowMesh(body, new THREE.BoxGeometry(0.5, 0.05, 0.54), mats.accent);
  trim.position.set(0, 0.29, -0.02);
  sockets.saddle_socket = makeSocket(body, 'saddle_socket', 0, 0.44, -0.02);

  // Neck + sculpted head
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 0.18, 0.56);
  body.add(neckPivot);
  parts.neck = neckPivot;

  const neck = addShadowMesh(neckPivot, new THREE.CylinderGeometry(isWolf ? 0.16 : 0.14, isWolf ? 0.22 : 0.24, isWolf ? 0.48 : 0.72, 10), mats.primary);
  neck.position.set(0, isWolf ? 0.16 : 0.28, 0.14);
  neck.rotation.x = isWolf ? 0.72 : 0.48;

  const head = new THREE.Group();
  head.position.set(0, isWolf ? 0.34 : 0.62, isWolf ? 0.34 : 0.32);
  neckPivot.add(head);
  parts.head = head;

  const cranium = addShadowMesh(head, new THREE.BoxGeometry(isWolf ? 0.26 : 0.24, isWolf ? 0.22 : 0.26, 0.34), mats.primary);
  cranium.position.z = 0.06;
  const snout = addShadowMesh(head, new THREE.CylinderGeometry(0.065, isWolf ? 0.11 : 0.1, isWolf ? 0.3 : 0.36, 8), mats.primary);
  snout.rotation.x = Math.PI * 0.5;
  snout.position.set(0, -0.02, 0.32);

  const earGeo = new THREE.ConeGeometry(0.055, isWolf ? 0.18 : 0.15, 5);
  for (const side of [-1, 1]) {
    const ear = addShadowMesh(head, earGeo, isWolf ? mats.secondary : mats.primary);
    ear.position.set(side * 0.09, 0.18, -0.02);
    ear.rotation.z = -side * 0.15;
    const eye = addShadowMesh(head, new THREE.SphereGeometry(0.028, 8, 6), mats.emissive);
    eye.position.set(side * 0.11, 0.05, 0.16);
  }
  sockets.head_socket = makeSocket(head, 'head_socket', 0, 0.24, 0.06);

  if (!isWolf) {
    // Flowing mane
    const mane = addShadowMesh(neckPivot, new THREE.BoxGeometry(0.075, 0.58, 0.2), mats.secondary);
    mane.position.set(0, 0.36, -0.06);
    mane.rotation.x = 0.45;
  }

  // Tail
  const tail = new THREE.Group();
  tail.position.set(0, 0.16, -0.62);
  body.add(tail);
  parts.tail = tail;
  const tailMesh = addShadowMesh(
    tail,
    new THREE.ConeGeometry(isWolf ? 0.12 : 0.11, isWolf ? 0.72 : 0.78, 8),
    isWolf ? mats.secondary : mats.accent,
  );
  tailMesh.rotation.x = isWolf ? -1.15 : -0.45;
  tailMesh.position.set(0, isWolf ? 0.06 : -0.28, -0.28);

  // 4 Articulated legs
  const legOffsets: Array<[string, number, number]> = [
    ['leg_fl', -0.2, 0.42],
    ['leg_fr', 0.2, 0.42],
    ['leg_rl', -0.2, -0.45],
    ['leg_rr', 0.2, -0.45],
  ];
  for (const [key, lx, lz] of legOffsets) {
    const leg = new THREE.Group();
    leg.position.set(lx, -0.06, lz);
    body.add(leg);
    parts[key] = leg;

    const legH = bodyY - 0.14;
    const upper = addShadowMesh(leg, new THREE.CapsuleGeometry(0.075, legH * 0.4, 6, 8), mats.primary);
    upper.position.y = -legH * 0.26;
    const lower = addShadowMesh(leg, new THREE.CylinderGeometry(0.062, 0.052, legH * 0.46, 8), mats.secondary);
    lower.position.y = -legH * 0.68;
    const hoof = addShadowMesh(leg, new THREE.CylinderGeometry(0.062, 0.075, 0.1, 8), mats.darkMetal);
    hoof.position.y = -legH + 0.03;
  }
}

function buildWingedDragon(
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  const body = new THREE.Group();
  body.position.set(0, 1.55, 0);
  root.add(body);
  parts.body = body;

  // Armored chest & ribbed underbelly
  const torso = addShadowMesh(body, new THREE.CapsuleGeometry(0.46, 1.45, 10, 14), mats.primary);
  torso.rotation.x = Math.PI * 0.5;
  const belly = addShadowMesh(body, new THREE.CylinderGeometry(0.32, 0.3, 1.5, 10), mats.accent);
  belly.rotation.x = Math.PI * 0.5;
  belly.position.y = -0.22;

  // Glowing dorsal ember spines
  for (let i = 0; i < 6; i++) {
    const spine = addShadowMesh(body, new THREE.ConeGeometry(0.07, 0.38 - i * 0.025, 5), mats.emissive);
    spine.position.set(0, 0.46, 0.55 - i * 0.26);
    spine.rotation.x = -0.45;
  }

  sockets.saddle_socket = makeSocket(body, 'saddle_socket', 0, 0.52, 0.05);

  // Sinuous multi-segment neck + horned jawed head
  const neck0 = new THREE.Group();
  neck0.position.set(0, 0.16, 0.85);
  body.add(neck0);
  parts.neck = neck0;
  const nMesh0 = addShadowMesh(neck0, new THREE.CylinderGeometry(0.24, 0.32, 0.72, 10), mats.primary);
  nMesh0.position.set(0, 0.25, 0.24);
  nMesh0.rotation.x = 0.72;

  const head = new THREE.Group();
  head.position.set(0, 0.54, 0.58);
  neck0.add(head);
  parts.head = head;

  addShadowMesh(head, new THREE.BoxGeometry(0.38, 0.28, 0.48), mats.primary).position.z = 0.12;
  addShadowMesh(head, new THREE.CylinderGeometry(0.085, 0.16, 0.44, 8), mats.primary).position.set(0, -0.02, 0.52);
  head.children[head.children.length - 1].rotation.x = Math.PI * 0.5;
  addShadowMesh(head, new THREE.BoxGeometry(0.26, 0.08, 0.38), mats.secondary).position.set(0, -0.14, 0.44);

  const hornGeo = new THREE.ConeGeometry(0.055, 0.56, 6);
  for (const side of [-1, 1]) {
    const horn = addShadowMesh(head, hornGeo, mats.secondary);
    horn.position.set(side * 0.16, 0.22, -0.16);
    horn.rotation.set(-0.92, 0, -side * 0.3);
    const eye = addShadowMesh(head, new THREE.SphereGeometry(0.042, 8, 6), mats.emissive);
    eye.position.set(side * 0.16, 0.08, 0.26);
  }
  sockets.head_socket = makeSocket(head, 'head_socket', 0, 0.26, 0.2);

  // Huge sweeping layered bat wings (left/right pivoted for flapping!)
  const wingGeo = buildWingGeometry(2.85, 1.35);
  const wingMat = mats.secondary.clone();
  wingMat.side = THREE.DoubleSide;

  for (const [side, key] of [
    [-1, 'wing_left'],
    [1, 'wing_right'],
  ] as const) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.38, 0.28, 0.22);
    body.add(pivot);
    parts[key] = pivot;

    // Wing bone arm + claw thumb
    const armBone = addShadowMesh(pivot, new THREE.CylinderGeometry(0.05, 0.085, 2.2, 8), mats.primary);
    armBone.rotation.z = -side * Math.PI * 0.44;
    armBone.position.set(side * 1.05, 0.22, 0.24);
    const mem = addShadowMesh(pivot, wingGeo, wingMat);
    mem.rotation.x = Math.PI * 0.5;
    mem.position.set(0, 0.14, 0.05);
    mem.scale.set(side, 1, 1);
  }

  // Long segmented tail
  let prev: THREE.Object3D = body;
  for (let i = 0; i < 3; i++) {
    const seg = new THREE.Group();
    seg.position.set(0, i === 0 ? 0.02 : 0, i === 0 ? -0.92 : -0.68);
    prev.add(seg);
    parts[`tail_${i}`] = seg;
    const r = 0.24 - i * 0.06;
    const cyl = addShadowMesh(seg, new THREE.CylinderGeometry(r * 0.72, r, 0.78, 8), mats.primary);
    cyl.rotation.x = Math.PI * 0.5;
    cyl.position.z = -0.34;
    if (i === 2) {
      const tip = addShadowMesh(seg, new THREE.OctahedronGeometry(0.18, 0), mats.emissive);
      tip.scale.set(0.7, 0.35, 1.5);
      tip.position.z = -0.82;
    }
    prev = seg;
  }

  // 4 clawed legs anchored to reach ground Y=0
  for (const [key, lx, lz] of [
    ['leg_fl', -0.34, 0.55],
    ['leg_fr', 0.34, 0.55],
    ['leg_rl', -0.36, -0.58],
    ['leg_rr', 0.36, -0.58],
  ] as const) {
    const leg = new THREE.Group();
    leg.position.set(lx, -0.18, lz);
    body.add(leg);
    parts[key] = leg;
    addShadowMesh(leg, new THREE.CapsuleGeometry(0.12, 0.56, 6, 8), mats.primary).position.y = -0.4;
    addShadowMesh(leg, new THREE.CylinderGeometry(0.09, 0.1, 0.62, 8), mats.secondary).position.y = -0.95;
    addShadowMesh(leg, new THREE.BoxGeometry(0.24, 0.12, 0.34), mats.darkMetal).position.set(0, -1.32, 0.08);
  }
}

function buildCar(
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  const chassis = new THREE.Group();
  chassis.position.set(0, 0.38, 0);
  root.add(chassis);
  parts.chassis = chassis;

  // Sleek low-slung supercar side profile extruded wide
  const shape = new THREE.Shape();
  shape.moveTo(-2.15, 0.05);
  shape.lineTo(-2.22, 0.42);
  shape.lineTo(-1.55, 0.68);
  shape.lineTo(-0.55, 1.05);
  shape.lineTo(0.42, 1.02);
  shape.lineTo(1.22, 0.58);
  shape.lineTo(2.22, 0.36);
  shape.lineTo(2.18, 0.05);
  shape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.72,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.09,
    bevelThickness: 0.09,
  });
  bodyGeo.translate(0, 0, -0.86);
  // Orient front towards +Z (extrusion currently runs X=length, Y=height, Z=width)
  bodyGeo.rotateY(-Math.PI * 0.5);
  bodyGeo.computeVertexNormals();
  addShadowMesh(chassis, bodyGeo, mats.primary);

  // Tinted canopy glass
  const canopy = addShadowMesh(chassis, new THREE.BoxGeometry(1.42, 0.34, 1.56), mats.glass);
  canopy.position.set(0, 0.92, -0.05);

  // Front splitter & glowing LED lightbar headlights
  addShadowMesh(chassis, new THREE.BoxGeometry(2.02, 0.08, 0.45), mats.darkMetal).position.set(0, 0.02, 2.08);
  const headlight = addShadowMesh(chassis, new THREE.BoxGeometry(1.76, 0.09, 0.1), mats.emissive);
  headlight.position.set(0, 0.4, 2.26);

  // Neon underglow skirts
  const skirtGeo = new THREE.BoxGeometry(0.08, 0.06, 2.8);
  addShadowMesh(chassis, skirtGeo, mats.emissive).position.set(-0.96, 0.04, 0);
  addShadowMesh(chassis, skirtGeo, mats.emissive).position.set(0.96, 0.04, 0);

  // Twin rear spoiler wing
  const wingDeck = addShadowMesh(chassis, new THREE.BoxGeometry(1.98, 0.08, 0.44), mats.darkMetal);
  wingDeck.position.set(0, 1.08, -2.02);
  wingDeck.rotation.x = 0.12;
  for (const side of [-0.55, 0.55]) {
    addShadowMesh(chassis, new THREE.BoxGeometry(0.09, 0.44, 0.24), mats.accent).position.set(side, 0.84, -1.96);
  }
  const taillight = addShadowMesh(chassis, new THREE.BoxGeometry(1.66, 0.1, 0.08), mats.emissive);
  taillight.position.set(0, 0.56, -2.28);

  // Rear thruster exhaust cones
  const exGeo = new THREE.ConeGeometry(0.14, 0.45, 10);
  exGeo.rotateX(-Math.PI * 0.5);
  for (const [side, key] of [
    [-0.42, 'thruster_left'],
    [0.42, 'thruster_right'],
  ] as const) {
    const port = addShadowMesh(chassis, new THREE.CylinderGeometry(0.14, 0.16, 0.24, 10), mats.darkMetal);
    port.rotation.x = Math.PI * 0.5;
    port.position.set(side, 0.28, -2.28);
    const flame = addShadowMesh(chassis, exGeo, mats.emissive);
    flame.position.set(side, 0.28, -2.55);
    parts[key] = flame;
    sockets[key] = makeSocket(chassis, key, side, 0.28, -2.4);
  }

  sockets.pilot_socket = makeSocket(chassis, 'pilot_socket', 0, 0.56, -0.05);
  root.userData.closedCockpit = true;

  // 4 neon-rimmed wide wheels touching Y=0
  const tireGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.34, 18);
  tireGeo.rotateZ(Math.PI * 0.5);
  const rimGeo = new THREE.TorusGeometry(0.24, 0.032, 6, 18);
  rimGeo.rotateY(Math.PI * 0.5);

  for (const [key, wx, wz] of [
    ['wheel_fl', -0.98, 1.32],
    ['wheel_fr', 0.98, 1.32],
    ['wheel_rl', -0.98, -1.32],
    ['wheel_rr', 0.98, -1.32],
  ] as const) {
    const w = new THREE.Group();
    w.position.set(wx, 0.38, wz);
    root.add(w);
    parts[key] = w;
    addShadowMesh(w, tireGeo, mats.darkMetal);
    const rim = addShadowMesh(w, rimGeo, mats.emissive);
    rim.position.x = Math.sign(wx) * 0.16;
  }
}

function buildShip(
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  const hullGroup = new THREE.Group();
  root.add(hullGroup);
  parts.hull = hullGroup;

  // Curved galleon hull profile
  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, 3.8);
  hullShape.quadraticCurveTo(1.55, 2.3, 1.68, -0.6);
  hullShape.quadraticCurveTo(1.55, -2.8, 1.12, -3.5);
  hullShape.lineTo(-1.12, -3.5);
  hullShape.quadraticCurveTo(-1.55, -2.8, -1.68, -0.6);
  hullShape.quadraticCurveTo(-1.55, 2.3, 0, 3.8);

  const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
    depth: 1.55,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.16,
    bevelThickness: 0.16,
  });
  hullGeo.rotateX(Math.PI * 0.5);
  hullGeo.translate(0, 1.65, 0);
  hullGeo.computeVertexNormals();
  addShadowMesh(hullGroup, hullGeo, mats.primary);

  // Raised stern castle / poop deck & bowsprit
  addShadowMesh(hullGroup, new THREE.BoxGeometry(2.35, 1.25, 2.1), mats.primary).position.set(0, 2.25, -2.35);
  addShadowMesh(hullGroup, new THREE.BoxGeometry(1.75, 0.42, 0.12), mats.emissive).position.set(0, 2.28, -3.42);
  const bowsprit = addShadowMesh(hullGroup, new THREE.CylinderGeometry(0.08, 0.16, 3.2, 8), mats.darkMetal);
  bowsprit.rotation.x = Math.PI * 0.36;
  bowsprit.position.set(0, 2.25, 4.4);

  // Lanterns along cabin stern
  const lanternGeo = new THREE.SphereGeometry(0.18, 8, 8);
  for (const sx of [-0.92, 0, 0.92]) {
    addShadowMesh(hullGroup, lanternGeo, mats.emissive).position.set(sx, 3.05, -3.25);
  }

  // Dual masts with billowing curved canvas sails
  const sailMat = mats.secondary.clone();
  sailMat.side = THREE.DoubleSide;
  for (const [key, mz, mh, sw, sh] of [
    ['sail_main', 0.25, 5.8, 3.8, 3.2],
    ['sail_fore', 2.05, 4.4, 2.9, 2.3],
  ] as const) {
    const mast = addShadowMesh(hullGroup, new THREE.CylinderGeometry(0.11, 0.16, mh, 10), mats.primary);
    mast.position.set(0, 1.65 + mh * 0.5, mz);
    const yard = addShadowMesh(hullGroup, new THREE.CylinderGeometry(0.07, 0.07, sw + 0.6, 8), mats.darkMetal);
    yard.rotation.z = Math.PI * 0.5;
    yard.position.set(0, 1.65 + mh * 0.85, mz + 0.14);

    const sailPivot = new THREE.Group();
    sailPivot.position.set(0, 1.65 + mh * 0.52, mz + 0.18);
    hullGroup.add(sailPivot);
    parts[key] = sailPivot;
    addShadowMesh(sailPivot, buildSailGeometry(sw, sh), sailMat);
  }

  // Broadside cannon turrets
  const cannonGeo = new THREE.CylinderGeometry(0.09, 0.12, 0.65, 8);
  cannonGeo.rotateZ(Math.PI * 0.5);
  for (const cz of [-0.8, 0.6, 1.6]) {
    addShadowMesh(hullGroup, cannonGeo, mats.darkMetal).position.set(-1.65, 1.55, cz);
    addShadowMesh(hullGroup, cannonGeo, mats.darkMetal).position.set(1.65, 1.55, cz);
  }

  sockets.pilot_socket = makeSocket(hullGroup, 'pilot_socket', 0, 1.85, -1.3);
  sockets.turret_top = makeSocket(hullGroup, 'turret_top', 0, 3.0, 0.25);
  root.userData.closedCockpit = false;
}

function buildSpaceship(
  bp: PlayerBlueprint | ItemBlueprint,
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  const isDrone = 'archetype' in bp && bp.archetype === 'drone';
  const ship = new THREE.Group();
  ship.position.set(0, 1.15, 0);
  root.add(ship);
  parts.body = ship;

  if (isDrone) {
    // Angular orbital interceptor drone
    const core = addShadowMesh(ship, new THREE.OctahedronGeometry(0.82, 0), mats.primary);
    core.scale.set(1.1, 0.55, 1.45);
    const eye = addShadowMesh(ship, new THREE.SphereGeometry(0.32, 12, 10), mats.emissive);
    eye.position.set(0, 0, 0.92);
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0.6);
    wingShape.lineTo(1.9, -0.45);
    wingShape.lineTo(1.3, -1.0);
    wingShape.lineTo(0, -0.5);
    wingShape.closePath();
    const wGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.1, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03 });
    wGeo.rotateX(Math.PI * 0.5);
    const wl = addShadowMesh(ship, wGeo, mats.secondary);
    wl.position.set(-0.55, 0.05, 0);
    wl.scale.x = -1;
    const wr = addShadowMesh(ship, wGeo, mats.secondary);
    wr.position.set(0.55, 0.05, 0);
    sockets.thruster_left = makeSocket(ship, 'thruster_left', -0.45, 0, -1.1);
    sockets.thruster_right = makeSocket(ship, 'thruster_right', 0.45, 0, -1.1);
    const droneExGeo = new THREE.ConeGeometry(0.18, 0.65, 8);
    droneExGeo.rotateX(-Math.PI * 0.5);
    parts.thruster_left = addShadowMesh(ship, droneExGeo, mats.emissive);
    parts.thruster_left.position.set(-0.45, 0, -1.25);
    parts.thruster_right = addShadowMesh(ship, droneExGeo, mats.emissive);
    parts.thruster_right.position.set(0.45, 0, -1.25);
    return;
  }

  // Sleek Fanya-X Starfighter delta fuselage
  const nose = addShadowMesh(ship, new THREE.ConeGeometry(0.58, 3.1, 8), mats.primary);
  nose.rotation.x = Math.PI * 0.5;
  nose.scale.set(1.25, 1.0, 0.65);
  nose.position.set(0, 0, 1.55);

  const fuselage = addShadowMesh(ship, new THREE.BoxGeometry(1.28, 0.58, 2.35), mats.primary);
  fuselage.position.set(0, 0, -0.55);

  // Tinted canopy cockpit
  const canopy = addShadowMesh(ship, new THREE.SphereGeometry(0.56, 14, 10), mats.glass);
  canopy.scale.set(0.86, 0.62, 1.85);
  canopy.position.set(0, 0.34, 0.25);

  // Swept delta wings + canted stabilizers
  const dShape = new THREE.Shape();
  dShape.moveTo(0, 0.95);
  dShape.lineTo(2.65, -0.95);
  dShape.lineTo(2.4, -1.65);
  dShape.lineTo(0, -1.1);
  dShape.closePath();
  const dGeo = new THREE.ExtrudeGeometry(dShape, { depth: 0.12, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03 });
  dGeo.rotateX(Math.PI * 0.5);
  const wingR = addShadowMesh(ship, dGeo, mats.primary);
  wingR.position.set(0.45, -0.05, -0.2);
  const wingL = addShadowMesh(ship, dGeo, mats.primary);
  wingL.position.set(-0.45, -0.05, -0.2);
  wingL.scale.x = -1;

  for (const side of [-1, 1]) {
    const stab = addShadowMesh(ship, new THREE.BoxGeometry(0.1, 0.95, 1.15), mats.accent);
    stab.position.set(side * 1.15, 0.42, -1.15);
    stab.rotation.z = -side * 0.28;
    // Wingtip laser cannon
    const gun = addShadowMesh(ship, new THREE.CylinderGeometry(0.045, 0.055, 1.9, 8), mats.darkMetal);
    gun.rotation.x = Math.PI * 0.5;
    gun.position.set(side * 2.55, -0.08, 0.25);
    const tip = addShadowMesh(ship, new THREE.SphereGeometry(0.07, 8, 6), mats.emissive);
    tip.position.set(side * 2.55, -0.08, 1.2);
  }

  // Twin ion thruster nacelles + additive exhaust cones
  const exGeo = new THREE.ConeGeometry(0.24, 1.25, 12);
  exGeo.rotateX(-Math.PI * 0.5);
  for (const [side, key] of [
    [-0.56, 'thruster_left'],
    [0.56, 'thruster_right'],
  ] as const) {
    const nacelle = addShadowMesh(ship, new THREE.CylinderGeometry(0.26, 0.3, 1.35, 12), mats.darkMetal);
    nacelle.rotation.x = Math.PI * 0.5;
    nacelle.position.set(side, 0, -1.6);
    const ring = addShadowMesh(ship, new THREE.TorusGeometry(0.24, 0.04, 6, 16), mats.emissive);
    ring.position.set(side, 0, -2.26);
    const flame = addShadowMesh(ship, exGeo, mats.emissive);
    flame.position.set(side, 0, -2.85);
    parts[key] = flame;
    sockets[key] = makeSocket(ship, key, side, 0, -2.3);
  }
  sockets.pilot_socket = makeSocket(ship, 'pilot_socket', 0, 0.2, 0.15);
  root.userData.closedCockpit = true;
}

function buildMotorcycle(
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  const chassis = new THREE.Group();
  chassis.position.set(0, 0.42, 0);
  chassis.userData.baseY = 0.42;
  root.add(chassis);
  parts.chassis = chassis;

  addShadowMesh(chassis, new THREE.BoxGeometry(0.46, 0.42, 1.85), mats.primary).position.set(0, 0.26, 0);
  const fairing = addShadowMesh(chassis, new THREE.ConeGeometry(0.32, 0.85, 8), mats.accent);
  fairing.rotation.x = Math.PI * 0.42;
  fairing.position.set(0, 0.56, 0.92);
  addShadowMesh(chassis, new THREE.BoxGeometry(0.38, 0.12, 0.72), mats.darkMetal).position.set(0, 0.48, -0.25);
  addShadowMesh(chassis, new THREE.BoxGeometry(0.76, 0.06, 0.08), mats.darkMetal).position.set(0, 0.72, 0.65);
  addShadowMesh(chassis, new THREE.BoxGeometry(0.3, 0.09, 0.06), mats.emissive).position.set(0, 0.58, 1.24);
  const exGeo = new THREE.ConeGeometry(0.08, 0.42, 8);
  exGeo.rotateX(-Math.PI * 0.5);
  const flame = addShadowMesh(chassis, exGeo, mats.emissive);
  flame.position.set(0, 0.18, -1.25);
  parts.thruster_left = flame;

  const tireGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.22, 18);
  tireGeo.rotateZ(Math.PI * 0.5);
  const rimGeo = new THREE.TorusGeometry(0.28, 0.028, 6, 18);
  rimGeo.rotateY(Math.PI * 0.5);
  for (const [key, wz] of [
    ['wheel_f', 1.05],
    ['wheel_r', -1.05],
  ] as const) {
    const w = new THREE.Group();
    w.position.set(0, 0.42, wz);
    root.add(w);
    parts[key] = w;
    addShadowMesh(w, tireGeo, mats.darkMetal);
    addShadowMesh(w, rimGeo, mats.emissive).position.x = 0.11;
    addShadowMesh(w, rimGeo, mats.emissive).position.x = -0.11;
  }

  sockets.pilot_socket = makeSocket(chassis, 'pilot_socket', 0, 0.64, -0.18);
  root.userData.closedCockpit = false;
}

function buildTank(
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  const hull = new THREE.Group();
  hull.position.set(0, 0.55, 0);
  root.add(hull);
  parts.chassis = hull;
  hull.userData.baseY = 0.55;

  addShadowMesh(hull, new THREE.BoxGeometry(2.4, 0.68, 3.8), mats.primary).position.y = 0.25;
  for (const side of [-1.22, 1.22]) {
    addShadowMesh(hull, new THREE.BoxGeometry(0.58, 0.64, 4.15), mats.darkMetal).position.set(side, 0, 0);
    addShadowMesh(hull, new THREE.BoxGeometry(0.62, 0.12, 3.4), mats.accent).position.set(side, 0.36, 0);
  }
  const turret = new THREE.Group();
  turret.position.set(0, 0.78, -0.15);
  hull.add(turret);
  parts.turret = turret;
  addShadowMesh(turret, new THREE.BoxGeometry(1.55, 0.54, 1.68), mats.secondary);
  const barrel = addShadowMesh(turret, new THREE.CylinderGeometry(0.11, 0.14, 2.75, 10), mats.darkMetal);
  barrel.rotation.x = Math.PI * 0.5;
  barrel.position.set(0, 0.04, 1.95);
  addShadowMesh(turret, new THREE.TorusGeometry(0.13, 0.03, 6, 12), mats.emissive).position.set(0, 0.04, 3.25);

  sockets.pilot_socket = makeSocket(hull, 'pilot_socket', 0, 0.45, -0.15);
  sockets.turret_top = makeSocket(turret, 'turret_top', 0, 0.4, 0);
  root.userData.closedCockpit = true;
}

function buildPlane(
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  const plane = new THREE.Group();
  plane.position.set(0, 1.15, 0);
  root.add(plane);
  parts.body = plane;

  const fuse = addShadowMesh(plane, new THREE.CapsuleGeometry(0.45, 2.8, 8, 12), mats.primary);
  fuse.rotation.x = Math.PI * 0.5;
  addShadowMesh(plane, new THREE.BoxGeometry(6.6, 0.12, 1.15), mats.primary).position.set(0, 0.05, 0.25);
  addShadowMesh(plane, new THREE.BoxGeometry(2.3, 0.1, 0.72), mats.accent).position.set(0, 0.08, -1.75);
  addShadowMesh(plane, new THREE.BoxGeometry(0.12, 1.1, 0.9), mats.accent).position.set(0, 0.56, -1.75);
  const canopy = addShadowMesh(plane, new THREE.SphereGeometry(0.44, 12, 10), mats.glass);
  canopy.scale.set(0.86, 0.65, 1.6);
  canopy.position.set(0, 0.36, 0.1);

  const propPivot = new THREE.Group();
  propPivot.position.set(0, 0, 1.92);
  plane.add(propPivot);
  parts.propeller = propPivot;
  addShadowMesh(propPivot, new THREE.BoxGeometry(1.75, 0.14, 0.06), mats.darkMetal);
  addShadowMesh(propPivot, new THREE.ConeGeometry(0.16, 0.34, 8), mats.accent).rotation.x = Math.PI * 0.5;

  sockets.pilot_socket = makeSocket(plane, 'pilot_socket', 0, 0.22, 0.1);
  root.userData.closedCockpit = true;
}

function buildWeaponOrProp(
  bp: ItemBlueprint,
  root: THREE.Group,
  mats: MaterialBundle,
): void {
  const idLow = `${bp.id} ${bp.name}`.toLowerCase();

  if (bp.itemType === 'weapon') {
    if (idLow.includes('axe') || idLow.includes('machado')) {
      addShadowMesh(root, new THREE.CylinderGeometry(0.036, 0.044, 1.35, 8), mats.secondary).position.y = 0.65;
      const head = new THREE.Shape();
      head.moveTo(0, -0.05);
      head.quadraticCurveTo(0.38, -0.26, 0.42, 0.14);
      head.quadraticCurveTo(0.38, 0.5, 0, 0.25);
      head.closePath();
      const hGeo = new THREE.ExtrudeGeometry(head, { depth: 0.06, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015 });
      hGeo.translate(0, 0, -0.03);
      const bladeL = addShadowMesh(root, hGeo, mats.primary);
      bladeL.position.set(0.02, 1.05, 0);
      const bladeR = addShadowMesh(root, hGeo, mats.primary);
      bladeR.position.set(-0.02, 1.05, 0);
      bladeR.scale.x = -1;
      addShadowMesh(root, new THREE.BoxGeometry(0.08, 0.42, 0.09), mats.emissive).position.set(0.36, 1.18, 0);
      return;
    }

    if (idLow.includes('halberd') || idLow.includes('alabarda')) {
      addShadowMesh(root, new THREE.CylinderGeometry(0.032, 0.038, 2.05, 8), mats.secondary).position.y = 1.0;
      addShadowMesh(root, buildBladeGeometry(0.58, 0.11), mats.primary).position.y = 1.92;
      const crescent = addShadowMesh(root, new THREE.TorusGeometry(0.24, 0.045, 6, 16, Math.PI), mats.emissive);
      crescent.position.set(0.08, 1.65, 0);
      crescent.rotation.z = -Math.PI * 0.5;
      return;
    }

    if (idLow.includes('staff') || idLow.includes('cajado')) {
      addShadowMesh(root, new THREE.CylinderGeometry(0.028, 0.038, 1.88, 10), mats.secondary).position.y = 0.9;
      const collar = addShadowMesh(root, new THREE.CylinderGeometry(0.068, 0.042, 0.14, 10), mats.accent);
      collar.position.y = 1.82;
      const halo = addShadowMesh(root, new THREE.TorusGeometry(0.18, 0.024, 8, 20), mats.accent);
      halo.position.y = 2.06;
      const innerRing = addShadowMesh(root, new THREE.TorusGeometry(0.11, 0.016, 6, 16), mats.emissive);
      innerRing.position.y = 2.06;
      innerRing.rotation.y = Math.PI * 0.5;
      addShadowMesh(root, new THREE.OctahedronGeometry(0.095, 0), mats.emissive).position.y = 2.06;
      return;
    }

    if (idLow.includes('katana')) {
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, 0.28, 0),
        new THREE.Vector3(0.045, 0.92, 0),
        new THREE.Vector3(0.16, 1.56, 0),
      );
      addShadowMesh(root, new THREE.TubeGeometry(curve, 14, 0.026, 6, false), mats.primary).scale.set(1.3, 1, 0.35);
      addShadowMesh(root, new THREE.TubeGeometry(curve, 14, 0.015, 6, false), mats.emissive).position.set(0.018, 0, 0);
      const tsuba = addShadowMesh(root, new THREE.CylinderGeometry(0.11, 0.11, 0.022, 16), mats.accent);
      tsuba.position.y = 0.27;
      addShadowMesh(root, new THREE.CylinderGeometry(0.026, 0.03, 0.28, 8), mats.secondary).position.y = 0.13;
      addShadowMesh(root, new THREE.CylinderGeometry(0.033, 0.033, 0.035, 8), mats.accent).position.y = 0.0;
      return;
    }

    if (bp.weaponCategory === 'bow' || idLow.includes('bow') || idLow.includes('arco')) {
      const arc = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -0.78, -0.05),
        new THREE.Vector3(0, -0.35, 0.24),
        new THREE.Vector3(0, 0, 0.16),
        new THREE.Vector3(0, 0.35, 0.24),
        new THREE.Vector3(0, 0.78, -0.05),
      ]);
      addShadowMesh(root, new THREE.TubeGeometry(arc, 18, 0.036, 8, false), mats.primary);
      addShadowMesh(root, new THREE.CylinderGeometry(0.008, 0.008, 1.56, 6), mats.emissive).position.set(0, 0, -0.05);
      addShadowMesh(root, new THREE.BoxGeometry(0.09, 0.16, 0.09), mats.accent).position.set(0, 0, 0.16);
      return;
    }

    if (bp.weaponCategory === 'gun' || idLow.includes('gun') || idLow.includes('rifle') || idLow.includes('blaster')) {
      addShadowMesh(root, new THREE.BoxGeometry(0.12, 0.2, 0.96), mats.darkMetal).position.set(0, 0.18, 0.28);
      addShadowMesh(root, new THREE.BoxGeometry(0.14, 0.1, 0.56), mats.primary).position.set(0, 0.26, 0.22);
      addShadowMesh(root, new THREE.CylinderGeometry(0.03, 0.035, 0.65, 8), mats.accent).rotation.x = Math.PI * 0.5;
      root.children[root.children.length - 1].position.set(0, 0.22, 0.85);
      addShadowMesh(root, new THREE.BoxGeometry(0.05, 0.045, 0.72), mats.emissive).position.set(0, 0.28, 0.56);
      addShadowMesh(root, new THREE.BoxGeometry(0.09, 0.24, 0.12), mats.secondary).position.set(0, 0.02, 0.02);
      return;
    }

    // Heroic Runic / Solar Sword
    const blade = addShadowMesh(root, buildBladeGeometry(1.18, 0.16), mats.primary);
    blade.position.y = 0.28;
    const fuller = addShadowMesh(root, new THREE.BoxGeometry(0.042, 0.86, 0.058), mats.emissive);
    fuller.position.y = 0.78;
    const guard = addShadowMesh(root, new THREE.BoxGeometry(0.46, 0.075, 0.12), mats.accent);
    guard.position.y = 0.26;
    const grip = addShadowMesh(root, new THREE.CylinderGeometry(0.032, 0.036, 0.26, 8), mats.secondary);
    grip.position.y = 0.12;
    addShadowMesh(root, new THREE.OctahedronGeometry(0.068, 0), mats.emissive).position.y = 0.0;
    return;
  }

  if (bp.itemType === 'armor' || idLow.includes('shield') || idLow.includes('egide')) {
    const s = new THREE.Shape();
    s.moveTo(0, -0.45);
    s.quadraticCurveTo(0.36, -0.18, 0.34, 0.38);
    s.lineTo(0, 0.44);
    s.lineTo(-0.34, 0.38);
    s.quadraticCurveTo(-0.36, -0.18, 0, -0.45);
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: true, bevelSize: 0.025, bevelThickness: 0.025 });
    geo.translate(0, 0.45, -0.03);
    addShadowMesh(root, geo, mats.primary);
    addShadowMesh(root, new THREE.OctahedronGeometry(0.14, 0), mats.emissive).position.set(0, 0.52, 0.06);
    return;
  }

  if (bp.itemType === 'resource') {
    if (idLow.includes('wood') || idLow.includes('madeira')) {
      for (const [ox, oz, ry] of [
        [-0.14, 0, 0.1],
        [0.14, 0.04, -0.12],
        [0, 0.18, 0.04],
      ]) {
        const log = addShadowMesh(root, new THREE.CylinderGeometry(0.14, 0.15, 0.85, 8), mats.primary);
        log.position.set(ox, 0.42, oz);
        log.rotation.z = ry;
      }
      const band = addShadowMesh(root, new THREE.TorusGeometry(0.28, 0.03, 6, 18), mats.emissive);
      band.rotation.x = Math.PI * 0.5;
      band.position.y = 0.42;
      return;
    }
    // Floating hexagonal crystal cluster
    addShadowMesh(root, new THREE.DodecahedronGeometry(0.32, 0), mats.darkMetal).position.y = 0.15;
    for (const [ox, oz, h, tilt] of [
      [0, 0, 0.92, 0.05],
      [0.2, 0.08, 0.62, -0.35],
      [-0.18, -0.1, 0.56, 0.32],
    ]) {
      const crystal = addShadowMesh(root, new THREE.CylinderGeometry(0.06, 0.16, h, 6), mats.emissive);
      crystal.position.set(ox, h * 0.48 + 0.12, oz);
      crystal.rotation.z = tilt;
    }
    return;
  }

  if (bp.itemType === 'consumable') {
    // LatheGeometry alchemy elixir flask
    const pts = [
      new THREE.Vector2(0.01, 0),
      new THREE.Vector2(0.26, 0.05),
      new THREE.Vector2(0.3, 0.24),
      new THREE.Vector2(0.1, 0.48),
      new THREE.Vector2(0.11, 0.68),
      new THREE.Vector2(0.15, 0.72),
    ];
    addShadowMesh(root, new THREE.LatheGeometry(pts, 16), mats.glass);
    addShadowMesh(root, new THREE.SphereGeometry(0.22, 12, 10), mats.emissive).position.y = 0.24;
    addShadowMesh(root, new THREE.CylinderGeometry(0.09, 0.08, 0.12, 10), mats.secondary).position.y = 0.74;
    return;
  }

  addShadowMesh(root, new THREE.DodecahedronGeometry(0.45, 0), mats.primary).position.y = 0.45;
}

function cloneGlbInstance(template: THREE.Object3D): THREE.Object3D {
  let hasSkinned = false;
  template.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh || obj instanceof THREE.Bone || obj.type === 'Bone') {
      hasSkinned = true;
    }
  });

  const cloned = hasSkinned ? skeletonClone(template) : template.clone(true);
  cloned.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      // Mark shared GLB geometry so instance dispose() never invalidates sibling clones or templates.
      if (obj.geometry) {
        obj.geometry.userData.sharedGlb = true;
      }
      // Clone materials per instance so updateMaterial() / hitFlash / dispose() stay isolated.
      const cloneAndTag = (m: THREE.Material): THREE.Material => {
        const cm = m.clone();
        if (cm instanceof THREE.MeshStandardMaterial) {
          if (cm.map) {
            cm.userData.isGlbTexture = true;
            cm.userData.originalMap = cm.map;
            obj.userData.isGlbTexture = true;
          }
          if (!cm.userData.originalColor) {
            cm.userData.originalColor = cm.color.clone();
          }
        }
        return cm;
      };
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map(cloneAndTag);
      } else if (obj.material) {
        obj.material = cloneAndTag(obj.material);
      }
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
  return cloned;
}

function bindGlbAnimations(
  cloned: THREE.Object3D,
  animations?: THREE.AnimationClip[],
): {
  mixer?: THREE.AnimationMixer;
  clips?: Record<string, THREE.AnimationAction>;
  mappedAnimations?: Record<string, string>;
} {
  if (!animations || animations.length === 0) return {};
  const retargeted = retargetClipsToSkeleton(animations, cloned);
  const finalClips = retargeted.length > 0 ? retargeted : animations;
  const mappedAnimations = scoreAndMapAnimations(finalClips);
  const mixer = new THREE.AnimationMixer(cloned);
  const clips: Record<string, THREE.AnimationAction> = {};

  const byName = new Map<string, THREE.AnimationClip>();
  for (const clip of finalClips) {
    byName.set(clip.name, clip);
    clips[clip.name] = mixer.clipAction(clip);
  }
  for (const [stateKey, clipName] of Object.entries(mappedAnimations)) {
    const clip = byName.get(clipName);
    if (clip) clips[stateKey] = mixer.clipAction(clip);
  }
  if (!clips.idle && finalClips[0]) {
    clips.idle = mixer.clipAction(finalClips[0]);
  }
  clips.idle?.play();
  cloned.userData.animClips = finalClips;
  cloned.userData.mappedAnimations = mappedAnimations;
  return { mixer, clips, mappedAnimations };
}

function detectSkeletonInObject(obj: THREE.Object3D): { hasSkeleton: boolean; bones: string[] } {
  const bones: string[] = [];
  let hasSkinned = false;
  obj.traverse((child) => {
    if (child instanceof THREE.SkinnedMesh) hasSkinned = true;
    if (child instanceof THREE.Bone || child.type === 'Bone') bones.push(child.name);
  });
  return { hasSkeleton: hasSkinned || bones.length > 0, bones };
}

function applyPartScales(
  parts: Record<string, THREE.Object3D>,
  partScales?: PlayerBlueprint['partScales'],
): void {
  if (!partScales) return;
  if (parts.head) parts.head.scale.setScalar(partScales.head);
  if (parts.ears) parts.ears.scale.setScalar(partScales.ears);
  if (parts.torso) parts.torso.scale.setScalar(partScales.torso);
  if (parts.arm_left) parts.arm_left.scale.setScalar(partScales.arms);
  if (parts.arm_right) parts.arm_right.scale.setScalar(partScales.arms);
  if (parts.leg_left) parts.leg_left.scale.setScalar(partScales.legs);
  if (parts.leg_right) parts.leg_right.scale.setScalar(partScales.legs);
}

function attachModularAccessories(
  accessories: PlayerBlueprint['modularAccessories'],
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  mats: MaterialBundle,
): void {
  if (!accessories || accessories.length === 0) return;
  const headParent = sockets.head_socket ?? parts.head ?? root;
  const backParent = sockets.back_socket ?? parts.torso ?? root;

  for (const acc of accessories) {
    const g = new THREE.Group();
    g.name = `accessory_${acc}`;
    switch (acc) {
      case 'hat': {
        const brim = addShadowMesh(g, new THREE.CylinderGeometry(0.32, 0.34, 0.04, 16), mats.secondary);
        const crown = addShadowMesh(g, new THREE.ConeGeometry(0.18, 0.44, 12), mats.secondary);
        crown.position.y = 0.22;
        g.add(brim, crown);
        headParent.add(g);
        tagPartName(g, 'accessory');
        break;
      }
      case 'crown': {
        const band = addShadowMesh(g, new THREE.CylinderGeometry(0.18, 0.16, 0.11, 8), mats.accent);
        band.position.y = 0.04;
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2;
          const pt = addShadowMesh(g, new THREE.ConeGeometry(0.04, 0.14, 4), mats.emissive);
          pt.position.set(Math.cos(a) * 0.16, 0.14, Math.sin(a) * 0.16);
        }
        headParent.add(g);
        tagPartName(g, 'accessory');
        break;
      }
      case 'ears': {
        for (const side of [-1, 1]) {
          const ear = addShadowMesh(g, new THREE.ConeGeometry(0.045, 0.24, 6), mats.accent);
          ear.position.set(side * 0.18, -0.08, 0);
          ear.rotation.z = -side * 0.65;
        }
        headParent.add(g);
        tagPartName(g, 'ears');
        parts.ears = g;
        break;
      }
      case 'horns': {
        for (const side of [-1, 1]) {
          const horn = addShadowMesh(g, new THREE.ConeGeometry(0.045, 0.3, 7), mats.darkMetal);
          horn.position.set(side * 0.16, 0.06, 0.02);
          horn.rotation.z = -side * 0.55;
          horn.rotation.x = -0.25;
        }
        headParent.add(g);
        tagPartName(g, 'accessory');
        break;
      }
      case 'halo': {
        const ring = addShadowMesh(g, new THREE.TorusGeometry(0.24, 0.024, 8, 24), mats.emissive);
        ring.rotation.x = Math.PI * 0.5;
        ring.position.y = 0.2;
        headParent.add(g);
        tagPartName(g, 'accessory');
        break;
      }
      case 'visor': {
        const bar = addShadowMesh(g, new THREE.BoxGeometry(0.28, 0.065, 0.08), mats.emissive);
        bar.position.set(0, -0.18, 0.16);
        headParent.add(g);
        tagPartName(g, 'accessory');
        break;
      }
      case 'wings': {
        const wGeo = buildWingGeometry(1.15, 0.52);
        for (const side of [-1, 1]) {
          const w = addShadowMesh(g, wGeo, mats.accent);
          w.position.set(side * 0.14, 0.06, -0.08);
          w.rotation.y = side * 0.42;
          w.scale.x = side;
        }
        backParent.add(g);
        tagPartName(g, 'accessory');
        break;
      }
      case 'jetpack': {
        for (const side of [-0.14, 0.14]) {
          addShadowMesh(g, new THREE.CylinderGeometry(0.075, 0.09, 0.46, 10), mats.darkMetal).position.set(side, 0, -0.08);
          const nozzle = addShadowMesh(g, new THREE.ConeGeometry(0.06, 0.22, 8), mats.emissive);
          nozzle.rotation.x = Math.PI;
          nozzle.position.set(side, -0.32, -0.08);
        }
        backParent.add(g);
        tagPartName(g, 'accessory');
        break;
      }
    }
    parts[`acc_${acc}`] = g;
  }
}

function applySlotAwareMaterialUpdate(
  mat: THREE.Material,
  spec: Partial<PbrMaterialSpec>,
  forceTintGlb = false,
): void {
  if (!(mat instanceof THREE.MeshStandardMaterial)) return;
  const isGlbTex = Boolean(mat.userData.isGlbTexture);
  if (isGlbTex) {
    if (!forceTintGlb) {
      if (mat.userData.originalMap instanceof THREE.Texture && mat.map !== mat.userData.originalMap) {
        mat.map = mat.userData.originalMap;
        mat.needsUpdate = true;
      }
      if (mat.userData.originalColor instanceof THREE.Color) {
        mat.color.copy(mat.userData.originalColor);
      }
      if (spec.metalness !== undefined) mat.metalness = Math.max(0, Math.min(1, spec.metalness));
      if (spec.roughness !== undefined) mat.roughness = Math.max(0.04, Math.min(1, spec.roughness));
      if (spec.emissiveIntensity !== undefined) mat.emissiveIntensity = Math.max(0, Math.min(4.0, spec.emissiveIntensity));
      return;
    }
    if (spec.albedo !== undefined) mat.color.set(spec.albedo);
    updateMaterialUniforms(mat, { ...spec });
    return;
  }

  const slot = (mat.userData.colorSlot as string | undefined) ?? 'albedo';
  const clampedEmissive =
    spec.emissiveIntensity === undefined
      ? undefined
      : slot === 'darkMetal'
        ? 0
        : slot === 'albedo'
          ? Math.min(0.28, spec.emissiveIntensity * 0.15)
          : slot === 'secondaryColor'
            ? Math.min(0.22, spec.emissiveIntensity * 0.1)
            : slot === 'accentColor'
              ? Math.min(0.85, spec.emissiveIntensity * 0.4)
              : Math.min(2.6, spec.emissiveIntensity);
  const filtered: Partial<PbrMaterialSpec> = {
    metalness: spec.metalness,
    roughness: spec.roughness,
    clearcoat: spec.clearcoat,
    fresnelRim: spec.fresnelRim,
    emissiveIntensity: clampedEmissive,
  };
  if (slot === 'albedo' && spec.albedo !== undefined) filtered.albedo = spec.albedo;
  else if (slot === 'secondaryColor' && spec.secondaryColor !== undefined) filtered.albedo = spec.secondaryColor;
  else if (slot === 'accentColor' && spec.accentColor !== undefined) {
    filtered.albedo = spec.accentColor;
    filtered.emissive = spec.accentColor;
  } else if (slot === 'emissive' && spec.emissive !== undefined) {
    filtered.albedo = spec.emissive;
    filtered.emissive = spec.emissive;
  }
  updateMaterialUniforms(mat, filtered);
}

function finalizeBuiltAsset(
  root: THREE.Group,
  sockets: Partial<Record<SocketName, THREE.Object3D>>,
  parts: Record<string, THREE.Object3D>,
  rigPreset: RigPreset,
  mats: MaterialBundle,
  auraMesh?: THREE.Object3D,
  mixer?: THREE.AnimationMixer,
  clips?: Record<string, THREE.AnimationAction>,
  mappedAnimations?: Record<string, string>,
  hasExternalGlb = false,
  hasSkeleton = false,
): BuiltAsset {
  const matRefs = [mats.primary, mats.secondary, mats.accent, mats.emissive, mats.darkMetal, mats.glass];
  const clonedGlb = parts.custom_glb;
  const closedCockpit = Boolean(root.userData.closedCockpit);

  return {
    root,
    sockets,
    parts,
    rigPreset,
    mixer,
    clips,
    mappedAnimations,
    hasExternalGlb,
    hasSkeleton,
    closedCockpit,
    auraMesh,
    updateMaterial(spec: Partial<PbrMaterialSpec>, opts?: { forceTintGlb?: boolean }) {
      const forceTint = Boolean(opts?.forceTintGlb);
      for (const m of matRefs) {
        applySlotAwareMaterialUpdate(m, spec, forceTint);
      }
      if (clonedGlb) {
        clonedGlb.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            const list = Array.isArray(child.material) ? child.material : [child.material];
            for (const cm of list) applySlotAwareMaterialUpdate(cm, spec, forceTint);
          }
        });
      }
    },
    dispose() {
      if (mixer) {
        mixer.stopAllAction();
        mixer.uncacheRoot(clonedGlb ?? root);
      }
      const disposedMats = new Set<THREE.Material>();
      for (const m of matRefs) {
        if (!disposedMats.has(m)) {
          disposedMats.add(m);
          m.dispose();
        }
      }
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (obj.geometry && !obj.geometry.userData.sharedGlb) {
            obj.geometry.dispose();
          }
          const list = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of list) {
            if (!disposedMats.has(m)) {
              disposedMats.add(m);
              m.dispose();
            }
          }
        }
      });
    },
  };
}

function groundAndScale(root: THREE.Group, scale: number): void {
  root.scale.setScalar(scale);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (Number.isFinite(box.min.y) && Math.abs(box.min.y) > 0.01) {
    root.position.y -= box.min.y;
  }
}

export function buildItemVisual(
  bp: ItemBlueprint,
  customGlbRoot?: THREE.Object3D,
  customGlbAnimations?: THREE.AnimationClip[],
): BuiltAsset {
  const root = new THREE.Group();
  root.name = `item_${bp.id}`;
  const sockets: Partial<Record<SocketName, THREE.Object3D>> = {};
  const parts: Record<string, THREE.Object3D> = {};
  const mats = makeMaterialBundle(bp.material);
  let mixer: THREE.AnimationMixer | undefined;
  let clips: Record<string, THREE.AnimationAction> | undefined;
  let mappedAnimations: Record<string, string> | undefined;
  let hasExternalGlb = false;
  let hasSkeleton = false;

  if (customGlbRoot) {
    const clone = cloneGlbInstance(customGlbRoot);
    root.add(clone);
    parts.custom_glb = clone;
    hasExternalGlb = true;
    hasSkeleton = detectSkeletonInObject(clone).hasSkeleton;
    const bound = bindGlbAnimations(clone, customGlbAnimations);
    mixer = bound.mixer;
    clips = bound.clips;
    mappedAnimations = bound.mappedAnimations;
    if (bp.vehicleClass === 'car' || bp.vehicleClass === 'tank' || bp.vehicleClass === 'spaceship' || bp.vehicleClass === 'plane' || bp.vehicleClass === 'mech') {
      root.userData.closedCockpit = true;
    }
  } else if (bp.vehicleClass === 'motorcycle') {
    buildMotorcycle(root, sockets, parts, mats);
  } else if (bp.vehicleClass === 'tank') {
    buildTank(root, sockets, parts, mats);
  } else if (bp.vehicleClass === 'plane') {
    buildPlane(root, sockets, parts, mats);
  } else if (bp.vehicleClass === 'mech') {
    buildMech(root, sockets, parts, mats);
    root.userData.closedCockpit = true;
  } else if (bp.rigPreset === 'vehicle_wheel_v1' || bp.vehicleClass === 'car') {
    buildCar(root, sockets, parts, mats);
  } else if (bp.rigPreset === 'ship_v1' || bp.vehicleClass === 'ship') {
    buildShip(root, sockets, parts, mats);
  } else if (bp.rigPreset === 'spaceship_v1' || bp.vehicleClass === 'spaceship') {
    buildSpaceship(bp, root, sockets, parts, mats);
  } else {
    buildWeaponOrProp(bp, root, mats);
  }

  attachCustomParts(bp.parts ?? [], root, sockets, parts, mats);
  groundAndScale(root, bp.scale);

  return finalizeBuiltAsset(
    root,
    sockets,
    parts,
    bp.rigPreset,
    mats,
    undefined,
    mixer,
    clips,
    mappedAnimations,
    hasExternalGlb,
    hasSkeleton,
  );
}

export function buildPlayerVisual(
  bp: PlayerBlueprint,
  equippedItems: ItemBlueprint[] = [],
  customGlbRoot?: THREE.Object3D,
  customGlbAnimations?: THREE.AnimationClip[],
): BuiltAsset {
  const root = new THREE.Group();
  root.name = `player_${bp.id}`;
  const sockets: Partial<Record<SocketName, THREE.Object3D>> = {};
  const parts: Record<string, THREE.Object3D> = {};
  const mats = makeMaterialBundle(bp.material);
  let mixer: THREE.AnimationMixer | undefined;
  let clips: Record<string, THREE.AnimationAction> | undefined;
  let mappedAnimations: Record<string, string> | undefined;
  let hasExternalGlb = false;
  let hasSkeleton = false;

  if (customGlbRoot) {
    const clone = cloneGlbInstance(customGlbRoot);
    root.add(clone);
    parts.custom_glb = clone;
    hasExternalGlb = true;
    const skel = detectSkeletonInObject(clone);
    hasSkeleton = skel.hasSkeleton;
    root.userData.hasExternalGlb = true;
    root.userData.hasSkeleton = hasSkeleton;
    root.userData.detectedRigId = detectRigId(skel.bones);

    const bound = bindGlbAnimations(clone, customGlbAnimations);
    mixer = bound.mixer;
    clips = bound.clips;
    mappedAnimations = bound.mappedAnimations;
    root.userData.animClips = clone.userData.animClips;
    root.userData.mappedAnimations = mappedAnimations;

    // Bind any existing standard sockets detected inside the imported GLB clone
    const knownSockets: SocketName[] = [
      'hand_right_socket',
      'hand_left_socket',
      'back_socket',
      'head_socket',
      'chest_socket',
      'saddle_socket',
      'pilot_socket',
      'thruster_left',
      'thruster_right',
      'turret_top',
    ];
    clone.traverse((obj) => {
      if (knownSockets.includes(obj.name as SocketName)) {
        const sName = obj.name as SocketName;
        if (!sockets[sName]) sockets[sName] = obj;
      }
    });
    if (!sockets.hand_right_socket) sockets.hand_right_socket = makeSocket(root, 'hand_right_socket', 0.45, 1.0, 0.2);
    if (!sockets.hand_left_socket) sockets.hand_left_socket = makeSocket(root, 'hand_left_socket', -0.45, 1.0, 0.2);
    if (!sockets.head_socket) sockets.head_socket = makeSocket(root, 'head_socket', 0, 1.9, 0);
    if (!sockets.chest_socket) sockets.chest_socket = makeSocket(root, 'chest_socket', 0, 1.25, 0.2);
    if (!sockets.back_socket) sockets.back_socket = makeSocket(root, 'back_socket', 0, 1.25, -0.2);
  } else {
    switch (bp.rigPreset) {
      case 'humanoid_v1':
        buildHumanoid(bp, root, sockets, parts, mats);
        break;
      case 'mech_v1':
        buildMech(root, sockets, parts, mats);
        break;
      case 'quadruped_v1':
        buildQuadruped(bp, root, sockets, parts, mats);
        break;
      case 'winged_v1':
        buildWingedDragon(root, sockets, parts, mats);
        break;
      case 'vehicle_wheel_v1':
        buildCar(root, sockets, parts, mats);
        break;
      case 'ship_v1':
        buildShip(root, sockets, parts, mats);
        break;
      case 'spaceship_v1':
        buildSpaceship(bp, root, sockets, parts, mats);
        break;
      default:
        addShadowMesh(root, new THREE.DodecahedronGeometry(0.65, 0), mats.primary).position.y = 0.65;
        break;
    }
  }

  applyPartScales(parts, bp.partScales);
  attachModularAccessories(bp.modularAccessories, root, sockets, parts, mats);
  attachCustomParts(bp.extraParts ?? [], root, sockets, parts, mats);

  // Attach equipped items into their respective sockets
  for (const item of equippedItems) {
    const targetSocket = item.socket ? sockets[item.socket] : sockets.hand_right_socket;
    if (!targetSocket) continue;
    const itemAsset = buildItemVisual(item);
    tagPartName(itemAsset.root, 'weapon');
    if (item.socket === 'hand_right_socket') {
      itemAsset.root.rotation.set(Math.PI * 0.42, 0, 0);
    } else if (item.socket === 'hand_left_socket') {
      itemAsset.root.position.set(-0.08, -0.35, 0.08);
      itemAsset.root.rotation.set(0, -Math.PI * 0.42, 0);
    }
    targetSocket.add(itemAsset.root);
    parts[`equipped_${item.id}`] = itemAsset.root;
  }

  let auraMesh: THREE.Object3D | undefined;
  if (bp.auraElement) {
    auraMesh = createAuraGroup(bp.auraElement, bp.rigPreset === 'winged_v1' ? 2.1 : 1.05);
    root.add(auraMesh);
  }

  groundAndScale(root, bp.scale);

  return finalizeBuiltAsset(
    root,
    sockets,
    parts,
    bp.rigPreset,
    mats,
    auraMesh,
    mixer,
    clips,
    mappedAnimations,
    hasExternalGlb,
    hasSkeleton,
  );
}

export function buildLootBeacon(itemName: string, element: ElementType): THREE.Group {
  const palette = ELEMENT_COLORS[element] ?? ELEMENT_COLORS.arcane;
  const g = new THREE.Group();
  g.name = `loot_${itemName}`;

  // Subtle deterministic phase seed from itemName
  let hash = 0;
  for (let i = 0; i < itemName.length; i++) hash = (hash * 31 + itemName.charCodeAt(i)) | 0;
  const tilt = ((Math.abs(hash) % 10) / 10) * 0.25;

  const coreMat = new THREE.MeshStandardMaterial({
    color: palette.core,
    emissive: new THREE.Color(palette.glow),
    emissiveIntensity: 2.6,
    metalness: 0.3,
    roughness: 0.14,
  });
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.36, 0), coreMat);
  gem.position.y = 0.95;
  gem.rotation.z = tilt;
  gem.castShadow = true;
  g.add(gem);

  const ringMat = new THREE.MeshBasicMaterial({
    color: palette.glow,
    transparent: true,
    opacity: 0.8,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.045, 8, 28), ringMat);
  ring.rotation.x = Math.PI * 0.5;
  ring.position.y = 0.08;
  g.add(ring);

  const beamMat = new THREE.MeshBasicMaterial({
    color: palette.glow,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.42, 4.8, 12, 1, true), beamMat);
  beam.position.y = 2.4;
  g.add(beam);

  return g;
}
