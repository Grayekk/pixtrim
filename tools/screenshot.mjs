// Zrzuty ekranu do README w ciemnym motywie: node tools/screenshot.mjs
//   docs/zrzut.png          – komputer (1360 × 980)
//   docs/zrzut-telefon.png  – telefon (390 px, widok listy i porównania)
// Wymaga plików testowych: python tools/make-fixtures.py
import { chromium } from 'playwright-core';
import { join } from 'node:path';
import { serve, ROOT } from './serve.mjs';

const FIX = join(ROOT, 'test/output/fixtures');
const FILES = ['telefon-pionowe-gps.jpg', 'iphone.heic', 'przezroczysty.png', 'obraz.webp'].map(n => join(FIX, n));
let browser;
for (const channel of ['chrome', 'msedge']) { try { browser = await chromium.launch({ channel }); break; } catch (e) { /* */ } }
const { server, url } = await serve();

async function prepare(opts) {
  const page = await browser.newPage(Object.assign({ colorScheme: 'dark', serviceWorkers: 'block' }, opts));
  await page.goto(url + '?lang=pl');
  await page.setInputFiles('#file', FILES);
  await page.waitForFunction(() => window.PixTrim.S.items.every(i => i.ok && i.res && !i.jobKey), null, { timeout: 120000 });
  await page.click('#list .it:nth-child(2) .it-sel');
  await page.waitForFunction(() => window.PixTrim.S.items.every(i => i.res && !i.jobKey));
  await page.evaluate(() => { document.getElementById('toast').classList.remove('show'); window.scrollTo(0, 0); });
  await page.waitForTimeout(500);
  return page;
}

let page = await prepare({ viewport: { width: 1360, height: 980 } });
await page.screenshot({ path: join(ROOT, 'docs/zrzut.png') });
await page.close();

page = await prepare({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.screenshot({ path: join(ROOT, 'docs/zrzut-telefon.png'), clip: { x: 0, y: 0, width: 390, height: 1240 }, fullPage: true });
await page.close();

await browser.close();
server.close();
console.log('docs/zrzut.png, docs/zrzut-telefon.png');
