import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import type { Box } from '../lib/parse';
import { useTheme } from '../theme';

export type OverlayBox = { box: Box; label: string; highlight?: boolean; kind: 'object' | 'text' };

/** Shows an image with Mirage boxes (0–1000 coordinates) drawn on top. */
export function BoxOverlay({ uri, aspect, boxes }: { uri: string; aspect: number; boxes: OverlayBox[] }) {
  const t = useTheme();
  return (
    <View style={[styles.frame, { aspectRatio: aspect || 1, backgroundColor: t.surfaceAlt }]}>
      <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="fill" />
      {boxes.map((b, i) => {
        const color = b.highlight ? t.boxHit : b.kind === 'text' ? t.success : t.box;
        const left = clamp(b.box.x1 / 10), top = clamp(b.box.y1 / 10);
        const width = clamp(b.box.x2 / 10) - left, height = clamp(b.box.y2 / 10) - top;
        if (width <= 0 || height <= 0) return null;
        return (
          <View
            key={i}
            pointerEvents="none"
            style={[
              styles.box,
              { left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%`, borderColor: color, borderWidth: b.highlight ? 3 : 2 },
            ]}>
            <Text numberOfLines={1} style={[styles.tag, { backgroundColor: color }]}>
              {b.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const clamp = (v: number) => Math.max(0, Math.min(100, v));

const styles = StyleSheet.create({
  frame: { width: '100%', borderRadius: 12, overflow: 'hidden' },
  box: { position: 'absolute', borderRadius: 3 },
  tag: { position: 'absolute', top: -1, left: -1, maxWidth: 160, paddingHorizontal: 4, fontSize: 10, fontWeight: '700', color: '#000' },
});
