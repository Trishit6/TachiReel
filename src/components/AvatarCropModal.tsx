import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ImagePickerAsset } from 'expo-image-picker';
import Feather from '@expo/vector-icons/Feather';
import { MediaImage, getMediaImageDimensions } from './MediaImage';
import { Avatar, ClayButton, Notice } from './ui';
import {
  MAX_AVATAR_ZOOM,
  MIN_AVATAR_ZOOM,
  clampAvatarOffset,
  clampAvatarZoom,
  renderedAvatarSize,
} from '../lib/avatar-crop';
import { renderAvatarCrop } from '../lib/avatar-crop-image';
import { useTheme } from '../theme/theme';

type Props = {
  visible: boolean;
  asset: ImagePickerAsset | null;
  onCancel: () => void;
  onSave: (cropped: ImagePickerAsset) => void;
};

function touchDistance(touches: readonly { pageX: number; pageY: number }[]): number {
  if (touches.length < 2) return 0;
  return Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
}

export function AvatarCropModal({ visible, asset, onCancel, onSave }: Props) {
  const { colors, type } = useTheme();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const compact = width < 760;

  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dims, setDims] = useState({ width: asset?.width ?? 0, height: asset?.height ?? 0 });
  const [preview, setPreview] = useState<ImagePickerAsset | null>(null);
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stage = Math.max(200, Math.min(compact ? width - 56 : 400, height * 0.38, 400));
  const circle = Math.round(stage * 0.84);
  const ringWidth = Math.max(1, (stage - circle) / 2);

  const live = useRef({ zoom, offset, dims, circle });
  useEffect(() => {
    live.current = { zoom, offset, dims, circle };
  }, [zoom, offset, dims, circle]);

  // A component keyed by the selected image remounts this editor with fresh
  // defaults; only the missing-dimensions fallback needs an async read.
  useEffect(() => {
    if (!visible || !asset?.uri || dims.width > 0) return;
    let active = true;
    void getMediaImageDimensions(asset.uri)
      .then((size) => {
        if (active) setDims(size);
      })
      .catch(() => {
        if (active) setError('Could not read that image. Choose another one.');
      });
    return () => {
      active = false;
    };
  }, [visible, asset?.uri, dims.width]);

  const drag = useRef({
    active: false,
    startX: 0,
    startY: 0,
    offsetX: 0,
    offsetY: 0,
    zoom: 1,
    distance: 0,
  });

  const beginDrag = (x: number, y: number, distance: number) => {
    drag.current = {
      active: true,
      startX: x,
      startY: y,
      offsetX: live.current.offset.x,
      offsetY: live.current.offset.y,
      zoom: live.current.zoom,
      distance,
    };
  };

  const moveDrag = (x: number, y: number, distance: number) => {
    if (!drag.current.active) return;
    const current = live.current;
    if (distance > 0 && drag.current.distance === 0) {
      // A second finger joined after the gesture began: start pinch tracking
      // from the current position instead of jumping the image.
      drag.current.distance = distance;
      drag.current.zoom = current.zoom;
      drag.current.offsetX = current.offset.x;
      drag.current.offsetY = current.offset.y;
      return;
    }
    if (distance > 0 && drag.current.distance > 0) {
      const nextZoom = clampAvatarZoom(drag.current.zoom * (distance / drag.current.distance));
      setZoom(nextZoom);
      setOffset(clampAvatarOffset(current.dims.width, current.dims.height, current.circle, nextZoom, {
        x: drag.current.offsetX,
        y: drag.current.offsetY,
      }));
      return;
    }
    setOffset(clampAvatarOffset(current.dims.width, current.dims.height, current.circle, current.zoom, {
      x: drag.current.offsetX + (x - drag.current.startX),
      y: drag.current.offsetY + (y - drag.current.startY),
    }));
  };

  const endDrag = () => {
    drag.current.active = false;
  };

  const webDragProps = Platform.OS === 'web'
    ? ({
        onPointerDown: (event: { clientX: number; clientY: number }) => beginDrag(event.clientX, event.clientY, 0),
        onPointerMove: (event: { clientX: number; clientY: number }) => moveDrag(event.clientX, event.clientY, 0),
        onPointerUp: endDrag,
        onPointerLeave: endDrag,
      } as never)
    : {};

  const changeZoom = (next: number) => {
    const clamped = clampAvatarZoom(next);
    setZoom(clamped);
    setOffset((current) => clampAvatarOffset(dims.width, dims.height, circle, clamped, current));
  };

  const reset = () => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setPreview(null);
    setError(null);
  };

  const generate = async (outputSize: number) => {
    if (!asset || dims.width <= 0 || dims.height <= 0) {
      throw new Error('Choose an image before saving.');
    }
    return await renderAvatarCrop(asset, {
      imageWidth: dims.width,
      imageHeight: dims.height,
      viewport: circle,
      zoom,
      offsetX: offset.x,
      offsetY: offset.y,
      outputSize,
    });
  };

  const openPreview = async () => {
    if (processing) return;
    setProcessing(true);
    setError(null);
    try {
      const result = await generate(1024);
      setPreview(result.asset);
    } catch (previewError) {
      setError(previewError instanceof Error ? previewError.message : 'Could not prepare that crop.');
    } finally {
      setProcessing(false);
    }
  };

  const save = async () => {
    if (saving || !asset) return;
    setSaving(true);
    setError(null);
    try {
      const result = preview ? { asset: preview } : await generate(1024);
      setPreview(null);
      onSave(result.asset);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not crop that image.');
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    setPreview(null);
    setError(null);
    onCancel();
  };

  if (!visible || !asset) return null;

  const rendered = renderedAvatarSize(dims.width || 1, dims.height || 1, circle, zoom);
  const imageLeft = stage / 2 - rendered.width / 2 + offset.x;
  const imageTop = stage / 2 - rendered.height / 2 + offset.y;
  const busy = processing || saving;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={cancel}>
      <View style={[styles.root, { justifyContent: compact ? 'flex-end' : 'center' }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={cancel} accessibilityLabel="Close editor" />
        <View
          style={{
            width: compact ? '100%' : Math.min(500, width - 40),
            maxHeight: height - Math.max(insets.top, 16) - Math.max(insets.bottom, 16),
            alignSelf: 'center',
            backgroundColor: colors.surface,
            borderRadius: compact ? 26 : 28,
            borderWidth: 1,
            borderColor: colors.line,
            overflow: 'hidden',
            paddingBottom: Math.max(insets.bottom, 12),
          }}
        >
          <View style={{ alignItems: 'center', paddingTop: 8 }}>
            <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong }} />
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 8, gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.h3, { color: colors.ink }]}>
                {preview ? 'Looking good?' : 'Position your photo'}
              </Text>
              <Text style={[type.small, { color: colors.muted, fontSize: 10, marginTop: 2 }]}>
                {preview
                  ? 'This is exactly how your profile picture will appear.'
                  : 'Drag to reposition. Pinch or use + / − to zoom.'}
              </Text>
            </View>
            <Pressable onPress={cancel} accessibilityLabel="Cancel cropping" hitSlop={10} style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backgroundAlt }}>
              <Feather name="x" size={17} color={colors.muted} />
            </Pressable>
          </View>

          <View style={{ paddingHorizontal: 18, paddingTop: 4, gap: 12 }}>
            {preview ? (
              <View style={{ alignItems: 'center', gap: 16, paddingVertical: 20 }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 26 }}>
                  <View style={{ alignItems: 'center', gap: 8 }}>
                    <Avatar uri={preview.uri} name="Profile preview" size={132} ring />
                    <Text style={[type.small, { color: colors.muted, fontSize: 10 }]}>Your profile</Text>
                  </View>
                  <View style={{ alignItems: 'center', gap: 8 }}>
                    <Avatar uri={preview.uri} name="Inbox preview" size={48} />
                    <Text style={[type.small, { color: colors.muted, fontSize: 9 }]}>Inbox</Text>
                  </View>
                </View>
                <Text style={[type.small, { color: colors.mutedLight, fontSize: 9, textAlign: 'center', maxWidth: 280 }]}>
                  The saved picture is square; TachiReel always shows it inside a circle.
                </Text>
              </View>
            ) : (
              <>
                <View
                  {...(Platform.OS === 'web'
                    ? ({
                        onWheel: (event: { preventDefault?: () => void; deltaY?: number }) => {
                          event.preventDefault?.();
                          changeZoom(zoom - (event.deltaY ?? 0) * 0.0015);
                        },
                      } as never)
                    : {})}
                  style={{ height: stage, width: stage, alignSelf: 'center', borderRadius: 20, overflow: 'hidden', backgroundColor: colors.surfaceDeep }}
                >
                  <View
                    {...webDragProps}
                    onTouchStart={(event) => {
                      const touches = event.nativeEvent.touches;
                      beginDrag(
                        touches[0]?.pageX ?? 0,
                        touches[0]?.pageY ?? 0,
                        touchDistance(touches),
                      );
                    }}
                    onTouchMove={(event) => {
                      const touches = event.nativeEvent.touches;
                      moveDrag(
                        touches[0]?.pageX ?? 0,
                        touches[0]?.pageY ?? 0,
                        touchDistance(touches),
                      );
                    }}
                    onTouchEnd={endDrag}
                    onTouchCancel={endDrag}
                    style={{ ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <MediaImage
                      uri={asset.uri}
                      style={{
                        position: 'absolute',
                        left: imageLeft,
                        top: imageTop,
                        width: Math.max(1, rendered.width),
                        height: Math.max(1, rendered.height),
                      }}
                      contentFit="cover"
                    />
                  </View>
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      width: stage,
                      height: stage,
                      borderRadius: stage / 2,
                      borderWidth: ringWidth,
                      borderColor: 'rgba(12,10,14,0.58)',
                    }}
                  />
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: (stage - circle) / 2,
                      top: (stage - circle) / 2,
                      width: circle,
                      height: circle,
                      borderRadius: circle / 2,
                      borderWidth: 1.5,
                      borderColor: 'rgba(245,241,233,0.85)',
                    }}
                  />
                  <View style={{ position: 'absolute', left: 10, bottom: 10, borderRadius: 9, paddingHorizontal: 8, paddingVertical: 4, backgroundColor: 'rgba(20,18,18,0.62)' }}>
                    <Text style={{ fontFamily: 'PlusJakartaSans_600SemiBold', fontSize: 9, color: '#F5F1E9' }}>
                      {Math.round(zoom * 100)}%
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                  <Pressable
                    onPress={() => changeZoom(zoom - 0.25)}
                    disabled={zoom <= MIN_AVATAR_ZOOM}
                    accessibilityLabel="Zoom out"
                    style={{ width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backgroundAlt, opacity: zoom <= MIN_AVATAR_ZOOM ? 0.4 : 1 }}
                  >
                    <Feather name="minus" size={17} color={colors.ink} />
                  </Pressable>
                  <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.line, overflow: 'hidden' }}>
                    <View style={{ width: `${((zoom - MIN_AVATAR_ZOOM) / (MAX_AVATAR_ZOOM - MIN_AVATAR_ZOOM)) * 100}%`, height: 4, backgroundColor: colors.accent }} />
                  </View>
                  <Pressable
                    onPress={() => changeZoom(zoom + 0.25)}
                    disabled={zoom >= MAX_AVATAR_ZOOM}
                    accessibilityLabel="Zoom in"
                    style={{ width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backgroundAlt, opacity: zoom >= MAX_AVATAR_ZOOM ? 0.4 : 1 }}
                  >
                    <Feather name="plus" size={17} color={colors.ink} />
                  </Pressable>
                </View>
              </>
            )}

            {error ? <Notice text={error} tone="error" /> : null}
          </View>

          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 18, paddingTop: 14 }}>
            <View style={{ flex: 1 }}>
              <ClayButton
                label={preview ? 'Back to edit' : 'Cancel'}
                variant="ghost"
                full
                onPress={() => {
                  if (preview) setPreview(null);
                  else cancel();
                }}
              />
            </View>
            <View style={{ flex: 1 }}>
              <ClayButton label="Reset" variant="secondary" full onPress={reset} disabled={busy} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 18, paddingTop: 8 }}>
            {preview ? (
              <View style={{ flex: 1 }}>
                <ClayButton
                  label="Save Profile Picture"
                  full
                  loading={saving}
                  disabled={busy}
                  iconRight="check"
                  onPress={() => void save()}
                />
              </View>
            ) : (
              <>
                <View style={{ flex: 1 }}>
                  <ClayButton
                    label="Preview"
                    variant="secondary"
                    full
                    icon="eye"
                    loading={processing}
                    disabled={busy || dims.width <= 0}
                    onPress={() => void openPreview()}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <ClayButton
                    label="Save"
                    full
                    iconRight="check"
                    loading={saving}
                    disabled={busy || dims.width <= 0}
                    onPress={() => void save()}
                  />
                </View>
              </>
            )}
          </View>
          {busy ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingTop: 8 }}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={[type.small, { color: colors.muted, fontSize: 9 }]}>Preparing your picture…</Text>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: 'rgba(12,10,14,0.58)',
    padding: 10,
  },
});
