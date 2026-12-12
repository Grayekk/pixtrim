/*
  PixTrim – heic-worker.js: dekodowanie HEIC/HEIF (klasyczny Web Worker).
  libheif (LGPL-3.0) to osobny, niezmieniony plik vendor/heic/libheif.js (+ .wasm, ok. 1,5 MB), ładowany przez
  importScripts dopiero przy pierwszym zdjęciu HEIC, którego przeglądarka nie umie odczytać sama.
  libheif stosuje obrót i odbicie zapisane w pliku (irot/imir), więc zwracamy obraz już we właściwej orientacji.
  Wynik: plik pośredni JPEG (q 0,97) albo PNG (gdy jest przezroczystość), albo surowe piksele RGBA,
  jeśli przeglądarka nie ma OffscreenCanvas.
*/
'use strict';
let heif = null;

function loadHeif() {
  if (!heif) {
    heif = (async () => {
      const wasm = await (await fetch('../vendor/heic/libheif.wasm')).arrayBuffer();
      importScripts('../vendor/heic/libheif.js');
      return new Promise((resolve, reject) => {
        let lib = null, ready = false;
        const done = () => { if (lib && ready) resolve(lib); };
        try {
          lib = self.libheif({ wasmBinary: wasm, onRuntimeInitialized() { ready = true; done(); } });
          if (lib && typeof lib.then === 'function') lib.then(l => { lib = l; ready = true; done(); }, reject);
          else if (lib && lib.HeifDecoder) setTimeout(() => { ready = true; done(); }, 0);
        } catch (e) { reject(e); }
      });
    })();
    heif.catch(() => { heif = null; });
  }
  return heif;
}

async function decodeHeic(buf) {
  const lib = await loadHeif();
  const dec = new lib.HeifDecoder();
  const images = dec.decode(new Uint8Array(buf));
  if (!images || !images.length) throw new Error('heic: no image');
  // pierwszy na liście to obraz główny (miniatury i zdjęcia „Live” pomijamy)
  const img = images[0];
  const w = img.get_width(), h = img.get_height();
  const data = new Uint8ClampedArray(w * h * 4);
  await new Promise((resolve, reject) => img.display({ data, width: w, height: h }, r => (r ? resolve() : reject(new Error('heic: decode failed')))));
  for (const i of images) { try { i.free && i.free(); } catch (e) { /* */ } }
  return { data, w, h };
}

self.onmessage = async ev => {
  const { id, buf } = ev.data;
  try {
    const { data, w, h } = await decodeHeic(buf);
    let alpha = false;
    for (let i = 3; i < data.length; i += 4 * 97) if (data[i] < 250) { alpha = true; break; }
    if (typeof OffscreenCanvas !== 'undefined') {
      const c = new OffscreenCanvas(w, h);
      c.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
      const blob = await c.convertToBlob(alpha ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.97 });
      self.postMessage({ id, ok: true, blob, w, h });
    } else {
      self.postMessage({ id, ok: true, rgba: data.buffer, w, h, alpha }, [data.buffer]);
    }
  } catch (e) {
    self.postMessage({ id, ok: false, error: String((e && e.message) || e) });
  }
};
