import { Platform } from 'react-native';
import Svg, { G, Path, Rect } from 'react-native-svg';

/**
 * Footer icons. These are the exact shapes supplied for the bottom bar, drawn
 * with react-native-svg so they scale and take the current colour. The Create
 * action keeps its own plus button.
 */
export type FooterIconName = 'home' | 'inbox' | 'reelyx' | 'profile';

const HOME_PATH =
  'M7 20q-.825 0-1.412-.587T5 18v-7.15l-2 1.525q-.35.25-.75.213T1.6 12.2t-.2-.75t.4-.65l8.975-6.875q.275-.2.588-.3t.637-.1t.638.1t.587.3L16 6.05V5.5q0-.625.438-1.062T17.5 4t1.063.438T19 5.5v2.85l3.2 2.45q.325.25.388.65t-.188.75t-.65.388t-.75-.213l-2-1.525V18q0 .825-.587 1.413T17 20h-2q-.825 0-1.412-.587T13 18v-4h-2v4q0 .825-.587 1.413T9 20zm0-2h2v-4q0-.825.588-1.412T11 12h2q.825 0 1.413.588T15 14v4h2V9.325l-5-3.8l-5 3.8zm3-7.975h4q0-.8-.6-1.313T12 8.2t-1.4.513t-.6 1.312M9 18v-4q0-.825.588-1.412T11 12h2q.825 0 1.413.588T15 14v4v-4q0-.825-.587-1.412T13 12h-2q-.825 0-1.412.588T9 14z';

const INBOX_PATH =
  'M2.75 5.75a2.5 2.5 0 0 1 2.5-2.5h8.5a2.5 2.5 0 0 1 2.5 2.5v3.5a2.5 2.5 0 0 1-2.5 2.5h-8.5a2.5 2.5 0 0 1-2.5-2.5Zm3.5 1.75h6.5M6.5 11.75v3.75a2 2 0 0 0 2 2h.75';

const REEL_PATH =
  'M9.25 12a2.75 2.75 0 0 1 5.5 0a4.125 4.125 0 0 1-8.25 0a5.5 5.5 0 0 1 11 0a6.875 6.875 0 0 1-13.75 0a8.25 8.25 0 0 1 16.5 0';

const PROFILE_PATH =
  'M12.16 10.87c-.1-.01-.22-.01-.33 0a4.42 4.42 0 0 1-4.27-4.43C7.56 3.99 9.54 2 12 2a4.435 4.435 0 0 1 .16 8.87m-5 3.69c-2.42 1.62-2.42 4.26 0 5.87c2.75 1.84 7.26 1.84 10.01 0c2.42-1.62 2.42-4.26 0-5.87c-2.74-1.83-7.25-1.83-10.01 0';

export function FooterIcon({
  name,
  size = 22,
  color,
}: {
  name: FooterIconName;
  size?: number;
  color: string;
}) {
  const nativeAccessibilityProps = Platform.OS !== 'web'
    ? { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' as const }
    : {};
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      {...nativeAccessibilityProps}
    >
      {name === 'home' ? <Path d={HOME_PATH} fill={color} /> : null}
      {name === 'inbox' ? (
        <G fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}>
          <Path d={INBOX_PATH} />
          <Rect x={9.25} y={14.25} width={12} height={6.5} rx={2.5} />
        </G>
      ) : null}
      {name === 'reelyx' ? (
        <Path
          d={REEL_PATH}
          fill="none"
          stroke={color}
          strokeLinecap="square"
          strokeMiterlimit={3.5}
          strokeWidth={1.5}
        />
      ) : null}
      {name === 'profile' ? (
        <Path
          d={PROFILE_PATH}
          fill="none"
          stroke={color}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.5}
        />
      ) : null}
    </Svg>
  );
}
