// React Native Web adds `hovered` to Pressable's state callback, and the app
// uses it for desktop hover styles. RN 0.88's generated types omit it.
import 'react-native';

declare module 'react-native' {
  interface PressableStateCallbackType {
    readonly hovered?: boolean;
  }
}
