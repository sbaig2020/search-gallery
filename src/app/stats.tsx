import { Asset } from 'expo-asset';
import * as Device from 'expo-device';
import * as FS from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { EngineStatus } from '../components/EngineStatus';
import { useMirage } from '../engine/MirageEngine';
import { prepareImage, useIndexJob } from '../lib/indexer';
import { parseMirage } from '../lib/parse';
import { summarize, toCsv, type Summary } from '../lib/stats';
import { useIndex } from '../lib/store';
import { fmtBytes, fmtMs, useTheme } from '../theme';

/** Fixed images (COCO val2017) so results are comparable across phones. */
const BENCH = [
  { name: 'two cats on a couch', mod: require('../../assets/benchmark/coco_000000039769.jpg') },
  { name: 'living room', mod: require('../../assets/benchmark/coco_000000000139.jpg') },
  { name: 'bedroom', mod: require('../../assets/benchmark/coco_000000000632.jpg') },
  { name: 'stop sign street', mod: require('../../assets/benchmark/coco_000000000724.jpg') },
];
const BENCH_SIDE = 1024;
const REPS = 3;

type BenchRow = { name: string; runs: number[]; decodeMs: number; prepMs: number; objects: number; textLines: number; jsonChars: number; scene: string };

export default function StatsScreen() {
  const t = useTheme();
  const engine = useMirage();
  const { records } = useIndex();
  const job = useIndexJob();
  const [bench, setBench] = useState<BenchRow[] | null>(null);
  const [benchState, setBenchState] = useState<string | null>(null);
  const [benchErr, setBenchErr] = useState<string | null>(null);

  const infer = useMemo(() => summarize(records.map((r) => r.infer_ms)), [records]);
  const total = useMemo(() => summarize(records.map((r) => r.total_ms)), [records]);
  const prep = useMemo(() => summarize(records.map((r) => r.prep_ms)), [records]);
  const throughput = total ? 60000 / total.mean : null;

  const runBenchmark = async () => {
    setBench(null);
    setBenchErr(null);
    try {
      const assets = await Asset.loadAsync(BENCH.map((b) => b.mod));
      const rows: BenchRow[] = [];
      for (let i = 0; i < BENCH.length; i++) {
        const a = assets[i];
        setBenchState(`Image ${i + 1}/${BENCH.length}: ${BENCH[i].name}`);
        const img = await prepareImage(a.localUri!, a.width ?? 0, a.height ?? 0, BENCH_SIDE);
        if (i === 0) await engine.describe(img.base64); // warm-up, not counted
        const runs: number[] = [];
        let last = await engine.describe(img.base64);
        runs.push(last.inferMs);
        for (let r = 1; r < REPS; r++) {
          last = await engine.describe(img.base64);
          runs.push(last.inferMs);
        }
        const p = parseMirage(last.raw);
        rows.push({
          name: BENCH[i].name,
          runs,
          decodeMs: last.decodeMs,
          prepMs: img.prepMs,
          objects: p.objects.length,
          textLines: p.text.length,
          jsonChars: last.json.length,
          scene: p.scene,
        });
        setBench([...rows]);
        await FS.deleteAsync(img.fileUri, { idempotent: true });
      }
      setBenchState(null);
    } catch (e: any) {
      setBenchState(null);
      setBenchErr(String(e?.message ?? e));
    }
  };

  const exportCsv = async () => {
    const tm = engine.timings;
    const rows: (string | number | null)[][] = [
      ['section', 'key', 'value'],
      ['device', 'manufacturer', Device.manufacturer],
      ['device', 'model', Device.modelName],
      ['device', 'os', `${Device.osName} ${Device.osVersion}`],
      ['device', 'total_memory_bytes', Device.totalMemory],
      ['device', 'year_class', Device.deviceYearClass],
      ['engine', 'runtime', `cactus ${engine.runtimeVersion} wasm (WebView)`],
      ['engine', 'wasm_simd', String(engine.webInfo?.simd ?? '')],
      ['engine', 'webview', engine.webInfo?.userAgent ?? ''],
      ['engine', 'weights_bytes', engine.weightsBytes],
      ['engine', 'default_options_fallback', String(engine.usingDefaultOptions)],
      ['load', 'assets_ms', tm?.assetsMs ?? null],
      ['load', 'runtime_transfer_ms', tm?.runtimeTransferMs ?? null],
      ['load', 'wasm_compile_ms', tm?.compileMs ?? null],
      ['load', 'weights_transfer_ms', tm?.weightsTransferMs ?? null],
      ['load', 'model_load_ms', tm?.modelLoadMs ?? null],
      ['load', 'total_ms', tm?.totalMs ?? null],
      [],
      ['benchmark_image', 'max_side', 'run_ms', 'decode_ms', 'resize_ms', 'objects', 'text_lines', 'json_chars', 'scene'],
      ...(bench ?? []).flatMap((b) => b.runs.map((ms) => [b.name, BENCH_SIDE, ms.toFixed(1), b.decodeMs.toFixed(1), b.prepMs, b.objects, b.textLines, b.jsonChars, b.scene])),
      [],
      ['photo_id', 'width', 'height', 'max_side', 'resize_ms', 'decode_ms', 'inference_ms', 'total_ms', 'objects', 'text_lines'],
      ...records.map((r) => [r.id, r.width, r.height, r.max_side, r.prep_ms, r.decode_ms.toFixed(1), r.infer_ms.toFixed(1), r.total_ms, r.parsed.objects.length, r.parsed.text.length]),
    ];
    const uri = `${FS.cacheDirectory}mirage-performance-${Date.now()}.csv`;
    await FS.writeAsStringAsync(uri, toCsv(rows));
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: 'Mirage performance report' });
  };

  const tm = engine.timings;
  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={styles.content}>
      <EngineStatus />

      <Card title="This device" t={t}>
        <KV t={t} k="Phone" v={`${Device.manufacturer ?? ''} ${Device.modelName ?? ''}`.trim() || 'unknown'} />
        <KV t={t} k="OS" v={`${Device.osName ?? ''} ${Device.osVersion ?? ''}`} />
        <KV t={t} k="RAM" v={Device.totalMemory ? fmtBytes(Device.totalMemory) : 'unknown'} />
        <KV t={t} k="Runtime" v={`Cactus ${engine.runtimeVersion}, WebAssembly in WebView`} />
        <KV t={t} k="WASM SIMD" v={engine.webInfo ? (engine.webInfo.simd ? 'yes' : 'no') : '…'} />
        <KV t={t} k="Model file" v={engine.weightsBytes ? fmtBytes(engine.weightsBytes) : '…'} />
      </Card>

      <Card title="Model start-up" t={t}>
        <KV t={t} k="Unpack bundled files" v={fmtMs(tm?.assetsMs)} />
        <KV t={t} k="Runtime → WebView" v={fmtMs(tm?.runtimeTransferMs)} />
        <KV t={t} k="Compile WebAssembly" v={fmtMs(tm?.compileMs)} />
        <KV t={t} k="Weights → WebView" v={fmtMs(tm?.weightsTransferMs)} />
        <KV t={t} k="cactus_load" v={fmtMs(tm?.modelLoadMs)} />
        <KV t={t} k="Total" v={fmtMs(tm?.totalMs)} bold />
      </Card>

      <Card title={`Benchmark (${BENCH.length} fixed photos × ${REPS} runs, ${BENCH_SIDE}px)`} t={t}>
        <Text style={[styles.help, { color: t.textMuted }]}>
          Same images on every phone, so numbers can be compared between devices. First run is a warm-up and is not counted.
        </Text>
        <Btn t={t} label={benchState ? 'Running…' : 'Run benchmark'} onPress={runBenchmark} disabled={engine.stage !== 'ready' || !!benchState || job.running} />
        {job.running ? <Text style={[styles.help, { color: t.warn }]}>Wait for indexing to finish first.</Text> : null}
        {benchState ? <Text style={{ color: t.textMuted }}>{benchState}</Text> : null}
        {benchErr ? <Text style={{ color: t.danger }} selectable>{benchErr}</Text> : null}
        {bench?.map((b) => {
          const s = summarize(b.runs)!;
          return (
            <View key={b.name} style={[styles.benchRow, { borderColor: t.border }]}>
              <Text style={{ color: t.text, fontWeight: '600' }}>{b.name}</Text>
              <Text style={{ color: t.textMuted, fontSize: 12 }}>
                inference mean {fmtMs(s.mean)} (min {fmtMs(s.min)}, max {fmtMs(s.max)}) · decode {fmtMs(b.decodeMs)} · {b.objects} objects ·{' '}
                {b.textLines} text lines
              </Text>
              {b.scene ? <Text numberOfLines={2} style={{ color: t.text, fontSize: 12 }}>“{b.scene}”</Text> : null}
            </View>
          );
        })}
        {bench && bench.length === BENCH.length ? (
          <KV t={t} k="Overall mean inference" v={fmtMs(summarize(bench.flatMap((b) => b.runs))!.mean)} bold />
        ) : null}
      </Card>

      <Card title={`Your gallery (${records.length} photos indexed)`} t={t}>
        <StatRow t={t} label="Inference" s={infer} />
        <StatRow t={t} label="Resize + encode" s={prep} />
        <StatRow t={t} label="End-to-end per photo" s={total} />
        <KV t={t} k="Throughput" v={throughput ? `${throughput.toFixed(1)} photos / min` : '–'} bold />
      </Card>

      <Btn t={t} label="Export CSV report" onPress={exportCsv} primary />

      {engine.logs.length ? (
        <Card title="Engine log" t={t}>
          <Text style={[styles.mono, { color: t.textMuted }]} selectable>
            {engine.logs.slice(-30).join('\n')}
          </Text>
        </Card>
      ) : null}
    </ScrollView>
  );
}

type T = ReturnType<typeof useTheme>;

function Card({ title, children, t }: { title: string; children: React.ReactNode; t: T }) {
  return (
    <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.border }]}>
      <Text style={[styles.cardTitle, { color: t.text }]}>{title}</Text>
      {children}
    </View>
  );
}

function KV({ k, v, t, bold }: { k: string; v: string; t: T; bold?: boolean }) {
  return (
    <View style={styles.kv}>
      <Text style={{ color: t.textMuted, flex: 1 }}>{k}</Text>
      <Text style={{ color: t.text, fontWeight: bold ? '700' : '500', flexShrink: 1, textAlign: 'right' }} selectable>
        {v}
      </Text>
    </View>
  );
}

function StatRow({ label, s, t }: { label: string; s: Summary | null; t: T }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ color: t.text, fontWeight: '600' }}>{label}</Text>
      <Text style={{ color: t.textMuted, fontSize: 12 }}>
        {s ? `mean ${fmtMs(s.mean)} · median ${fmtMs(s.p50)} · p90 ${fmtMs(s.p90)} · min ${fmtMs(s.min)} · max ${fmtMs(s.max)}` : 'no data yet'}
      </Text>
    </View>
  );
}

function Btn({ label, onPress, disabled, primary, t }: { label: string; onPress: () => void; disabled?: boolean; primary?: boolean; t: T }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.btn, { backgroundColor: primary ? t.accent : t.surfaceAlt, opacity: disabled ? 0.4 : 1 }]}>
      <Text style={{ color: primary ? t.accentText : t.text, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 14, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  kv: { flexDirection: 'row', gap: 12 },
  help: { fontSize: 12, lineHeight: 17 },
  btn: { paddingHorizontal: 16, paddingVertical: 11, borderRadius: 10, alignSelf: 'flex-start' },
  benchRow: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, gap: 2 },
  mono: { fontFamily: 'monospace', fontSize: 10, lineHeight: 14 },
});
