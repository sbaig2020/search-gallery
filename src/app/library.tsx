import { useEffect, useState } from 'react';
import { presentPermissionsPicker } from 'expo-media-library';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { EngineStatus } from '../components/EngineStatus';
import { useMirage } from '../engine/MirageEngine';
import { clearPhotos, getMeta, setMeta } from '../lib/db';
import {
  cancelIndexJob,
  libraryCandidates,
  pickerCandidates,
  runIndexJob,
  useIndexJob,
} from '../lib/indexer';
import { reloadIndex, useIndex } from '../lib/store';
import { fmtMs, useTheme } from '../theme';

const SIDES = [512, 1024, 1536];
const BATCHES = [25, 100, 500, 5000];

export default function LibraryScreen() {
  const t = useTheme();
  const engine = useMirage();
  const job = useIndexJob();
  const { records } = useIndex();
  const [maxSide, setMaxSide] = useState(1024);
  const [batch, setBatch] = useState(100);
  const [note, setNote] = useState<string | null>(null);
  const [limited, setLimited] = useState(false);
  const ready = engine.stage === 'ready';

  useEffect(() => {
    getMeta('maxSide').then((v) => v && setMaxSide(Number(v)));
  }, []);
  const chooseSide = (s: number) => {
    setMaxSide(s);
    setMeta('maxSide', String(s));
  };

  const scanLibrary = async () => {
    try {
      const { access, items } = await libraryCandidates(batch);
      if (access === 'denied') {
        setNote('Photo access was denied. Use “Pick photos” instead, or allow access in Settings.');
        return;
      }
      setLimited(access === 'limited');
      setNote(
        items.length === 0
          ? 'Every photo this app can see is already indexed.'
          : access === 'limited'
            ? `Limited access: indexing ${items.length} photos you allowed.`
            : `Indexing the ${items.length} newest unindexed photos.`,
      );
      runIndexJob(engine.describe, items, maxSide);
    } catch (e: any) {
      // Expo Go may not be allowed full gallery access on some Android versions.
      setNote(`Gallery scan unavailable here (${e?.message ?? e}). Use “Pick photos”, or install the APK build.`);
    }
  };

  const pick = async () => {
    const items = await pickerCandidates();
    if (items.length) runIndexJob(engine.describe, items, maxSide);
  };

  const clear = () =>
    Alert.alert('Clear index?', 'Removes all search data. Your photos are not touched.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          await clearPhotos();
          await reloadIndex();
        },
      },
    ]);

  const pct = job.total ? job.done / job.total : 0;
  const avg = job.recentInferMs.length ? job.recentInferMs.reduce((a, b) => a + b, 0) / job.recentInferMs.length : null;
  const elapsed = (job.finishedAt ?? Date.now()) - job.startedAt;
  const eta = job.running && job.done > 0 ? (elapsed / job.done) * (job.total - job.done) : null;

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={styles.content}>
      <EngineStatus />

      <Section title="Image size sent to Mirage" t={t}>
        <Segmented values={SIDES} value={maxSide} onChange={chooseSide} fmt={(v) => `${v}px`} t={t} />
        <Text style={[styles.help, { color: t.textMuted }]}>
          Longest side after resizing. Larger sizes help read small text (OCR) but take longer to prepare.
        </Text>
      </Section>

      <Section title="Add photos" t={t}>
        <Text style={[styles.label, { color: t.text }]}>Batch size for gallery scan</Text>
        <Segmented values={BATCHES} value={batch} onChange={setBatch} fmt={(v) => (v >= 5000 ? 'All' : String(v))} t={t} />
        <View style={styles.row}>
          <Btn label="Scan gallery" onPress={scanLibrary} disabled={!ready || job.running} t={t} primary />
          <Btn label="Pick photos" onPress={pick} disabled={!ready || job.running} t={t} />
        </View>
        {note ? <Text style={[styles.help, { color: t.textMuted }]}>{note}</Text> : null}
        {limited ? (
          // iOS 14+ / Android 14+: the user shared only some photos; let them share more.
          <Btn
            label="Allow more photos"
            onPress={() => presentPermissionsPicker(['photo']).catch(() => undefined)}
            disabled={job.running || (Platform.OS === 'android' && Number(Platform.Version) < 34)}
            t={t}
          />
        ) : null}
      </Section>

      {job.total > 0 ? (
        <Section title={job.running ? 'Indexing…' : 'Last run'} t={t}>
          <View style={[styles.track, { backgroundColor: t.surfaceAlt }]}>
            <View style={[styles.bar, { width: `${pct * 100}%`, backgroundColor: t.accent }]} />
          </View>
          <Text style={{ color: t.text }}>
            {job.done} / {job.total} photos{job.failed ? ` · ${job.failed} failed` : ''}
          </Text>
          <Text style={{ color: t.textMuted, fontSize: 13 }}>
            Avg inference {fmtMs(avg)} · elapsed {fmtMs(elapsed)}
            {eta != null ? ` · ~${fmtMs(eta)} left` : ''}
          </Text>
          {job.lastError ? <Text style={{ color: t.danger, fontSize: 12 }}>Last error: {job.lastError}</Text> : null}
          {job.running ? <Btn label="Stop" onPress={cancelIndexJob} t={t} /> : null}
        </Section>
      ) : null}

      <Section title="Index" t={t}>
        <Text style={{ color: t.text }}>{records.length} photos searchable</Text>
        <Text style={[styles.help, { color: t.textMuted }]}>
          Mirage stores scene descriptions, object names and text it reads in a local database. Small thumbnails are kept
          for display. Nothing leaves the phone.
        </Text>
        <Btn label="Clear index" onPress={clear} disabled={job.running} t={t} danger />
      </Section>
    </ScrollView>
  );
}

type T = ReturnType<typeof useTheme>;

function Section({ title, children, t }: { title: string; children: React.ReactNode; t: T }) {
  return (
    <View style={[styles.section, { backgroundColor: t.surface, borderColor: t.border }]}>
      <Text style={[styles.sectionTitle, { color: t.text }]}>{title}</Text>
      {children}
    </View>
  );
}

function Segmented<V extends number>({ values, value, onChange, fmt, t }: { values: V[]; value: V; onChange: (v: V) => void; fmt: (v: V) => string; t: T }) {
  return (
    <View style={[styles.seg, { backgroundColor: t.surfaceAlt }]}>
      {values.map((v) => (
        <Pressable key={v} onPress={() => onChange(v)} style={[styles.segItem, v === value && { backgroundColor: t.surface }]}>
          <Text style={{ color: v === value ? t.text : t.textMuted, fontWeight: v === value ? '700' : '500' }}>{fmt(v)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Btn({ label, onPress, disabled, primary, danger, t }: { label: string; onPress: () => void; disabled?: boolean; primary?: boolean; danger?: boolean; t: T }) {
  const bg = primary ? t.accent : t.surfaceAlt;
  const fg = primary ? t.accentText : danger ? t.danger : t.text;
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.btn, { backgroundColor: bg, opacity: disabled ? 0.4 : 1 }]}>
      <Text style={{ color: fg, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  section: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 14, gap: 10 },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '600' },
  help: { fontSize: 12, lineHeight: 17 },
  row: { flexDirection: 'row', gap: 8 },
  seg: { flexDirection: 'row', borderRadius: 10, padding: 3 },
  segItem: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 8 },
  btn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, alignSelf: 'flex-start' },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  bar: { height: 6 },
});
