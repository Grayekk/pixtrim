// Renderuje ikony PWA i og.png z logo.svg w przeglądarce (Chrome/Edge z systemu). Użycie: npm run assets
import { chromium } from 'playwright-core';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT } from './serve.mjs';

const svg = await readFile(join(ROOT, 'logo.svg'), 'utf8');
const data = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
let browser;
for (const channel of ['chrome', 'msedge']) { try { browser = await chromium.launch({ channel }); break; } catch (e) { /* */ } }
const page = await browser.newPage();
await mkdir(join(ROOT, 'icons'), { recursive: true });

async function shot(file, w, h, html) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<!doctype html><html><body style="margin:0;width:${w}px;height:${h}px;overflow:hidden">${html}</body></html>`);
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(ROOT, file), omitBackground: true });
  console.log('  ' + file);
}
const img = (s, extra = '') => `<img src="${data}" width="${s}" height="${s}" style="display:block;${extra}">`;

await shot('icons/icon-192.png', 192, 192, img(192));
await shot('icons/icon-512.png', 512, 512, img(512));
// maskable: pełne tło, logo w bezpiecznej strefie (80%)
await shot('icons/icon-maskable-512.png', 512, 512, `<div style="width:512px;height:512px;background:linear-gradient(135deg,#3fe0bd,#0f9f86);display:grid;place-items:center">${img(400)}</div>`);
// apple-touch-icon: bez przezroczystości (iOS sam zaokrągla rogi)
await shot('icons/apple-touch-icon.png', 180, 180, `<div style="width:180px;height:180px;background:linear-gradient(135deg,#3fe0bd,#0f9f86);display:grid;place-items:center">${img(180, 'border-radius:0')}</div>`);
await shot('og.png', 1200, 630, `<div style="width:1200px;height:630px;background:#0b0b0c;color:#eef3f1;font-family:system-ui,'Segoe UI',sans-serif;display:flex;align-items:center;gap:56px;padding:0 90px;box-sizing:border-box">
  ${img(260, 'border-radius:58px;box-shadow:0 20px 60px rgba(30,200,165,.35)')}
  <div><div style="font-size:120px;font-weight:800;letter-spacing:1px;line-height:1">PixTrim</div>
  <div style="font-size:38px;margin-top:22px;color:#a3b0ab;line-height:1.3">HEIC → JPG · kompresja · rozmiar · EXIF/GPS<br>🔒 w 100% w przeglądarce</div></div></div>`);
await browser.close();
