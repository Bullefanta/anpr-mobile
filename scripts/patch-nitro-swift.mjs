import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const nodeModulesDir = path.join(root, 'node_modules');

const OLD_CHECK = 'if Bool(fromCxx: cachedCxxPart) {';
const NEW_CHECK = 'if cachedCxxPart.use_count() > 0 {';

function findPackageDirs(baseDir) {
  if (!fs.existsSync(baseDir)) return [];
  const dirs = [];
  for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(baseDir, entry.name);
    if (entry.name.startsWith('@')) {
      for (const scoped of fs.readdirSync(full, { withFileTypes: true })) {
        if (scoped.isDirectory()) {
          dirs.push(path.join(full, scoped.name));
        }
      }
    } else {
      dirs.push(full);
    }
  }
  return dirs;
}

let patchedFiles = 0;
let patchedCount = 0;

for (const pkgDir of findPackageDirs(nodeModulesDir)) {
  const swiftDir = path.join(pkgDir, 'nitrogen', 'generated', 'ios', 'swift');
  if (!fs.existsSync(swiftDir)) continue;

  for (const entry of fs.readdirSync(swiftDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.swift')) continue;
    const filePath = path.join(swiftDir, entry.name);
    const content = fs.readFileSync(filePath, 'utf8');
    if (!content.includes(OLD_CHECK)) continue;

    const occurrences = content.split(OLD_CHECK).length - 1;
    fs.writeFileSync(filePath, content.replaceAll(OLD_CHECK, NEW_CHECK), 'utf8');
    patchedFiles += 1;
    patchedCount += occurrences;
  }
}

console.log(
  `[patch-nitro-swift] Patched ${patchedCount} occurrence(s) across ${patchedFiles} file(s).`
);

// Guard react-native-vision-camera-mlkit barcode bridge files when barcodeScanning is disabled.
const BARCODE_GUARD = '#if MLKIT_BARCODE_SCANNING';
const barcodeBridgeFiles = [
  path.join(
    nodeModulesDir,
    'react-native-vision-camera-mlkit',
    'ios',
    'Bridge',
    'Hybrid',
    'BarcodeFormat+toDomain.swift'
  ),
  path.join(
    nodeModulesDir,
    'react-native-vision-camera-mlkit',
    'ios',
    'Bridge',
    'Hybrid',
    'BarcodeScannerOptions+toDomain.swift'
  ),
];

let guardedBarcodeFiles = 0;
for (const filePath of barcodeBridgeFiles) {
  if (!fs.existsSync(filePath)) continue;
  const content = fs.readFileSync(filePath, 'utf8');
  if (content.includes(BARCODE_GUARD)) continue;

  fs.writeFileSync(
    filePath,
    `${BARCODE_GUARD}\n${content.trimEnd()}\n#endif\n`,
    'utf8'
  );
  guardedBarcodeFiles += 1;
}

console.log(
  `[patch-nitro-swift] Guarded ${guardedBarcodeFiles} barcode bridge file(s).`
);
