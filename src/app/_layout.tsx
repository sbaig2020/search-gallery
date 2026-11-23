import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { MirageEngineProvider } from '../engine/MirageEngine';
import { reloadIndex } from '../lib/store';
import { useTheme } from '../theme';

export default function RootLayout() {
  const t = useTheme();
  useEffect(() => {
    reloadIndex().catch((e) => console.warn('index load failed', e));
  }, []);
  return (
    <MirageEngineProvider>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: t.surface },
          headerTintColor: t.text,
          headerTitleStyle: { fontWeight: '700' },
          contentStyle: { backgroundColor: t.bg },
        }}>
        <Stack.Screen name="index" options={{ title: 'Gallery Search' }} />
        <Stack.Screen name="library" options={{ title: 'Index photos' }} />
        <Stack.Screen name="stats" options={{ title: 'Performance' }} />
        <Stack.Screen name="photo/[id]" options={{ title: 'Photo' }} />
      </Stack>
    </MirageEngineProvider>
  );
}
