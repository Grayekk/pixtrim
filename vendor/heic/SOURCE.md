# Dekoder HEIC – kod źródłowy (LGPL-3.0)

Pliki `libheif.js` i `libheif.wasm` to **niezmienione** pliki z pakietu npm
[libheif-js 1.23.7](https://www.npmjs.com/package/libheif-js/v/1.23.7) (`libheif-wasm/`).
PixTrim ładuje je osobno (`js/heic-worker.js` → `importScripts`) i tylko wtedy, gdy przeglądarka sama nie umie odczytać HEIC.
Możesz je podmienić na własną kompilację o tym samym interfejsie.

- libheif-js: https://github.com/catdad-experiments/libheif-js/tree/1.23.7
- libheif (LGPL-3.0): https://github.com/strukturag/libheif
- libde265 (LGPL-3.0, dekoder HEVC): https://github.com/strukturag/libde265
