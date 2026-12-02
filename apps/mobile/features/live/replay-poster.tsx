import { File, Paths } from 'expo-file-system';
import { SymbolView } from 'expo-symbols';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { theme } from '@/theme/theme';

const poster = require('../../assets/images/icons/situ-noticias-dark.png');
const playIcon = { ios: 'play.circle.fill', android: 'play_circle', web: 'play_circle' } as const;

function cachedReplay(id: string): string | null {
  try {
    const file = new File(Paths.cache, `situ-replay-${id}.mp4`);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

/** Wall and map preview. A saved file shows a frame; otherwise the transmission still has a picture, not an empty black box. */
export function ReplayPreview({ id, title, onPress, compact = false }: { id: string; title: string; onPress: () => void; compact?: boolean }) {
  const uri = cachedReplay(id);
  if (uri) {
    return <CachedFrame uri={uri} title={title} onPress={onPress} compact={compact} />;
  }
  return <Still title={title} onPress={onPress} compact={compact} />;
}

function CachedFrame({ uri, title, onPress, compact }: { uri: string; title: string; onPress: () => void; compact: boolean }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.muted = true;
    instance.currentTime = 0.4;
    instance.pause();
  });
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Ver ${title}`} onPress={onPress} style={[styles.frame, compact && styles.compact]}>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} allowsPictureInPicture={false} pointerEvents="none" />
      <View style={styles.shade} pointerEvents="none" />
      <SymbolView name={playIcon} tintColor="#FFFFFF" size={compact ? 36 : 52} />
      <Text style={styles.caption} numberOfLines={1}>{title}</Text>
    </Pressable>
  );
}

function Still({ title, onPress, compact }: { title: string; onPress: () => void; compact: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Ver ${title}`} onPress={onPress} style={[styles.frame, compact && styles.compact]}>
      <Image source={poster} resizeMode="contain" style={styles.image} />
      <View style={styles.shade} pointerEvents="none" />
      <SymbolView name={playIcon} tintColor="#FFFFFF" size={compact ? 36 : 52} />
      <Text style={styles.caption} numberOfLines={1}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  frame: {
    height: 220,
    marginTop: 10,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: theme.colors.bgGradientCenter,
  },
  compact: { height: 140, marginTop: 0, borderRadius: 12 },
  image: { position: 'absolute', width: '70%', height: '70%' },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(28,28,28,0.28)' },
  caption: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 10,
    color: '#FFFFFF',
    fontFamily: theme.fontFamily.sansBold,
    fontSize: 15,
  },
});
