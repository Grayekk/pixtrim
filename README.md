<p align="center">
  <img src="icons/icon-192.png" width="120" alt="PixTrim">
</p>

<h1 align="center">PixTrim</h1>

<p align="center">
  <a href="https://grayekk.github.io/pixtrim/?lang=pl"><b>🇵🇱 Otwórz po polsku</b></a>
  &nbsp;·&nbsp;
  <a href="https://grayekk.github.io/pixtrim/?lang=en"><b>🇬🇧 Open in English</b></a>
</p>

<p align="center"><a href="#-polski">Polski</a> · <a href="#-english">English</a></p>

<p align="center">
  <img src="docs/zrzut.png" width="640" alt="PixTrim na komputerze (ciemny motyw): lista zdjęć, porównanie przed/po i ustawienia / PixTrim on desktop (dark theme)">
  &nbsp;
  <img src="docs/zrzut-telefon.png" width="190" alt="PixTrim na telefonie (ciemny motyw) / PixTrim on a phone (dark theme)">
</p>

---

## 🇵🇱 Polski

**PixTrim** to darmowe narzędzie do zdjęć, które działa **w 100% w Twojej przeglądarce**. Zamienia HEIC z iPhone’a na JPG, kompresuje z podglądem „przed / po”, dopasowuje plik do limitu wagi, zmienia rozmiar i usuwa metadane (w tym lokalizację GPS). Nie ma serwera, kont, reklam, analityki ani ciasteczek. Zdjęcia nie opuszczają urządzenia.

### Co potrafi

| | |
|---|---|
| **Wgrywanie** | Przeciągnij i upuść, wybór z dysku albo Ctrl+V. Wiele plików naraz. JPG, PNG, WebP, AVIF, GIF (pierwsza klatka), HEIC/HEIF. Lista z miniaturą, nazwą, wymiarami i wagą. Pozycję można usunąć. |
| **Konwersja** | Wyjście JPG, PNG, WebP i AVIF. AVIF pojawia się tylko wtedy, gdy przeglądarka umie go zakodować. Przy JPG z przezroczystością wybierasz kolor tła (domyślnie biały). |
| **Kompresja** | Suwak jakości, porównanie „przed / po” z przesuwaną linią (mysz, dotyk, klawiatura), waga przed i po oraz procent oszczędności. |
| **Zmieść w X MB / KB** | Wyszukiwanie binarne jakości. Gdy to nie wystarcza, zmniejsza rozdzielczość. Gdy limitu nie da się osiągnąć, wyświetla jasny komunikat z najmniejszym możliwym wynikiem. |
| **Zmiana rozmiaru** | Piksele albo procent, kłódka proporcji (po odblokowaniu dokładne wymiary z przycięciem do środka albo rozciągnięciem). Gotowe rozmiary: Full HD 1920, 1280, awatar 512×512, Instagram 1080. Bez powiększania ponad oryginał, chyba że to zaznaczysz. |
| **Metadane EXIF** | Przed zapisem widzisz aparat lub telefon, obiektyw, datę, oprogramowanie i **lokalizację GPS** (współrzędne i link do OpenStreetMap otwierany dopiero po kliknięciu, bez osadzonej mapy). „Usuń metadane” jest domyślnie włączone. Orientacja zdjęcia zostaje zachowana. Po wyłączeniu opcji EXIF jest kopiowany do JPG z poprawioną orientacją. |
| **Ustawienia wspólne i pojedyncze** | Ustawienia dotyczą wszystkich plików, a dowolny plik może dostać własne. |
| **Eksport** | Pojedynczy plik albo „Pobierz wszystko (ZIP)” jako `PixTrim.zip`. Nazwy plików to oryginalna nazwa z nowym rozszerzeniem, a powtórzenia dostają dopisek „(2)”. |
| **Wydajność** | Pula Web Workerów z OffscreenCanvas (w razie braku zwykły Canvas plik po pliku), pasek postępu, przeliczane są tylko pliki, których ustawienia się zmieniły. 50 zdjęć nie zawiesza interfejsu. |
| **PWA** | Działa offline po pierwszym wczytaniu i można go dodać do ekranu głównego. PL/EN z przełącznikiem. Wygodny na telefonie. |

### Prywatność

- Zdjęcia dekoduje i koduje Twoja przeglądarka. Nic nie jest wysyłane.
- Polityka bezpieczeństwa strony (CSP) pozwala łączyć się tylko z plikami samej aplikacji.
- Wszystkie biblioteki leżą w `vendor/`, bez żadnego CDN.
- Jedyna rzecz zapisywana w przeglądarce to wybrany język (`localStorage`).
- Service worker przechowuje wyłącznie pliki aplikacji, nigdy Twoje zdjęcia.

### Uruchomienie lokalnie

Strona nie ma kroku budowania. Wystarczy dowolny serwer statyczny w folderze projektu:

```bash
npx serve .
# albo
python -m http.server 8080
```

Potem otwórz `http://localhost:8080/` (dla `npx serve` adres wypisze się w terminalu). Plik otwarty bezpośrednio (`file://`) nie zadziała, bo moduły ES i Web Workery wymagają serwera.

Narzędzia deweloperskie (opcjonalne):

```bash
npm install
npm test                          # testy logiki (Node)
pip install pillow pillow-heif numpy
python tools/make-fixtures.py     # pliki testowe: HEIC, JPG z GPS i Orientation=6, PNG z alfą, 8 MB, partia 32
npm run smoke                     # pełny test w Chrome/Edge (playwright-core): pliki wynikowe, ZIP, 375 px, offline
npm run vendor                    # odbudowa vendor/ z node_modules
npm run assets                    # ikony i og.png z logo.svg
```

### Biblioteki

| Biblioteka | Do czego | Licencja |
|---|---|---|
| [exifr](https://github.com/MikeKovarik/exifr) 7.1.3 | odczyt EXIF/GPS/XMP/IPTC | MIT |
| [fflate](https://github.com/101arrowz/fflate) 0.8.2 | ZIP | MIT |
| [libheif-js](https://github.com/catdad-experiments/libheif-js) 1.23.7 | dekodowanie HEIC (WebAssembly), ładowane tylko przy pierwszym pliku HEIC | LGPL-3.0, osobny, niezmieniony plik, szczegóły w [vendor/heic/SOURCE.md](vendor/heic/SOURCE.md) |

### Licencja

[MIT](LICENSE) © Grayekk. Inne darmowe narzędzia: [OwnPDF](https://grayekk.github.io/ownpdf/), [OwnGIF](https://grayekk.github.io/owngif/) i [grayekk.github.io](https://grayekk.github.io/).

---

## 🇬🇧 English

**PixTrim** is a free photo tool that runs **100% in your browser**. It converts iPhone HEIC to JPG, compresses with a before/after preview, fits a file into a size limit, resizes and removes metadata (including GPS location). No server, no accounts, no ads, no analytics, no cookies. Your photos never leave your device.

### Features

| | |
|---|---|
| **Upload** | Drag and drop, file picker or Ctrl+V. Many files at once. JPG, PNG, WebP, AVIF, GIF (first frame), HEIC/HEIF. A list with thumbnail, name, dimensions and size. Items can be removed. |
| **Conversion** | Output JPG, PNG, WebP and AVIF. AVIF appears only if the browser can encode it. For JPG with transparency you pick the background colour (white by default). |
| **Compression** | A quality slider, a before/after comparison with a draggable line (mouse, touch, keyboard), size before and after and the percentage saved. |
| **Fit into X MB / KB** | A binary search over quality. If that is not enough, it lowers the resolution. If the limit can’t be reached, it shows a clear message with the smallest possible result. |
| **Resize** | Pixels or percent, a proportion lock (unlocked means exact dimensions, cropped to the centre or stretched). Presets: Full HD 1920, 1280, avatar 512×512, Instagram 1080. No upscaling beyond the original unless you allow it. |
| **EXIF metadata** | Before saving you see the camera or phone, lens, date, software and **GPS location** (coordinates and an OpenStreetMap link that opens only when clicked, no embedded map). “Remove metadata” is on by default. The photo keeps its correct orientation. When the option is off, EXIF is copied into the JPG with the orientation fixed. |
| **Shared and per-file settings** | Settings apply to all files, and any file can get its own. |
| **Export** | A single file or “Download all (ZIP)” as `PixTrim.zip`. File names are the original name with the new extension, and duplicates get “(2)”. |
| **Performance** | A pool of Web Workers with OffscreenCanvas (with a plain Canvas fallback, file by file), a progress bar, and only files whose settings changed are re-processed. 50 photos don’t freeze the UI. |
| **PWA** | Works offline after the first visit and can be added to the home screen. PL/EN switch. Comfortable on a phone. |

### Privacy

- Your browser decodes and encodes the photos. Nothing is uploaded.
- The page’s Content Security Policy only allows connections to the app’s own files.
- All libraries are in `vendor/`, with no CDN.
- The only thing stored in the browser is the chosen language (`localStorage`).
- The service worker caches the app’s own files only, never your photos.

### Run locally

There is no build step. Any static server in the project folder works:

```bash
npx serve .
# or
python -m http.server 8080
```

Then open `http://localhost:8080/` (`npx serve` prints its address). Opening the file directly (`file://`) won’t work, because ES modules and Web Workers need a server.

Developer tools (optional): `npm install`, `npm test`, `python tools/make-fixtures.py` (requires `pillow pillow-heif numpy`), `npm run smoke`, `npm run vendor`, `npm run assets`. See the Polish section above for details.

### Libraries

exifr 7.1.3 (MIT) reads EXIF, fflate 0.8.2 (MIT) builds the ZIP, and libheif-js 1.23.7 (LGPL-3.0) decodes HEIC as a separate, unmodified WebAssembly file that is loaded only for the first HEIC photo. See [vendor/heic/SOURCE.md](vendor/heic/SOURCE.md).

### License

[MIT](LICENSE) © Grayekk. More free tools: [OwnPDF](https://grayekk.github.io/ownpdf/), [OwnGIF](https://grayekk.github.io/owngif/) and [grayekk.github.io](https://grayekk.github.io/).
