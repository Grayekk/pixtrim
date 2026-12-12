/*
  PixTrim – ops.js: operacje na zdjęciach, wspólne dla Web Workera (OffscreenCanvas) i trybu zapasowego
  w głównym wątku (zwykły <canvas>). env: { canvas(w,h), encode(canvas, mime, q) }.
    hello   → które formaty umie zakodować ta przeglądarka
    probe   → wymiary (po obrocie EXIF), miniatura, przezroczystość, metadane
    process → konwersja / kompresja / zmiana rozmiaru według ustawień
    zip     → archiwum ZIP (poziom 0 – zdjęcia są już skompresowane)
*/
import { processImage, readMeta, findTiff, patchOrientation, insertExif, FORMATS } from './engine.js';

export function makeOps(env, base) {
  let exifr = null, fflate = null;
  const loadExifr = async () => (exifr || (exifr = (await import(base + 'vendor/exifr/exifr.js')).default));
  const loadZip = async () => (fflate || (fflate = await import(base + 'vendor/fflate/fflate.js')));
  // imageOrientation 'from-image' (domyślne) = piksele obrócone według EXIF Orientation
  const decode = blob => createImageBitmap(blob, { imageOrientation: 'from-image' });

  async function canEncode(mime) {
    try {
      const c = env.canvas(2, 2);
      c.getContext('2d').fillRect(0, 0, 1, 1);
      const b = await env.encode(c, mime, 0.8);
      return !!b && b.type === mime && b.size > 0;
    } catch (e) { return false; }
  }

  /** Czy obraz ma przezroczyste piksele (sprawdzamy zmniejszoną kopię). */
  function hasAlpha(bmp) {
    const k = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const c = env.canvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(bmp, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
    return false;
  }

  async function thumb(bmp) {
    const k = Math.min(1, 240 / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const c = env.canvas(w, h), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(bmp, 0, 0, w, h);
    const b = await env.encode(c, 'image/webp', 0.8);
    return b && b.type === 'image/webp' ? b : env.encode(c, 'image/png');
  }

  return {
    async hello() {
      const formats = [];
      for (const k of Object.keys(FORMATS)) if (await canEncode(FORMATS[k].mime)) formats.push(k);
      return { formats };
    },

    async probe({ file, src }) {
      let bmp;
      try { bmp = await decode(src || file); } catch (e) { return { error: 'decode' }; }
      try {
        const out = { w: bmp.width, h: bmp.height, alpha: hasAlpha(bmp), thumb: await thumb(bmp), exif: null };
        try { out.exif = await readMeta(await loadExifr(), await file.arrayBuffer()); } catch (e) { out.exif = null; }
        return out;
      } finally { bmp.close && bmp.close(); }
    },

    async process({ src, file, settings }) {
      let bmp;
      try { bmp = await decode(src); } catch (e) { return { error: 'decode' }; }
      try {
        const r = await processImage(bmp, settings, env);
        if (!settings.strip && settings.format === 'jpeg' && file) {
          // „Usuń metadane” wyłączone: przenosimy EXIF ze źródła, z Orientation=1 (piksele są już obrócone)
          const tiff = findTiff(new Uint8Array(await file.arrayBuffer()));
          r.kept = false;
          if (tiff) {
            const out = insertExif(new Uint8Array(await r.blob.arrayBuffer()), patchOrientation(tiff));
            if (out) { r.blob = new Blob([out], { type: 'image/jpeg' }); r.kept = true; }
          }
        }
        return r;
      } finally { bmp.close && bmp.close(); }
    },

    async zip({ files }) {
      // zipSync – w workerze jesteśmy poza głównym wątkiem; poziom 0 = tylko spakowanie (bez blob:-workerów fflate)
      const { zipSync } = await loadZip();
      const data = {};
      for (const f of files) data[f.name] = [new Uint8Array(await f.blob.arrayBuffer()), { level: 0, mtime: new Date() }];
      return { blob: new Blob([zipSync(data, { level: 0 })], { type: 'application/zip' }) };
    }
  };
}
