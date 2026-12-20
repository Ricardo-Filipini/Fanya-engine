import { z } from 'zod';
import type {
  BlueprintEnvelope,
  ItemBlueprint,
  PlayerBlueprint,
} from '../core/schemas';

export type ExternalCatalogLicense = 'CC0' | 'CC-BY-4.0' | 'QAL-1.0';
type ExternalVehicleClass = NonNullable<ItemBlueprint['vehicleClass']>;

export interface PackNormalizationProfile {
  packId: string;
  gridMeters?: number;
  forwardAxis?: '-Z' | '+Z';
  targetHeightMeters: number;
  rigId?: string;
  vehicleClass?: ExternalVehicleClass;
  ptBrVehicleNodes?: boolean;
  ptBrClips?: boolean;
  creatureLowercaseClips?: boolean;
  license?: ExternalCatalogLicense;
  attribution?: string;
  allowPublicRedistribution?: boolean;
}

export const PACK_NORMALIZATION_PROFILES: Record<string, PackNormalizationProfile> = {
  'kit-cidade-lowpoly': {
    packId: 'kit-cidade-lowpoly',
    gridMeters: 2,
    forwardAxis: '-Z',
    targetHeightMeters: 4.0,
    license: 'CC0',
    allowPublicRedistribution: true,
  },
  'atlas-09': {
    packId: 'atlas-09',
    targetHeightMeters: 4.2,
    vehicleClass: 'mech',
    license: 'CC0',
    allowPublicRedistribution: true,
  },
  'scitizia-frota-64': {
    packId: 'scitizia-frota-64',
    ptBrVehicleNodes: true,
    vehicleClass: 'car',
    targetHeightMeters: 2.1,
    license: 'CC0',
    allowPublicRedistribution: true,
  },
  kkyqr: {
    packId: 'kkyqr',
    ptBrClips: true,
    rigId: 'humanoid_kaykit',
    targetHeightMeters: 1.9,
    license: 'CC0',
    allowPublicRedistribution: true,
  },
  gobkit: {
    packId: 'gobkit',
    creatureLowercaseClips: true,
    targetHeightMeters: 1.9,
    license: 'CC0',
    allowPublicRedistribution: true,
  },
  'vinish-dev': {
    packId: 'vinish-dev',
    rigId: 'humanoid_kaykit',
    targetHeightMeters: 1.9,
    license: 'CC-BY-4.0',
    attribution: 'Vinish.Dev (CC-BY-4.0)',
    allowPublicRedistribution: true,
  },
  'quaternius-fantasy-races': {
    packId: 'quaternius-fantasy-races',
    rigId: 'humanoid_kaykit',
    targetHeightMeters: 1.9,
    license: 'QAL-1.0',
    attribution: 'Quaternius (QAL-1.0)',
    allowPublicRedistribution: false,
  },
};

const SAFE_GLB_URL_RE = /^(?:\/[a-zA-Z0-9._/%-]+|https:\/\/[^\s]+)$/;

export const ExternalCatalogEntrySchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(120),
  packId: z.string().min(1).max(80),
  category: z.enum(['character', 'mount', 'vehicle', 'mech', 'weapon', 'prop', 'environment']),
  glbUrl: z
    .string()
    .min(1)
    .max(500)
    .refine((v) => SAFE_GLB_URL_RE.test(v) && !v.split('/').includes('..'), {
      message: 'glbUrl deve ser caminho relativo seguro ou URL https:// sem ".."',
    }),
  rigId: z.string().max(80).optional(),
  license: z.enum(['CC0', 'CC-BY-4.0', 'QAL-1.0']).default('CC0'),
  attribution: z.string().max(240).optional(),
  tags: z.array(z.string().max(48)).max(24).default([]),
  scale: z.number().finite().min(0.05).max(10).optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  sourceRelativePath: z.string().max(500).optional(),
});

export type ExternalCatalogEntry = z.infer<typeof ExternalCatalogEntrySchema>;

export const ExternalCatalogManifestSchema = z.object({
  schemaVersion: z.string().default('2.0.0'),
  generatedAt: z.string().optional(),
  entries: z.array(ExternalCatalogEntrySchema).default([]),
});

export type ExternalCatalogManifest = z.infer<typeof ExternalCatalogManifestSchema>;

/** Resolves pack-level normalization profile by fuzzy match against packId or source path. */
export function resolvePackProfile(packIdOrPath: string): PackNormalizationProfile | undefined {
  const lower = packIdOrPath.toLowerCase();
  for (const [key, profile] of Object.entries(PACK_NORMALIZATION_PROFILES)) {
    if (lower.includes(key)) return profile;
  }
  return undefined;
}

/**
 * Governance check: QAL-1.0 allows commercial use inside games, but forbids
 * public redistribution of raw asset files as a standalone pack.
 */
export function isEntryRedistributable(
  entry: Pick<ExternalCatalogEntry, 'license' | 'packId' | 'sourceRelativePath'>,
): boolean {
  if (entry.license === 'QAL-1.0') return false;
  const profile = resolvePackProfile(entry.packId) ?? resolvePackProfile(entry.sourceRelativePath ?? '');
  if (profile && (profile.license === 'QAL-1.0' || profile.allowPublicRedistribution === false)) return false;
  return true;
}

function buildBaseMaterial() {
  return {
    albedo: '#cbd5e1',
    secondaryColor: '#334155',
    accentColor: '#38bdf8',
    metalness: 0.35,
    roughness: 0.48,
    clearcoat: 0.12,
    emissive: '#000000',
    emissiveIntensity: 0,
    fresnelRim: 0.25,
    wearEdge: 0.1,
    texturePreset: 'none' as const,
    materialGraph: [],
  };
}

function mapLicenseForBlueprint(license: ExternalCatalogLicense): 'CC0' | 'CC-BY' | 'PROPRIETARY' {
  if (license === 'CC-BY-4.0') return 'CC-BY';
  if (license === 'QAL-1.0') return 'PROPRIETARY';
  return 'CC0';
}

/**
 * Converts a validated external catalog manifest into engine BlueprintEnvelopes
 * with pack normalization (scale, rigId, vehicleClass) and license governance.
 */
export function convertExternalManifestToBlueprints(
  manifest: ExternalCatalogManifest,
  opts?: { includeNonRedistributable?: boolean },
): BlueprintEnvelope[] {
  const includeRestricted = opts?.includeNonRedistributable ?? false;
  const now = manifest.generatedAt ?? new Date().toISOString();
  const out: BlueprintEnvelope[] = [];

  for (const entry of manifest.entries) {
    const profile = resolvePackProfile(entry.packId) ?? resolvePackProfile(entry.sourceRelativePath ?? '');
    // Sticky restriction: never let a looser pack profile downgrade QAL-1.0 or CC-BY-4.0
    const effectiveLicense: ExternalCatalogLicense =
      entry.license === 'QAL-1.0' || profile?.license === 'QAL-1.0' || profile?.allowPublicRedistribution === false
        ? 'QAL-1.0'
        : entry.license === 'CC-BY-4.0' || profile?.license === 'CC-BY-4.0'
          ? 'CC-BY-4.0'
          : 'CC0';

    if (
      !includeRestricted &&
      !isEntryRedistributable({
        license: effectiveLicense,
        packId: entry.packId,
        sourceRelativePath: entry.sourceRelativePath,
      })
    ) {
      continue;
    }

    const attribution = entry.attribution ?? profile?.attribution;
    const baseDesc =
      effectiveLicense === 'CC-BY-4.0' && attribution
        ? `Asset externo (${entry.packId}) • Atribuição: ${attribution}.`
        : effectiveLicense === 'QAL-1.0'
          ? `Asset local (${entry.packId}) • Licença QAL-1.0 (uso em jogo, sem redistribuição bruta).`
          : `Asset externo (${entry.packId}) • Licença ${effectiveLicense}.`;

    const tags = Array.from(new Set([...entry.tags, entry.packId.toLowerCase(), 'assets-catalog', effectiveLicense.toLowerCase()]));
    const rigId = entry.rigId ?? profile?.rigId;
    const scale = entry.scale ?? 1.0;

    if (entry.category === 'character' || entry.category === 'mount') {
      const isMount = entry.category === 'mount';
      const payload: PlayerBlueprint = {
        id: entry.id,
        name: entry.name,
        archetype: isMount ? 'horse' : 'custom',
        faction: isMount ? 'neutral' : 'allies',
        rigPreset: isMount ? 'quadruped_v1' : 'humanoid_v1',
        rigId: rigId ?? (isMount ? 'quadruped_v1' : 'humanoid_kaykit'),
        glbUrl: entry.glbUrl,
        scale,
        mountable: isMount,
        canFly: false,
        material: buildBaseMaterial(),
        extraParts: [],
        stats: {
          maxHp: isMount ? 260 : 210,
          maxEnergy: 100,
          attack: isMount ? 18 : 24,
          defense: isMount ? 10 : 8,
          speed: isMount ? 14 : 9.5,
        },
        equippedItemIds: [],
        abilityIds: isMount ? ['ab_hero_dash'] : ['ab_solar_slash', 'ab_hero_dash'],
        dropItemIds: [],
        decisionModel: {
          archetype: isMount ? 'mount_companion' : 'guardian_ally',
          aggression: isMount ? 0.2 : 0.6,
          caution: 0.4,
          loyalty: isMount ? 0.5 : 0.85,
          curiosity: 0.5,
          preferredRange: 3.5,
          elementalFocus: 'physical',
          retreatHpRatio: 0.25,
        },
      };

      out.push({
        id: entry.id,
        kind: 'player',
        name: entry.name,
        description: baseDesc,
        tags,
        parentId: null,
        ownerId: 'assets-catalog',
        visibility: effectiveLicense === 'QAL-1.0' ? 'private' : 'public',
        license: mapLicenseForBlueprint(effectiveLicense),
        ...(attribution ? { attribution } : {}),
        createdAt: now,
        updatedAt: now,
        payload: payload as unknown as Record<string, unknown>,
      });
      continue;
    }

    const isVehicle = entry.category === 'vehicle' || entry.category === 'mech';
    const isWeapon = entry.category === 'weapon';
    const vehicleClass: ExternalVehicleClass | undefined = isVehicle
      ? entry.category === 'mech'
        ? 'mech'
        : profile?.vehicleClass ?? 'car'
      : undefined;

    const payload: ItemBlueprint = {
      id: entry.id,
      name: entry.name,
      itemType: isVehicle ? 'vehicle' : isWeapon ? 'weapon' : 'prop',
      vehicleClass,
      rigPreset: isVehicle ? 'vehicle_wheel_v1' : 'prop_static',
      socket: isVehicle ? 'pilot_socket' : isWeapon ? 'hand_right_socket' : undefined,
      element: 'physical',
      scale,
      glbUrl: entry.glbUrl,
      material: buildBaseMaterial(),
      parts: [],
      modifiers: {
        attackBonus: isWeapon ? 18 : 0,
        defenseBonus: vehicleClass === 'mech' ? 18 : isVehicle ? 8 : 0,
        speedBonus: isVehicle ? (vehicleClass === 'mech' ? 6 : 14) : 0,
        maxHpBonus: vehicleClass === 'mech' ? 120 : 0,
        isHeavyImpact: isVehicle,
      },
      grantedAbilityIds: isVehicle ? ['ab_hero_dash'] : [],
      stackable: false,
      healAmount: 0,
      maxSpeed: isVehicle ? (vehicleClass === 'mech' ? 18 : 34) : 10,
    };

    out.push({
      id: entry.id,
      kind: 'item',
      name: entry.name,
      description: baseDesc,
      tags,
      parentId: null,
      ownerId: 'assets-catalog',
      visibility: effectiveLicense === 'QAL-1.0' ? 'private' : 'public',
      license: mapLicenseForBlueprint(effectiveLicense),
      ...(attribution ? { attribution } : {}),
      createdAt: now,
      updatedAt: now,
      payload: payload as unknown as Record<string, unknown>,
    });
  }

  return out;
}

/**
 * Silently fetches and parses `/assets/catalog-manifest.json` generated by `pnpm sync:catalog`.
 * Returns `[]` on 404, non-JSON, invalid schema, or offline mode without polluting console errors.
 */
export async function loadExternalCatalogManifest(
  url = '/assets/catalog-manifest.json',
  opts?: { includeNonRedistributable?: boolean },
): Promise<BlueprintEnvelope[]> {
  if (typeof fetch !== 'function') return [];
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return [];
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType && !contentType.includes('json') && !contentType.includes('text/plain')) {
      return [];
    }
    const raw: unknown = await res.json();
    const parsed = ExternalCatalogManifestSchema.safeParse(raw);
    if (!parsed.success) return [];
    return convertExternalManifestToBlueprints(parsed.data, opts);
  } catch {
    return [];
  }
}
