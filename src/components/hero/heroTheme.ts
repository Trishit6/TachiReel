import type { ImageSource } from 'expo-image';

/**
 * Hero-only palette from the reference design. The rest of the app keeps its
 * light/dark theme; this section is intentionally a dark editorial canvas.
 */
export const HERO = {
  bg: '#222522',
  bgDeep: '#1B1E1A',
  sage: '#A8B99B',
  sageStrong: '#8FA383',
  sageSoft: 'rgba(168,185,155,0.14)',
  peach: '#D9957F',
  peachSoft: 'rgba(217,149,127,0.16)',
  cream: '#F2EDE2',
  creamSoft: 'rgba(242,237,226,0.68)',
  creamFaint: 'rgba(242,237,226,0.44)',
  surface: '#30332F',
  surfaceRaised: '#3A3E39',
  surfaceGlass: 'rgba(48,51,47,0.78)',
  ink: '#1C1814',
  line: 'rgba(242,237,226,0.14)',
  lineStrong: 'rgba(242,237,226,0.24)',
  reelRed: '#C8341D',
  shadow: '#0B0C0A',
} as const;

export const HERO_IMAGES: Record<'lake' | 'dog' | 'sunset' | 'avatar', ImageSource> = {
  lake: require('../../../assets/hero/mountain-lake.jpg'),
  dog: require('../../../assets/hero/golden-retriever.jpg'),
  sunset: require('../../../assets/hero/sunset-ridge.jpg'),
  avatar: require('../../../assets/hero/mira-avatar.jpg'),
};
