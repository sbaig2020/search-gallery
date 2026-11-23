import { Image } from 'expo-image';
import { Link, router } from 'expo-router';
import { useDeferredValue, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { EngineStatus } from '../components/EngineStatus';
import { thumbUri } from '../lib/indexer';
import { useIndexJob } from '../lib/indexer';
import { search, topLabels } from '../lib/search';
import { useIndex } from '../lib/store';
import { useTheme } from '../theme';

const COLS = 3;

export default function SearchScreen() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const { records, loaded } = useIndex();
  const job = useIndexJob();
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q);

  const matches = useMemo(() => search(records, dq), [records, dq]);
  const chips = useMemo(() => topLabels(records), [records]);
  const tile = (width - 16 * 2 - 4 * (COLS - 1)) / COLS;

  return (
    <View style={[styles.screen, { backgroundColor: t.bg }]}>
      <View style={styles.top}>
        <EngineStatus compact />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search photos: “dog”, “receipt”, “stop sign”…"
          placeholderTextColor={t.textMuted}
          style={[styles.input, { backgroundColor: t.surface, color: t.text, borderColor: t.border }]}
          clearButtonMode="while-editing"
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
        />
        {chips.length > 0 && !q ? (
          <FlatList
            horizontal
            data={chips}
            keyExtractor={(c) => c.label}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6 }}
            renderItem={({ item }) => (
              <Pressable onPress={() => setQ(item.label)} style={[styles.chip, { backgroundColor: t.surfaceAlt }]}>
                <Text style={{ color: t.text, fontSize: 13 }}>
                  {item.label} <Text style={{ color: t.textMuted }}>{item.count}</Text>
                </Text>
              </Pressable>
            )}
          />
        ) : null}
        <View style={styles.row}>
          <Text style={{ color: t.textMuted, flex: 1, fontSize: 13 }}>
            {q ? `${matches.length} of ${records.length} photos` : `${records.length} photos indexed`}
            {job.running ? ` · indexing ${job.done}/${job.total}` : ''}
          </Text>
          <Link href="/library" asChild>
            <Pressable style={StyleSheet.flatten([styles.btn, { backgroundColor: t.accent }])}>
              <Text style={{ color: t.accentText, fontWeight: '600' }}>+ Index</Text>
            </Pressable>
          </Link>
          <Link href="/stats" asChild>
            <Pressable style={StyleSheet.flatten([styles.btn, { backgroundColor: t.surfaceAlt }])}>
              <Text style={{ color: t.text, fontWeight: '600' }}>Performance</Text>
            </Pressable>
          </Link>
        </View>
      </View>

      <FlatList
        data={matches}
        numColumns={COLS}
        keyExtractor={(m) => m.record.id}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 4 }}
        columnWrapperStyle={{ gap: 4 }}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          loaded ? (
            <View style={styles.empty}>
              <Text style={[styles.emptyTitle, { color: t.text }]}>{records.length ? 'No matches' : 'No photos indexed yet'}</Text>
              <Text style={{ color: t.textMuted, textAlign: 'center' }}>
                {records.length
                  ? 'Try an object (“car”), words printed in the photo, or a scene (“beach”).'
                  : 'Tap “+ Index” to let Mirage look at your photos. Everything runs on this phone. Nothing is uploaded.'}
              </Text>
            </View>
          ) : undefined
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => router.push({ pathname: '/photo/[id]', params: { id: item.record.id, q: dq } })}
            style={{ width: tile }}>
            <Image source={{ uri: thumbUri(item.record.thumb) }} style={{ width: tile, height: tile, borderRadius: 6 }} contentFit="cover" />
            {q && item.reasons.length ? (
              <Text numberOfLines={1} style={[styles.reason, { color: t.textMuted }]}>
                {item.reasons[0]}
              </Text>
            ) : null}
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  top: { padding: 16, gap: 10 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  btn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  empty: { paddingTop: 60, paddingHorizontal: 24, alignItems: 'center', gap: 8 },
  emptyTitle: { fontSize: 17, fontWeight: '700' },
  reason: { fontSize: 10, marginTop: 2 },
});
