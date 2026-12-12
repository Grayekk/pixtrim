// Testy logiki bez przeglądarki: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import exifr from 'exifr';
import * as E from '../js/engine.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(ROOT, 'test/output/fixtures');

test('targetSize: bez zmiany rozmiaru', () => {
  assert.deepEqual(E.targetSize(4000, 3000, { on: false }), { w: 4000, h: 3000, crop: null });
});
test('targetSize: ramka z zachowaniem proporcji, bez powiększania', () => {
  const r = { on: true, by: 'px', w: 1920, h: 1920, lock: true, enlarge: false };
  assert.deepEqual(E.targetSize(4000, 3000, r), { w: 1920, h: 1440, crop: null });
  assert.deepEqual(E.targetSize(3000, 4000, r), { w: 1440, h: 1920, crop: null });
  assert.deepEqual(E.targetSize(800, 600, r), { w: 800, h: 600, crop: null });
  assert.deepEqual(E.targetSize(800, 600, { ...r, enlarge: true }), { w: 1920, h: 1440, crop: null });
});
test('targetSize: tylko szerokość', () => {
  assert.deepEqual(E.targetSize(4000, 3000, { on: true, by: 'px', w: 1080, h: '', lock: true }), { w: 1080, h: 810, crop: null });
});
test('targetSize: dokładnie W×H z przycięciem (awatar)', () => {
  const r = E.targetSize(4000, 3000, { on: true, by: 'px', w: 512, h: 512, lock: false, crop: true });
  assert.equal(r.w, 512); assert.equal(r.h, 512);
  assert.deepEqual(r.crop, { sx: 500, sy: 0, sw: 3000, sh: 3000 });
  const small = E.targetSize(320, 240, { on: true, by: 'px', w: 512, h: 512, lock: false, crop: true });
  assert.deepEqual([small.w, small.h], [240, 240]);
});
test('targetSize: rozciąganie i procent', () => {
  assert.deepEqual(E.targetSize(800, 600, { on: true, by: 'px', w: 400, h: 400, lock: false, crop: false }), { w: 400, h: 400, crop: null });
  assert.deepEqual(E.targetSize(2016, 1512, { on: true, by: 'pct', pct: 50 }), { w: 1008, h: 756, crop: null });
  assert.deepEqual(E.targetSize(100, 100, { on: true, by: 'pct', pct: 150 }), { w: 100, h: 100, crop: null });
  assert.deepEqual(E.targetSize(100, 100, { on: true, by: 'pct', pct: 150, enlarge: true }), { w: 150, h: 150, crop: null });
});
test('nazwy plików', () => {
  assert.equal(E.outName('IMG_1234.HEIC', 'jpg'), 'IMG_1234.jpg');
  assert.equal(E.outName('wakacje.2024.png', 'webp'), 'wakacje.2024.webp');
  assert.equal(E.outName('bez-rozszerzenia', 'jpg'), 'bez-rozszerzenia.jpg');
  assert.equal(E.outName('a/b:c.jpg', 'png'), 'a_b_c.png');
  assert.deepEqual(E.uniqueNames(['a.jpg', 'A.jpg', 'a.jpg', 'b.png']), ['a.jpg', 'A (2).jpg', 'a (3).jpg', 'b.png']);
});
test('targetBytes', () => {
  assert.equal(E.targetBytes(1, 'MB'), 1048576);
  assert.equal(E.targetBytes('0,5', 'MB'), 524288);
  assert.equal(E.targetBytes(200, 'KB'), 204800);
  assert.equal(E.targetBytes(-1, 'KB'), 0);
});
test('sniff', () => {
  assert.equal(E.sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
  const heic = new Uint8Array(32); heic.set([...'\0\0\0\x18ftypheic\0\0\0\0mif1heic'].map(c => c.charCodeAt(0)));
  assert.equal(E.sniff(heic), 'heic');
});

test('EXIF: zachowanie z Orientation=1 (JPEG z telefonu)', { skip: !existsSync(join(FIX, 'telefon-pionowe-gps.jpg')) }, async () => {
  const src = new Uint8Array(readFileSync(join(FIX, 'telefon-pionowe-gps.jpg')));
  const tiff = E.findTiff(src);
  assert.ok(tiff, 'znaleziono blok TIFF');
  const out = E.insertExif(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), E.patchOrientation(tiff));
  const m = await exifr.parse(Buffer.from(out), { translateValues: false });
  assert.equal(m.Make, 'Apple');
  assert.equal(m.Orientation, 1);
  assert.ok(m.latitude > 52.2 && m.latitude < 52.3);
});
test('EXIF: zapasowy odczyt HEIC', { skip: !existsSync(join(FIX, 'iphone.heic')) }, async () => {
  const buf = readFileSync(join(FIX, 'iphone.heic'));
  const s = await E.readMeta(exifr, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.equal(s.camera, 'Apple iPhone 14');
  assert.ok(s.gps && Math.abs(s.gps.lat - 50.0619) < 0.001);
});
