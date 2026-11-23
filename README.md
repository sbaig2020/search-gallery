# Mirage Gallery Search

Search the photos on your phone by what is **in** them: objects, scenes, and printed text.
It runs fully offline on the phone, using [Mirage](https://huggingface.co/Cactus-Compute/mirage), a 51M-parameter (22 MB) vision model from Cactus Compute.

- Type `dog`, `receipt`, `stop sign`, a shop name or any word printed in a photo.
- Open a result to see Mirage's boxes, the scene description, the text it read, and the raw JSON.
- The **Performance** screen measures model start-up, inference time per photo and throughput. It also runs a fixed 4-photo benchmark, so different phones can be compared, and exports a CSV report.

## How it works

```
 Photo ──► resize to ≤1024 px JPEG (expo-image-manipulator)
        ──► hidden WebView running the Cactus runtime (WebAssembly) + mirage.cact
        ──► cactus_describe() → JSON {scene, objects+boxes, text+boxes, …}
        ──► SQLite index on the phone ──► keyword search (objects > text > scene)
```

**Why a WebView?** Expo Go can only run the native modules built into it, and Cactus has no React Native module.
Cactus does publish an official WebAssembly build (`cactus.js` + `cactus.wasm`), and every Android and iOS WebView can run WebAssembly.
So the runtime and the weights are bundled as app assets, streamed into a hidden WebView at start-up, and every inference runs there.
Nothing is downloaded at runtime.

The trade-off: WebAssembly runs on the CPU in a single thread, with no NPU. It will be slower than Cactus's quoted native figures (107 ms CPU / 74 ms NPU on a Galaxy S26).
Measuring that gap is part of the experiment.

| Path | What |
| --- | --- |
| `src/engine/engineHtml.ts` | Page inside the WebView: loads the WASM, the weights and the RPC bridge |
| `src/engine/MirageEngine.tsx` | React provider: starts the engine, streams the files in, exposes `describe()` |
| `src/lib/parse.ts` | Turns Mirage JSON into scene / objects / text (tolerant of schema differences) |
| `src/lib/indexer.ts` | Gallery scan (expo-media-library), photo picker, background indexing job |
| `src/lib/search.ts` | Offline ranking with simple stemming and synonyms |
| `src/app/*` | Screens: Search, Index photos, Photo detail, Performance |
| `assets/model/` | `mirage.cact` weights and `cactus.wasm` runtime (see `vendor/README.md`) |

## Run it in Expo Go

1. Install **Expo Go** (SDK 58) on an Android or iOS phone.
2. On a computer on the **same Wi-Fi** network:
   ```sh
   npm ci
   npx expo start
   ```
3. Scan the QR code with Expo Go (Android) or the Camera app (iOS).

The first launch copies the 22 MB model from your computer to the phone over the local network.
After that, the model and all inference are on the phone. You can turn on airplane mode and keep searching.
Use LAN mode, not `--tunnel`, so the model isn't sent over the internet.

> In Expo Go, Android may not grant full gallery access. If **Scan gallery** is refused, use **Pick photos**: the system picker works everywhere. The APK has full gallery scanning.

## iOS

The same code runs on iOS: WKWebView supports WebAssembly, and gallery access works in Expo Go on iOS.

- **Test on an iPhone:** install Expo Go from the App Store and scan the `npx expo start` QR code with the Camera app.
- **Simulator build (needs a Mac to run):** `npm run build:ios-sim`.
- **Installable build for real iPhones:** `npm run build:ios`. This needs an Apple Developer account ($99/yr) and each test iPhone registered for ad-hoc distribution, or TestFlight. Apple doesn't allow sideloading like an APK.
- If you only share some photos (iOS 14+ "Limited access"), **Allow more photos** on the Index screen lets you add more.

## Build the APK

**Option A: GitHub Actions (no account needed).** Every push runs `.github/workflows/android-apk.yml`.
Download the APK from the run's **Artifacts** section. You can also start it by hand from the Actions tab: *Android APK → Run workflow*.

**Option B: EAS (Expo's cloud build).** You need a free Expo account.
```sh
npx eas-cli@latest login
npm run build:apk          # eas build -p android --profile preview
```

**Option C: Local.** You need Android Studio / Android SDK and JDK 17.
```sh
npx expo prebuild -p android
cd android && ./gradlew assembleRelease
# android/app/build/outputs/apk/release/app-release.apk
```

The release APK is signed with the debug key. That's fine for sideloading and testing, not for the Play Store.

## Testing checklist (what to measure)

| Metric | Where |
| --- | --- |
| Model start-up time (unpack, compile WASM, load weights) | Performance → Model start-up |
| Inference time per photo (mean / median / p90) | Performance → Your gallery, Benchmark |
| End-to-end throughput (photos/min) | Performance → Your gallery |
| Search quality | Search screen: try objects, scenes, text in photos |
| Offline | Airplane mode, then index and search |
| Memory stability | Index 500+ photos; check whether the engine restarts (the log shows it) |

**Export CSV report** shares a file with device info, start-up timings, the benchmark runs and per-photo timings.

## Known limitations

- OCR reads **Latin script only** (no Urdu or Arabic). Scene descriptions support en, de, fr, es, it, nl and pl.
- Mirage's JSON key layout is not formally documented. The parser handles the likely variants and falls back to searching every string in the output.
- Search is keyword based, not semantic. A small synonym list covers common cases (car ↔ vehicle, person ↔ man/woman, …).
- iOS builds need a Mac or EAS plus an Apple developer account. Expo Go on iOS works for testing.
