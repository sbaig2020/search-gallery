import { Asset } from 'expo-asset';
import * as FS from 'expo-file-system/legacy';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { CACTUS_VERSION } from './cactusSource';
import { buildEngineHtml } from './engineHtml';

// react-native-webview's props intersect to `never` under TS 6 + React 19 types;
// the runtime component is fine, so loosen the JSX typing for this one use.
const EngineWebView = WebView as unknown as React.ComponentType<Record<string, unknown> & { ref?: React.Ref<WebView> }>;

const WEIGHTS = require('../../assets/model/mirage.cact');
const RUNTIME = require('../../assets/model/cactus.wasm');

/** 768 KiB per chunk: a multiple of 3, so each base64 chunk decodes independently. */
const CHUNK = 3 * 256 * 1024;

/**
 * Options sent to cactus_describe while indexing. Masks are left out on purpose:
 * search only needs the scene text, object names and OCR lines. If the engine
 * rejects these keys we fall back to its defaults ('{}') and remember that.
 */
const INDEX_OPTIONS = JSON.stringify({ sections: ['scene', 'objects', 'text'], fields: ['bbox', 'score'] });

export type EngineStage =
  | 'idle'
  | 'preparing'
  | 'runtime'
  | 'compiling'
  | 'weights'
  | 'loading'
  | 'ready'
  | 'error';

export type LoadTimings = {
  assetsMs: number;
  runtimeTransferMs: number;
  compileMs: number;
  weightsTransferMs: number;
  modelLoadMs: number;
  totalMs: number;
};

export type WebInfo = { userAgent: string; simd: boolean; hardwareConcurrency: number; deviceMemory: number | null };

export type DescribeResult = {
  raw: unknown;
  json: string;
  width: number;
  height: number;
  decodeMs: number;
  inferMs: number;
  roundTripMs: number;
  heapBytes: number;
  optionsUsed: string;
};

type EngineState = {
  stage: EngineStage;
  progress: number; // 0..1 within the current stage
  error: string | null;
  timings: LoadTimings | null;
  webInfo: WebInfo | null;
  runtimeVersion: string;
  weightsBytes: number;
  usingDefaultOptions: boolean;
};

type EngineApi = EngineState & {
  start: () => void;
  describe: (jpegBase64: string, options?: string) => Promise<DescribeResult>;
  logs: string[];
};

const Ctx = createContext<EngineApi | null>(null);

export function useMirage(): EngineApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useMirage must be used inside <MirageEngineProvider>');
  return v;
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

export function MirageEngineProvider({ children }: { children: React.ReactNode }) {
  const web = useRef<WebView>(null);
  const pending = useRef(new Map<number, Pending>());
  const nextId = useRef(1);
  const readyWaiters = useRef<(() => void)[]>([]);
  const pageReady = useRef(false);
  const starting = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const optionsFallback = useRef(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [webKey, setWebKey] = useState(0);
  const [state, setState] = useState<EngineState>({
    stage: 'idle',
    progress: 0,
    error: null,
    timings: null,
    webInfo: null,
    runtimeVersion: CACTUS_VERSION,
    weightsBytes: 0,
    usingDefaultOptions: false,
  });
  const html = useMemo(buildEngineHtml, []);

  const pushLog = useCallback((line: string) => {
    setLogs((l) => (l.length > 200 ? [...l.slice(-150), line] : [...l, line]));
  }, []);

  const call = useCallback(<T,>(method: string, args?: object): Promise<T> => {
    const id = nextId.current++;
    return new Promise<T>((resolve, reject) => {
      pending.current.set(id, { resolve, reject });
      web.current?.injectJavaScript(`window.__rpc(${id},${JSON.stringify(method)},${JSON.stringify(args ?? {})});true;`);
    });
  }, []);

  const waitForPage = useCallback(
    () => (pageReady.current ? Promise.resolve() : new Promise<void>((r) => readyWaiters.current.push(r))),
    [],
  );

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      let msg: any;
      try {
        msg = JSON.parse(e.nativeEvent.data);
      } catch {
        return;
      }
      if (msg.ready) {
        pageReady.current = true;
        readyWaiters.current.splice(0).forEach((r) => r());
        return;
      }
      if (msg.log) {
        pushLog(`[${msg.log}] ${msg.msg}`);
        return;
      }
      const p = pending.current.get(msg.id);
      if (!p) return;
      pending.current.delete(msg.id);
      msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error));
    },
    [pushLog],
  );

  /** Streams a local file into the WebView as base64 chunks. */
  const streamFile = useCallback(
    async (uri: string, size: number, method: string, onProgress: (f: number) => void) => {
      for (let offset = 0; offset < size; offset += CHUNK) {
        const length = Math.min(CHUNK, size - offset);
        const b64 = await FS.readAsStringAsync(uri, { encoding: FS.EncodingType.Base64, position: offset, length });
        await call(method, { offset, b64 });
        onProgress(Math.min(1, (offset + length) / size));
      }
    },
    [call],
  );

  const start = useCallback(() => {
    if (starting.current) return;
    starting.current = true;
    (async () => {
      const t0 = Date.now();
      const set = (patch: Partial<EngineState>) => setState((s) => ({ ...s, ...patch }));
      try {
        set({ stage: 'preparing', progress: 0, error: null });
        // Copies the bundled files to a readable local path (no network in a release build).
        const [weights, runtime] = await Asset.loadAsync([WEIGHTS, RUNTIME]);
        const wInfo = await FS.getInfoAsync(weights.localUri!);
        const rInfo = await FS.getInfoAsync(runtime.localUri!);
        if (!wInfo.exists || !rInfo.exists) throw new Error('bundled model files are missing');
        const assetsMs = Date.now() - t0;
        await waitForPage();
        const webInfo = await call<WebInfo>('info');
        set({ webInfo, weightsBytes: wInfo.size });

        let t = Date.now();
        set({ stage: 'runtime', progress: 0 });
        await call('wasmBegin', { size: rInfo.size });
        await streamFile(runtime.localUri!, rInfo.size, 'wasmChunk', (progress) => set({ progress }));
        const runtimeTransferMs = Date.now() - t;

        set({ stage: 'compiling', progress: 0 });
        const { compileMs } = await call<{ compileMs: number }>('boot');

        t = Date.now();
        set({ stage: 'weights', progress: 0 });
        await call('weightsBegin', { size: wInfo.size });
        await streamFile(weights.localUri!, wInfo.size, 'weightsChunk', (progress) => set({ progress }));
        const weightsTransferMs = Date.now() - t;

        set({ stage: 'loading', progress: 0 });
        const { loadMs } = await call<{ loadMs: number }>('load');
        set({
          stage: 'ready',
          progress: 1,
          timings: {
            assetsMs,
            runtimeTransferMs,
            compileMs,
            weightsTransferMs,
            modelLoadMs: loadMs,
            totalMs: Date.now() - t0,
          },
        });
      } catch (err: any) {
        starting.current = false;
        set({ stage: 'error', error: String(err?.message ?? err) });
      }
    })();
  }, [call, streamFile, waitForPage]);

  /** WebView died (usually out of memory): fail pending calls and rebuild it. */
  const onEngineDied = useCallback((reason: string) => {
    pageReady.current = false;
    starting.current = false;
    pending.current.forEach((p) => p.reject(new Error(reason)));
    pending.current.clear();
    setState((s) => ({ ...s, stage: 'error', error: `${reason}. Tap Retry to reload the model.` }));
    setWebKey((k) => k + 1);
  }, []);

  // Load the model as soon as the app opens.
  useEffect(() => {
    start();
  }, [start]);

  const describe = useCallback(
    (jpegBase64: string, options?: string): Promise<DescribeResult> => {
      const run = async (): Promise<DescribeResult> => {
        const tryOnce = async (opts: string) => {
          const t = Date.now();
          const r = await call<Omit<DescribeResult, 'raw' | 'roundTripMs' | 'optionsUsed'>>('describe', {
            b64: jpegBase64,
            options: opts,
          });
          return { ...r, raw: JSON.parse(r.json), roundTripMs: Date.now() - t, optionsUsed: opts };
        };
        const preferred = options ?? (optionsFallback.current ? '{}' : INDEX_OPTIONS);
        try {
          return await tryOnce(preferred);
        } catch (err) {
          // Only an engine-side rejection suggests the option keys are wrong.
          const engineRejected = String((err as Error).message).includes('cactus_describe failed');
          if (preferred === '{}' || options !== undefined || !engineRejected) throw err;
          pushLog(`[warn] index options rejected (${String((err as Error).message)}); using engine defaults`);
          optionsFallback.current = true;
          setState((s) => ({ ...s, usingDefaultOptions: true }));
          return await tryOnce('{}');
        }
      };
      // Serialize: the WebView runs one inference at a time.
      const p = queue.current.then(run, run);
      queue.current = p.catch(() => undefined);
      return p;
    },
    [call, pushLog],
  );

  const api = useMemo<EngineApi>(() => ({ ...state, start, describe, logs }), [state, start, describe, logs]);

  return (
    <Ctx.Provider value={api}>
      {children}
      <View style={styles.hidden} pointerEvents="none">
        <EngineWebView
          key={webKey}
          ref={web}
          source={{ html, baseUrl: 'https://localhost/' }}
          originWhitelist={['*']}
          onMessage={onMessage}
          javaScriptEnabled
          cacheEnabled={false}
          onContentProcessDidTerminate={() => onEngineDied('engine process was terminated by the OS (iOS)')}
          onRenderProcessGone={() => onEngineDied('engine process crashed (Android WebView)')}
        />
      </View>
    </Ctx.Provider>
  );
}

const styles = StyleSheet.create({
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, left: -10, top: -10 },
});
