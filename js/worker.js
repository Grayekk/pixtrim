/*
  PixTrim – worker.js: przetwarzanie zdjęć poza głównym wątkiem (moduł Web Worker + OffscreenCanvas).
  Operacje są w ops.js (te same działają w trybie zapasowym w głównym wątku).
  Pliki nie opuszczają przeglądarki: worker nie wykonuje żadnych zapytań poza plikami samej aplikacji.
*/
import { makeOps } from './ops.js';

let ops = null, offscreen = false;
try {
  offscreen = typeof OffscreenCanvas !== 'undefined' && !!new OffscreenCanvas(1, 1).getContext('2d');
} catch (e) { offscreen = false; }
if (offscreen) {
  ops = makeOps({
    canvas: (w, h) => new OffscreenCanvas(w, h),
    encode: (c, type, quality) => c.convertToBlob(quality === undefined ? { type } : { type, quality })
  }, new URL('../', import.meta.url).href);
}

self.onmessage = async ev => {
  const { id, op } = ev.data;
  try {
    if (!ops) throw new Error('no-offscreen');
    const r = await ops[op](ev.data);
    self.postMessage({ id, ok: true, r });
  } catch (e) {
    self.postMessage({ id, ok: false, error: String((e && e.message) || e) });
  }
};
