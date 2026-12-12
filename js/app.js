/*
  PixTrim – app.js: interfejs, lista plików, ustawienia (wspólne i dla jednego pliku), kolejka przetwarzania, eksport.
  Zdjęcia przetwarzają Web Workery (js/worker.js, OffscreenCanvas); gdy przeglądarka tego nie umie –
  te same operacje (js/ops.js) działają w głównym wątku na zwykłym <canvas>, plik po pliku.
  Nic nie jest wysyłane do sieci.
*/
import { EN, M } from './i18n.js';
import * as E from './engine.js';
import { makeOps } from './ops.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ================= język ================= */
// ?lang=pl|en w adresie, potem zapamiętany wybór, potem język przeglądarki
function storeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function storeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* tryb prywatny / zablokowane */ } }
let LANG = (() => {
  const u = new URLSearchParams(location.search).get('lang');
  if (u === 'pl' || u === 'en') { storeSet('pixtrim-lang', u); return u; }
  const s = storeGet('pixtrim-lang');
  if (s === 'pl' || s === 'en') return s;
  return /^pl\b/i.test(navigator.language || '') ? 'pl' : 'en';
})();

export function t(key, vars) {
  const m = M[key];
  let s = m ? m[LANG === 'en' ? 1 : 0] : key;
  if (vars) for (const k in vars) s = s.split('{' + k + '}').join(vars[k]);
  return s;
}
const PLTXT = new WeakMap();
function applyLang() {
  document.documentElement.lang = LANG;
  for (const el of $$('[data-i18n],[data-i18n-al],[data-i18n-title],[data-i18n-ph]')) {
    if (!PLTXT.has(el)) PLTXT.set(el, { html: el.innerHTML, al: el.getAttribute('aria-label'), title: el.getAttribute('title'), ph: el.getAttribute('placeholder') });
    const pl = PLTXT.get(el), en = LANG === 'en';
    if (el.dataset.i18n) el.innerHTML = en ? (EN[el.dataset.i18n] ?? pl.html) : pl.html;
    if (el.dataset.i18nAl) el.setAttribute('aria-label', en ? (EN[el.dataset.i18nAl] ?? pl.al) : pl.al);
    if (el.dataset.i18nTitle) el.setAttribute('title', en ? (EN[el.dataset.i18nTitle] ?? pl.title) : pl.title);
    if (el.dataset.i18nPh) el.setAttribute('placeholder', en ? (EN[el.dataset.i18nPh] ?? pl.ph) : pl.ph);
  }
  if (!PLTXT.has(document)) PLTXT.set(document, { title: document.title, desc: $('meta[name=description]').content });
  const d = PLTXT.get(document);
  document.title = LANG === 'en' ? EN.title : d.title;
  $('meta[name=description]').content = LANG === 'en' ? EN.desc : d.desc;
  $$('.lang a').forEach(a => { if (a.dataset.l === LANG) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  renderAll();
}
$$('.lang a').forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  LANG = a.dataset.l;
  storeSet('pixtrim-lang', LANG);
  const u = new URL(location.href);
  u.searchParams.set('lang', LANG);
  history.replaceState(null, '', u);
  applyLang();
}));

/* ================= formatowanie ================= */
const nf = (n, d = 0) => new Intl.NumberFormat(LANG === 'en' ? 'en-US' : 'pl-PL', { maximumFractionDigits: d, minimumFractionDigits: d }).format(n);
function fmtBytes(b) {
  if (b == null) return '–';
  if (b < 1024) return nf(b) + ' B';
  if (b < 1024 * 1024) return nf(b / 1024, b < 10 * 1024 ? 1 : 0) + ' KB';
  return nf(b / 1024 / 1024, b < 100 * 1024 * 1024 ? 2 : 1) + ' MB';
}
const dims = (w, h) => nf(w) + ' × ' + nf(h);
function pctChange(a, b) {
  if (!a || b == null) return null;
  return Math.round((b - a) / a * 100);
}
function fmtDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d)) return String(iso);
  // daty EXIF nie mają strefy – exifr traktuje je jako czas lokalny, więc pokazujemy je lokalnie
  return d.toLocaleString(LANG === 'en' ? 'en-GB' : 'pl-PL', { dateStyle: 'long', timeStyle: 'short' });
}

let toastT = 0;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove('show'), 3200);
}

/* ================= przetwarzanie: pula workerów albo główny wątek ================= */
const BASE = new URL('../', import.meta.url).href;
const ENGINE = { workers: [], mode: 'pending', formats: ['jpeg', 'png'] };
let jobSeq = 0;
const waiting = new Map();   // id → {resolve, reject, w}
const jobQueue = [];         // {msg, resolve, reject, prio}

function startWorker() {
  const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  w.busy = false;
  w.onmessage = ev => {
    const { id, ok, r, error } = ev.data;
    const p = waiting.get(id);
    if (!p) return;
    waiting.delete(id);
    w.busy = false;
    if (ok) p.resolve(r); else p.reject(new Error(error));
    dispatch();
  };
  w.onerror = ev => {
    ev.preventDefault && ev.preventDefault();
    // błąd ładowania workera (np. brak modułów w workerach) – przechodzimy na główny wątek
    for (const [id, p] of waiting) if (p.w === w) { waiting.delete(id); p.reject(new Error('worker')); }
    w.dead = true;
    w.busy = false;
  };
  return w;
}

function dispatch() {
  while (jobQueue.length) {
    const w = ENGINE.workers.find(x => !x.busy && !x.dead);
    if (!w) return;
    const j = jobQueue.shift();
    const id = ++jobSeq;
    w.busy = true;
    waiting.set(id, { resolve: j.resolve, reject: j.reject, w });
    w.postMessage(Object.assign({ id }, j.msg));
  }
}

let localOps = null, localChain = Promise.resolve();
function getLocalOps() {
  if (!localOps) {
    localOps = makeOps({
      canvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; },
      encode: (c, type, q) => new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('encode'))), type, q))
    }, BASE);
  }
  return localOps;
}
/** Tryb zapasowy: jedna operacja naraz, z oddaniem sterowania przeglądarce między plikami. */
function runLocal(msg) {
  const p = localChain.then(() => new Promise(r => setTimeout(r, 0))).then(() => getLocalOps()[msg.op](msg));
  localChain = p.catch(() => {});
  return p;
}

function run(msg, prio = false) {
  if (ENGINE.mode === 'local') return runLocal(msg);
  return new Promise((resolve, reject) => {
    const j = { msg, resolve, reject };
    if (prio) jobQueue.unshift(j); else jobQueue.push(j);
    dispatch();
  }).catch(e => {
    if (e && e.message === 'worker') { switchToLocal(); return runLocal(msg); }
    throw e;
  });
}

function switchToLocal() {
  if (ENGINE.mode === 'local') return;
  ENGINE.mode = 'local';
  for (const w of ENGINE.workers) try { w.terminate(); } catch (e) { /* */ }
  ENGINE.workers = [];
  // zadania wysłane już do workerów wracają z błędem 'worker' i run() powtórzy je lokalnie
  for (const [id, p] of waiting) { waiting.delete(id); p.reject(new Error('worker')); }
  for (const j of jobQueue.splice(0)) runLocal(j.msg).then(j.resolve, j.reject);
}

async function initEngine() {
  const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
  try {
    if (typeof Worker === 'undefined') throw new Error('no worker');
    ENGINE.workers = [startWorker()];
    ENGINE.mode = 'worker';
    const r = await Promise.race([run({ op: 'hello' }, true), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000))]);
    ENGINE.formats = r.formats;
    for (let i = 1; i < n; i++) ENGINE.workers.push(startWorker());
  } catch (e) {
    switchToLocal();
    try { ENGINE.formats = (await runLocal({ op: 'hello' })).formats; } catch (e2) { ENGINE.formats = ['jpeg', 'png']; }
  }
  ENGINE.size = ENGINE.mode === 'local' ? 1 : ENGINE.workers.length;
  document.documentElement.dataset.engine = ENGINE.mode;
  if (!ENGINE.formats.includes(S.global.format)) S.global.format = 'jpeg';
  renderPanel();
  pump();
}

/* HEIC – osobny worker z libheif, tworzony dopiero przy pierwszym HEIC, którego przeglądarka nie odczyta sama */
let heicWorker = null, heicSeq = 0, heicChain = Promise.resolve(), heicNotified = false;
const heicWaiting = new Map();
function heicDecode(file) {
  const job = heicChain.then(async () => {
    if (!heicWorker) {
      heicWorker = new Worker(new URL('./heic-worker.js', import.meta.url));
      heicWorker.onmessage = ev => { const p = heicWaiting.get(ev.data.id); if (p) { heicWaiting.delete(ev.data.id); p(ev.data); } };
    }
    const buf = await file.arrayBuffer();
    const id = ++heicSeq;
    const d = await new Promise(res => { heicWaiting.set(id, res); heicWorker.postMessage({ id, buf }, [buf]); });
    if (!d.ok) throw new Error(d.error || 'heic');
    if (d.blob) return d.blob;
    // przeglądarka bez OffscreenCanvas: surowe piksele → <canvas>
    const c = document.createElement('canvas');
    c.width = d.w; c.height = d.h;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(d.rgba), d.w, d.h), 0, 0);
    return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('encode'))), d.alpha ? 'image/png' : 'image/jpeg', 0.97));
  });
  heicChain = job.catch(() => {});
  return job;
}

/* ================= stan ================= */
const S = {
  global: E.defaults(),
  items: [],
  sel: null,
  scope: 'all',
  wantZip: false,
  wantOne: null
};
let idSeq = 0;
const cur = () => S.items.find(i => i.id === S.sel) || null;
const eff = it => (it && it.own) || S.global;
const wantKey = it => E.settingsKey(eff(it));
const isDone = it => it.ok && it.res && it.resKey === wantKey(it);
const shown = () => (S.scope === 'one' && cur() ? (cur().own || S.global) : S.global);
function editTarget() {
  const it = cur();
  if (S.scope === 'one' && it) { if (!it.own) it.own = E.clone(S.global); return it.own; }
  return S.global;
}

const ACCEPT_EXT = /\.(jpe?g|jfif|png|webp|avif|gif|heic|heif)$/i;
const isImageFile = f => /^image\//.test(f.type) || ACCEPT_EXT.test(f.name || '');

async function addFiles(list) {
  const files = [...list].filter(isImageFile);
  const skipped = list.length - files.length;
  if (skipped > 0) toast(t('skipped', { n: skipped }));
  if (!files.length) return;
  const fresh = files.map(f => ({
    id: ++idSeq, file: f, src: f, name: f.name || ('image-' + idSeq + '.png'), size: f.size,
    kind: '', status: 'probe', ok: false, own: null, res: null, resKey: '', jobKey: null
  }));
  S.items.push(...fresh);
  document.body.classList.add('has-files');
  if (!S.sel) select(fresh[0].id, false);
  renderList();
  renderAll();
  for (const it of fresh) probe(it);
}

async function probe(it) {
  try {
    const head = new Uint8Array(await it.file.slice(0, 64).arrayBuffer());
    it.kind = E.sniff(head) || (/\.hei[cf]$/i.test(it.name) ? 'heic' : '');
    if (!['jpeg', 'png', 'webp', 'gif', 'avif', 'heic'].includes(it.kind)) {
      // nieznany nagłówek – spróbujmy mimo to (np. JPEG z dziwnym początkiem); dekoder zdecyduje
      it.kind = it.kind || (it.file.type || '').replace('image/', '');
    }
    let r = await run({ op: 'probe', file: it.file });
    if (!S.items.includes(it)) return;
    if (r.error === 'decode' && it.kind === 'heic') {
      it.status = 'heic';
      renderItem(it);
      if (!heicNotified) { heicNotified = true; toast(t('heicLoading')); }
      it.src = await heicDecode(it.file);
      it.viaHeif = true;
      if (!S.items.includes(it)) return;
      r = await run({ op: 'probe', file: it.file, src: it.src });
    }
    if (r.error) throw new Error(r.error);
    Object.assign(it, { w: r.w, h: r.h, alpha: r.alpha, exif: r.exif, ok: true, status: 'ready' });
    it.thumbURL = URL.createObjectURL(r.thumb);
  } catch (e) {
    it.status = 'error';
    it.err = it.kind === 'heic' ? t('errHeic') : t('errDecode');
  }
  if (!S.items.includes(it)) return;
  renderItem(it);
  if (it.id === S.sel) renderDetail();
  renderPanel(); // np. pokazanie koloru tła, gdy doszedł plik z przezroczystością
  renderSummary();
  pump();
}

function removeItem(id) {
  const i = S.items.findIndex(x => x.id === id);
  if (i < 0) return;
  const it = S.items[i];
  S.items.splice(i, 1);
  for (const u of [it.thumbURL, it.beforeURL, it.res && it.res.url]) if (u) URL.revokeObjectURL(u);
  if (S.sel === id) {
    const nx = S.items[i] || S.items[i - 1];
    S.sel = null;
    if (nx) select(nx.id, false);
  }
  if (!S.items.length) clearAll();
  else { renderList(); renderAll(); pump(); }
}

function clearAll() {
  for (const it of S.items) for (const u of [it.thumbURL, it.beforeURL, it.res && it.res.url]) if (u) URL.revokeObjectURL(u);
  S.items = [];
  S.sel = null;
  S.scope = 'all';
  S.wantZip = false;
  S.wantOne = null;
  jobQueue.length = 0;
  document.body.classList.remove('has-files');
  renderList();
  renderAll();
}

function select(id, scroll = true) {
  S.sel = id;
  const it = cur();
  S.scope = it && it.own ? 'one' : 'all';
  for (const li of $$('#list .it')) li.setAttribute('aria-current', String(+li.dataset.id === id));
  renderDetail();
  renderPanel();
  pump();
  if (scroll && matchMedia('(max-width:980px)').matches) $('#detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ================= kolejka przetwarzania ================= */
let active = 0;
function nextItem() {
  const need = it => it.ok && !it.jobKey && it.resKey !== wantKey(it);
  const c = cur();
  if (c && need(c)) return c;
  return S.items.find(need) || null;
}

function pump() {
  if (ENGINE.mode === 'pending') return;
  while (active < (ENGINE.size || 1)) {
    const it = nextItem();
    if (!it) break;
    const key = wantKey(it), s = E.clone(eff(it));
    it.jobKey = key;
    active++;
    renderItem(it);
    run({ op: 'process', src: it.src, file: it.file, settings: s }, it.id === S.sel)
      .then(r => {
        if (!S.items.includes(it)) return;
        if (key !== wantKey(it)) return; // ustawienia zmieniły się w trakcie – policzymy jeszcze raz
        if (it.res && it.res.url) URL.revokeObjectURL(it.res.url);
        if (r.error) { it.res = { error: r.error }; }
        else { r.url = URL.createObjectURL(r.blob); it.res = r; }
        it.resKey = key;
      })
      .catch(() => {
        if (!S.items.includes(it) || key !== wantKey(it)) return;
        it.res = { error: 'process' };
        it.resKey = key;
      })
      .finally(() => {
        it.jobKey = null;
        active--;
        if (S.items.includes(it)) {
          renderItem(it);
          if (it.id === S.sel) renderDetail();
        }
        renderSummary();
        afterJob();
        pump();
      });
  }
  renderProgress();
}

function settingsChanged() {
  // tylko pliki, których ustawienia się zmieniły, będą liczone od nowa (klucz ustawień ≠ klucz wyniku)
  renderPanel();
  for (const it of S.items) renderItem(it);
  renderDetail();
  renderSummary();
  clearTimeout(settingsChanged.tm);
  settingsChanged.tm = setTimeout(pump, 120);
  renderProgress();
}

function progressCounts() {
  const ok = S.items.filter(i => i.ok);
  const pending = S.items.filter(i => i.status === 'probe' || i.status === 'heic').length;
  const done = ok.filter(isDone).length;
  return { total: ok.length + pending, done, pending };
}

function renderProgress() {
  const { total, done } = progressCounts();
  const show = S.items.length > 0 && done < total;
  $('#prog').hidden = !show;
  if (show) {
    $('#prog-bar').max = total;
    $('#prog-bar').value = done;
    $('#prog-t').textContent = done + ' / ' + total;
  }
  const z = $('#zip');
  z.disabled = !S.items.some(i => i.ok);
  z.querySelector('span').textContent = S.wantZip ? t('zipWaiting') : t('zipBtn', { n: S.items.filter(i => i.ok).length });
}

function afterJob() {
  const { total, done } = progressCounts();
  renderProgress();
  if (S.wantOne) {
    const it = S.items.find(i => i.id === S.wantOne);
    if (!it) S.wantOne = null;
    else if (isDone(it)) { S.wantOne = null; downloadOne(it); }
  }
  if (S.wantZip && done >= total) { S.wantZip = false; makeZip(); }
}

/* ================= eksport ================= */
function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const outNameOf = it => E.outName(it.name, E.FORMATS[eff(it).format].ext);

function downloadOne(it) {
  if (!it || !it.ok) return;
  if (!isDone(it)) { S.wantOne = it.id; toast(t('waitOne')); pump(); return; }
  if (it.res.error) { toast(t('errProcess')); return; }
  saveBlob(it.res.blob, outNameOf(it));
}

async function makeZip() {
  const ready = S.items.filter(i => isDone(i) && !i.res.error);
  if (!ready.length) { toast(t('nothing')); renderProgress(); return; }
  const names = E.uniqueNames(ready.map(outNameOf));
  const z = $('#zip');
  z.disabled = true;
  z.querySelector('span').textContent = t('zipMaking');
  try {
    const { blob } = await run({ op: 'zip', files: ready.map((it, i) => ({ name: names[i], blob: it.res.blob })) }, true);
    saveBlob(blob, 'PixTrim.zip');
    const failed = S.items.filter(i => !i.ok || (i.res && i.res.error)).length;
    toast(failed ? t('zipDonePart', { n: ready.length, f: failed }) : t('zipDone', { n: ready.length }));
  } catch (e) {
    toast(t('errZip'));
  }
  renderProgress();
}

$('#zip').addEventListener('click', () => {
  if (!S.items.some(i => i.ok)) return;
  const { total, done } = progressCounts();
  if (done < total) { S.wantZip = true; renderProgress(); pump(); return; }
  makeZip();
});
$('#d-dl').addEventListener('click', () => downloadOne(cur()));

/* ================= lista ================= */
function itemMeta(it) {
  if (it.status === 'probe') return '<span class="spin" aria-hidden="true"></span>' + esc(t('reading'));
  if (it.status === 'heic') return '<span class="spin" aria-hidden="true"></span>' + esc(t('heicDecoding'));
  if (it.status === 'error') return '<span class="bad">' + esc(it.err) + '</span>';
  let s = '<span>' + dims(it.w, it.h) + ' · ' + fmtBytes(it.size) + '</span>';
  if (isDone(it) && !it.res.error) {
    const p = pctChange(it.size, it.res.blob.size);
    s += '<span class="res">→ ' + fmtBytes(it.res.blob.size) + '</span>';
    if (p != null) s += p <= 0 ? '<span class="save">' + (p === 0 ? '0' : '−' + Math.abs(p)) + '%</span>' : '<span class="grow">+' + p + '%</span>';
    if (it.res.fit === false) s += '<span class="bad">' + esc(t('notFit')) + '</span>';
  } else if (it.res && it.res.error && it.resKey === wantKey(it)) {
    s += '<span class="bad">' + esc(t('errProcess')) + '</span>';
  } else {
    s += '<span><span class="spin" aria-hidden="true"></span>' + esc(it.jobKey ? t('working') : t('queued')) + '</span>';
  }
  return s;
}
function itemChips(it) {
  let s = '';
  if (it.exif && it.exif.gps) s += '<span class="chip gps"><svg aria-hidden="true"><use href="#i-pin"/></svg>GPS</span>';
  if (it.kind === 'heic') s += '<span class="chip">HEIC</span>';
  if (it.own) s += '<span class="chip own">' + esc(t('ownShort')) + '</span>';
  return s;
}
function itemHTML(it) {
  const th = it.thumbURL ? '<img class="it-th" src="' + it.thumbURL + '" alt="">' : '<span class="it-th ph" aria-hidden="true"></span>';
  return '<button type="button" class="it-sel">' + th +
    '<span class="it-txt"><span class="it-n">' + esc(it.name) + '</span><span class="it-m">' + itemMeta(it) + '</span><span class="it-m">' + itemChips(it) + '</span></span></button>' +
    '<button type="button" class="icon-btn danger it-rm" aria-label="' + esc(t('remove', { name: it.name })) + '" title="' + esc(t('removeT')) + '"><svg><use href="#i-x"/></svg></button>';
}
function renderList() {
  const ul = $('#list');
  ul.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const it of S.items) {
    const li = document.createElement('li');
    li.className = 'it';
    li.dataset.id = it.id;
    li.setAttribute('aria-current', String(it.id === S.sel));
    li.innerHTML = itemHTML(it);
    frag.append(li);
  }
  ul.append(frag);
  $('#list-card').hidden = !S.items.length;
  $('#count').textContent = S.items.length;
}
function renderItem(it) {
  const li = $('#list .it[data-id="' + it.id + '"]');
  if (!li) return;
  const html = itemHTML(it);
  if (li._h !== html) { li.innerHTML = html; li._h = html; }
}
$('#list').addEventListener('click', e => {
  const li = e.target.closest('.it');
  if (!li) return;
  const id = +li.dataset.id;
  if (e.target.closest('.it-rm')) removeItem(id);
  else if (e.target.closest('.it-sel')) select(id);
});
$('#clear').addEventListener('click', () => { if (confirm(t('clearQ'))) clearAll(); });

function renderSummary() {
  const done = S.items.filter(i => isDone(i) && !i.res.error);
  const el = $('#sum'), tot = $('#total');
  if (!done.length) { el.textContent = ''; tot.textContent = ''; return; }
  const a = done.reduce((s, i) => s + i.size, 0), b = done.reduce((s, i) => s + i.res.blob.size, 0);
  const p = pctChange(a, b);
  const txt = t('sum', { n: done.length, a: fmtBytes(a), b: fmtBytes(b), p: (p <= 0 ? '−' + Math.abs(p) : '+' + p) + '%' });
  el.textContent = txt;
  tot.textContent = txt;
}

/* ================= szczegóły i porównanie ================= */
function renderDetail() {
  const it = cur();
  const box = $('#detail');
  box.hidden = !it;
  if (!it) return;
  $('#d-name').textContent = it.name;
  $('#d-name').title = it.name;
  $('#d-own').hidden = !it.own;
  $('#d-custom').hidden = !!it.own || !it.ok;
  $('#d-dl').disabled = !it.ok;
  const outName = it.ok ? outNameOf(it) : '';
  $('#d-dl span').textContent = it.ok ? t('dlName', { name: outName }) : t('dlOneShort');

  const before = $('#cmp-before'), after = $('#cmp-after');
  if (it.ok && !it.beforeURL) it.beforeURL = URL.createObjectURL(it.src);
  if (it.beforeURL && before.getAttribute('src') !== it.beforeURL) before.src = it.beforeURL;
  if (!it.beforeURL) before.removeAttribute('src');
  const res = it.res && !it.res.error ? it.res : null;
  if (res && after.getAttribute('src') !== res.url) after.src = res.url;
  if (!res) after.removeAttribute('src');
  before.alt = t('altBefore', { name: it.name });
  after.alt = t('altAfter', { name: it.name });
  $('#cmp-busy').hidden = !((it.ok && !isDone(it)) || it.status === 'probe' || it.status === 'heic');

  // statystyki
  const st = [];
  if (it.ok) {
    st.push('<span class="st">' + esc(t('before')) + '<b>' + fmtBytes(it.size) + '</b>' + dims(it.w, it.h) + ' · ' + esc((it.kind || '?').toUpperCase()) + '</span>');
    if (res) {
      const p = pctChange(it.size, res.blob.size);
      const f = E.FORMATS[eff(it).format];
      st.push('<span class="st">' + esc(t('after')) + '<b>' + fmtBytes(res.blob.size) + '</b>' + dims(res.w, res.h) + ' · ' + f.label + (res.quality != null ? ' · ' + esc(t('qShort', { q: res.quality })) : '') + '</span>');
      if (p != null) st.push('<span class="st">' + esc(p <= 0 ? t('saved') : t('grew')) + '<b class="' + (p <= 0 ? 'save' : 'grow') + '">' + (p <= 0 ? '−' + Math.abs(p) : '+' + p) + '%</b>' + fmtBytes(Math.abs(it.size - res.blob.size)) + '</span>');
    }
  }
  $('#d-stats').innerHTML = st.join('');

  // komunikaty
  const notes = [];
  const note = (cls, html) => notes.push('<p class="note ' + cls + '"><span>' + html + '</span></p>');
  if (it.status === 'error') note('bad', esc(it.err));
  if (it.res && it.res.error && it.resKey === wantKey(it)) note('bad', esc(t('errProcess')));
  if (res && eff(it).mode === 'target') {
    const lim = fmtBytes(E.targetBytes(eff(it).target, eff(it).unit));
    if (res.fit === false) note('bad', esc(t('fitFail', { lim, min: fmtBytes(res.blob.size), w: nf(res.w), h: nf(res.h) })));
    else note('good', esc(t(res.scaled ? 'fitScaled' : 'fitOk', { lim, q: res.quality ?? '–', w: nf(res.w), h: nf(res.h) })));
  }
  if (res && eff(it).mode === 'quality' && res.blob.size > it.size && !(eff(it).resize.on && eff(it).resize.enlarge)) note('', esc(t('grewNote')));
  if (res && !eff(it).strip) {
    if (res.kept) note('info', esc(t('keptMeta')));
    else note('', esc(eff(it).format === 'jpeg' ? t('keptNone') : t('keptOnlyJpg')));
  }
  if (it.viaHeif) note('info', esc(t('viaHeif')));
  $('#d-notes').innerHTML = notes.join('');

  renderExif(it);
}

function renderExif(it) {
  const box = $('#d-exif');
  if (!it.ok) { box.innerHTML = ''; return; }
  const x = it.exif;
  if (!x || !x.any) { box.innerHTML = '<p class="hint top">' + esc(t('exifNone')) + '</p>'; return; }
  const rows = [];
  const row = (k, v, cls = '') => { if (v) rows.push('<dt>' + esc(t(k)) + '</dt><dd' + (cls ? ' class="' + cls + '"' : '') + '>' + v + '</dd>'); };
  if (x.gps) {
    const { lat, lon } = x.gps;
    const url = 'https://www.openstreetmap.org/?mlat=' + lat + '&mlon=' + lon + '#map=16/' + lat + '/' + lon;
    row('exGps', esc(nf(lat, 5) + ', ' + nf(lon, 5)) + '<br><a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(t('exMap')) + ' <svg aria-hidden="true"><use href="#i-ext"/></svg></a>', 'gps');
  }
  row('exCamera', esc(x.camera));
  row('exLens', esc(x.lens));
  row('exDate', esc(fmtDate(x.date)));
  row('exSoftware', esc(x.software));
  row('exArtist', esc(x.artist));
  if (x.orientation && x.orientation !== 1) row('exOrient', esc(t('exOrientV', { o: x.orientation })));
  row('exOther', esc(t('exCount', { n: x.count, b: x.blocks.join(', ') })));
  const s = eff(it).strip;
  box.innerHTML = '<dl class="exif">' + rows.join('') + '</dl>' +
    '<p class="note ' + (s ? 'good' : '') + '"><span>' + esc(s ? (x.gps ? t('exWillStripGps') : t('exWillStrip')) : t('exWillKeep')) + '</span></p>';
}

// porównanie: przeciąganie myszą / palcem + suwak z klawiatury
(() => {
  const cmp = $('#cmp'), r = $('#cmp-r');
  const setX = p => { p = Math.max(0, Math.min(100, p)); cmp.style.setProperty('--x', p + '%'); r.value = Math.round(p); };
  let drag = false;
  const at = e => { const b = cmp.getBoundingClientRect(); return (e.clientX - b.left) / b.width * 100; };
  cmp.addEventListener('pointerdown', e => { if (e.button > 0) return; drag = true; cmp.setPointerCapture(e.pointerId); setX(at(e)); });
  cmp.addEventListener('pointermove', e => { if (drag) setX(at(e)); });
  const end = () => { drag = false; };
  cmp.addEventListener('pointerup', end);
  cmp.addEventListener('pointercancel', end);
  r.addEventListener('input', () => setX(+r.value));
  setX(50);
})();

$('#d-custom').addEventListener('click', () => {
  const it = cur();
  if (!it) return;
  S.scope = 'one';
  editTarget();
  settingsChanged();
  $('#panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

/* ================= panel ustawień ================= */
const RS_PRESETS = {
  fhd: { by: 'px', w: 1920, h: 1920, lock: true },
  hd: { by: 'px', w: 1280, h: 1280, lock: true },
  avatar: { by: 'px', w: 512, h: 512, lock: false, crop: true },
  ig: { by: 'px', w: 1080, h: '', lock: true }
};

function setRangeFill(el) {
  const p = (el.value - el.min) / (el.max - el.min) * 100;
  el.style.setProperty('--p', p + '%');
}

function renderPanel() {
  const it = cur();
  const panel = $('#panel');
  panel.hidden = !S.items.length;
  if (!S.items.length) return;
  if (S.scope === 'one' && !it) S.scope = 'all';
  const s = shown();
  const own = S.scope === 'one';
  panel.classList.toggle('own', own);

  // zakres ustawień
  $$('input[name=scope]').forEach(r => { r.checked = r.value === S.scope; r.disabled = r.value === 'one' && !(it && it.ok); });
  $('#scope-name').textContent = it ? it.name : '–';
  const nOwn = S.items.filter(i => i.own).length;
  $('#scope-info').textContent = own ? t('scopeOneInfo') : (nOwn ? t('scopeAllInfoOwn', { n: nOwn }) : (S.items.length > 1 ? t('scopeAllInfo') : ''));
  $('#scope-reset').hidden = !(own && it && it.own);

  // format
  $('#fmt-avif').hidden = !ENGINE.formats.includes('avif');
  $$('input[name=fmt]').forEach(r => { r.checked = r.value === s.format; r.disabled = !ENGINE.formats.includes(r.value) && ENGINE.mode !== 'pending'; });
  const f = E.FORMATS[s.format];
  const scopeItems = own ? [it] : S.items.filter(i => !i.own);
  const anyAlpha = scopeItems.some(i => i && i.alpha);
  $('#bg-row').hidden = !(s.format === 'jpeg' && anyAlpha);
  $('#bg').value = s.bg;
  $('#fmt-note').textContent = s.format === 'jpeg' && anyAlpha ? t('jpgAlpha') : (s.format === 'png' ? t('pngInfo') : '');

  // kompresja
  $$('input[name=mode]').forEach(r => { r.checked = r.value === s.mode; });
  $('#q-row').hidden = s.mode !== 'quality' || !f.lossy;
  $('#png-note').hidden = f.lossy || s.mode !== 'quality';
  $('#q').value = s.quality;
  $('#q-o').textContent = s.quality;
  setRangeFill($('#q'));
  $('#t-row').hidden = s.mode !== 'target';
  if (document.activeElement !== $('#t-val')) $('#t-val').value = s.target;
  $('#t-unit').value = s.unit;
  $('#t-hint').textContent = f.lossy ? t('tHintLossy') : t('tHintPng');

  // rozmiar
  const r = s.resize;
  $('#rs-on').checked = r.on;
  $('#rs-box').hidden = !r.on;
  $$('input[name=rsby]').forEach(x => { x.checked = x.value === r.by; });
  $('#rs-px-row').hidden = r.by !== 'px';
  $('#rs-pct-row').hidden = r.by !== 'pct';
  if (document.activeElement !== $('#rs-w')) $('#rs-w').value = r.w;
  if (document.activeElement !== $('#rs-h')) $('#rs-h').value = r.h;
  const lk = $('#rs-lock');
  lk.setAttribute('aria-pressed', String(r.lock));
  lk.querySelector('use').setAttribute('href', r.lock ? '#i-lock' : '#i-unlock');
  $('#rs-crop-l').hidden = r.lock || !(r.w && r.h);
  $('#rs-crop').checked = r.crop;
  $('#rs-pct').value = r.pct;
  $('#rs-pct-o').textContent = r.pct + '%';
  setRangeFill($('#rs-pct'));
  $('#rs-enlarge').checked = r.enlarge;
  $('#rs-info').innerHTML = resizeInfo(s, it);

  // metadane
  $('#strip').checked = s.strip;
  $('#strip-info').textContent = s.strip ? t('stripOn') : (s.format === 'jpeg' ? t('stripOffJpg') : t('stripOffOther'));

  renderProgress();
}

function resizeInfo(s, it) {
  const r = s.resize;
  if (!r.on) return '';
  const parts = [];
  if (r.by === 'px') {
    const W = +r.w || 0, H = +r.h || 0;
    if (!W && !H) parts.push(esc(t('rsEmpty')));
    else if (r.lock || !W || !H) parts.push(esc(t('rsBox', { w: W ? nf(W) : '∞', h: H ? nf(H) : '∞' })));
    else parts.push(esc(t(r.crop ? 'rsExactCrop' : 'rsExact', { w: nf(W), h: nf(H) })));
  } else if (r.pct > 100 && !r.enlarge) parts.push(esc(t('rsNoEnlarge')));
  if (it && it.ok) {
    const d = E.targetSize(it.w, it.h, r);
    parts.push('<b>' + esc(t('rsFor', { name: it.name })) + '</b> ' + dims(it.w, it.h) + ' → ' + dims(d.w, d.h) + ' px');
  }
  return parts.join('<br>');
}

function bind() {
  const change = fn => () => { fn(editTarget()); settingsChanged(); };
  $$('input[name=scope]').forEach(r => r.addEventListener('change', () => {
    S.scope = r.value;
    if (S.scope === 'one') editTarget();
    settingsChanged();
  }));
  $('#scope-reset').addEventListener('click', () => {
    const it = cur();
    if (it) it.own = null;
    S.scope = 'all';
    settingsChanged();
    toast(t('scopeResetDone'));
  });
  $$('input[name=fmt]').forEach(r => r.addEventListener('change', change(s => { s.format = r.value; })));
  $('#bg').addEventListener('input', change(s => { s.bg = $('#bg').value; }));
  $$('[data-bg]').forEach(b => b.addEventListener('click', change(s => { s.bg = b.dataset.bg; })));
  $$('input[name=mode]').forEach(r => r.addEventListener('change', change(s => { s.mode = r.value; })));
  $('#q').addEventListener('input', change(s => { s.quality = +$('#q').value; }));
  $('#t-val').addEventListener('input', () => {
    const v = $('#t-val').value;
    if (E.targetBytes(v, 'KB') > 0) { editTarget().target = +String(v).replace(',', '.'); settingsChanged(); }
  });
  $('#t-val').addEventListener('change', () => { $('#t-val').value = shown().target; });
  $('#t-unit').addEventListener('change', change(s => { s.unit = $('#t-unit').value; }));
  $$('[data-t]').forEach(b => b.addEventListener('click', change(s => { const [v, u] = b.dataset.t.split(','); s.target = +v; s.unit = u; s.mode = 'target'; })));
  $('#rs-on').addEventListener('change', change(s => { s.resize.on = $('#rs-on').checked; }));
  $$('input[name=rsby]').forEach(r => r.addEventListener('change', change(s => { s.resize.by = r.value; })));
  const num = el => { const v = Math.round(+el.value); return v > 0 ? Math.min(v, 20000) : ''; };
  $('#rs-w').addEventListener('input', change(s => { s.resize.w = num($('#rs-w')); }));
  $('#rs-h').addEventListener('input', change(s => { s.resize.h = num($('#rs-h')); }));
  $('#rs-lock').addEventListener('click', change(s => { s.resize.lock = !s.resize.lock; }));
  $('#rs-crop').addEventListener('change', change(s => { s.resize.crop = $('#rs-crop').checked; }));
  $('#rs-pct').addEventListener('input', change(s => { s.resize.pct = +$('#rs-pct').value; }));
  $('#rs-enlarge').addEventListener('change', change(s => { s.resize.enlarge = $('#rs-enlarge').checked; }));
  $$('[data-rs]').forEach(b => b.addEventListener('click', change(s => { Object.assign(s.resize, RS_PRESETS[b.dataset.rs], { on: true }); })));
  $('#strip').addEventListener('change', change(s => { s.strip = $('#strip').checked; }));
}

function renderAll() {
  renderPanel();
  for (const it of S.items) renderItem(it);
  renderDetail();
  renderSummary();
  renderProgress();
}

/* ================= wejście: wybór, przeciąganie, wklejanie ================= */
const fileInput = $('#file');
$('#pick').addEventListener('click', e => { e.stopPropagation(); fileInput.click(); });
$('#drop').addEventListener('click', e => { if (!e.target.closest('button')) fileInput.click(); });
fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });

let dragDepth = 0;
const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $('#drop-overlay').hidden = false; });
addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; $('#drop-overlay').hidden = true; } });
addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $('#drop-overlay').hidden = true;
  addFiles(e.dataTransfer.files);
});
addEventListener('paste', e => {
  const files = [...(e.clipboardData ? e.clipboardData.files : [])];
  if (!files.length) return;
  const named = files.map((f, i) => (f.name && f.name !== 'image.png') ? f : new File([f], t('pasteName', { n: i + 1 }) + '.' + ((f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')), { type: f.type }));
  addFiles(named);
});

/* ================= start ================= */
bind();
applyLang();
initEngine();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// dla testów automatycznych
window.PixTrim = { S, E, ENGINE, EN, t, lang: () => LANG };
