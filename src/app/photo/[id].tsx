import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BoxOverlay, type OverlayBox } from '../../components/BoxOverlay';
import { thumbUri } from '../../lib/indexer';
import { queryTerms } from '../../lib/search';
import { getRecord, useIndex } from '../../lib/store';
import { fmtMs, useTheme } from '../../theme';

export default function PhotoScreen() {
  const t = useTheme();
  const { id, q } = useLocalSearchParams<{ id: string; q?: string }>();
  useIndex(); // re-render if the index changes
  const rec = getRecord(id);
  const [showText, setShowText] = useState(true);
  const [showRaw, setShowRaw] = useState(false);

  const terms = useMemo(() => new Set(queryTerms(q ?? '').flat()), [q]);

  const boxes = useMemo<OverlayBox[]>(() => {
    if (!rec) return [];
    const hit = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).some((w) => terms.has(w) || terms.has(w.replace(/s$/, '')));
    const objs: OverlayBox[] = rec.parsed.objects
      .filter((o) => o.box)
      .map((o) => ({ box: o.box!, label: o.label, kind: 'object', highlight: hit(o.label) }));
    const txt: OverlayBox[] = showText
      ? rec.parsed.text.filter((l) => l.box).map((l) => ({ box: l.box!, label: l.text, kind: 'text', highlight: hit(l.text) }))
      : [];
    return [...objs, ...txt];
  }, [rec, terms, showText]);

  if (!rec) {
    return (
      <View style={[styles.center, { backgroundColor: t.bg }]}>
        <Text style={{ color: t.textMuted }}>Photo not found.</Text>
      </View>
    );
  }

  let pretty = rec.raw;
  try {
    pretty = JSON.stringify(JSON.parse(rec.raw), null, 2);
  } catch {}

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: rec.labels[0] ? cap(rec.labels[0]) : 'Photo' }} />
      <BoxOverlay uri={thumbUri(rec.thumb)} aspect={rec.width / rec.height} boxes={boxes} />

      <View style={styles.pills}>
        <Pill t={t} label={`Inference ${fmtMs(rec.infer_ms)}`} />
        <Pill t={t} label={`Resize ${fmtMs(rec.prep_ms)}`} />
        <Pill t={t} label={`Decode ${fmtMs(rec.decode_ms)}`} />
        <Pill t={t} label={`${rec.width}×${rec.height}`} />
      </View>

      {rec.parsed.scene ? (
        <Card title="Scene" t={t}>
          <Text style={[styles.body, { color: t.text }]} selectable>
            {rec.parsed.scene}
          </Text>
        </Card>
      ) : null}

      <Card title={`Objects (${rec.parsed.objects.length})`} t={t}>
        {rec.parsed.objects.length === 0 ? (
          <Text style={{ color: t.textMuted }}>None detected.</Text>
        ) : (
          <View style={styles.pills}>
            {rec.parsed.objects.map((o, i) => (
              <Pill key={i} t={t} label={`${o.label}${o.score != null ? ` ${Math.round(o.score * (o.score <= 1 ? 100 : 1))}%` : ''}`} />
            ))}
          </View>
        )}
      </Card>

      <Card title={`Text read (${rec.parsed.text.length})`} t={t} action={rec.parsed.text.length ? { label: showText ? 'Hide boxes' : 'Show boxes', onPress: () => setShowText((v) => !v) } : undefined}>
        {rec.parsed.text.length === 0 ? (
          <Text style={{ color: t.textMuted }}>No text found. (Mirage reads Latin script only.)</Text>
        ) : (
          rec.parsed.text.map((l, i) => (
            <Text key={i} style={[styles.body, { color: t.text }]} selectable>
              {l.text}
            </Text>
          ))
        )}
      </Card>

      <Card title="Raw Mirage output" t={t} action={{ label: showRaw ? 'Hide' : 'Show', onPress: () => setShowRaw((v) => !v) }}>
        {showRaw ? (
          <Text style={[styles.mono, { color: t.text }]} selectable>
            {pretty}
          </Text>
        ) : (
          <Text style={{ color: t.textMuted, fontSize: 12 }}>{rec.raw.length.toLocaleString()} characters of JSON</Text>
        )}
      </Card>
    </ScrollView>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type T = ReturnType<typeof useTheme>;

function Pill({ label, t }: { label: string; t: T }) {
  return (
    <View style={[styles.pill, { backgroundColor: t.surfaceAlt }]}>
      <Text style={{ color: t.text, fontSize: 12 }}>{label}</Text>
    </View>
  );
}

function Card({ title, children, t, action }: { title: string; children: React.ReactNode; t: T; action?: { label: string; onPress: () => void } }) {
  return (
    <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.border }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={[styles.cardTitle, { color: t.text }]}>{title}</Text>
        {action ? (
          <Pressable onPress={action.onPress} hitSlop={8}>
            <Text style={{ color: t.accent, fontWeight: '600' }}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 14, gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700', flex: 1 },
  body: { fontSize: 15, lineHeight: 21 },
  mono: { fontFamily: 'monospace', fontSize: 11, lineHeight: 15 },
});
