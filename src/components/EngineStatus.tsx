import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useMirage, type EngineStage } from '../engine/MirageEngine';
import { fmtMs, useTheme } from '../theme';

const LABEL: Record<EngineStage, string> = {
  idle: 'Starting…',
  preparing: 'Preparing bundled model files…',
  runtime: 'Loading Cactus runtime…',
  compiling: 'Compiling WebAssembly…',
  weights: 'Loading Mirage weights (22 MB)…',
  loading: 'Initialising Mirage…',
  ready: 'Mirage ready · offline',
  error: 'Model failed to load',
};

/** Compact banner showing whether the on-device model is ready. */
export function EngineStatus({ compact = false }: { compact?: boolean }) {
  const t = useTheme();
  const e = useMirage();
  if (compact && e.stage === 'ready') return null;
  const color = e.stage === 'ready' ? t.success : e.stage === 'error' ? t.danger : t.accent;
  const showBar = e.stage === 'runtime' || e.stage === 'weights';
  return (
    <View style={[styles.wrap, { backgroundColor: t.surface, borderColor: t.border }]}>
      <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: color }]} />
        <Text style={[styles.label, { color: t.text }]}>{LABEL[e.stage]}</Text>
        {e.stage === 'ready' && e.timings ? (
          <Text style={[styles.meta, { color: t.textMuted }]}>loaded in {fmtMs(e.timings.totalMs)}</Text>
        ) : null}
      </View>
      {showBar ? (
        <View style={[styles.track, { backgroundColor: t.surfaceAlt }]}>
          <View style={[styles.bar, { backgroundColor: t.accent, width: `${Math.round(e.progress * 100)}%` }]} />
        </View>
      ) : null}
      {e.stage === 'error' ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: t.danger, fontSize: 13 }} selectable>
            {e.error}
          </Text>
          <Pressable onPress={e.start} style={[styles.retry, { backgroundColor: t.accent }]}>
            <Text style={{ color: t.accentText, fontWeight: '600' }}>Retry</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 12, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  label: { fontSize: 14, fontWeight: '600', flex: 1 },
  meta: { fontSize: 12 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  bar: { height: 4 },
  retry: { alignSelf: 'flex-start', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
});
