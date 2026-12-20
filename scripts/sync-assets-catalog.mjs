#!/usr/bin/env node
/**
 * Sincroniza `assets-catalog/` (local) para `public/assets/catalog/` e emite
 * `public/assets/catalog-manifest.json` validado por licenças, segurança de caminhos e orçamento.
 *
 * Uso:
 *   pnpm sync:catalog
 *   pnpm sync:catalog -- --max-mb=25
 *   pnpm sync:catalog -- --local-only   (inclui packs QAL-1.0 em dist/local-only fora de public/assets/catalog)
 *   pnpm sync:catalog -- --allow-unknown-cc0
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CATALOG_DIR = path.join(REPO_ROOT, 'assets-catalog');
const CATALOG_JSON_PATH = path.join(CATALOG_DIR, 'catalog.json');
const INSTALLED_JSON_PATH = path.join(CATALOG_DIR, 'installed-files.json');

const args = process.argv.slice(2);
const localOnly = args.includes('--local-only');
const allowUnknownCc0 = args.includes('--allow-unknown-cc0');
const maxMbArg = args.find((a) => a.startsWith('--max-mb='));
const maxMb = maxMbArg ? Math.max(1, Number(maxMbArg.split('=')[1]) || 25) : 25;
const MAX_BYTES = maxMb * 1024 * 1024;

// Keep --local-only output outside public/ to prevent accidental redistribution in deploys
const OUT_DIR = localOnly
  ? path.join(REPO_ROOT, 'assets-catalog', '.local-sync-out')
  : path.join(REPO_ROOT, 'public', 'assets', 'catalog');
const OUT_MANIFEST_PATH = localOnly
  ? path.join(OUT_DIR, 'catalog-manifest.json')
  : path.join(REPO_ROOT, 'public', 'assets', 'catalog-manifest.json');

if (!fs.existsSync(CATALOG_DIR)) {
  console.log('[sync-assets-catalog] Pasta assets-catalog/ não encontrada neste ambiente — nada para sincronizar.');
  process.exit(0);
}

if (!fs.existsSync(INSTALLED_JSON_PATH)) {
  console.log('[sync-assets-catalog] assets-catalog/installed-files.json não encontrado — execute os scripts de download primeiro.');
  process.exit(0);
}

const CATALOG_REAL = fs.realpathSync(CATALOG_DIR);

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

const KNOWN_CC0_PACKS = ['kaykit', 'kenney', 'quaternius', 'gobkit', 'kkyqr', 'vuena', 'atlas-09', 'scitizia-frota-64', 'kit-cidade-lowpoly'];

function inferLicenseAndAttribution(relPath) {
  const lower = relPath.toLowerCase();
  if (lower.includes('quaternius-fantasy-races') || lower.includes('fantasy-races') || lower.includes('fantasy_races')) {
    return { license: 'QAL-1.0', attribution: 'Quaternius (QAL-1.0)' };
  }
  if (lower.includes('vinish') || lower.includes('vinish-dev') || lower.includes('vinish.dev')) {
    return { license: 'CC-BY-4.0', attribution: 'Vinish.Dev (CC-BY-4.0)' };
  }
  if (catalogMeta && typeof catalogMeta === 'object') {
    for (const groupKey of ['githubPacks', 'expansionGithubPacks', 'browserDownloads']) {
      const packs = catalogMeta[groupKey];
      if (!Array.isArray(packs)) continue;
      for (const p of packs) {
        const key = String(p?.id ?? p?.name ?? '').toLowerCase();
        if (key && lower.includes(key) && p?.license) {
          const lic = String(p.license).toUpperCase();
          if (lic.includes('QAL')) {
            const attr = String(p.attribution || p.author || p.name || '').trim() || 'Quaternius (QAL-1.0)';
            return { license: 'QAL-1.0', attribution: attr };
          }
          if (lic.includes('CC-BY')) {
            const attr = String(p.attribution || p.author || p.name || '').trim();
            if (!attr) return { license: 'UNKNOWN', attribution: undefined };
            return { license: 'CC-BY-4.0', attribution: attr };
          }
          if (lic.includes('CC0')) {
            return { license: 'CC0', attribution: undefined };
          }
        }
      }
    }
  }
  if (KNOWN_CC0_PACKS.some((k) => lower.includes(k))) {
    return { license: 'CC0', attribution: undefined };
  }
  return { license: 'UNKNOWN', attribution: undefined };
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

function isSafeRelativeInput(raw) {
  if (!raw || raw.includes('\0')) return false;
  if (/^[a-zA-Z]:/.test(raw) || raw.startsWith('/') || raw.startsWith('\\')) return false;
  const parts = raw.replace(/\\/g, '/').split('/');
  if (parts.some((seg) => seg === '..')) return false;
  return true;
}

function resolveContainedRealFile(baseReal, absCandidate) {
  const resolved = path.resolve(absCandidate);
  if (!resolved.startsWith(baseReal + path.sep)) return null;
  let stat;
  try {
    stat = fs.lstatSync(resolved);
  } catch {
    return null;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return null;
  const real = fs.realpathSync(resolved);
  if (!real.startsWith(baseReal + path.sep)) return null;
  return real;
}

function copyDirTexturesSafe(srcFileReal, destFileAbs, outDirReal) {
  const srcDir = path.dirname(srcFileReal);
  const destDir = path.dirname(destFileAbs);
  for (const texFolder of ['Textures', 'textures']) {
    const srcTex = path.join(srcDir, texFolder);
    if (!fs.existsSync(srcTex)) continue;
    let st;
    try {
      st = fs.lstatSync(srcTex);
    } catch {
      continue;
    }
    if (st.isSymbolicLink() || !st.isDirectory()) continue;
    const srcTexReal = fs.realpathSync(srcTex);
    if (!srcTexReal.startsWith(CATALOG_REAL + path.sep)) continue;

    const entries = fs.readdirSync(srcTexReal, { withFileTypes: true });
    const targetTexDir = path.resolve(destDir, texFolder);
    if (!targetTexDir.startsWith(outDirReal + path.sep)) continue;
    fs.mkdirSync(targetTexDir, { recursive: true });
    for (const ent of entries) {
      if (ent.isSymbolicLink() || !ent.isFile()) continue;
      const entSrc = path.join(srcTexReal, ent.name);
      const entReal = resolveContainedRealFile(CATALOG_REAL, entSrc);
      if (!entReal) continue;
      const entDest = path.resolve(targetTexDir, ent.name);
      if (!entDest.startsWith(outDirReal + path.sep)) continue;
      fs.copyFileSync(entReal, entDest);
    }
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const OUT_REAL = fs.realpathSync(OUT_DIR);

let totalBytes = 0;
let skippedLicense = 0;
let skippedBudget = 0;
let skippedMissing = 0;
let skippedUnsafe = 0;
const entries = [];

for (const item of installedFiles) {
  const rawInput = String(item?.relativePath ?? item?.path ?? '');
  if (!isSafeRelativeInput(rawInput)) {
    skippedUnsafe++;
    continue;
  }
  const relRaw = rawInput.replace(/\\/g, '/');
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
  if (license === 'UNKNOWN' && !allowUnknownCc0) {
    skippedLicense++;
    continue;
  }
  const finalLicense = license === 'UNKNOWN' ? 'CC0' : license;

  const srcReal = resolveContainedRealFile(CATALOG_REAL, path.join(CATALOG_REAL, relRaw));
  if (!srcReal) {
    skippedMissing++;
    continue;
  }

  const sizeBytes = Number(item?.sizeBytes ?? fs.statSync(srcReal).size);
  if (totalBytes + sizeBytes > MAX_BYTES) {
    skippedBudget++;
    continue;
  }

  const destAbs = path.resolve(OUT_REAL, relRaw);
  if (!destAbs.startsWith(OUT_REAL + path.sep)) {
    skippedUnsafe++;
    continue;
  }
  fs.mkdirSync(path.dirname(destAbs), { recursive: true });
  fs.copyFileSync(srcReal, destAbs);

  if (ext === '.gltf') {
    const binReal = resolveContainedRealFile(CATALOG_REAL, srcReal.replace(/\.gltf$/i, '.bin'));
    if (binReal) {
      fs.copyFileSync(binReal, destAbs.replace(/\.gltf$/i, '.bin'));
    }
    copyDirTexturesSafe(srcReal, destAbs, OUT_REAL);
  }

  totalBytes += sizeBytes;
  const packId = inferPackId(relRaw);
  const baseName = path.basename(relRaw, ext).replace(/[_-]+/g, ' ').trim() || 'Asset';
  const shortHash = crypto.createHash('sha1').update(relRaw).digest('hex').slice(0, 8);
  const idSlug = relRaw.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48);
  const encodedRel = relRaw.split('/').map(encodeURIComponent).join('/');

  entries.push({
    id: `ext_${idSlug}_${shortHash}`,
    name: baseName,
    packId,
    category: inferCategory(relRaw),
    glbUrl: localOnly ? `/local-catalog/${encodedRel}` : `/assets/catalog/${encodedRel}`,
    license: finalLicense,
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
  `[sync-assets-catalog] Concluído (${localOnly ? 'local-only' : 'public'}): ${entries.length} assets (${(totalBytes / (1024 * 1024)).toFixed(2)} MB / ${maxMb} MB), ` +
    `ignorados licença: ${skippedLicense}, orçamento: ${skippedBudget}, ausentes: ${skippedMissing}, inseguros: ${skippedUnsafe}.`,
);
console.log(`[sync-assets-catalog] Manifesto gerado em: ${path.relative(REPO_ROOT, OUT_MANIFEST_PATH)}`);
