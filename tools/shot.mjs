// Szybki podgląd w prawdziwej przeglądarce (Chrome/Edge z systemu): błędy konsoli, zapytania poza stronę, zrzut.
// Użycie: node tools/shot.mjs [szerokość] [plik.png] [pliki do wrzucenia...]
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const [w = '1280', out = 'test/output/shot.png', ...files] = process.argv.slice(2);
let browser;
for (const channel of ['chrome', 'msedge']) { try { browser = await chromium.launch({ channel }); break; } catch (e) { /* */ } }
const { server, url } = process.env.URL ? { server: { close() {} }, url: process.env.URL } : await serve();
const ctx = await browser.newContext({ viewport: { width: +w, height: 900 }, serviceWorkers: 'block' });
const page = await ctx.newPage();
const errs = [], ext = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
page.on('request', r => { const u = r.url(); if (!u.startsWith(url) && !/^(data|blob):/.test(u)) ext.push(u); });
await page.goto(url + '?lang=' + (process.env.LANG_UI || 'pl'));
if (files.length) {
  await page.setInputFiles('#file', files);
  await page.waitForFunction(n => window.PixTrim && window.PixTrim.S.items.length === n && window.PixTrim.S.items.every(i => i.status === 'error' || (i.ok && i.res && i.resKey)), files.length, { timeout: 120000 });
}
await page.waitForTimeout(300);
await page.screenshot({ path: out, fullPage: true });
console.log('engine:', await page.evaluate(() => window.PixTrim && window.PixTrim.ENGINE.mode + ' ' + window.PixTrim.ENGINE.formats.join(',')));
console.log('errors:', errs.length ? errs : 'none');
console.log('external:', ext.length ? ext : 'none');
await browser.close();
server.close();
