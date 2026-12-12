// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', '.expo/*'],
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      // Raw media values must go through the resolving wrappers, otherwise a
      // `tachireel-private-media:` key can reach the DOM as a URL scheme.
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react-native',
              importNames: ['Image', 'ImageBackground'],
              message: 'Use MediaImage (src/components/MediaImage.tsx) so private media is resolved first.',
            },
            {
              name: 'expo-image',
              importNames: ['Image'],
              message: 'Use MediaImage (src/components/MediaImage.tsx) so private media is resolved first.',
            },
            {
              name: 'expo-video',
              importNames: ['VideoView'],
              message: 'Use MediaVideo (src/components/MediaVideo.tsx) so private media is resolved first.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/components/media/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': 'off' },
  },
]);
