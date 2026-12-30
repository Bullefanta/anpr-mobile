# ANPR Sverige (iPhone / Expo)

Offline-först mobilapp för automatisk avläsning av svenska registreringsskyltar (ANPR), byggd med **React Native (Expo SDK 58)**, **TypeScript**, **VisionCamera v5 (Nitro)** och **Google ML Kit OCR**.

---

## Funktioner

- **Live-kamera & overlay:** Realtids-OCR direkt på mobilen med gröna rutor (bekräftad skylt), gula rutor (pågående röstning) och röda rutor (bevakningsträff).
- **Bil-läge & Handhållet läge:**
  - *Bil-läge:* 2x zoom (om telelins finns), lägre exponering (`-0.7 EV` för att motverka rörelseoskärpa och strålkastarreflexer), bredare ROI, snabbare röstning (2 bildrutor) och håller skärmen vaken.
  - *Handhållet läge:* 1x zoom, normal exponering (`0 EV`), centrerad ROI och högre krav på röstning (3 bildrutor).
- **Svensk skyltvalidering & OCR-korrigering:** Stödjer både äldre (`ABC 123`) och nyare (`ABC 12A`) format, tar bort EU-märket (`S`/`SE`), rättar vanliga OCR-fel positionsvis (`0↔O`, `8↔B`, `5↔S`, `I/L→1`) och blockerar ogiltiga svenska bokstäver (`I`, `Q`, `V`, samt `O` i sista positionen). Valfritt stöd för personliga skyltar.
- **Lokal historik (SQLite):** Sparar regnummer, tidpunkt, GPS-koordinater, hastighet, skanningsläge och beskuren skyltbild lokalt på telefonen.
- **Bevakningslista (Watchlist):** Lägg till regnummer med etikett, anteckning och ljud-/vibrationslarm (inkluderar offline-ljudfil `assets/sounds/watchlist-alert.wav`).
- **Export:** Exportera hela eller filtrerad historik som **CSV** (UTF-8 BOM för Excel med ÅÄÖ) eller **JSON** via iOS delningsmeny.
- **Live-länk (iPhone Safari PWA):** https://anpr-sverige.vercel.app — öppna direkt på iPhone, tryck **Starta mobilkamera** för live-avläsning via `getUserMedia()` + **Tesseract.js OCR** i webbläsaren (eller välj **Demo** uppe till höger). Lägg till på hemskärmen via **Dela → Lägg till på hemskärmen**.
- **Inbyggt Demo-läge:** Faller automatiskt tillbaka till simulerat kameraläge om kamera saknas (t.ex. i Expo Go).

---

## Projektstruktur

- `app/(tabs)/index.tsx` — Skanna (kamera, overlay, Bil/Hand, zoom, EV, GPS, Demo-läge)
- `app/(tabs)/history.tsx` — Sökbar historik, filter, Apple Maps-länk, CSV/JSON-export
- `app/(tabs)/watchlist.tsx` — Bevakningslista med live-förhandsgranskning och larmreglage
- `app/(tabs)/settings.tsx` — Cooldown, röstningskrav, exponering, bildlagring, ljud/vibration, rensa data
- `src/anpr/` — Ren TypeScript-kärna (validering, OCR-mappning, voting/cooldown, exportformatering) + Vitest-tester
- `src/services/` — SQLite, fil-/bildlagring, GPS, offline-larm och delning/export
- `src/camera/` — Isolerad VisionCamera v5 + ML Kit-komponent med säker fallback
- `plugins/withVisionCameraMLKit.js` — Lokal Expo SDK 58 config plugin för selektiv ML Kit-konfiguration (endast latinsk textigenkänning)

---

## Verifiering och tester lokalt

Kör inne i `anpr-mobile`:

```powershell
npm test
npm run typecheck
$env:EXPO_NO_TELEMETRY="1"; npx expo config --type public
```

---

## Bygga och installera på fysisk iPhone (Windows → EAS Build)

Eftersom appen använder native moduler (**VisionCamera v5 + Nitro + ML Kit**) kan den **inte** köra live-kamera i Expo Go eller i en arm64 iOS-simulator (ML Kit saknar `arm64-simulator`-slice).

Du behöver ett **Apple Developer-konto** (99 USD/år) för att installera via EAS molnbygge utan Mac:

```powershell
npm install -g eas-cli
eas login
eas device:create
eas build --profile development --platform ios
```

1. Registrera din iPhone med QR-länken från `eas device:create`.
2. När `eas build` är klart får du en installationslänk/QR-kod direkt till din iPhone.
3. För fristående installation utan utvecklingsserver, använd `--profile preview`.

---

## Tips för montering i bil

- Montera telefonen stadigt i vindrutan och prova **liggande läge (landscape)**.
- Använd **2x telelins** så skyltar får fler pixlar.
- Sänk exponeringen till **-0.7 EV** eller **-1.0 EV** vid solsken eller mörkerkörning för att korta slutartiden och undvika utbrända reflexer.
- Om du framöver vill läsa skyltar i hög fart på längre håll kan en egen **YOLO-skyltdetektor (.tflite)** läggas till före OCR-steget i `src/camera/`.

---

## Juridik (GDPR / kamerabevakning)

Registreringsnummer kan räknas som personuppgifter. Om du planerar att automatiskt spela in, spara eller dela avläsningar från allmän väg bör du säkerställa att användningen följer GDPR och svensk kamerabevakningslag.
