// Learn more https://docs.expo.dev/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Mirage weights (.cact) and the Cactus runtime (.wasm) ship as plain assets
// inside the app bundle, so inference never needs the internet.
for (const ext of ['cact', 'wasm']) {
  if (!config.resolver.assetExts.includes(ext)) config.resolver.assetExts.push(ext);
}

module.exports = config;
