// Składa folder vendor/ – biblioteki strony z przypiętymi wersjami (package.json) i plikami licencji.
// Użycie: npm install && npm run vendor
// Strona nie pobiera bibliotek z żadnego CDN – wszystko leży w vendor/. Pliki bibliotek kopiujemy bez zmian.
import { mkdir, copyFile, rm, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NM = join(ROOT, 'node_modules');
const V = join(ROOT, 'vendor');
const ver = p => createRequire(import.meta.url)(join(NM, p, 'package.json')).version;

async function cp(from, to) { await mkdir(dirname(to), { recursive: true }); await copyFile(from, to); }

await rm(V, { recursive: true, force: true });

// exifr (MIT) – odczyt EXIF/GPS/XMP/IPTC; wersja ESM „full” (JPEG, HEIC, PNG, TIFF, WebP, AVIF)
await cp(join(NM, 'exifr/dist/full.esm.mjs'), join(V, 'exifr/exifr.js'));
await cp(join(NM, 'exifr/LICENSE'), join(V, 'exifr/LICENSE'));

// fflate (MIT) – ZIP; build ESM dla przeglądarki
await cp(join(NM, 'fflate/esm/browser.js'), join(V, 'fflate/fflate.js'));
await cp(join(NM, 'fflate/LICENSE'), join(V, 'fflate/LICENSE'));

// libheif-js (LGPL-3.0) – dekoder HEIC/HEIF w WebAssembly; osobny, niezmieniony plik ładowany tylko przy pierwszym HEIC
await cp(join(NM, 'libheif-js/libheif-wasm/libheif.js'), join(V, 'heic/libheif.js'));
await cp(join(NM, 'libheif-js/libheif-wasm/libheif.wasm'), join(V, 'heic/libheif.wasm'));
await cp(join(NM, 'libheif-js/LICENSE'), join(V, 'heic/LICENSE'));
const h = ver('libheif-js');
await writeFile(join(V, 'heic/SOURCE.md'), `# Dekoder HEIC – kod źródłowy (LGPL-3.0)

Pliki \`libheif.js\` i \`libheif.wasm\` to **niezmienione** pliki z pakietu npm
[libheif-js ${h}](https://www.npmjs.com/package/libheif-js/v/${h}) (\`libheif-wasm/\`).
PixTrim ładuje je osobno (\`js/heic-worker.js\` → \`importScripts\`) i tylko wtedy, gdy przeglądarka sama nie umie odczytać HEIC.
Możesz je podmienić na własną kompilację o tym samym interfejsie.

- libheif-js: https://github.com/catdad-experiments/libheif-js/tree/${h}
- libheif (LGPL-3.0): https://github.com/strukturag/libheif
- libde265 (LGPL-3.0, dekoder HEVC): https://github.com/strukturag/libde265
`);

console.log(`vendor/: exifr ${ver('exifr')}, fflate ${ver('fflate')}, libheif-js ${h}`);
