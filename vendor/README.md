# Vendored files

| File | Source | SHA-256 |
| --- | --- | --- |
| `assets/model/mirage.cact` | [Cactus-Compute/mirage](https://huggingface.co/Cactus-Compute/mirage) @ `3d03cee88c0acbe4e71b94b567ab14e6e55f40c9` | `4249a0f7515272ff76b9414bec17d7e7daf84b15b66c7fb4f17fce1e66f9f237` |
| `assets/model/cactus.wasm` | [Cactus-Compute/cactus](https://huggingface.co/Cactus-Compute/cactus) `releases/4.1.4/wasm/` | `fae56a5aae883224e8b196d2bc2fcd6ba1db5347ed2fcfd733f545775c7d3be0` |
| `vendor/cactus-4.1.4/cactus.js` | same release | `707341e44776ab0eb8dfc8f6a579ed5ac41e2ffc6419a18012f61619a6dfc70c` |
| `vendor/cactus-4.1.4/cactus.h` | same release (reference only) | `9be7eb25b1d89180495d04a0d2c27053f282dac85add50cacc48d73302819d9d` |
| `vendor/mirage-config.json` | Mirage `config.json` (reference only) | |

Both the model and the runtime are Apache-2.0.

`cactus.js` is inlined into the engine WebView through `src/engine/cactusSource.ts`.
After replacing it, run `npm run gen:engine`.

Benchmark photos in `assets/benchmark/` are from the COCO 2017 validation set
(images 39769, 139, 632, 724; Flickr images under Creative Commons licences, see
https://cocodataset.org/#termsofuse).
