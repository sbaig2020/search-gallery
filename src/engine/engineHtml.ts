import { CACTUS_JS } from './cactusSource';

/**
 * The page that runs inside a hidden WebView. It hosts the Cactus WebAssembly
 * runtime and the Mirage weights. Expo Go cannot load custom native libraries,
 * but every Android/iOS WebView can run WebAssembly, so this is how Mirage
 * runs on-device without a custom native build.
 *
 * Protocol: React Native calls window.__rpc(id, method, args) through
 * injectJavaScript; the page answers with postMessage({ id, ok, result | error }).
 * Large binaries (wasm, weights) arrive as base64 chunks written straight into
 * preallocated buffers.
 */
const BRIDGE = String.raw`
(function () {
  var send = function (o) { window.ReactNativeWebView.postMessage(JSON.stringify(o)); };
  ['log', 'warn', 'error'].forEach(function (k) {
    var orig = console[k];
    console[k] = function () {
      try { send({ log: k, msg: Array.prototype.map.call(arguments, String).join(' ') }); } catch (e) {}
      orig && orig.apply(console, arguments);
    };
  });
  window.onerror = function (m) { send({ log: 'error', msg: 'onerror: ' + m }); };

  var M = null;           // Emscripten module
  var wasmBytes = null;   // Uint8Array for cactus.wasm while it is streamed in
  var weightsPtr = 0, weightsSize = 0, weightsLoaded = false;
  var outPtr = 0, OUT_CAP = 4 * 1024 * 1024;
  var rgbPtr = 0, rgbCap = 0;
  var canvas = document.createElement('canvas');
  var ctx = canvas.getContext('2d', { willReadFrequently: true });

  function b64ToBytes(b64, target, offset) {
    var bin = atob(b64), n = bin.length;
    for (var i = 0; i < n; i++) target[offset + i] = bin.charCodeAt(i);
    return n;
  }
  function cstr(ptr) {
    var heap = M.HEAPU8, end = ptr;
    while (heap[end]) end++;
    return new TextDecoder().decode(heap.subarray(ptr, end));
  }
  function lastError() { return M.ccall('cactus_last_error', 'string', [], []) || 'unknown error'; }
  function decodeImage(b64) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('could not decode image')); };
      img.src = 'data:image/jpeg;base64,' + b64;
    });
  }

  var handlers = {
    info: function () {
      // Tiny module using a v128 opcode: validates only if WASM SIMD is supported.
      var simd = WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]));
      return { userAgent: navigator.userAgent, simd: simd, hardwareConcurrency: navigator.hardwareConcurrency || 0,
               deviceMemory: navigator.deviceMemory || null };
    },
    wasmBegin: function (a) { wasmBytes = new Uint8Array(a.size); return true; },
    wasmChunk: function (a) { return b64ToBytes(a.b64, wasmBytes, a.offset); },
    boot: function () {
      var t0 = performance.now();
      return createCactus({ wasmBinary: wasmBytes }).then(function (mod) {
        M = mod; wasmBytes = null;
        outPtr = M._malloc(OUT_CAP);
        return { compileMs: performance.now() - t0 };
      });
    },
    weightsBegin: function (a) {
      weightsSize = a.size; weightsPtr = M._malloc(a.size);
      if (!weightsPtr) throw new Error('out of memory allocating ' + a.size + ' bytes for weights');
      return true;
    },
    // M.HEAPU8 is re-read on every chunk because heap growth replaces the buffer.
    weightsChunk: function (a) { return b64ToBytes(a.b64, M.HEAPU8, weightsPtr + a.offset); },
    load: function () {
      var t0 = performance.now();
      // cactus_load(ptr: i32, size: i64): wasm i64 params must be BigInt (WebKit throws on a Number).
      var rc = M._cactus_load(weightsPtr, BigInt(weightsSize));
      if (rc < 0) throw new Error('cactus_load failed (' + rc + '): ' + lastError());
      var models = M.ccall('cactus_models', 'number', [], []);
      if (!(models & 4)) throw new Error('archive is not a Mirage vision model (models=' + models + ')');
      weightsLoaded = true;
      return { loadMs: performance.now() - t0, models: models, heapBytes: M.HEAPU8.length };
    },
    describe: function (a) {
      if (!weightsLoaded) throw new Error('model not loaded');
      var t0 = performance.now();
      return decodeImage(a.b64).then(function (img) {
        var w = img.naturalWidth, h = img.naturalHeight;
        canvas.width = w; canvas.height = h;
        ctx.drawImage(img, 0, 0);
        var rgba = ctx.getImageData(0, 0, w, h).data;
        var need = w * h * 3;
        if (need > rgbCap) { if (rgbPtr) M._free(rgbPtr); rgbPtr = M._malloc(need); rgbCap = need; }
        var heap = M.HEAPU8, j = rgbPtr;
        for (var i = 0; i < rgba.length; i += 4) { heap[j++] = rgba[i]; heap[j++] = rgba[i + 1]; heap[j++] = rgba[i + 2]; }
        var t1 = performance.now();
        var rc = M.ccall('cactus_describe', 'number',
          ['number', 'number', 'number', 'string', 'string', 'string', 'number', 'number'],
          [rgbPtr, w, h, a.options || '{}', a.language || null, a.keywords || null, outPtr, OUT_CAP]);
        var t2 = performance.now();
        if (rc < 0) throw new Error('cactus_describe failed (' + rc + '): ' + lastError());
        return { json: cstr(outPtr), width: w, height: h, decodeMs: t1 - t0, inferMs: t2 - t1,
                 heapBytes: M.HEAPU8.length };
      });
    }
  };

  window.__rpc = function (id, method, args) {
    Promise.resolve()
      .then(function () {
        var h = handlers[method];
        if (!h) throw new Error('unknown method ' + method);
        return h(args || {});
      })
      .then(function (result) { send({ id: id, ok: true, result: result }); },
            function (err) { send({ id: id, ok: false, error: String((err && err.message) || err) }); });
  };
  send({ ready: true });
})();
`;

export function buildEngineHtml(): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"></head><body>' +
    '<script>' + CACTUS_JS + '\n</script>' +
    '<script>' + BRIDGE + '</script>' +
    '</body></html>'
  );
}
