#!/usr/bin/env node
/**
 * Fanya Engine 3D — CC0 Asset Ingestion & Animation Deduplication Pipeline
 * Downloads verified CC0 assets from KayKit-Game-Assets on GitHub into /tmp/cc0-src,
 * strips duplicate animations from characters into a single shared rig animation library
 * (removing horizontal XZ root-motion from Hips/Root/Pelvis), packs GLTF props/weapons/vehicles
 * into self-contained .glb files, verifies magic headers & total budget (<18 MB),
 * and emits src/assets/curatedCatalog.ts.
 */
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { dedup, prune } from '@gltf-transform/functions';

const ROOT = process.cwd();
const TMP_SRC = '/tmp/cc0-src';
const OUT_BASE = path.join(ROOT, 'public/assets/models');
const OUT_CATALOG_TS = path.join(ROOT, 'src/assets/curatedCatalog.ts');

const BASE_RAW = 'https://raw.githubusercontent.com/KayKit-Game-Assets';

const HORIZONTAL_ROOT_RE = /(root|hips|pelvis|mixamorig:?hips)/i;
const CROUCH_RE = /(crouch|sneak|sit|prone|crawl|lie)/i;
const SHARED_ANIM_KEEP_RE = /(idle|walk|run|jump|attack|slice|chop|stab|shoot|spell|cast|dodge|dash|hit|death|die|cheer|wave|sit|block)/i;

const CHARACTER_SPECS = [
  { id: 'cc0_knight', name: 'Cavaleiro CC0', repo: 'KayKit-Character-Pack-Adventures-1.0/main/addons/kaykit_character_pack_adventures/Characters/gltf/Knight.glb', file: 'knight.glb', archetype: 'knight', tags: ['medieval', 'cavaleiro', 'armadura', 'kaykit', 'cc0'] },
  { id: 'cc0_barbarian', name: 'Bárbaro / Orc CC0', repo: 'KayKit-Character-Pack-Adventures-1.0/main/addons/kaykit_character_pack_adventures/Characters/gltf/Barbarian.glb', file: 'barbarian.glb', archetype: 'orc', tags: ['medieval', 'barbaro', 'orc', 'guerreiro', 'kaykit', 'cc0'] },
  { id: 'cc0_mage', name: 'Mago Arcano CC0', repo: 'KayKit-Character-Pack-Adventures-1.0/main/addons/kaykit_character_pack_adventures/Characters/gltf/Mage.glb', file: 'mage.glb', archetype: 'mage', tags: ['medieval', 'mago', 'arcano', 'feiticeiro', 'kaykit', 'cc0'] },
  { id: 'cc0_rogue', name: 'Ladino / Ninja CC0', repo: 'KayKit-Character-Pack-Adventures-1.0/main/addons/kaykit_character_pack_adventures/Characters/gltf/Rogue.glb', file: 'rogue.glb', archetype: 'ninja', tags: ['medieval', 'ninja', 'ladino', 'arqueiro', 'kaykit', 'cc0'] },
  { id: 'cc0_rogue_hooded', name: 'Arqueiro / Elfo Encapuzado CC0', repo: 'KayKit-Character-Pack-Adventures-1.0/main/addons/kaykit_character_pack_adventures/Characters/gltf/Rogue_Hooded.glb', file: 'rogue_hooded.glb', archetype: 'elf', tags: ['medieval', 'elfo', 'arqueiro', 'patrulheiro', 'kaykit', 'cc0'] },
  { id: 'cc0_skeleton_warrior', name: 'Guerreiro Esqueleto CC0', repo: 'KayKit-Character-Pack-Skeletons-1.0/main/addons/kaykit_character_pack_skeletons/Characters/gltf/Skeleton_Warrior.glb', file: 'skeleton_warrior.glb', archetype: 'skeleton', tags: ['fantasia', 'esqueleto', 'guerreiro', 'inimigo', 'kaykit', 'cc0'] },
  { id: 'cc0_skeleton_mage', name: 'Mago Esqueleto CC0', repo: 'KayKit-Character-Pack-Skeletons-1.0/main/addons/kaykit_character_pack_skeletons/Characters/gltf/Skeleton_Mage.glb', file: 'skeleton_mage.glb', archetype: 'skeleton', tags: ['fantasia', 'esqueleto', 'mago', 'demonio', 'kaykit', 'cc0'] },
  { id: 'cc0_skeleton_rogue', name: 'Assassino Esqueleto CC0', repo: 'KayKit-Character-Pack-Skeletons-1.0/main/addons/kaykit_character_pack_skeletons/Characters/gltf/Skeleton_Rogue.glb', file: 'skeleton_rogue.glb', archetype: 'skeleton', tags: ['fantasia', 'esqueleto', 'ladino', 'inimigo', 'kaykit', 'cc0'] },
  { id: 'cc0_skeleton_minion', name: 'Lacaio Esqueleto CC0', repo: 'KayKit-Character-Pack-Skeletons-1.0/main/addons/kaykit_character_pack_skeletons/Characters/gltf/Skeleton_Minion.glb', file: 'skeleton_minion.glb', archetype: 'skeleton', tags: ['fantasia', 'esqueleto', 'minion', 'mob', 'kaykit', 'cc0'] },
];

const ITEM_SPECS = [
  { id: 'cc0_sword_1h', name: 'Espada 1H CC0', pack: 'adventures_items', gltf: 'sword_1handed.gltf', out: 'sword_1handed.glb', category: 'weapon', tags: ['espada', 'medieval', 'arma'] },
  { id: 'cc0_sword_2h', name: 'Montante 2H CC0', pack: 'adventures_items', gltf: 'sword_2handed.gltf', out: 'sword_2handed.glb', category: 'weapon', tags: ['espada', 'pesada', 'arma'] },
  { id: 'cc0_axe_1h', name: 'Machado 1H CC0', pack: 'adventures_items', gltf: 'axe_1handed.gltf', out: 'axe_1handed.glb', category: 'weapon', tags: ['machado', 'orc', 'arma'] },
  { id: 'cc0_axe_2h', name: 'Machado de Guerra 2H CC0', pack: 'adventures_items', gltf: 'axe_2handed.gltf', out: 'axe_2handed.glb', category: 'weapon', tags: ['machado', 'pesado', 'arma'] },
  { id: 'cc0_staff', name: 'Cajado Arcano CC0', pack: 'adventures_items', gltf: 'staff.gltf', out: 'staff.glb', category: 'weapon', tags: ['cajado', 'mago', 'arma'] },
  { id: 'cc0_crossbow', name: 'Besta Pesada CC0', pack: 'adventures_items', gltf: 'crossbow_2handed.gltf', out: 'crossbow_2handed.glb', category: 'weapon', tags: ['besta', 'arco', 'arqueiro', 'arma'] },
  { id: 'cc0_dagger', name: 'Adaga Sombria CC0', pack: 'adventures_items', gltf: 'dagger.gltf', out: 'dagger.glb', category: 'weapon', tags: ['adaga', 'ninja', 'arma'] },
  { id: 'cc0_shield_round', name: 'Escudo Redondo CC0', pack: 'adventures_items', gltf: 'shield_round_color.gltf', out: 'shield_round.glb', category: 'armor', tags: ['escudo', 'defesa', 'cavaleiro'] },
  { id: 'cc0_shield_square', name: 'Escudo Real CC0', pack: 'adventures_items', gltf: 'shield_square_color.gltf', out: 'shield_square.glb', category: 'armor', tags: ['escudo', 'defesa', 'cavaleiro'] },
  { id: 'cc0_spellbook', name: 'Grimório Aberto CC0', pack: 'adventures_items', gltf: 'spellbook_open.gltf', out: 'spellbook_open.glb', category: 'weapon', tags: ['livro', 'mago', 'magia'] },
];

const VEHICLE_SPECS = [
  { id: 'cc0_car_sedan', name: 'Sedan Urbano CC0', pack: 'city_bits', gltf: 'car_sedan.gltf', out: 'car_sedan.glb', category: 'vehicle', tags: ['carro', 'urbano', 'veiculo'] },
  { id: 'cc0_car_police', name: 'Viatura Policial CC0', pack: 'city_bits', gltf: 'car_police.gltf', out: 'car_police.glb', category: 'vehicle', tags: ['carro', 'policia', 'veiculo'] },
  { id: 'cc0_car_hatchback', name: 'Hatchback Ágil CC0', pack: 'city_bits', gltf: 'car_hatchback.gltf', out: 'car_hatchback.glb', category: 'vehicle', tags: ['carro', 'corrida', 'veiculo'] },
  { id: 'cc0_car_taxi', name: 'Táxi Metropolitano CC0', pack: 'city_bits', gltf: 'car_taxi.gltf', out: 'car_taxi.glb', category: 'vehicle', tags: ['carro', 'taxi', 'veiculo'] },
  { id: 'cc0_space_lander', name: 'Módulo de Pouso CC0', pack: 'space_bits', gltf: 'lander_A.gltf', out: 'space_lander.glb', category: 'vehicle', tags: ['nave', 'espaco', 'sci-fi', 'veiculo'] },
  { id: 'cc0_space_truck', name: 'Caminhão Espacial CC0', pack: 'space_bits', gltf: 'spacetruck.gltf', out: 'space_truck.glb', category: 'vehicle', tags: ['caminhao', 'espaco', 'sci-fi', 'veiculo'] },
];

const PROP_SPECS = [
  { id: 'cc0_castle', name: 'Castelo Real CC0', pack: 'medieval_blue', gltf: 'building_castle_blue.gltf', out: 'castle.glb', category: 'prop', tags: ['castelo', 'medieval', 'cenario'] },
  { id: 'cc0_medieval_house', name: 'Casa Medieval CC0', pack: 'medieval_blue', gltf: 'building_home_A_blue.gltf', out: 'medieval_house.glb', category: 'prop', tags: ['casa', 'vila', 'medieval'] },
  { id: 'cc0_tavern', name: 'Taverna Medieval CC0', pack: 'medieval_blue', gltf: 'building_tavern_blue.gltf', out: 'tavern.glb', category: 'prop', tags: ['taverna', 'vila', 'medieval'] },
  { id: 'cc0_windmill', name: 'Moinho de Vento CC0', pack: 'medieval_blue', gltf: 'building_windmill_blue.gltf', out: 'windmill.glb', category: 'prop', tags: ['moinho', 'medieval', 'cenario'] },
  { id: 'cc0_tower', name: 'Torre de Vigia CC0', pack: 'medieval_blue', gltf: 'building_tower_A_blue.gltf', out: 'tower.glb', category: 'prop', tags: ['torre', 'medieval', 'cenario'] },
  { id: 'cc0_city_building_a', name: 'Prédio Urbano A CC0', pack: 'city_bits', gltf: 'building_A.gltf', out: 'city_building_a.glb', category: 'prop', tags: ['predio', 'cidade', 'urbano'] },
  { id: 'cc0_city_building_b', name: 'Prédio Urbano B CC0', pack: 'city_bits', gltf: 'building_C.gltf', out: 'city_building_b.glb', category: 'prop', tags: ['predio', 'cidade', 'urbano'] },
  { id: 'cc0_bush', name: 'Arbusto Urbano CC0', pack: 'city_bits', gltf: 'bush.gltf', out: 'bush.glb', category: 'prop', tags: ['arbusto', 'natureza', 'cenario'] },
  { id: 'cc0_space_base', name: 'Base Espacial CC0', pack: 'space_bits', gltf: 'basemodule_A.gltf', out: 'space_base.glb', category: 'prop', tags: ['base', 'espaco', 'sci-fi'] },
  { id: 'cc0_landing_pad', name: 'Plataforma de Pouso CC0', pack: 'space_bits', gltf: 'landingpad_large.gltf', out: 'landing_pad.glb', category: 'prop', tags: ['plataforma', 'espaco', 'sci-fi'] },
  { id: 'cc0_pine_orange', name: 'Pinheiro Outono CC0', pack: 'halloween_bits', gltf: 'tree_pine_orange_large.gltf', out: 'tree_pine.glb', category: 'prop', tags: ['arvore', 'pinheiro', 'natureza'] },
  { id: 'cc0_lantern', name: 'Poste Lanterna CC0', pack: 'halloween_bits', gltf: 'post_lantern.gltf', out: 'post_lantern.glb', category: 'prop', tags: ['lanterna', 'luz', 'cenario'] },
  { id: 'cc0_dungeon_chest', name: 'Baú Dourado CC0', directGlb: 'KayKit-Dungeon-Remastered-1.0/main/addons/kaykit_dungeon_remastered/Assets/gltf/chest_gold.glb', out: 'dungeon_chest.glb', category: 'prop', tags: ['bau', 'tesouro', 'masmorra'] },
  { id: 'cc0_dungeon_pillar', name: 'Pilar Antigo CC0', directGlb: 'KayKit-Dungeon-Remastered-1.0/main/addons/kaykit_dungeon_remastered/Assets/gltf/pillar_decorated.gltf.glb', out: 'dungeon_pillar.glb', category: 'prop', tags: ['pilar', 'masmorra', 'ruinas'] },
];

const PACK_INFO = {
  adventures_items: {
    baseUrl: `${BASE_RAW}/KayKit-Character-Pack-Adventures-1.0/main/addons/kaykit_character_pack_adventures/Assets/gltf`,
    textures: ['knight_texture.png', 'barbarian_texture.png', 'mage_texture.png', 'rogue_texture.png'],
  },
  city_bits: {
    baseUrl: `${BASE_RAW}/KayKit-City-Builder-Bits-1.0/main/addons/kaykit_city_builder_bits/Assets/gltf`,
    textures: ['citybits_texture.png'],
  },
  space_bits: {
    baseUrl: `${BASE_RAW}/KayKit-Space-Base-Bits-1.0/main/addons/kaykit_space_base_bits/Assets/gltf`,
    textures: ['spacebits_texture.png'],
  },
  medieval_blue: {
    baseUrl: `${BASE_RAW}/KayKit-Medieval-Hexagon-Pack-1.0/main/addons/kaykit_medieval_hexagon_pack/Assets/gltf/buildings/blue`,
    textures: ['hexagons_medieval.png'],
  },
  halloween_bits: {
    baseUrl: `${BASE_RAW}/KayKit-Halloween-Bits-1.0/main/addons/kaykit_halloween_bits/Assets/gltf`,
    textures: ['halloweenbits_texture.png'],
  },
};

async function fetchToFile(url, destPath) {
  await mkdir(path.dirname(destPath), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(destPath, buf);
  return buf.byteLength;
}

async function downloadGltfBundle(packKey, gltfFile) {
  const pack = PACK_INFO[packKey];
  const dir = path.join(TMP_SRC, packKey);
  await mkdir(dir, { recursive: true });
  // Ensure pack texture atlases exist locally
  for (const tex of pack.textures) {
    const texDest = path.join(dir, tex);
    if (!existsSync(texDest)) {
      try {
        await fetchToFile(`${pack.baseUrl}/${tex}`, texDest);
      } catch {
        // Ignore if a specific texture isn't referenced by this gltf
      }
    }
  }
  const gltfPath = path.join(dir, gltfFile);
  if (!existsSync(gltfPath)) {
    await fetchToFile(`${pack.baseUrl}/${gltfFile}`, gltfPath);
  }
  const json = JSON.parse(await readFile(gltfPath, 'utf8'));
  for (const bufDef of json.buffers ?? []) {
    if (bufDef.uri && !bufDef.uri.startsWith('data:')) {
      const binDest = path.join(dir, bufDef.uri);
      if (!existsSync(binDest)) {
        await fetchToFile(`${pack.baseUrl}/${bufDef.uri}`, binDest);
      }
    }
  }
  for (const imgDef of json.images ?? []) {
    if (imgDef.uri && !imgDef.uri.startsWith('data:')) {
      const imgDest = path.join(dir, imgDef.uri);
      if (!existsSync(imgDest)) {
        await fetchToFile(`${pack.baseUrl}/${imgDef.uri}`, imgDest);
      }
    }
  }
  return gltfPath;
}

function stripHorizontalRootMotion(doc) {
  let strippedTracks = 0;
  for (const anim of doc.getRoot().listAnimations()) {
    for (const channel of anim.listChannels()) {
      const targetNode = channel.getTargetNode();
      const targetPath = channel.getTargetPath();
      if (!targetNode || targetPath !== 'translation') continue;
      if (!HORIZONTAL_ROOT_RE.test(targetNode.getName())) continue;
      const sampler = channel.getSampler();
      const output = sampler?.getOutput();
      if (!output) continue;
      const arr = output.getArray();
      if (!arr || arr.length < 3) continue;
      const baseX = arr[0];
      const baseZ = arr[2];
      let modified = false;
      for (let i = 0; i < arr.length; i += 3) {
        if (Math.abs(arr[i] - baseX) > 1e-4 || Math.abs(arr[i + 2] - baseZ) > 1e-4) {
          arr[i] = baseX;
          arr[i + 2] = baseZ;
          modified = true;
        }
      }
      if (modified) {
        output.setArray(arr);
        strippedTracks++;
      }
    }
  }
  return strippedTracks;
}

async function assertGlbMagic(filePath) {
  const buf = await readFile(filePath);
  const magic = buf.subarray(0, 4).toString('ascii');
  if (magic !== 'glTF') {
    throw new Error(`Invalid GLB magic header in ${filePath}: ${magic}`);
  }
  return buf.byteLength;
}

async function main() {
  await mkdir(TMP_SRC, { recursive: true });
  await mkdir(path.join(OUT_BASE, 'animations'), { recursive: true });
  await mkdir(path.join(OUT_BASE, 'characters'), { recursive: true });
  await mkdir(path.join(OUT_BASE, 'items'), { recursive: true });
  await mkdir(path.join(OUT_BASE, 'vehicles'), { recursive: true });
  await mkdir(path.join(OUT_BASE, 'props'), { recursive: true });

  const io = new NodeIO();
  const catalogEntries = [];
  let sharedAnimList = [];

  // 1. Download Knight.glb first and extract deduplicated shared humanoid animation library
  console.log('Extracting shared humanoid animation library from KayKit Knight.glb...');
  const knightSrc = path.join(TMP_SRC, 'knight.glb');
  await fetchToFile(`${BASE_RAW}/${CHARACTER_SPECS[0].repo}`, knightSrc);

  const animDoc = await io.read(knightSrc);
  // Strip meshes/materials/textures from animation-only GLB while preserving full skeleton hierarchy!
  for (const node of animDoc.getRoot().listNodes()) {
    if (node.getMesh()) {
      node.setMesh(null);
    }
  }
  // Keep core gameplay animation clips (excluding crouch/sneak variants)
  const anims = animDoc.getRoot().listAnimations();
  for (const anim of anims) {
    const name = anim.getName();
    if (!SHARED_ANIM_KEEP_RE.test(name) || CROUCH_RE.test(name)) {
      for (const ch of anim.listChannels()) ch.dispose();
      for (const s of anim.listSamplers()) s.dispose();
      anim.dispose();
    }
  }
  const strippedCount = stripHorizontalRootMotion(animDoc);
  await animDoc.transform(dedup(), prune({ keepLeaves: true }));
  sharedAnimList = animDoc.getRoot().listAnimations().map((a) => a.getName());
  const animOutPath = path.join(OUT_BASE, 'animations/rig_humanoid_kaykit_anims.glb');
  await io.write(animOutPath, animDoc);
  const animBytes = await assertGlbMagic(animOutPath);
  console.log(`Shared anim lib written: ${sharedAnimList.length} clips, ${strippedCount} root-motion tracks stripped, ${(animBytes / 1024).toFixed(1)} KB`);

  // 2. Download & strip animations from each KayKit CC0 character
  for (const spec of CHARACTER_SPECS) {
    const srcPath = path.join(TMP_SRC, spec.file);
    if (!existsSync(srcPath)) {
      await fetchToFile(`${BASE_RAW}/${spec.repo}`, srcPath);
    }
    const doc = await io.read(srcPath);
    for (const anim of doc.getRoot().listAnimations()) {
      for (const ch of anim.listChannels()) ch.dispose();
      for (const s of anim.listSamplers()) s.dispose();
      anim.dispose();
    }
    await doc.transform(dedup(), prune());
    const outPath = path.join(OUT_BASE, 'characters', spec.file);
    await io.write(outPath, doc);
    const bytes = await assertGlbMagic(outPath);
    console.log(`Character ${spec.id}: ${(bytes / 1024).toFixed(1)} KB`);
    catalogEntries.push({
      id: spec.id,
      name: spec.name,
      category: 'character',
      archetype: spec.archetype,
      glbUrl: `/assets/models/characters/${spec.file}`,
      rigId: 'humanoid_kaykit',
      tags: spec.tags,
      license: 'CC0',
      source: 'KayKit-Game-Assets',
      sizeBytes: bytes,
    });
  }

  // 3. Convert items/weapons (.gltf -> self-contained .glb)
  for (const spec of ITEM_SPECS) {
    try {
      const gltfPath = await downloadGltfBundle(spec.pack, spec.gltf);
      const doc = await io.read(gltfPath);
      await doc.transform(dedup(), prune());
      const outPath = path.join(OUT_BASE, 'items', spec.out);
      await io.write(outPath, doc);
      const bytes = await assertGlbMagic(outPath);
      console.log(`Item ${spec.id}: ${(bytes / 1024).toFixed(1)} KB`);
      catalogEntries.push({
        id: spec.id,
        name: spec.name,
        category: spec.category,
        glbUrl: `/assets/models/items/${spec.out}`,
        rigId: 'prop_static',
        tags: [...spec.tags, 'kaykit', 'cc0'],
        license: 'CC0',
        source: 'KayKit-Game-Assets',
        sizeBytes: bytes,
      });
    } catch (err) {
      console.warn(`WARN skipping item ${spec.id}:`, err.message);
    }
  }

  // 4. Convert vehicles (.gltf -> self-contained .glb)
  for (const spec of VEHICLE_SPECS) {
    try {
      const gltfPath = await downloadGltfBundle(spec.pack, spec.gltf);
      const doc = await io.read(gltfPath);
      await doc.transform(dedup(), prune());
      const outPath = path.join(OUT_BASE, 'vehicles', spec.out);
      await io.write(outPath, doc);
      const bytes = await assertGlbMagic(outPath);
      console.log(`Vehicle ${spec.id}: ${(bytes / 1024).toFixed(1)} KB`);
      catalogEntries.push({
        id: spec.id,
        name: spec.name,
        category: 'vehicle',
        glbUrl: `/assets/models/vehicles/${spec.out}`,
        rigId: 'vehicle_wheel_v1',
        tags: [...spec.tags, 'kaykit', 'cc0'],
        license: 'CC0',
        source: 'KayKit-Game-Assets',
        sizeBytes: bytes,
      });
    } catch (err) {
      console.warn(`WARN skipping vehicle ${spec.id}:`, err.message);
    }
  }

  // 5. Convert props/buildings/trees
  for (const spec of PROP_SPECS) {
    try {
      let srcPath;
      if (spec.directGlb) {
        srcPath = path.join(TMP_SRC, spec.out);
        await fetchToFile(`${BASE_RAW}/${spec.directGlb}`, srcPath);
      } else {
        srcPath = await downloadGltfBundle(spec.pack, spec.gltf);
      }
      const doc = await io.read(srcPath);
      await doc.transform(dedup(), prune());
      const outPath = path.join(OUT_BASE, 'props', spec.out);
      await io.write(outPath, doc);
      const bytes = await assertGlbMagic(outPath);
      console.log(`Prop ${spec.id}: ${(bytes / 1024).toFixed(1)} KB`);
      catalogEntries.push({
        id: spec.id,
        name: spec.name,
        category: 'prop',
        glbUrl: `/assets/models/props/${spec.out}`,
        rigId: 'prop_static',
        tags: [...spec.tags, 'kaykit', 'cc0'],
        license: 'CC0',
        source: 'KayKit-Game-Assets',
        sizeBytes: bytes,
      });
    } catch (err) {
      console.warn(`WARN skipping prop ${spec.id}:`, err.message);
    }
  }

  // 6. Verify total size budget
  let totalBytes = animBytes;
  for (const entry of catalogEntries) {
    totalBytes += entry.sizeBytes;
  }
  const totalMb = totalBytes / (1024 * 1024);
  console.log(`\nTotal CC0 asset pack size: ${totalMb.toFixed(2)} MB across ${catalogEntries.length} models + 1 shared animation lib.`);
  if (totalMb > 18) {
    throw new Error(`Asset pack exceeded 18 MB budget (${totalMb.toFixed(2)} MB)!`);
  }

  // 7. Emit src/assets/curatedCatalog.ts
  const tsContent = `// AUTO-GENERATED by scripts/ingest-cc0-assets.mjs — do not edit manually.
// All assets are licensed CC0 (KayKit-Game-Assets).

export interface CuratedCc0Asset {
  id: string;
  name: string;
  category: 'character' | 'weapon' | 'armor' | 'vehicle' | 'prop';
  archetype?: string;
  glbUrl: string;
  rigId: string;
  tags: string[];
  license: 'CC0';
  source: string;
  sizeBytes: number;
}

export const SHARED_HUMANOID_ANIM_LIBRARY = {
  id: 'anim_lib_humanoid_kaykit',
  rigId: 'humanoid_kaykit',
  glbUrl: '/assets/models/animations/rig_humanoid_kaykit_anims.glb',
  clipCount: ${sharedAnimList.length},
  clips: ${JSON.stringify(sharedAnimList, null, 2)},
} as const;

export const CURATED_CC0_ASSETS: CuratedCc0Asset[] = ${JSON.stringify(catalogEntries, null, 2)};

export function findCuratedAsset(id: string): CuratedCc0Asset | undefined {
  return CURATED_CC0_ASSETS.find((entry) => entry.id === id);
}
`;
  await mkdir(path.dirname(OUT_CATALOG_TS), { recursive: true });
  await writeFile(OUT_CATALOG_TS, tsContent, 'utf8');
  console.log(`Emitted ${OUT_CATALOG_TS}`);

  // Clean up /tmp/cc0-src
  await rm(TMP_SRC, { recursive: true, force: true });
}

main().catch((err) => {
  console.error('INGEST FAILED:', err);
  process.exit(1);
});
