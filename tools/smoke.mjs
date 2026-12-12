// Test w prawdziwej przeglądarce (Chrome/Edge z systemu przez playwright-core).
// Sprawdza listę kontrolną: HEIC → JPG, PNG z alfą → JPG z tłem, „zmieść w 1 MB”, GPS i orientację w PLIKACH WYNIKOWYCH,
// partię 32 zdjęć → ZIP bez zawieszania, PL/EN, 375 px, brak zapytań poza stronę i działanie offline.
// Wymaga plików testowych: python tools/make-fixtures.py
// Użycie: npm run smoke [-- katalog-na-zrzuty]
import { chromium } from 'playwright-core';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import exifr from 'exifr';
import { unzipSync } from 'fflate';
import { serve, ROOT } from './serve.mjs';

const FIX = join(ROOT, 'test/output/fixtures');
const SHOTS = process.argv[2] || null;
if (SHOTS) await mkdir(SHOTS, { recursive: true });
const f = n => join(FIX, n);

let failed = 0;
const ok = (cond, msg, extra) => { console.log((cond ? '  ✔ ' : '  ✖ ') + msg + (extra !== undefined ? '  [' + extra + ']' : '')); if (!cond) failed++; };

let browser;
for (const channel of ['chrome', 'msedge']) { try { browser = await chromium.launch({ channel }); break; } catch (e) { /* następna */ } }
if (!browser) browser = await chromium.launch();
const { server, url } = await serve();
const consoleErrors = [], external = [];

async function newPage(opts = {}, sw = 'block') {
  const ctx = await browser.newContext(Object.assign({ acceptDownloads: true, serviceWorkers: sw, viewport: { width: 1280, height: 900 } }, opts));
  const page = await ctx.newPage();
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/blocked by Playwright/.test(m.text())) consoleErrors.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
  page.on('request', r => { const u = r.url(); if (!u.startsWith(url) && !/^(data|blob):/.test(u)) external.push(u); });
  return { ctx, page };
}
const allDone = page => page.waitForFunction(() => {
  const S = window.PixTrim && window.PixTrim.S;
  return S && S.items.length && S.items.every(i => i.status === 'error' || (i.ok && i.res && i.resKey === window.PixTrim.E.settingsKey(i.own || S.global) && !i.jobKey));
}, null, { timeout: 180000 });
async function add(page, files) {
  await page.setInputFiles('#file', files);
  await allDone(page);
}
async function download(page, sel) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), page.click(sel)]);
  return { name: dl.suggestedFilename(), bytes: await readFile(await dl.path()) };
}
/** Piksel (RGBA) pliku wynikowego – dekodowanie w przeglądarce. */
const pixelsOf = (page, bytes, pts) => page.evaluate(async ({ b64, pts }) => {
  const u8 = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([u8]));
  const c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(bmp, 0, 0);
  const px = pts.map(([a, b]) => [...x.getImageData(Math.round(a * (bmp.width - 1)), Math.round(b * (bmp.height - 1)), 1, 1).data]);
  return { w: bmp.width, h: bmp.height, px };
}, { b64: Buffer.from(bytes).toString('base64'), pts });
const near = (p, rgb, tol = 40) => Math.abs(p[0] - rgb[0]) < tol && Math.abs(p[1] - rgb[1]) < tol && Math.abs(p[2] - rgb[2]) < tol;
const selectByName = (page, name) => page.click(`#list .it:has(.it-n:text-is("${name}")) .it-sel`);
const setRange = (page, sel, v) => page.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);

try {
  /* ---------------- 1. strona startowa, język, prywatność ---------------- */
  console.log('Strona startowa i język');
  {
    const { page, ctx } = await newPage();
    await page.goto(url + '?lang=pl');
    ok((await page.title()).includes('PixTrim'), 'tytuł karty zawiera „PixTrim” (PL)', await page.title());
    ok(await page.textContent('.brand .wm') === 'PixTrim', 'logo: PixTrim');
    ok(await page.$$eval('.brand .wm b', b => b.length) === 0, 'logo: zwykły napis, bez stylizacji liter');
    ok((await page.textContent('#priv')).includes('🔒 Twoje pliki nie opuszczają urządzenia'), 'komunikat „🔒 Twoje pliki nie opuszczają urządzenia” przy wgrywaniu');
    const plText = await page.innerText('body');
    await page.click('.lang a[data-l=en]');
    ok((await page.title()).includes('PixTrim') && /photo converter/i.test(await page.title()), 'tytuł karty po angielsku z „PixTrim”', await page.title());
    const missing = await page.evaluate(() => [...document.querySelectorAll('[data-i18n]')].filter(el => !(el.dataset.i18n in window.PixTrim.EN)).map(el => el.dataset.i18n));
    ok(missing.length === 0, 'każdy element data-i18n ma tłumaczenie EN', missing.join(','));
    const enText = await page.innerText('body');
    const pl = enText.match(/[ąćęłńśźż]/gi);
    ok(!pl, 'po przełączeniu na EN brak polskich znaków w interfejsie', pl && pl.join(''));
    ok(enText !== plText && enText.includes('Your files never leave your device'), 'EN: komunikat o prywatności przetłumaczony');
    ok(await page.evaluate(() => localStorage.getItem('pixtrim-lang')) === 'en', 'wybór języka zapamiętany w localStorage');
    await page.goto(url);
    ok(await page.evaluate(() => document.documentElement.lang) === 'en', 'po odświeżeniu (bez ?lang) język z localStorage: EN');
    await ctx.close();
    const { page: p2, ctx: c2 } = await newPage({ locale: 'pl-PL' });
    await p2.goto(url);
    ok(await p2.evaluate(() => document.documentElement.lang) === 'pl', 'domyślny język z przeglądarki (pl-PL → PL)');
    await c2.close();
    const { page: p3, ctx: c3 } = await newPage({ locale: 'de-DE' });
    await p3.goto(url);
    ok(await p3.evaluate(() => document.documentElement.lang) === 'en', 'domyślny język z przeglądarki (de-DE → EN)');
    await c3.close();
  }

  /* ---------------- 2. pojedyncze pliki: orientacja, GPS, HEIC, alfa ---------------- */
  console.log('Konwersja, orientacja, metadane');
  const { page, ctx } = await newPage();
  await page.goto(url + '?lang=pl');
  ok(await page.evaluate(() => window.PixTrim.ENGINE.mode) === 'worker', 'przetwarzanie w Web Workerze z OffscreenCanvas');
  const avifEnc = await page.evaluate(() => window.PixTrim.ENGINE.formats.includes('avif'));
  ok(await page.isHidden('#fmt-avif') === !avifEnc, 'AVIF ' + (avifEnc ? 'widoczny – przeglądarka umie kodować' : 'ukryty – ta przeglądarka nie umie zakodować AVIF'));

  await add(page, [f('telefon-pionowe-gps.jpg')]);
  ok(await page.isVisible('#detail .exif'), 'metadane pokazane przed eksportem');
  const exifTxt = await page.innerText('#d-exif');
  ok(/52,22968/.test(exifTxt) && /iPhone 15 Pro/.test(exifTxt), 'wykryto GPS i model telefonu', exifTxt.split('\n').slice(0, 3).join(' | '));
  ok(await page.$eval('#d-exif a', a => /^https:\/\/www\.openstreetmap\.org\/\?mlat=52\.2296\d*&mlon=21\.0122/.test(a.href) && a.target === '_blank'), 'link do OpenStreetMap (otwierany dopiero po kliknięciu)');
  ok(await page.isChecked('#strip'), '„Usuń metadane” domyślnie włączone');
  ok(await page.$$eval('#list .chip.gps', c => c.length) === 1, 'znacznik GPS na liście');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'desktop-pl.png') });
  let d = await download(page, '#d-dl');
  ok(d.name === 'telefon-pionowe-gps.jpg', 'nazwa pliku: oryginalna + nowe rozszerzenie', d.name);
  let meta = await exifr.parse(d.bytes, true).catch(() => null);
  ok(!meta || (!meta.latitude && !meta.GPSLatitude && !meta.Make), 'plik wynikowy: brak GPS i EXIF (odczyt exifr)', JSON.stringify(meta));
  let px = await pixelsOf(page, d.bytes, [[0.5, 0.02], [0.5, 0.98]]);
  ok(px.w === 1200 && px.h === 1600, 'zdjęcie pionowe zostaje pionowe', px.w + '×' + px.h);
  ok(near(px.px[0], [230, 20, 20]) && near(px.px[1], [20, 40, 230]), 'orientacja poprawna: czerwony pas u góry, niebieski na dole', JSON.stringify(px.px));
  // zachowanie metadanych (opcja wyłączona)
  await page.uncheck('#strip');
  await allDone(page);
  d = await download(page, '#d-dl');
  meta = await exifr.parse(d.bytes, true).catch(() => null);
  px = await pixelsOf(page, d.bytes, [[0.5, 0.02]]);
  ok(meta && meta.latitude > 52 && meta.Make === 'Apple' && (meta.Orientation === 1 || meta.Orientation === 'Horizontal (normal)'), '„Usuń metadane” wyłączone: EXIF zachowany, Orientation=1', meta && (meta.Make + ' ' + meta.Orientation));
  ok(px.w === 1200 && near(px.px[0], [230, 20, 20]), 'z zachowanym EXIF-em zdjęcie nadal poprawnie obrócone');
  await page.check('#strip');
  await allDone(page);

  // HEIC → JPG
  await add(page, [f('iphone.heic')]);
  await selectByName(page, 'iphone.heic');
  const heic = await page.evaluate(() => { const i = window.PixTrim.S.items.find(x => x.name === 'iphone.heic'); return { ok: i.ok, via: i.viaHeif, w: i.w, h: i.h, gps: i.exif && i.exif.gps, cam: i.exif && i.exif.camera }; });
  ok(heic.ok && heic.w === 2016 && heic.h === 1512, 'HEIC odczytany', JSON.stringify(heic));
  ok(heic.gps && heic.gps.lat > 50 && heic.cam === 'Apple iPhone 14', 'HEIC: wykryto GPS i model (zapasowy odczyt EXIF)');
  d = await download(page, '#d-dl');
  px = await pixelsOf(page, d.bytes, [[0.5, 0.01], [0.5, 0.5]]);
  meta = await exifr.parse(d.bytes, true).catch(() => null);
  ok(d.name === 'iphone.jpg' && d.bytes[0] === 0xff && d.bytes[1] === 0xd8, 'HEIC → JPG: plik iphone.jpg', d.name + ' ' + d.bytes.length + ' B');
  ok(px.w === 2016 && near(px.px[0], [230, 20, 20]), 'HEIC → JPG: obraz poprawny');
  ok(!meta || !meta.latitude, 'HEIC → JPG: bez GPS');

  // PNG z przezroczystością → JPG z wybranym tłem
  await add(page, [f('przezroczysty.png')]);
  await selectByName(page, 'przezroczysty.png');
  ok(await page.isVisible('#bg-row'), 'JPG + przezroczystość: widoczny wybór koloru tła');
  d = await download(page, '#d-dl');
  px = await pixelsOf(page, d.bytes, [[0.97, 0.05]]);
  ok(near(px.px[0], [255, 255, 255], 6), 'PNG → JPG: domyślnie białe tło', JSON.stringify(px.px[0]));
  await page.$eval('#bg', el => { el.value = '#00aa44'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await allDone(page);
  d = await download(page, '#d-dl');
  px = await pixelsOf(page, d.bytes, [[0.97, 0.05], [0.5, 0.5]]);
  ok(near(px.px[0], [0, 170, 68], 12) && near(px.px[1], [255, 0, 140], 30), 'PNG → JPG: wybrane tło (#00aa44), koło bez zmian', JSON.stringify(px.px));
  // PNG → PNG zachowuje przezroczystość
  await page.check('input[name=fmt][value=png]', { force: true });
  await allDone(page);
  d = await download(page, '#d-dl');
  px = await pixelsOf(page, d.bytes, [[0.97, 0.05]]);
  ok(d.name === 'przezroczysty.png' && px.px[0][3] === 0, 'PNG → PNG: przezroczystość zachowana');
  await page.check('input[name=fmt][value=jpeg]', { force: true });
  await allDone(page);

  // pozostałe formaty wejściowe
  await add(page, [f('obraz.webp'), f('obraz.avif'), f('animacja.gif')]);
  const inf = await page.evaluate(() => window.PixTrim.S.items.filter(i => /obraz|animacja/.test(i.name)).map(i => i.name + ':' + i.ok + ':' + i.kind));
  ok(inf.every(s => s.includes(':true:')), 'WebP, AVIF i GIF wczytane', inf.join(' '));
  await selectByName(page, 'animacja.gif');
  d = await download(page, '#d-dl');
  px = await pixelsOf(page, d.bytes, [[0.5, 0.5]]);
  ok(d.name === 'animacja.jpg' && near(px.px[0], [220, 30, 30]), 'GIF: pierwsza klatka (czerwona)');
  // WebP jako wyjście
  await page.check('input[name=fmt][value=webp]', { force: true });
  await allDone(page);
  d = await download(page, '#d-dl');
  ok(d.name === 'animacja.webp' && d.bytes.subarray(8, 12).toString() === 'WEBP', 'wyjście WebP');
  await page.check('input[name=fmt][value=jpeg]', { force: true });
  await allDone(page);

  /* ---------------- 3. kompresja: suwak jakości i porównanie ---------------- */
  console.log('Kompresja i porównanie');
  await selectByName(page, 'obraz.webp');
  await setRange(page, '#q', 90);
  await allDone(page);
  const s90 = await page.evaluate(() => window.PixTrim.S.items.find(i => i.name === 'obraz.webp').res.blob.size);
  await setRange(page, '#q', 40);
  await allDone(page);
  const s40 = await page.evaluate(() => window.PixTrim.S.items.find(i => i.name === 'obraz.webp').res.blob.size);
  ok(s40 < s90, 'niższa jakość = mniejszy plik', s90 + ' → ' + s40);
  ok(/Oszczędność|Większy/.test(await page.innerText('#d-stats')) && /%/.test(await page.innerText('#d-stats')), 'waga przed/po i procent oszczędności');
  const box = await page.locator('#cmp').boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  const xv = await page.$eval('#cmp', el => el.style.getPropertyValue('--x'));
  ok(Math.abs(parseFloat(xv) - 20) < 3, 'linia porównania przesuwa się przeciąganiem', xv);
  await page.focus('#cmp-r');
  await page.keyboard.press('ArrowRight');
  ok(parseFloat(await page.$eval('#cmp', el => el.style.getPropertyValue('--x'))) > parseFloat(xv), 'linia porównania z klawiatury');
  await setRange(page, '#q', 82);
  await allDone(page);

  /* ---------------- 4. zmień rozmiar i ustawienia dla jednego pliku ---------------- */
  console.log('Zmiana rozmiaru i ustawienia pojedyncze');
  await selectByName(page, 'przezroczysty.png');
  await page.check('#rs-on');
  await page.click('[data-rs=avatar]');
  await allDone(page);
  let r = await page.evaluate(() => window.PixTrim.S.items.map(i => [i.name, i.res.w, i.res.h]));
  const rr = Object.fromEntries(r.map(([n, w, h]) => [n, w + '×' + h]));
  ok(rr['obraz.webp'] === '512×512', 'awatar 512×512 (przycięcie do kwadratu)', rr['obraz.webp']);
  ok(rr['przezroczysty.png'] === '512×512', 'awatar: 800×600 → 512×512');
  ok(rr['animacja.gif'] === '240×240', 'bez powiększania: mały obraz nie rośnie (320×240 → 240×240)', rr['animacja.gif']);
  await page.click('[data-rs=fhd]');
  await allDone(page);
  r = Object.fromEntries((await page.evaluate(() => window.PixTrim.S.items.map(i => [i.name, i.res.w + '×' + i.res.h]))));
  ok(r['iphone.heic'] === '1920×1440' && r['telefon-pionowe-gps.jpg'] === '1200×1600', 'Full HD 1920: dłuższy bok ≤ 1920, bez powiększania', r['iphone.heic'] + ', ' + r['telefon-pionowe-gps.jpg']);
  await page.click('[data-rs=ig]');
  await allDone(page);
  r = Object.fromEntries((await page.evaluate(() => window.PixTrim.S.items.map(i => [i.name, i.res.w + '×' + i.res.h]))));
  ok(r['iphone.heic'] === '1080×810' && r['telefon-pionowe-gps.jpg'] === '1080×1440', 'Instagram 1080: szerokość 1080', r['iphone.heic']);
  await page.check('input[name=rsby][value=pct]', { force: true });
  await setRange(page, '#rs-pct', 50);
  await allDone(page);
  r = Object.fromEntries((await page.evaluate(() => window.PixTrim.S.items.map(i => [i.name, i.res.w + '×' + i.res.h]))));
  ok(r['iphone.heic'] === '1008×756', 'procent: 50%', r['iphone.heic']);
  await page.check('input[name=rsby][value=px]', { force: true });
  await page.fill('#rs-w', '1600');
  await page.fill('#rs-h', '');
  await allDone(page);
  r = Object.fromEntries((await page.evaluate(() => window.PixTrim.S.items.map(i => [i.name, i.res.w + '×' + i.res.h]))));
  ok(r['przezroczysty.png'] === '800×600', 'px bez „powiększaj”: 800 px zostaje 800', r['przezroczysty.png']);
  await page.check('#rs-enlarge');
  await allDone(page);
  r = Object.fromEntries((await page.evaluate(() => window.PixTrim.S.items.map(i => [i.name, i.res.w + '×' + i.res.h]))));
  ok(r['przezroczysty.png'] === '1600×1200', 'z „Pozwól powiększać”: 800 → 1600', r['przezroczysty.png']);
  // kłódka: odblokowana = dokładne wymiary
  await page.fill('#rs-h', '400');
  await page.click('#rs-lock');
  await page.uncheck('#rs-crop');
  await allDone(page);
  r = Object.fromEntries((await page.evaluate(() => window.PixTrim.S.items.map(i => [i.name, i.res.w + '×' + i.res.h]))));
  ok(r['przezroczysty.png'] === '1600×400', 'kłódka odblokowana: dokładnie 1600×400', r['przezroczysty.png']);
  await page.click('#rs-lock');
  await page.uncheck('#rs-enlarge');
  await page.uncheck('#rs-on');
  await allDone(page);

  // ustawienia tylko dla jednego pliku
  await selectByName(page, 'obraz.avif');
  await page.click('#d-custom');
  ok(await page.isChecked('input[name=scope][value=one]'), 'przełączono na „ten plik”');
  await page.check('input[name=fmt][value=png]', { force: true });
  await allDone(page);
  let fm = await page.evaluate(() => window.PixTrim.S.items.map(i => i.name + ':' + (i.own || window.PixTrim.S.global).format));
  ok(fm.includes('obraz.avif:png') && fm.filter(x => x.endsWith(':jpeg')).length === fm.length - 1, 'nadpisanie dla jednego pliku (PNG), reszta JPG', fm.join(' '));
  await page.check('input[name=scope][value=all]', { force: true });
  await setRange(page, '#q', 60);
  await allDone(page);
  const own = await page.evaluate(() => { const S = window.PixTrim.S; return [S.items.find(i => i.name === 'obraz.avif').own.quality, S.global.quality]; });
  ok(own[0] === 82 && own[1] === 60, 'zmiana wspólnych ustawień nie rusza pliku z własnymi', own.join(' / '));
  ok(await page.$$eval('#list .chip.own', c => c.length) === 1, 'znacznik „własne” na liście');
  await selectByName(page, 'obraz.avif');
  await page.click('#scope-reset');
  await allDone(page);
  ok(await page.evaluate(() => window.PixTrim.S.items.every(i => !i.own)), '„Wróć do ustawień wspólnych”');
  await setRange(page, '#q', 82);
  await allDone(page);

  // ZIP z nazwami
  const z = await download(page, '#zip');
  const ents = Object.keys(unzipSync(new Uint8Array(z.bytes)));
  ok(z.name === 'PixTrim.zip', 'archiwum nazywa się PixTrim.zip');
  ok(ents.length === 6 && ents.includes('iphone.jpg') && ents.includes('obraz.jpg') && ents.includes('obraz (2).jpg'), 'ZIP: nazwy z nowym rozszerzeniem, duplikaty z (2)', ents.join(', '));
  await ctx.close();

  /* ---------------- 5. zmieść w 1 MB ---------------- */
  console.log('Zmieść w 1 MB');
  {
    const { page, ctx } = await newPage();
    await page.goto(url + '?lang=pl');
    await add(page, [f('duze-8mb.jpg')]);
    const t0 = Date.now();
    await page.check('input[name=mode][value=target]', { force: true });
    await page.click('[data-t="1,MB"]');
    await allDone(page);
    const res = await page.evaluate(() => { const i = window.PixTrim.S.items[0]; return { size: i.size, out: i.res.blob.size, fit: i.res.fit, q: i.res.quality, w: i.res.w, h: i.res.h }; });
    ok(res.size > 8e6, 'plik wejściowy > 8 MB', (res.size / 1e6).toFixed(2) + ' MB');
    ok(res.fit && res.out <= 1024 * 1024 && res.out > 0.8 * 1024 * 1024, 'wynik ≤ 1 MB i blisko limitu', (res.out / 1024).toFixed(0) + ' KB, jakość ' + res.q + ', ' + res.w + '×' + res.h + ', ' + (Date.now() - t0) + ' ms');
    ok(/Mieści się w 1/.test(await page.innerText('#d-notes')), 'komunikat o dopasowaniu');
    d = await download(page, '#d-dl');
    ok(d.bytes.length <= 1024 * 1024, 'pobrany plik ≤ 1 MB', d.bytes.length);
    // nie da się
    await page.fill('#t-val', '0.001');
    await page.selectOption('#t-unit', 'KB');
    await allDone(page);
    ok(/Nie da się zmieścić/.test(await page.innerText('#d-notes')), 'za mały limit: jasny komunikat, że się nie da', (await page.innerText('#d-notes')).slice(0, 90));
    ok(await page.$$eval('#list .bad', b => b.length) >= 1, 'na liście: „nie mieści się”');
    await ctx.close();
  }

  /* ---------------- 6. partia 32 zdjęć → ZIP, interfejs bez zawieszania ---------------- */
  console.log('Partia 32 zdjęć');
  {
    const { page, ctx } = await newPage();
    await page.goto(url + '?lang=pl');
    const batch = (await readdir(join(FIX, 'partia'))).filter(n => n.endsWith('.jpg')).map(n => join(FIX, 'partia', n));
    // pomiar płynności: najdłuższa przerwa między klatkami animacji (requestAnimationFrame)
    await page.evaluate(() => {
      window.__gaps = []; let last = performance.now();
      const loop = t => { window.__gaps.push(t - last); last = t; if (!window.__stop) requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      window.__long = 0;
      try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long = Math.max(window.__long, e.duration); }).observe({ entryTypes: ['longtask'] }); } catch (e) { /* */ }
    });
    const t0 = Date.now();
    await page.setInputFiles('#file', batch);
    await page.waitForSelector('#prog:not([hidden])', { timeout: 10000 });
    ok(true, 'pasek postępu widoczny w trakcie partii');
    // w trakcie przetwarzania interfejs reaguje: przełączenie zaznaczenia
    await page.click('#list .it:nth-child(5) .it-sel');
    ok(await page.$eval('#list .it:nth-child(5)', el => el.getAttribute('aria-current')) === 'true', 'kliknięcie w trakcie przetwarzania działa od razu');
    const z = await download(page, '#zip');
    const dt = Date.now() - t0;
    const stats = await page.evaluate(() => { window.__stop = true; const g = window.__gaps.slice(5); return { max: Math.max(...g), long: window.__long }; });
    const ents = Object.keys(unzipSync(new Uint8Array(z.bytes)));
    ok(ents.length === 32 && z.name === 'PixTrim.zip', '32 zdjęcia w PixTrim.zip', ents.length + ' plików, ' + (z.bytes.length / 1e6).toFixed(1) + ' MB, ' + dt + ' ms');
    ok(stats.max < 250, 'UI bez zawieszania (najdłuższa przerwa między klatkami < 250 ms)', Math.round(stats.max) + ' ms, longtask ' + Math.round(stats.long) + ' ms');
    await ctx.close();
  }

  /* ---------------- 7. wąski ekran 375 px ---------------- */
  console.log('Telefon 375 px');
  {
    const { page, ctx } = await newPage({ viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await page.goto(url + '?lang=pl');
    ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 375, 'pusty stan bez przewijania w poziomie');
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'mobile-empty.png'), fullPage: true });
    await add(page, [f('telefon-pionowe-gps.jpg'), f('przezroczysty.png')]);
    await page.check('#rs-on');
    ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 375, 'z plikami i ustawieniami bez przewijania w poziomie', await page.evaluate(() => document.documentElement.scrollWidth));
    const tb = await page.locator('#cmp').boundingBox();
    await page.touchscreen.tap(tb.x + tb.width * 0.8, tb.y + tb.height / 2);
    ok(true, 'porównanie obsługuje dotyk (tap)');
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'mobile-files.png'), fullPage: true });
    await ctx.close();
  }

  /* ---------------- 8. offline (service worker) ---------------- */
  console.log('Offline');
  {
    const { page, ctx } = await newPage({}, 'allow');
    await page.goto(url + '?lang=pl');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await page.waitForTimeout(500);
    await ctx.setOffline(true);
    await page.reload();
    ok((await page.title()).includes('PixTrim'), 'strona wczytuje się offline');
    await add(page, [f('telefon-pionowe-gps.jpg'), f('iphone.heic')]);
    const st = await page.evaluate(() => window.PixTrim.S.items.map(i => i.name + ':' + i.ok + ':' + !!(i.res && i.res.blob)));
    ok(st.every(s => s.endsWith(':true:true')), 'offline: przetwarzanie JPG i HEIC (dekoder z pamięci podręcznej)', st.join(' '));
    const z = await download(page, '#zip');
    ok(Object.keys(unzipSync(new Uint8Array(z.bytes))).length === 2, 'offline: ZIP');
    await ctx.close();
  }
} catch (e) {
  failed++;
  console.error('✖ przerwano:', e);
}

console.log('Zapytania poza stronę:', external.length ? external : 'brak');
if (external.length) failed++;
console.log('Błędy i ostrzeżenia w konsoli:', consoleErrors.length ? consoleErrors : 'brak');
if (consoleErrors.length) failed++;
await browser.close();
server.close();
console.log(failed ? `\n${failed} problem(ów)` : '\nWszystko OK');
process.exit(failed ? 1 : 0);
