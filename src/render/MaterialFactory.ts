import * as THREE from 'three';
import type { PbrMaterialSpec } from '../core/schemas';
import { getProceduralTextureSet } from './ProceduralTextures';

const MAX_EMISSIVE_INTENSITY = 4.0;

interface PulseMetadata {
  speed: number;
  amplitude: number;
  baseIntensity: number;
}

interface MaterialMeta {
  baseColorHex: string;
  baseEmissiveHex: string;
  baseEmissiveIntensity: number;
  pulse?: PulseMetadata;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
}

function extractPulseFromGraph(spec: PbrMaterialSpec): PulseMetadata | undefined {
  const pulseNode = spec.materialGraph?.find((n) => n.type === 'pulse' || n.type === 'rim_glow');
  if (!pulseNode) return undefined;
  const rawSpeed = Number(pulseNode.params.speed ?? pulseNode.params.frequency ?? 2.6);
  const rawAmp = Number(pulseNode.params.amplitude ?? pulseNode.params.strength ?? 0.35);
  return {
    speed: clamp(rawSpeed, 0.2, 12),
    amplitude: clamp(rawAmp, 0.05, 1.5),
    baseIntensity: clamp(spec.emissiveIntensity, 0, MAX_EMISSIVE_INTENSITY),
  };
}

function computeBumpScale(preset: string, wearEdge: number): number {
  const base =
    preset === 'stone' || preset === 'scales'
      ? 0.065
      : preset === 'wood' || preset === 'runes'
        ? 0.05
        : preset === 'carbon' || preset === 'brushed_metal'
          ? 0.025
          : preset === 'cloth'
            ? 0.032
            : 0.012;
  return base * (0.8 + clamp(wearEdge, 0, 1) * 0.65);
}

/**
 * Pure declarative PBR material builder (zero raw LLM GLSL/WGSL).
 * Enforces engine invariants: emissiveIntensity clamped to [0, 4.0],
 * procedural canvas Albedo/Bump/Roughness maps, physical clearcoat & sheen rim accents.
 */
export function createPbrMaterial(
  spec: PbrMaterialSpec,
  overrides?: { color?: string; emissiveIntensity?: number },
): THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial {
  const texSet = getProceduralTextureSet(spec.texturePreset ?? 'none');
  const colorHex = overrides?.color ?? spec.albedo;
  const emissiveIntensity = clamp(
    overrides?.emissiveIntensity ?? spec.emissiveIntensity,
    0,
    MAX_EMISSIVE_INTENSITY,
  );
  const metalness = clamp(spec.metalness, 0, 1);
  const roughness = clamp(spec.roughness, 0.04, 1);
  const clearcoat = clamp(spec.clearcoat, 0, 1);
  const fresnelRim = clamp(spec.fresnelRim, 0, 2.0);
  const wearEdge = clamp(spec.wearEdge, 0, 1);

  const hasRimNode = spec.materialGraph?.some((n) => n.type === 'fresnel' || n.type === 'rim_glow') ?? false;
  const usePhysical = clearcoat > 0.04 || fresnelRim > 0.35 || hasRimNode;

  const baseParams: THREE.MeshStandardMaterialParameters = {
    color: new THREE.Color(colorHex),
    metalness,
    roughness,
    map: texSet.map,
    bumpMap: texSet.bumpMap,
    bumpScale: computeBumpScale(spec.texturePreset, wearEdge),
    roughnessMap: texSet.roughnessMap,
    emissive: new THREE.Color(spec.emissive),
    emissiveIntensity,
  };

  let mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
  if (usePhysical) {
    const sheenAmt = clamp((fresnelRim - 0.15) * 0.45 + (hasRimNode ? 0.25 : 0), 0, 0.9);
    const physical = new THREE.MeshPhysicalMaterial({
      ...baseParams,
      clearcoat,
      clearcoatRoughness: clamp(0.08 + roughness * 0.32, 0.05, 0.6),
      sheen: sheenAmt,
      sheenColor: new THREE.Color(spec.accentColor),
      sheenRoughness: clamp(0.35 + roughness * 0.3, 0.2, 0.85),
      iridescence: fresnelRim > 1.15 ? 0.22 : 0,
      iridescenceIOR: 1.35,
    });
    mat = physical;
  } else {
    mat = new THREE.MeshStandardMaterial(baseParams);
  }

  const pulse = extractPulseFromGraph(spec);
  const meta: MaterialMeta = {
    baseColorHex: colorHex,
    baseEmissiveHex: spec.emissive,
    baseEmissiveIntensity: emissiveIntensity,
    pulse,
  };
  mat.userData.fanyaMeta = meta;
  return mat;
}

/**
 * Runtime uniform/property-only update.
 * NEVER triggers shader recompilation (`needsUpdate` is never touched here).
 */
export function updateMaterialUniforms(
  mat: THREE.Material,
  spec: Partial<PbrMaterialSpec>,
  pulseTime?: number,
): void {
  if (!(mat instanceof THREE.MeshStandardMaterial)) return;
  const meta = (mat.userData.fanyaMeta as MaterialMeta | undefined) ?? {
    baseColorHex: `#${mat.color.getHexString()}`,
    baseEmissiveHex: `#${mat.emissive.getHexString()}`,
    baseEmissiveIntensity: mat.emissiveIntensity,
  };

  if (spec.albedo !== undefined) {
    mat.color.set(spec.albedo);
    meta.baseColorHex = spec.albedo;
  }
  if (spec.metalness !== undefined) {
    mat.metalness = clamp(spec.metalness, 0, 1);
  }
  if (spec.roughness !== undefined) {
    mat.roughness = clamp(spec.roughness, 0.04, 1);
  }
  if (spec.emissive !== undefined) {
    mat.emissive.set(spec.emissive);
    meta.baseEmissiveHex = spec.emissive;
  }
  if (spec.emissiveIntensity !== undefined) {
    const clamped = clamp(spec.emissiveIntensity, 0, MAX_EMISSIVE_INTENSITY);
    mat.emissiveIntensity = clamped;
    meta.baseEmissiveIntensity = clamped;
    if (meta.pulse) {
      meta.pulse.baseIntensity = clamped;
    }
  }
  if (mat instanceof THREE.MeshPhysicalMaterial) {
    if (spec.clearcoat !== undefined) {
      mat.clearcoat = clamp(spec.clearcoat, 0, 1);
    }
    if (spec.accentColor !== undefined) {
      mat.sheenColor.set(spec.accentColor);
    }
    if (spec.fresnelRim !== undefined) {
      mat.sheen = clamp((spec.fresnelRim - 0.15) * 0.45, 0, 0.9);
      mat.iridescence = spec.fresnelRim > 1.15 ? 0.22 : 0;
    }
  }
  if (spec.materialGraph !== undefined) {
    const node = spec.materialGraph.find((n) => n.type === 'pulse' || n.type === 'rim_glow');
    if (node) {
      meta.pulse = {
        speed: clamp(Number(node.params.speed ?? 2.6), 0.2, 12),
        amplitude: clamp(Number(node.params.amplitude ?? 0.35), 0.05, 1.5),
        baseIntensity: meta.baseEmissiveIntensity,
      };
    } else {
      meta.pulse = undefined;
    }
  }

  if (pulseTime !== undefined && meta.pulse) {
    const wave = Math.sin(pulseTime * meta.pulse.speed) * 0.5 + 0.5;
    mat.emissiveIntensity = clamp(
      meta.pulse.baseIntensity * (1 - meta.pulse.amplitude * 0.35 + wave * meta.pulse.amplitude),
      0,
      MAX_EMISSIVE_INTENSITY,
    );
  }

  mat.userData.fanyaMeta = meta;
}
