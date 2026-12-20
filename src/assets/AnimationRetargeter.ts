import * as THREE from 'three';
import type { AnimationState } from '../core/schemas';

const ROOT_POSITION_RE = /(^|[/:|._-])(root|hips|pelvis|mixamorig:?hips)([/:|._-]|$)/i;

function normalizeBoneKey(name: string): string {
  let clean = name
    .replace(/^mixamorig:?/i, '')
    .replace(/^armature[|/:]/i, '')
    .replace(/^bip\d+[ _-]?/i, '')
    .trim()
    .toLowerCase();

  // Detect left/right markers cleanly before stripping punctuation
  let side = '';
  if (/(^|[._\s-])(left|l)([._\s-]|$)/.test(clean) || /[._]l$/.test(clean)) {
    side = 'l';
    clean = clean.replace(/(^|[._\s-])(left|l)(?=[._\s-]|$)/g, '');
  } else if (/(^|[._\s-])(right|r)([._\s-]|$)/.test(clean) || /[._]r$/.test(clean)) {
    side = 'r';
    clean = clean.replace(/(^|[._\s-])(right|r)(?=[._\s-]|$)/g, '');
  }

  clean = clean.replace(/[._\s\-:/|]+/g, '');

  // Synonym collapse across KayKit, Quaternius, Mixamo & Rigify
  if (clean === 'pelvis' || clean === 'hip' || clean === 'hips') clean = 'hips';
  else if (clean === 'abdomen' || clean === 'waist' || clean === 'spine01' || clean === 'spine1') clean = 'spine';
  else if (clean === 'spine02' || clean === 'spine2' || clean === 'upperchest' || clean === 'torso') clean = 'chest';
  else if (clean === 'upperarm' || clean === 'arm' || clean === 'shoulderarm') clean = 'upperarm';
  else if (clean === 'forearm' || clean === 'lowerarm' || clean === 'elbow') clean = 'lowerarm';
  else if (clean === 'hand' || clean === 'wrist') clean = 'hand';
  else if (clean === 'thigh' || clean === 'upperleg' || clean === 'upleg') clean = 'upperleg';
  else if (clean === 'calf' || clean === 'shin' || clean === 'lowerleg' || clean === 'leg') clean = 'lowerleg';
  else if (clean === 'foot' || clean === 'ankle') clean = 'foot';
  else if (clean === 'headtop' || clean === 'skull' || clean === 'cranium') clean = 'head';

  return side ? `${clean}_${side}` : clean;
}

/**
 * Clamps horizontal XZ components of root/hips/pelvis `.position` tracks to frame-0 values
 * so characters never drift or rubber-band away from their physics capsule during movement.
 */
export function stripHorizontalRootMotion(clip: THREE.AnimationClip): {
  clip: THREE.AnimationClip;
  strippedTracks: number;
} {
  const cloned = clip.clone();
  let strippedTracks = 0;

  for (const track of cloned.tracks) {
    if (!track.name.endsWith('.position')) continue;
    const nodeName = track.name.slice(0, -'.position'.length);
    if (!ROOT_POSITION_RE.test(nodeName)) continue;

    const vals = track.values;
    if (vals.length < 3) continue;
    const x0 = vals[0];
    const z0 = vals[2];
    for (let i = 0; i < vals.length; i += 3) {
      vals[i] = x0;
      vals[i + 2] = z0;
    }
    strippedTracks += 1;
  }

  return { clip: cloned, strippedTracks };
}

interface MatchRule {
  state: AnimationState;
  exact: string[];
  positive: Array<[RegExp, number]>;
  negative: Array<[RegExp, number]>;
}

const SCORE_RULES: MatchRule[] = [
  {
    state: 'idle',
    exact: ['idle', 'unarmed_idle', '2h_melee_idle', 'characterarmature|idle', 'parado'],
    positive: [
      [/^idle$/i, 120],
      [/\bidle\b/i, 70],
      [/\bparado\b|repouso/i, 70],
      [/unarmed[._-]?idle/i, 62],
      [/stand|breath|rest/i, 35],
    ],
    negative: [
      [/agach|crouch|sneak|prone|crawl|lie/i, -120],
      [/\bsit\b|chair|bench/i, -90],
      [/jump|death|die|attack|hit|walk|run/i, -85],
    ],
  },
  {
    state: 'walk',
    exact: ['walking_a', 'walk', 'walking_b', 'andar', 'caminhar'],
    positive: [
      [/walking[._-]?a/i, 120],
      [/^walk$/i, 115],
      [/walk/i, 70],
      [/\bandar\b|caminh/i, 70],
      [/march|trot/i, 40],
    ],
    negative: [
      [/agach|crouch|sneak|prone|crawl|lie/i, -120],
      [/\bsit\b|chair/i, -90],
      [/backward|strafe|side/i, -40],
      [/run|sprint|jump/i, -65],
    ],
  },
  {
    state: 'run',
    exact: ['running_a', 'run', 'running_b', 'correr'],
    positive: [
      [/running[._-]?a/i, 120],
      [/^run$/i, 115],
      [/run|sprint|jog/i, 72],
      [/\bcorrer\b|corrida/i, 72],
    ],
    negative: [
      [/agach|crouch|sneak|prone|crawl|lie/i, -120],
      [/\bsit\b|chair/i, -90],
      [/strafe|backward|side/i, -40],
      [/jump|death/i, -60],
    ],
  },
  {
    state: 'jump',
    exact: ['jump_full_short', 'jump', 'jump_start', 'pular', 'saltar'],
    positive: [
      [/jump[._-]?full[._-]?short/i, 125],
      [/^jump$/i, 110],
      [/jump[._-]?start/i, 85],
      [/jump|leap|hop/i, 68],
      [/\bpular\b|\bsaltar\b|pulo|salto/i, 68],
    ],
    negative: [
      [/land|idle|pose/i, -30],
      [/agach|crouch|sit/i, -80],
    ],
  },
  {
    state: 'primary_attack',
    exact: ['1h_melee_attack_slice_diagonal', '1h_melee_attack_chop', 'sword_slash', 'attack', 'atacar', 'golpe'],
    positive: [
      [/1h[._-]?melee[._-]?attack[._-]?slice[._-]?diagonal/i, 130],
      [/1h[._-]?melee[._-]?attack/i, 95],
      [/slash|slice|chop|punch_a|attack/i, 68],
      [/atacar|golpe|soco|corte/i, 65],
      [/strike|swing|stab|kick/i, 50],
    ],
    negative: [
      [/2h[._-]?melee|heavy|spin/i, -25],
      [/block|hit|death|ranged|spell/i, -60],
    ],
  },
  {
    state: 'heavy_attack',
    exact: ['2h_melee_attack_chop', '2h_melee_attack_slice', '2h_melee_attack_spin'],
    positive: [
      [/2h[._-]?melee[._-]?attack[._-]?chop/i, 130],
      [/2h[._-]?melee[._-]?attack/i, 100],
      [/heavy|smash|slam|spin/i, 78],
      [/golpe[._-]?pesado|ataque[._-]?forte/i, 75],
      [/attack/i, 40],
    ],
    negative: [
      [/ranged|spell|hit|death|block/i, -70],
    ],
  },
  {
    state: 'ranged_shoot',
    exact: ['ranged_bow_release', '1h_ranged_shoot', '2h_ranged_shoot'],
    positive: [
      [/ranged[._-]?bow[._-]?release/i, 135],
      [/1h[._-]?ranged[._-]?shoot/i, 120],
      [/2h[._-]?ranged[._-]?shoot/i, 110],
      [/shoot|bow|ranged|fire|aim/i, 72],
      [/atirar|disparar|arco/i, 70],
    ],
    negative: [
      [/spell|melee|death|hit/i, -65],
    ],
  },
  {
    state: 'cast_spell',
    exact: ['spellcast_shoot', 'spellcasting', 'spellcast_raise'],
    positive: [
      [/spellcast[._-]?shoot/i, 135],
      [/spellcast[._-]?raise/i, 100],
      [/spell|cast|magic|channel/i, 75],
      [/magia|conjurar|feitico/i, 72],
    ],
    negative: [
      [/death|hit|walk|run/i, -70],
    ],
  },
  {
    state: 'dodge_dash',
    exact: ['dodge_forward', 'roll', 'dash'],
    positive: [
      [/dodge[._-]?forward/i, 135],
      [/dodge|dash|roll|evade/i, 85],
      [/esquiva|rolar|desviar/i, 80],
    ],
    negative: [
      [/backward|left|right/i, -35],
      [/death|hit/i, -70],
    ],
  },
  {
    state: 'hit_react',
    exact: ['hit_a', 'hit_react', 'hit_b'],
    positive: [
      [/hit[._-]?a/i, 125],
      [/hit[._-]?b/i, 105],
      [/hit|hurt|damage|stagger/i, 75],
      [/\bdano\b|acerto|atingido/i, 72],
    ],
    negative: [
      [/block/i, -45],
      [/death|die|attack/i, -65],
    ],
  },
  {
    state: 'death',
    exact: ['death_a', 'death', 'death_b', 'morrer', 'morto'],
    positive: [
      [/death[._-]?a$/i, 130],
      [/^death$/i, 120],
      [/death|die|dead|fall/i, 72],
      [/morrer|morte|morto/i, 72],
    ],
    negative: [
      [/_pose$/i, -55],
    ],
  },
  {
    state: 'mounted_ride',
    exact: ['sit_chair_idle', 'sit_idle', 'ride', 'sentado', 'montar'],
    positive: [
      [/sit[._-]?chair[._-]?idle/i, 130],
      [/ride|mount/i, 115],
      [/\bsit\b|seated/i, 85],
      [/sentar|sentado|montar/i, 85],
    ],
    negative: [
      [/death|attack|run|walk|jump/i, -85],
    ],
  },
  {
    state: 'vehicle_pilot',
    exact: ['sit_chair_idle', 'sit_idle', 'drive', 'dirigir', 'pilotar'],
    positive: [
      [/sit[._-]?chair[._-]?idle/i, 130],
      [/drive|pilot|steer/i, 115],
      [/\bsit\b|seated/i, 85],
      [/dirigir|pilotar|sentado/i, 85],
    ],
    negative: [
      [/death|attack|run|walk|jump/i, -85],
    ],
  },
  {
    state: 'fly',
    exact: ['fly', 'hover', 'jump_idle'],
    positive: [
      [/fly|flap|glide|hover/i, 115],
      [/jump[._-]?idle/i, 62],
    ],
    negative: [
      [/death|hit|sit/i, -80],
    ],
  },
  {
    state: 'gallop',
    exact: ['gallop', 'running_b', 'running_a'],
    positive: [
      [/gallop|canter/i, 130],
      [/running[._-]?b/i, 72],
      [/run|sprint/i, 58],
    ],
    negative: [
      [/crouch|sneak|sit|death/i, -100],
    ],
  },
];

/**
 * Scores every clip name against engine AnimationStates.
 * Heavily penalizes crouch/sneak/prone/crawl/lie (and sit except for mounted_ride/vehicle_pilot)
 * so characters never crouch on idle or run.
 */
export function scoreAndMapAnimations(clips: THREE.AnimationClip[]): Record<string, string> {
  const mapped: Record<string, string> = {};
  if (!clips || clips.length === 0) return mapped;

  for (const rule of SCORE_RULES) {
    let bestName: string | null = null;
    let bestScore = 0;

    for (const clip of clips) {
      const raw = clip.name;
      const lower = raw.toLowerCase();
      let score = 0;

      if (rule.exact.includes(lower)) {
        score += 100;
      }
      for (const [re, bonus] of rule.positive) {
        if (re.test(raw)) {
          score += bonus;
          break;
        }
      }
      for (const [re, pen] of rule.negative) {
        if (re.test(raw)) {
          score += pen;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestName = raw;
      }
    }

    if (bestName && bestScore > 0) {
      mapped[rule.state] = bestName;
    }
  }

  return mapped;
}

/**
 * Detects KayKit / Quaternius / Mixamo / Rigify humanoid rigs and returns `'humanoid_kaykit'`
 * so models without embedded animations can automatically bind the shared CC0 animation library.
 */
export function detectRigId(bones: THREE.Bone[] | string[]): string | undefined {
  if (!bones || bones.length === 0) return undefined;
  const normalized = new Set(
    bones.map((b) => normalizeBoneKey(typeof b === 'string' ? b : b.name)),
  );
  const rawJoined = bones
    .map((b) => (typeof b === 'string' ? b : b.name))
    .join(' ')
    .toLowerCase();

  const hasHips = normalized.has('hips') || rawJoined.includes('hips') || rawJoined.includes('pelvis');
  const hasSpine = normalized.has('spine') || normalized.has('chest') || rawJoined.includes('spine');
  const hasHead = normalized.has('head') || rawJoined.includes('head');
  const hasArms =
    (normalized.has('upperarm_l') || rawJoined.includes('upperarm.l') || rawJoined.includes('leftarm') || rawJoined.includes('arm_l')) &&
    (normalized.has('upperarm_r') || rawJoined.includes('upperarm.r') || rawJoined.includes('rightarm') || rawJoined.includes('arm_r'));
  const hasLegs =
    (normalized.has('upperleg_l') || rawJoined.includes('upperleg.l') || rawJoined.includes('leftupleg') || rawJoined.includes('thigh_l')) &&
    (normalized.has('upperleg_r') || rawJoined.includes('upperleg.r') || rawJoined.includes('rightupleg') || rawJoined.includes('thigh_r'));

  if ((hasHips || hasSpine) && (hasHead || (hasArms && hasLegs))) {
    return 'humanoid_kaykit';
  }
  return undefined;
}

/**
 * Retargets animation clips onto `targetRoot` by normalizing bone aliases
 * (stripping mixamorig:, punctuation, L/R variants) and stripping horizontal XZ root motion.
 */
export function retargetClipsToSkeleton(
  sourceClips: THREE.AnimationClip[],
  targetRoot: THREE.Object3D,
): THREE.AnimationClip[] {
  const exactNodes = new Set<string>();
  const aliasToNode = new Map<string, string>();

  targetRoot.traverse((obj) => {
    if (!obj.name) return;
    exactNodes.add(obj.name);
    const key = normalizeBoneKey(obj.name);
    if (key && !aliasToNode.has(key)) {
      aliasToNode.set(key, obj.name);
    }
  });

  const out: THREE.AnimationClip[] = [];
  for (const src of sourceClips) {
    const { clip } = stripHorizontalRootMotion(src);
    const keptTracks: THREE.KeyframeTrack[] = [];

    for (const track of clip.tracks) {
      const dotIdx = track.name.lastIndexOf('.');
      if (dotIdx <= 0) continue;
      const nodeName = track.name.slice(0, dotIdx);
      const prop = track.name.slice(dotIdx);

      if (exactNodes.has(nodeName)) {
        keptTracks.push(track);
        continue;
      }

      const norm = normalizeBoneKey(nodeName);
      const matched = aliasToNode.get(norm);
      if (matched) {
        const remapped = track.clone();
        remapped.name = `${matched}${prop}`;
        keptTracks.push(remapped);
      }
    }

    if (keptTracks.length > 0) {
      out.push(new THREE.AnimationClip(clip.name, clip.duration, keptTracks));
    }
  }

  return out;
}

interface HumanoidRigBones {
  hips?: THREE.Bone;
  spine?: THREE.Bone;
  chest?: THREE.Bone;
  head?: THREE.Bone;
  upperArmL?: THREE.Bone;
  upperArmR?: THREE.Bone;
  lowerArmL?: THREE.Bone;
  lowerArmR?: THREE.Bone;
  upperLegL?: THREE.Bone;
  upperLegR?: THREE.Bone;
  lowerLegL?: THREE.Bone;
  lowerLegR?: THREE.Bone;
}

function resolveRestQuat(bone: THREE.Bone): THREE.Quaternion {
  let rest = bone.userData.__fanyaRestQuat as THREE.Quaternion | undefined;
  if (!rest) {
    rest = bone.quaternion.clone();
    bone.userData.__fanyaRestQuat = rest;
  }
  return rest;
}

const _tmpEuler = new THREE.Euler();
const _tmpQuat = new THREE.Quaternion();

function applyBoneOffset(bone: THREE.Bone | undefined, rx: number, ry: number, rz: number): void {
  if (!bone) return;
  const rest = resolveRestQuat(bone);
  _tmpEuler.set(rx, ry, rz, 'XYZ');
  _tmpQuat.setFromEuler(_tmpEuler);
  bone.quaternion.copy(rest).multiply(_tmpQuat);
}

function collectHumanoidBones(root: THREE.Object3D): HumanoidRigBones {
  const rig: HumanoidRigBones = {};
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Bone)) return;
    const key = normalizeBoneKey(obj.name);
    if (!rig.hips && key === 'hips') rig.hips = obj;
    else if (!rig.spine && key === 'spine') rig.spine = obj;
    else if (!rig.chest && key === 'chest') rig.chest = obj;
    else if (!rig.head && key === 'head') rig.head = obj;
    else if (!rig.upperArmL && key === 'upperarm_l') rig.upperArmL = obj;
    else if (!rig.upperArmR && key === 'upperarm_r') rig.upperArmR = obj;
    else if (!rig.lowerArmL && key === 'lowerarm_l') rig.lowerArmL = obj;
    else if (!rig.lowerArmR && key === 'lowerarm_r') rig.lowerArmR = obj;
    else if (!rig.upperLegL && key === 'upperleg_l') rig.upperLegL = obj;
    else if (!rig.upperLegR && key === 'upperleg_r') rig.upperLegR = obj;
    else if (!rig.lowerLegL && key === 'lowerleg_l') rig.lowerLegL = obj;
    else if (!rig.lowerLegR && key === 'lowerleg_r') rig.lowerLegR = obj;
  });
  return rig;
}

/**
 * Procedural fallback for rigged/static GLBs with no animation clip mapped to the current state.
 * Breaks T-pose cleanly using cached rest quaternions (`bone.userData.__fanyaRestQuat`).
 */
export function driveProceduralBones(
  root: THREE.Object3D,
  state: AnimationState,
  timeSec: number,
  speedRatio: number,
): boolean {
  const rig = collectHumanoidBones(root);
  const foundCount = Object.values(rig).filter(Boolean).length;
  if (foundCount < 2) return false;

  // T-pose keeps pure un-offset rest quaternions
  if (state === 'tpose') {
    applyBoneOffset(rig.hips, 0, 0, 0);
    applyBoneOffset(rig.spine, 0, 0, 0);
    applyBoneOffset(rig.chest, 0, 0, 0);
    applyBoneOffset(rig.head, 0, 0, 0);
    applyBoneOffset(rig.upperArmL, 0, 0, 0);
    applyBoneOffset(rig.upperArmR, 0, 0, 0);
    applyBoneOffset(rig.lowerArmL, 0, 0, 0);
    applyBoneOffset(rig.lowerArmR, 0, 0, 0);
    applyBoneOffset(rig.upperLegL, 0, 0, 0);
    applyBoneOffset(rig.upperLegR, 0, 0, 0);
    applyBoneOffset(rig.lowerLegL, 0, 0, 0);
    applyBoneOffset(rig.lowerLegR, 0, 0, 0);
    return true;
  }

  const moveAmp = Math.max(0, Math.min(1, speedRatio));
  const breath = Math.sin(timeSec * 2.1) * 0.03;

  // Lower horizontal T-pose arms down toward torso sides (~1.15 rad)
  const armDrop = 1.15;

  if (state === 'mounted_ride' || state === 'vehicle_pilot') {
    const sway = Math.sin(timeSec * 3.0) * 0.04;
    applyBoneOffset(rig.hips, 0, 0, 0);
    applyBoneOffset(rig.spine, 0.05 + sway * 0.5, 0, 0);
    applyBoneOffset(rig.chest, 0.06, 0, 0);
    applyBoneOffset(rig.head, -0.06, 0, 0);
    applyBoneOffset(rig.upperArmL, -0.58, 0, armDrop * 0.72);
    applyBoneOffset(rig.upperArmR, -0.58, 0, -armDrop * 0.72);
    applyBoneOffset(rig.lowerArmL, -0.52, 0, 0);
    applyBoneOffset(rig.lowerArmR, -0.52, 0, 0);
    applyBoneOffset(rig.upperLegL, -1.25, 0, 0.14);
    applyBoneOffset(rig.upperLegR, -1.25, 0, -0.14);
    applyBoneOffset(rig.lowerLegL, 1.25, 0, 0);
    applyBoneOffset(rig.lowerLegR, 1.25, 0, 0);
    return true;
  }

  if (state === 'walk' || state === 'run' || state === 'dodge_dash') {
    const freq = state === 'run' ? 11.5 : state === 'dodge_dash' ? 14.0 : 7.5;
    const stride = (state === 'run' ? 0.65 : state === 'dodge_dash' ? 0.85 : 0.44) * Math.max(0.45, moveAmp);
    const phase = Math.sin(timeSec * freq);
    applyBoneOffset(rig.spine, state === 'run' ? 0.16 : 0.08, phase * 0.08, 0);
    applyBoneOffset(rig.chest, 0.05, -phase * 0.08, 0);
    applyBoneOffset(rig.head, -0.08, 0, 0);
    applyBoneOffset(rig.upperArmL, -phase * stride * 0.75, 0, armDrop);
    applyBoneOffset(rig.upperArmR, phase * stride * 0.75, 0, -armDrop);
    applyBoneOffset(rig.lowerArmL, -0.32, 0, 0);
    applyBoneOffset(rig.lowerArmR, -0.32, 0, 0);
    applyBoneOffset(rig.upperLegL, phase * stride, 0, 0);
    applyBoneOffset(rig.upperLegR, -phase * stride, 0, 0);
    applyBoneOffset(rig.lowerLegL, Math.max(0, -phase) * 0.6, 0, 0);
    applyBoneOffset(rig.lowerLegR, Math.max(0, phase) * 0.6, 0, 0);
    return true;
  }

  if (state === 'primary_attack' || state === 'heavy_attack') {
    const swing = Math.sin(timeSec * (state === 'heavy_attack' ? 7 : 10));
    applyBoneOffset(rig.spine, 0.12, swing * 0.35, 0);
    applyBoneOffset(rig.upperArmR, -1.2 + swing * 0.85, 0, -armDrop * 0.55);
    applyBoneOffset(rig.upperArmL, -0.25, 0, armDrop);
    applyBoneOffset(rig.lowerArmR, -0.45, 0, 0);
    applyBoneOffset(rig.upperLegL, -0.18, 0, 0);
    applyBoneOffset(rig.upperLegR, 0.18, 0, 0);
    return true;
  }

  if (state === 'ranged_shoot' || state === 'cast_spell') {
    applyBoneOffset(rig.spine, 0.04, 0.18, 0);
    applyBoneOffset(rig.upperArmL, -1.28, 0, armDrop * 0.3);
    applyBoneOffset(rig.upperArmR, state === 'cast_spell' ? -1.35 : -1.18, 0, -armDrop * 0.35);
    applyBoneOffset(rig.lowerArmR, -0.35, 0, 0);
    applyBoneOffset(rig.upperLegL, -0.1, 0, 0);
    applyBoneOffset(rig.upperLegR, 0.1, 0, 0);
    return true;
  }

  if (state === 'jump' || state === 'fly') {
    applyBoneOffset(rig.spine, 0.18, 0, 0);
    applyBoneOffset(rig.upperArmL, -0.35, 0, armDrop * 0.68);
    applyBoneOffset(rig.upperArmR, -0.35, 0, -armDrop * 0.68);
    applyBoneOffset(rig.upperLegL, -0.35, 0, 0);
    applyBoneOffset(rig.upperLegR, -0.62, 0, 0);
    applyBoneOffset(rig.lowerLegL, 0.45, 0, 0);
    applyBoneOffset(rig.lowerLegR, 0.72, 0, 0);
    return true;
  }

  if (state === 'hit_react') {
    applyBoneOffset(rig.spine, -0.22, 0, 0);
    applyBoneOffset(rig.head, -0.24, 0, 0);
    applyBoneOffset(rig.upperArmL, -0.2, 0, armDrop * 0.85);
    applyBoneOffset(rig.upperArmR, -0.2, 0, -armDrop * 0.85);
    return true;
  }

  if (state === 'death') {
    applyBoneOffset(rig.hips, -1.45, 0, 0);
    applyBoneOffset(rig.upperArmL, 0.2, 0, armDrop * 0.9);
    applyBoneOffset(rig.upperArmR, 0.2, 0, -armDrop * 0.9);
    return true;
  }

  // Idle: natural breathing pose, arms lowered out of T-pose
  applyBoneOffset(rig.hips, 0, 0, 0);
  applyBoneOffset(rig.spine, breath, 0, 0);
  applyBoneOffset(rig.chest, breath * 0.8, 0, 0);
  applyBoneOffset(rig.head, -breath * 0.5, Math.sin(timeSec * 0.9) * 0.05, 0);
  applyBoneOffset(rig.upperArmL, 0.06, 0, armDrop + breath * 0.4);
  applyBoneOffset(rig.upperArmR, 0.06, 0, -armDrop - breath * 0.4);
  applyBoneOffset(rig.lowerArmL, -0.18, 0, 0);
  applyBoneOffset(rig.lowerArmR, -0.18, 0, 0);
  applyBoneOffset(rig.upperLegL, 0, 0, 0.03);
  applyBoneOffset(rig.upperLegR, 0, 0, -0.03);
  applyBoneOffset(rig.lowerLegL, 0, 0, 0);
  applyBoneOffset(rig.lowerLegR, 0, 0, 0);
  return true;
}
