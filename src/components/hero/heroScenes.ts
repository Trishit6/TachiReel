/**
 * Reusable scene configurations for the interactive landing-page hero.
 *
 * These are intentionally data-only so the 3D composition, the phone screen,
 * the floating objects and the selector all read from one source.
 */

export type HeroSceneId = 'reelyx' | 'connections' | 'creative' | 'community';

export type HeroFloatKind = 'heart' | 'comment' | 'follow' | 'member' | 'photo' | 'camera' | 'chat' | 'play';

export type HeroFloatTone = 'red' | 'sage' | 'peach' | 'butter' | 'mint';

export type HeroFloat = {
  kind: HeroFloatKind;
  label: string;
  sub?: string;
  /** Horizontal anchor within the stage, 0–1. */
  x: number;
  /** Vertical anchor within the stage, 0–1. */
  y: number;
  /** Parallax depth multiplier; higher moves more with the pointer. */
  depth: number;
  tone: HeroFloatTone;
};

export type HeroSceneConfig = {
  id: HeroSceneId;
  label: string;
  kicker: string;
  title: string;
  description: string;
  icon: 'play-circle' | 'users' | 'camera' | 'message-circle';
  floats: HeroFloat[];
};

export const HERO_SCENES: HeroSceneConfig[] = [
  {
    id: 'reelyx',
    label: 'Reelyx',
    kicker: 'Scene 01 · Reelyx',
    title: 'Short videos, softly curated.',
    description: 'A full-screen feed of small moments from the people you follow.',
    icon: 'play-circle',
    floats: [
      { kind: 'heart', label: '12.4k', sub: 'loved this', x: 0.02, y: 0.16, depth: 1.1, tone: 'red' },
      { kind: 'comment', label: 'so peaceful', sub: 'just now', x: 0.58, y: 0.25, depth: 0.8, tone: 'sage' },
      { kind: 'play', label: 'Now playing', sub: 'golden hour', x: 0.03, y: 0.58, depth: 0.6, tone: 'butter' },
    ],
  },
  {
    id: 'connections',
    label: 'Connections',
    kicker: 'Scene 02 · Connections',
    title: 'Follow the people who feel like home.',
    description: 'Profiles, follows, and a feed shaped by your own small circle.',
    icon: 'users',
    floats: [
      { kind: 'follow', label: '@june', sub: 'followed you back', x: 0.02, y: 0.14, depth: 1.15, tone: 'sage' },
      { kind: 'heart', label: 'New follower', sub: 'your circle grew', x: 0.58, y: 0.26, depth: 0.75, tone: 'red' },
      { kind: 'member', label: '3 friends', sub: 'joined this week', x: 0.57, y: 0.62, depth: 0.95, tone: 'peach' },
    ],
  },
  {
    id: 'creative',
    label: 'Create',
    kicker: 'Scene 03 · Creative sharing',
    title: 'Share what you made today.',
    description: 'Photos, drafts, and small creative moments kept close.',
    icon: 'camera',
    floats: [
      { kind: 'photo', label: 'Golden hour', sub: '35mm · today', x: 0.02, y: 0.18, depth: 1.05, tone: 'butter' },
      { kind: 'camera', label: 'Add a photo', sub: 'from your library', x: 0.57, y: 0.56, depth: 0.9, tone: 'peach' },
      { kind: 'comment', label: 'love the light', sub: 'from @mira', x: 0.03, y: 0.63, depth: 0.7, tone: 'sage' },
    ],
  },
  {
    id: 'community',
    label: 'Community',
    kicker: 'Scene 04 · Community',
    title: 'Small circles, real conversations.',
    description: 'Private messages and group threads that stay between you.',
    icon: 'message-circle',
    floats: [
      { kind: 'chat', label: 'meet at the ridge?', sub: 'sunset walk · 6pm', x: 0.02, y: 0.17, depth: 1.1, tone: 'sage' },
      { kind: 'member', label: '12 in your circle', sub: 'quiet company', x: 0.57, y: 0.64, depth: 0.85, tone: 'mint' },
      { kind: 'heart', label: 'sent a little love', sub: 'to the group', x: 0.56, y: 0.2, depth: 1.0, tone: 'red' },
    ],
  },
];
