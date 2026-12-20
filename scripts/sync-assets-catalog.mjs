#!/usr/bin/env node
/**
 * Sincroniza `assets-catalog/` (local) para `public/assets/catalog/` e emite
 * `public/assets/catalog-manifest.json` validado por licenças e orçamento de tamanho.
 *
 * Uso:
 *   pnpm sync:catalog
 *   pnpm sync:catalog -- --max-mb=25
 *   pnpm sync:catalog -- --local-only   (inclui packs QAL-1.0 apenas para uso local; nunca redistribuir bruto!)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CATALOG_DIR = path.join(REPO_ROOT, 'assets-catalog');
const CATALOG_JSON_PATH = path.join(CATALOG_DIR, 'catalog.json');
const INSTALLED_JSON_PATH = path.join(CATALOG_DIR, 'installed-files.json');
const OUT_DIR = path.join(REPO_ROOT, 'public', 'assets', 'catalog');
const OUT_MANIFEST_PATH = path.join(REPO_ROOT, 'public', 'assets', 'catalog-manifest.json');

const args = process.argv.slice(2);
const localOnly = args.includes('--local-only');
const maxMbArg = args.find((a) => a.startsWith('--max-mb='));
const maxMb = maxMbArg ? Math.max(1, Number(maxMbArg.split('=')[1]) || 25) : 25;
const MAX_BYTES = maxMb * 1024 * 1024;

if (!fs.existsSync(CATALOG_DIR)) {
  console.log('[sync-assets-catalog] Pasta assets-catalog/ não encontrada neste ambiente — nada para sincronizar.');
  process.exit(0);
}

if (!fs.existsSync(INSTALLED_JSON_PATH)) {
  console.log('[sync-assets-catalog] assets-catalog/installed-files.json não encontrado — execute os scripts de download primeiro.');
  process.exit(0);
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.error(`[sync-assets-catalog] Erro ao ler ${filePath}:`, err.message);
    return null;
  }
}

const catalogMeta = fs.existsSync(CATALOG_JSON_PATH) ? readJsonSafe(CATALOG_JSON_PATH) : null;
const installedRaw = readJsonSafe(INSTALLED_JSON_PATH);
if (!installedRaw) process.exit(1);

const installedFiles = Array.isArray(installedRaw)
  ? installedRaw
  : Array.isArray(installedRaw.files)
    ? installedRaw.files
    : [];

function inferLicenseAndAttribution(relPath) {
  const lower = relPath.toLowerCase();
  if (lower.includes('quaternius-fantasy-races') || lower.includes('fantasy-races') || lower.includes('fantasy_races')) {
    return { license: 'QAL-1.0', attribution: 'Quaternius (QAL-1.0)' };
  }
  if (lower.includes('vinish') || lower.includes('vinish-dev') || lower.includes('vinish.dev')) {
    return { license: 'CC-BY-4.0', attribution: 'Vinish.Dev (CC-BY-4.0)' };
  }
  // Check catalog.json metadata if present
  if (catalogMeta && typeof catalogMeta === 'object') {
    for (const groupKey of ['githubPacks', 'expansionGithubPacks', 'browserDownloads']) {
      const packs = catalogMeta[groupKey];
      if (!Array.isArray(packs)) continue;
      for (const p of packs) {
        const key = String(p?.id ?? p?.name ?? '').toLowerCase();
        if (key && lower.includes(key) && p?.license) {
          const lic = String(p.license).toUpperCase();
          if (lic.includes('QAL')) return { license: 'QAL-1.0', attribution: String(p.attribution ?? p.author ?? p.name) };
          if (lic.includes('CC-BY')) return { license: 'CC-BY-4.0', attribution: String(p.attribution ?? p.author ?? p.name) };
        }
      }
    }
  }
  return { license: 'CC0', attribution: undefined };
}

function inferCategory(relPath) {
  const lower = relPath.toLowerCase();
  if (lower.startsWith('characters/')) return 'character';
  if (lower.startsWith('mounts-creatures/')) return 'mount';
  if (lower.includes('atlas-09') || lower.includes('mech')) return 'mech';
  if (lower.startsWith('vehicles/')) return 'vehicle';
  if (lower.startsWith('weapons-items/')) return 'weapon';
  if (lower.startsWith('environments/') || lower.startsWith('city-builder/') || lower.startsWith('interiors/')) return 'environment';
  return 'prop';
}

function inferPackId(relPath) {
  const parts = relPath.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length >= 2) return parts[1];
  return parts[0] ?? 'external';
}

function copyDirTexturesIfPresent(srcFile, destFile) {
  const srcDir = path.dirname(srcFile);
  const destDir = path.dirname(destFile);
  for (const texFolder of ['Textures', 'textures']) {
    const srcTex = path.join(srcDir, texFolder);
    if (fs.existsSync(srcTex) && fs.statSync(srcTex).isDirectory()) {
      fs.cpSync(srcTex, path.join(destDir, texFolder), { recursive: true, force: true });
    }
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true });

let totalBytes = 0;
let skippedLicense = 0;
let skippedBudget = 0;
let skippedMissing = 0;
const entries = [];

for (const item of installedFiles) {
  const relRaw = String(item?.relativePath ?? item?.path ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!relRaw || relRaw.includes('..')) continue;
  if (relRaw.startsWith('raw-zips/') || relRaw.startsWith('manual-zips/') || relRaw.startsWith('mega-packs/')) {
    continue;
  }

  const ext = path.extname(relRaw).toLowerCase();
  if (ext !== '.glb' && ext !== '.gltf') continue;

  const { license, attribution } = inferLicenseAndAttribution(relRaw);
  if (license === 'QAL-1.0' && !localOnly) {
    skippedLicense++;
    continue;
  }

  const srcAbs = path.join(CATALOG_DIR, relRaw);
  if (!fs.existsSync(srcAbs)) {
    skippedMissing++;
    continue;
  }

  const sizeBytes = Number(item?.sizeBytes ?? fs.statSync(srcAbs).size);
  if (totalBytes + sizeBytes > MAX_BYTES) {
    skippedBudget++;
    continue;
  }

  const destAbs = path.join(OUT_DIR, relRaw);
  fs.mkdirSync(path.dirname(destAbs), { recursive: true });
  fs.copyFileSync(srcAbs, destAbs);

  if (ext === '.gltf') {
    const binCandidate = srcAbs.replace(/\.gltf$/i, '.bin');
    if (fs.existsSync(binCandidate)) {
      fs.copyFileSync(binCandidate, destAbs.replace(/\.gltf$/i, '.bin'));
    }
    copyDirTexturesIfPresent(srcAbs, destAbs);
  }

  totalBytes += sizeBytes;
  const packId = inferPackId(relRaw);
  const baseName = path.basename(relRaw, ext).replace(/[_-]+/g, ' ').trim() || 'Asset';
  const idSlug = relRaw.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 64);

  entries.push({
    id: `ext_${idSlug}`,
    name: baseName,
    packId,
    category: inferCategory(relRaw),
    glbUrl: `/assets/catalog/${relRaw}`,
    license,
    ...(attribution ? { attribution } : {}),
    tags: [packId.toLowerCase(), inferCategory(relRaw)],
    sizeBytes,
    sourceRelativePath: relRaw,
  });
}

const manifest = {
  schemaVersion: '2.0.0',
  generatedAt: new Date().toISOString(),
  entries,
};

fs.writeFileSync(OUT_MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');

console.log(
  `[sync-assets-catalog] Concluído: ${entries.length} assets copiados (${(totalBytes / (1024 * 1024)).toFixed(2)} MB / ${maxMb} MB), ` +
    `ignorados por licença QAL-1.0: ${skippedLicense}, orçamento: ${skippedBudget}, ausentes: ${skippedMissing}.`,
);
console.log(`[sync-assets-catalog] Manifesto gerado em: public/assets/catalog-manifest.json`);
