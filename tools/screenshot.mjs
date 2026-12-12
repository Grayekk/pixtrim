// Zrzut ekranu do README (docs/zrzut.png): node tools/screenshot.mjs
import { chromium } from 'playwright-core';
import { join } from 'node:path';
import { serve, ROOT } from './serve.mjs';
const FIX = join(ROOT, 'test/output/fixtures');
let browser;
for (const channel of ['chrome', 'msedge']) { try { browser = await chromium.launch({ channel }); break; } catch (e) { /* */ } }
const { server, url } = await serve();
for (const scheme of ['light', 'dark']) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 980 }, colorScheme: scheme, serviceWorkers: 'block' });
  await page.goto(url + '?lang=pl');
  await page.setInputFiles('#file', ['telefon-pionowe-gps.jpg', 'iphone.heic', 'przezroczysty.png', 'obraz.webp'].map(n => join(FIX, n)));
  await page.waitForFunction(() => window.PixTrim.S.items.every(i => i.ok && i.res && !i.jobKey), null, { timeout: 120000 });
  await page.click('#list .it:nth-child(2) .it-sel');
  await page.waitForFunction(() => window.PixTrim.S.items.every(i => i.res && !i.jobKey));
  await page.evaluate(() => document.getElementById('toast').classList.remove('show'));
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(ROOT, scheme === 'light' ? 'docs/zrzut.png' : 'test/output/zrzut-dark.png') });
  await page.close();
}
await browser.close(); server.close();
