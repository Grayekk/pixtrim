/*
  PixTrim – engine.js: wspólna logika przetwarzania (Web Worker z OffscreenCanvas albo zwykły Canvas w głównym wątku).
  Nic tu nie dotyka DOM-u ani sieci. „env” dostarcza płótno i kodowanie:
    env.canvas(w, h) → płótno z getContext('2d')
    env.encode(canvas, mime, quality) → Promise<Blob>
*/

export const FORMATS = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg', label: 'JPG', lossy: true, alpha: false },
  png: { mime: 'image/png', ext: 'png', label: 'PNG', lossy: false, alpha: true },
  webp: { mime: 'image/webp', ext: 'webp', label: 'WebP', lossy: true, alpha: true },
  avif: { mime: 'image/avif', ext: 'avif', label: 'AVIF', lossy: true, alpha: true }
};

export const DEFAULTS = Object.freeze({
  format: 'jpeg',
  quality: 82,
  bg: '#ffffff',
  mode: 'quality',            // 'quality' | 'target'
  target: 1, unit: 'MB',      // „Zmieść w X MB / KB”
  resize: Object.freeze({ on: false, by: 'px', w: '', h: '', pct: 50, lock: true, crop: true, enlarge: false }),
  strip: true
});

export const clone = o => JSON.parse(JSON.stringify(o));
export const defaults = () => clone(DEFAULTS);
/** Klucz ustawień – ten sam klucz = ten sam wynik, nie trzeba liczyć ponownie. */
export const settingsKey = s => JSON.stringify([s.format, s.quality, s.bg, s.mode, s.target, s.unit, s.resize, s.strip]);

export function targetBytes(value, unit) {
  const v = Number(String(value).replace(',', '.'));
  if (!isFinite(v) || v <= 0) return 0;
  return Math.round(v * (unit === 'KB' ? 1024 : 1024 * 1024));
}

/** Wymiary wyniku i ewentualne przycięcie źródła (sx, sy, sw, sh). */
export function targetSize(sw, sh, r) {
  const full = { w: sw, h: sh, crop: null };
  if (!r || !r.on) return full;
  if (r.by === 'pct') {
    let k = Math.max(1, Math.min(1000, Number(r.pct) || 100)) / 100;
    if (!r.enlarge) k = Math.min(k, 1);
    return { w: Math.max(1, Math.round(sw * k)), h: Math.max(1, Math.round(sh * k)), crop: null };
  }
  const W = Math.max(0, Math.round(Number(r.w) || 0)), H = Math.max(0, Math.round(Number(r.h) || 0));
  if (!W && !H) return full;
  if (r.lock || !W || !H) {
    // proporcje zablokowane: zdjęcie mieści się w ramce W × H (puste pole = bez limitu)
    let k = Math.min(W ? W / sw : Infinity, H ? H / sh : Infinity);
    if (!r.enlarge) k = Math.min(k, 1);
    return { w: Math.max(1, Math.round(sw * k)), h: Math.max(1, Math.round(sh * k)), crop: null };
  }
  // dokładnie W × H
  const k = Math.max(W / sw, H / sh);
  let w = W, h = H;
  if (!r.enlarge && k > 1) { w = Math.max(1, Math.round(W / k)); h = Math.max(1, Math.round(H / k)); }
  if (r.crop) {
    // przycięcie do środka (jak „cover”) zamiast rozciągania
    const cw = W / k, ch = H / k;
    return { w, h, crop: { sx: (sw - cw) / 2, sy: (sh - ch) / 2, sw: cw, sh: ch } };
  }
  return { w, h, crop: null };
}

/** Rysuje źródło na płótnie w×h; przy dużym zmniejszeniu skaluje stopniowo (ostrzejszy wynik w każdej przeglądarce). */
export function render(src, w, h, crop, fill, env) {
  let s = src, sx = 0, sy = 0, sw = src.width, sh = src.height;
  if (crop) ({ sx, sy, sw, sh } = crop);
  while (sw / 2 >= w && sh / 2 >= h && sw > 2 && sh > 2) {
    const c = env.canvas(Math.max(1, Math.round(sw / 2)), Math.max(1, Math.round(sh / 2)));
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(s, sx, sy, sw, sh, 0, 0, c.width, c.height);
    s = c; sx = 0; sy = 0; sw = c.width; sh = c.height;
  }
  const c = env.canvas(w, h);
  const x = c.getContext('2d');
  if (fill) { x.fillStyle = fill; x.fillRect(0, 0, w, h); }
  x.imageSmoothingQuality = 'high';
  x.drawImage(s, sx, sy, sw, sh, 0, 0, w, h);
  return c;
}

/**
 * Przetwarza jeden obraz (ImageBitmap, już obrócony według EXIF) według ustawień.
 * Zwraca { blob, w, h, quality, scaled, fit } – fit=false, gdy tryb „Zmieść w” nie dał rady.
 */
export async function processImage(bmp, s, env) {
  const fmt = FORMATS[s.format] || FORMATS.jpeg;
  const { w, h, crop } = targetSize(bmp.width, bmp.height, s.resize);
  const fill = fmt.alpha ? null : (s.bg || '#ffffff');
  if (s.mode === 'target') return fitTarget(bmp, fmt, w, h, crop, fill, targetBytes(s.target, s.unit), env);
  const cv = render(bmp, w, h, crop, fill, env);
  const blob = await env.encode(cv, fmt.mime, fmt.lossy ? s.quality / 100 : undefined);
  return { blob, w, h, quality: fmt.lossy ? s.quality : null, scaled: false, fit: true };
}

/**
 * „Zmieść w X”: wyszukiwanie binarne jakości; gdy nawet niska jakość nie wystarcza – zmniejszamy rozdzielczość
 * (szacunek z proporcji wag) i szukamy ponownie. Zwraca najwyższą jakość, która się mieści.
 */
export async function fitTarget(bmp, fmt, w0, h0, crop, fill, limit, env) {
  if (!limit) throw new Error('target');
  let scale = 1, smallest = null;
  for (let round = 0; round < 10; round++) {
    const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
    const cv = render(bmp, w, h, crop, fill, env);
    const enc = async q => ({ blob: await env.encode(cv, fmt.mime, q), q });
    const res = (r, fit) => ({ blob: r.blob, w, h, quality: fmt.lossy ? Math.round(r.q * 100) : null, scaled: scale < 1, fit });
    let tooBig;
    if (!fmt.lossy) {
      const r = await enc(undefined);
      if (r.blob.size <= limit) return res(r, true);
      tooBig = r;
    } else {
      // przy pierwszych próbach nie schodzimy poniżej 40% jakości – lepiej zmniejszyć zdjęcie niż je „zamydlić”
      const qMin = (round >= 3 || Math.max(w, h) <= 320) ? 0.08 : 0.4;
      const hi = await enc(0.95);
      if (hi.blob.size <= limit) return res(hi, true);
      const lo = await enc(qMin);
      if (lo.blob.size <= limit) {
        let ok = lo, a = qMin, b = 0.95;
        for (let i = 0; i < 7 && b - a > 0.01; i++) {
          const m = (a + b) / 2, r = await enc(m);
          if (r.blob.size <= limit) { ok = r; a = m; } else b = m;
        }
        return res(ok, true);
      }
      tooBig = lo;
    }
    const cur = res(tooBig, false);
    if (!smallest || cur.blob.size < smallest.blob.size) smallest = cur;
    if (Math.max(w, h) <= 16) break;
    // waga ~ liczba pikseli, więc bok mnożymy przez pierwiastek z proporcji (z zapasem)
    const k = Math.min(0.9, Math.sqrt(limit / tooBig.blob.size) * 0.95);
    scale *= Math.max(k, 0.25);
    if (Math.max(w0, h0) * scale < 16) scale = 16 / Math.max(w0, h0);
  }
  return smallest;
}

/* ---------- nazwy plików ---------- */

/** „IMG_1234.HEIC” → „IMG_1234.jpg”. */
export function outName(name, ext) {
  const base = String(name || 'image').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\.[^.]{1,6}$/, '').trim() || 'image';
  return base + '.' + ext;
}
/** Unikalne nazwy w ZIP-ie: „a.jpg”, „a (2).jpg”… (bez rozróżniania wielkości liter). */
export function uniqueNames(names) {
  const used = new Set();
  return names.map(n => {
    let cand = n, i = 2;
    const m = n.match(/^(.*?)(\.[^.]+)?$/);
    while (used.has(cand.toLowerCase())) cand = m[1] + ' (' + (i++) + ')' + (m[2] || '');
    used.add(cand.toLowerCase());
    return cand;
  });
}

/* ---------- rozpoznanie formatu po zawartości ---------- */

export function sniff(u8) {
  const s = (a, b) => String.fromCharCode(...u8.subarray(a, b));
  if (u8[0] === 0xff && u8[1] === 0xd8) return 'jpeg';
  if (u8[0] === 0x89 && s(1, 4) === 'PNG') return 'png';
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'webp';
  if (s(0, 3) === 'GIF') return 'gif';
  if (s(4, 8) === 'ftyp') {
    const brands = s(8, Math.min(u8.length, 40));
    if (/avif|avis/.test(brands)) return 'avif';
    if (/heic|heix|hevc|heim|heis|hevx|mif1|msf1/.test(brands)) return 'heic';
  }
  return '';
}

/* ---------- EXIF: zachowanie metadanych przy zapisie do JPG (gdy użytkownik wyłączy „Usuń metadane”) ---------- */

/** Szuka bloku TIFF z EXIF-em (JPEG APP1, HEIC, WebP, AVIF – „Exif\0\0” + nagłówek TIFF). */
export function findTiff(u8) {
  for (let i = 0; i + 10 < u8.length; i++) {
    if (u8[i] === 0x45 && u8[i + 1] === 0x78 && u8[i + 2] === 0x69 && u8[i + 3] === 0x66 && u8[i + 4] === 0 && u8[i + 5] === 0) {
      const a = u8[i + 6], b = u8[i + 7], c = u8[i + 8], d = u8[i + 9];
      if ((a === 0x4d && b === 0x4d && c === 0 && d === 0x2a) || (a === 0x49 && b === 0x49 && c === 0x2a && d === 0)) {
        const t = u8.subarray(i + 6);
        return t.subarray(0, tiffExtent(t));
      }
    }
  }
  return null;
}

/** Długość bloku TIFF: koniec najdalszych danych wskazywanych przez IFD0, Exif, GPS, Interop, IFD1 i miniaturę. */
export function tiffExtent(t) {
  const le = t[0] === 0x49;
  const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const u16 = o => dv.getUint16(o, le), u32 = o => dv.getUint32(o, le);
  const SZ = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
  const seen = new Set();
  let end = 8;
  const walk = off => {
    if (!off || seen.has(off) || off + 2 > t.length || seen.size > 16) return;
    seen.add(off);
    const n = u16(off), ifdEnd = off + 2 + n * 12 + 4;
    if (ifdEnd > t.length) return;
    end = Math.max(end, ifdEnd);
    let thOff = 0, thLen = 0;
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12, tag = u16(e), size = (SZ[u16(e + 2)] || 1) * u32(e + 4);
      if (size > 4) { const o = u32(e + 8); if (o + size <= t.length) end = Math.max(end, o + size); }
      if (tag === 0x8769 || tag === 0x8825 || tag === 0xa005) walk(u32(e + 8));
      if (tag === 0x0201) thOff = u32(e + 8);
      if (tag === 0x0202) thLen = u32(e + 8);
    }
    if (thOff && thLen && thOff + thLen <= t.length) end = Math.max(end, thOff + thLen);
    walk(u32(off + 2 + n * 12));
  };
  try { walk(u32(4)); } catch (e) { /* uszkodzony EXIF – bierzemy to, co przeszliśmy */ }
  return end;
}

/** Ustawia Orientation=1 w IFD0 (piksele są już obrócone). Działa na kopii. */
export function patchOrientation(tiff) {
  const t = tiff.slice();
  const le = t[0] === 0x49;
  const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const u16 = o => dv.getUint16(o, le), u32 = o => dv.getUint32(o, le);
  try {
    const ifd = u32(4), n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (u16(e) === 0x0112) { dv.setUint16(e + 8, 1, le); break; }
    }
  } catch (e) { /* uszkodzony EXIF – zostawiamy jak jest */ }
  return t;
}

/** Wstawia segment APP1/Exif zaraz za SOI pliku JPEG. Zwraca null, gdy EXIF jest za duży na jeden segment. */
export function insertExif(jpeg, tiff) {
  const len = tiff.length + 8; // 2 (długość) + 6 („Exif\0\0”) + TIFF
  if (len > 0xffff) return null;
  const out = new Uint8Array(jpeg.length + len + 2);
  out.set([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0], 0);
  out.set(tiff, 12);
  out.set(jpeg.subarray(2), 12 + tiff.length);
  return out;
}

/* ---------- streszczenie metadanych (wynik exifr z mergeOutput:false) ---------- */

const pick = (...v) => v.find(x => x !== undefined && x !== null && x !== '');
function gpsDec(g) {
  if (!g) return null;
  if (typeof g.latitude === 'number' && typeof g.longitude === 'number' && isFinite(g.latitude)) return [g.latitude, g.longitude];
  const conv = (v, ref) => {
    if (v == null) return NaN;
    const a = Array.isArray(v) ? v : [v];
    let d = (+a[0] || 0) + (+a[1] || 0) / 60 + (+a[2] || 0) / 3600;
    if (/[SW]/i.test(ref || '')) d = -d;
    return d;
  };
  const lat = conv(g.GPSLatitude, g.GPSLatitudeRef), lon = conv(g.GPSLongitude, g.GPSLongitudeRef);
  return isFinite(lat) && isFinite(lon) && !(lat === 0 && lon === 0) ? [lat, lon] : null;
}
const dateStr = d => (d instanceof Date && !isNaN(d)) ? d.toISOString() : (typeof d === 'string' ? d : null);
const str = v => (v == null ? null : String(v).replace(/\u0000+$/g, '').trim() || null);

export function summarizeExif(seg) {
  if (!seg || typeof seg !== 'object') return { any: false, count: 0, blocks: [] };
  const ifd0 = seg.ifd0 || {}, ex = seg.exif || {}, gps = seg.gps || null, xmp = seg.xmp || {};
  const blocks = Object.keys(seg).filter(k => seg[k] && typeof seg[k] === 'object' && Object.keys(seg[k]).length);
  let count = 0;
  for (const k of blocks) count += Object.keys(seg[k]).length;
  const make = str(pick(ifd0.Make, xmp.Make)), model = str(pick(ifd0.Model, xmp.Model));
  const ll = gpsDec(gps);
  return {
    any: count > 0,
    count,
    blocks: blocks.map(b => b.toUpperCase()),
    camera: str([make, model && make && model.toLowerCase().startsWith(make.toLowerCase()) ? model.slice(make.length).trim() : model].filter(Boolean).join(' ')) || null,
    lens: str(pick(ex.LensModel, xmp.LensModel)),
    date: dateStr(pick(ex.DateTimeOriginal, ex.CreateDate, ifd0.ModifyDate, xmp.CreateDate, xmp.DateCreated)),
    software: str(pick(ifd0.Software, xmp.CreatorTool)),
    orientation: Number(ifd0.Orientation) || null,
    artist: str(pick(ifd0.Artist, ifd0.Copyright)),
    gps: ll ? { lat: +ll[0].toFixed(6), lon: +ll[1].toFixed(6) } : null
  };
}

export const EXIFR_OPTS = {
  tiff: true, exif: true, gps: true, xmp: true, iptc: true, icc: true, ifd1: false, interop: false,
  mergeOutput: false, translateKeys: true, translateValues: false, reviveValues: true, sanitize: true
};

/** Odczyt metadanych z zapasowym parsowaniem samego bloku TIFF (np. HEIC, z którym exifr sobie nie radzi). */
export async function readMeta(exifr, buf) {
  let seg = null;
  try { seg = await exifr.parse(buf, EXIFR_OPTS); } catch (e) { seg = null; }
  const u8 = new Uint8Array(buf);
  const hasTiffish = s => s && (s.ifd0 || s.exif || s.gps);
  if (!hasTiffish(seg)) {
    const tiff = findTiff(u8);
    if (tiff) {
      try {
        const t = await exifr.parse(tiff.slice().buffer, EXIFR_OPTS);
        if (t) seg = Object.assign({}, seg || {}, t);
      } catch (e) { /* brak */ }
    }
  }
  return summarizeExif(seg);
}
