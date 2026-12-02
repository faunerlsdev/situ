import { AppError, messageFromUnknown, notify, sites, toggleReaction } from '@situ/shared';
import type { ComplaintReasonCode } from '@situ/shared';
import NetInfo from '@react-native-community/netinfo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { SymbolView } from 'expo-symbols';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ComplaintSheet } from '@/features/interaction/complaint-sheet';
import { liveDebug } from '@/features/live/debug';
import { downloadReplay } from '@/features/live/replay-file';
import { hlsProbeTargets, PLAYBACK_STALL_MS, PLAYBACK_START_MS, playbackEnd, playerFailureCopy, playerStatusCopy, readPlayerError, renewalDelayMs, watchCopy, watchFailure, type WatchPhase } from '@/features/live/logic';
import { LiveActionRow, LiveCommentList, LiveTopBar, liveLikeCount, useKeyboardInset } from '@/features/live/overlay';
import { subscribeLiveNotice } from '@/features/live/roster';
import { api } from '@/lib/api';
import { theme } from '@/theme/theme';

export default function WatchLiveScreen() {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string; replay?: string }>();
  const id = Array.isArray(params.id) ? params.id[0] ?? '' : params.id ?? '';
  const openedAsReplay = (Array.isArray(params.replay) ? params.replay[0] : params.replay) === '1';
  const [phase, setPhase] = useState<WatchPhase>('loading');
  const [playerNote, setPlayerNote] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [replay, setReplay] = useState(openedAsReplay);
  const [progress, setProgress] = useState<number | null>(null);
  const [complaint, setComplaint] = useState(false);
  const [pending, setPending] = useState(false);
  const [comment, setComment] = useState('');
  const [anonymous, setAnonymous] = useState(true);
  const queryClient = useQueryClient();
  const room = useQuery({
    queryKey: ['live-room', id],
    enabled: id.length > 0 && (phase === 'playing' || phase === 'ended' || replay),
    queryFn: () => api.liveRoom(id),
    refetchInterval: phase === 'playing' || replay ? 3000 : false,
  });
  const detail = useQuery({
    queryKey: ['live', 'detail', id],
    enabled: id.length > 0 && phase === 'playing' && !replay,
    queryFn: () => api.live(id),
    refetchInterval: 3000,
  });
  const expiresAt = useRef(0);
  const phaseRef = useRef(phase);
  const idRef = useRef(id);
  const finished = useRef(false);
  const lastTime = useRef(0);
  const lastMovedAt = useRef(Date.now());
  const releaseRef = useRef<(next: 'ended' | 'timeout') => void>(() => undefined);
  const confirmRef = useRef<(cue: 'stall' | 'start' | 'error') => void>(() => undefined);
  const replayRef = useRef(openedAsReplay);
  const player = useVideoPlayer(null, () => undefined);
  const seenId = useRef(id);
  phaseRef.current = phase;
  idRef.current = id;
  if (seenId.current !== id) {
    seenId.current = id;
    finished.current = false;
    lastTime.current = 0;
    lastMovedAt.current = Date.now();
    setPhase('loading');
    setPlayerNote(null);
    setSource(null);
    setProgress(null);
    replayRef.current = openedAsReplay;
    setReplay(openedAsReplay);
  }

  function release(next: 'ended' | 'timeout') {
    if (finished.current && phaseRef.current === next) {
      return;
    }
    finished.current = true;
    setPlayerNote(null);
    setSource(null);
    setPhase(next);
    player.pause();
    player.replace(null);
  }
  releaseRef.current = release;

  async function confirmLive(cue: 'stall' | 'start' | 'error') {
    const requested = id;
    if (finished.current) {
      return;
    }
    if (cue === 'start' && phaseRef.current !== 'loading') {
      return;
    }
    const online = await NetInfo.fetch();
    if (finished.current || idRef.current !== requested || (cue === 'start' && phaseRef.current !== 'loading')) {
      return;
    }
    if (online.isConnected === false) {
      setPhase('offline');
      return;
    }
    let detailStatus: string | null = null;
    let watchResult: 'ended' | 'offline' | null = null;
    try {
      detailStatus = (await api.live(id)).status;
    } catch (cause) {
      const failure = cause instanceof AppError ? watchFailure(cause.code, cause.apiCode) : 'unknown';
      if (failure === 'ended') {
        watchResult = 'ended';
      } else if (failure === 'offline') {
        watchResult = 'offline';
      } else {
        return;
      }
    }
    if (finished.current || idRef.current !== requested || (cue === 'start' && phaseRef.current !== 'loading')) {
      return;
    }
    const decision = playbackEnd({ offline: false, signalEnded: false, watchResult, cue, detailStatus });
    if (decision === 'ended' || decision === 'timeout') {
      release(decision);
      return;
    }
    if (decision === 'offline') {
      setPhase('offline');
    }
  }
  confirmRef.current = confirmLive;

  useEffect(() => {
    player.pause();
    player.replace(null);
    let stopped = false;
    const download = new AbortController();
    void load(false);
    return () => {
      stopped = true;
      download.abort();
    };

    async function load(renewing: boolean) {
      if (!id) {
        setPhase('ended');
        return;
      }
      const online = await NetInfo.fetch();
      if (stopped || finished.current) {
        return;
      }
      if (online.isConnected === false) {
        setPhase('offline');
        return;
      }
      try {
        const watch = await api.watchLive(id);
        if (stopped || finished.current) {
          return;
        }
        expiresAt.current = Date.parse(watch.expiresAt);
        const recorded = watch.replay === true || watch.url.includes('/replay/');
        replayRef.current = recorded;
        setReplay(recorded);
        setPlayerNote(recorded ? 'Cargando la grabación…' : playerStatusCopy('loading'));
        if (recorded) {
          const local = await downloadReplay(watch.url, id, download.signal, (percent) => {
            if (!stopped) {
              setProgress(percent);
            }
          });
          if (stopped || finished.current) {
            return;
          }
          setSource(local);
          return;
        }
        setSource(watch.url);
        if (__DEV__) {
          void probePlaylist(watch.url);
        }
      } catch (cause) {
        if (stopped || finished.current) {
          return;
        }
        const failure = cause instanceof AppError ? watchFailure(cause.code, cause.apiCode) : 'unknown';
        if (renewing && failure === 'offline') {
          setPhase('offline');
          return;
        }
        setPhase(failure === 'unknown' ? 'ended' : failure);
        if (failure === 'unknown') {
          notify.error(messageFromUnknown(cause) || 'No se pudo abrir la transmisión.');
        }
      }
    }
  }, [id, player]);

  useEffect(() => {
    if (!source) {
      return;
    }
    player.replace(source);
    player.play();
  }, [player, source]);

  useEffect(() => {
    return subscribeLiveNotice((notice) => {
      if (replayRef.current) {
        return;
      }
      if (notice.id === id && notice.change === 'ended') {
        releaseRef.current('ended');
      }
    });
  }, [id]);

  useEffect(() => {
    if (phase !== 'loading' || replay) {
      return;
    }
    const timer = setTimeout(() => confirmRef.current('start'), PLAYBACK_START_MS);
    return () => clearTimeout(timer);
  }, [phase, id, replay]);

  useEffect(() => {
    if (replay || phase === 'ended' || phase === 'timeout' || phase === 'forbidden' || phase === 'full') {
      return;
    }
    const timer = setInterval(() => {
      if (finished.current) {
        return;
      }
      const time = Number.isFinite(player.currentTime) ? player.currentTime : 0;
      if (time > lastTime.current + 0.05) {
        lastTime.current = time;
        lastMovedAt.current = Date.now();
        return;
      }
      if (Date.now() - lastMovedAt.current < PLAYBACK_STALL_MS) {
        return;
      }
      lastMovedAt.current = Date.now();
      confirmRef.current('stall');
    }, 1000);
    return () => clearInterval(timer);
  }, [phase, player, replay]);

  useEffect(() => {
    const subscription = player.addListener('statusChange', ({ status, oldStatus, error }) => {
      if (finished.current) {
        return;
      }
      const failure = readPlayerError(error);
      liveDebug('player', {
        status,
        previous: oldStatus ?? '',
        detail: failure.message ?? '',
        domain: failure.domain ?? '',
        code: failure.code ?? '',
      });
      if (status === 'error') {
        setPlayerNote(playerFailureCopy(failure));
        if (!replayRef.current) {
          confirmRef.current('error');
        }
        return;
      }
      if (status === 'readyToPlay') {
        setPlayerNote(null);
        setPhase('playing');
        return;
      }
      if (replayRef.current) {
        return;
      }
      setPlayerNote(playerStatusCopy(status));
    });
    return () => subscription.remove();
  }, [player]);

  useEffect(() => {
    if (phase === 'ended' || phase === 'timeout') {
      finished.current = true;
      player.pause();
      player.replace(null);
      return;
    }
    if (phase === 'forbidden' || phase === 'full') {
      player.pause();
      player.replace(null);
    }
  }, [phase, player]);

  useEffect(() => {
    if (phase !== 'playing' || replay) {
      return;
    }
    let stopped = false;
    const delay = renewalDelayMs(expiresAt.current, Date.now());
    const timer = setTimeout(() => {
      void renew();
    }, delay);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };

    async function renew() {
      if (stopped || !id) {
        return;
      }
      try {
        const watch = await api.watchLive(id);
        if (stopped || finished.current) {
          return;
        }
        expiresAt.current = Date.parse(watch.expiresAt);
        setSource(watch.url);
        if (__DEV__) {
          void probePlaylist(watch.url);
        }
      } catch (cause) {
        if (stopped || finished.current) {
          return;
        }
        const failure = cause instanceof AppError ? watchFailure(cause.code, cause.apiCode) : 'unknown';
        if (failure === 'offline') {
          setPhase('offline');
          return;
        }
        if (failure === 'ended' || failure === 'unknown') {
          releaseRef.current('ended');
          return;
        }
        setPhase(failure);
        player.pause();
        player.replace(null);
      }
    }
  }, [id, phase, player, source, replay]);

  async function report(reason: ComplaintReasonCode, details: string) {
    setPending(true);
    try {
      await api.reportLive(id, { reason, details });
      setComplaint(false);
      notify.success('Recibimos la denuncia. La transmisión sigue siendo anónima.');
    } catch (cause) {
      notify.error(messageFromUnknown(cause) || 'No se pudo enviar la denuncia.');
    } finally {
      setPending(false);
    }
  }

  const title = room.data?.title || detail.data?.title || '';
  const viewers = typeof room.data?.viewers === 'number' ? room.data.viewers : typeof detail.data?.viewers === 'number' ? detail.data.viewers : null;
  const likes = liveLikeCount(room.data?.reactionCounts);
  const liked = room.data?.myReaction === 'Like';

  function like() {
    const snapshot = {
      counts: room.data?.reactionCounts.map((item) => ({ type: item.type, count: Number(item.count) })) ?? [],
      mine: room.data?.myReaction ?? null,
    };
    const next = toggleReaction(snapshot, 'Like');
    void api.setLiveReaction(id, next.mine).then(() => queryClient.invalidateQueries({ queryKey: ['live-room', id] })).catch((cause) => notify.error(messageFromUnknown(cause) || 'No se pudo reaccionar.'));
  }

  function send() {
    const text = comment.trim();
    if (!text) {
      return;
    }
    void api.addLiveComment(id, { text, isAnonymous: anonymous }).then(() => {
      setComment('');
      void queryClient.invalidateQueries({ queryKey: ['live-room', id] });
    }).catch((cause) => notify.error(messageFromUnknown(cause) || 'No se pudo comentar.'));
  }

  const bottom = keyboard > 0 ? keyboard + 8 : insets.bottom + 12;

  return (
    <View style={styles.screen}>
      <VideoView style={styles.video} player={player} nativeControls={replay} contentFit={replay ? 'contain' : 'cover'} allowsPictureInPicture={false} />
      <View style={[styles.overlay, { paddingTop: insets.top + 8, paddingBottom: bottom }]} pointerEvents="box-none">
        <LiveTopBar title={title} viewers={replay ? null : viewers} onBack={() => router.back()} />
        {room.data?.visibility === 'Friends' ? <Text style={styles.note}>Solo la ven tus amigos.</Text> : null}
        <View style={styles.middle} pointerEvents="none">
          {phase === 'loading' ? null : phase !== 'playing' || playerNote ? <Text style={styles.status}>{playerNote ?? watchCopy(phase)}</Text> : null}
        </View>
        <LiveCommentList comments={room.data?.comments ?? []} />
        <View style={styles.dock}>
          {phase === 'playing' || replay ? (
            <View style={styles.composer}>
              <TextInput
                accessibilityLabel="Comentario"
                value={comment}
                onChangeText={setComment}
                placeholder="Comentar"
                placeholderTextColor={theme.colors.textPlaceholder}
                style={styles.input}
                returnKeyType="send"
                blurOnSubmit={false}
                onSubmitEditing={send}
              />
              <Pressable accessibilityRole="button" accessibilityLabel={anonymous ? 'Comentar como anónimo' : 'Comentar con tu nombre'} onPress={() => setAnonymous((value) => !value)} style={styles.ghost}>
                <SymbolView name={anonymous ? anonymousIcon : namedIcon} tintColor={theme.colors.textPrimary} size={16} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Enviar comentario" onPress={send} style={styles.send}>
                <SymbolView name={sendIcon} tintColor={theme.colors.textOnPrimary} size={16} />
              </Pressable>
            </View>
          ) : <View style={styles.composer} />}
          {phase === 'playing' || replay || phase === 'offline' || phase === 'ended' ? (
            <LiveActionRow
              liked={liked}
              likes={likes}
              onLike={like}
              onShare={() => void Share.share({ message: `${title || 'Transmisión'} en SITU\n${sites.web}` })}
              onReport={() => setComplaint(true)}
            />
          ) : null}
        </View>
      </View>
      {phase === 'loading' ? (
        <View style={styles.loading} pointerEvents="none" accessibilityLabel={progress != null ? `Cargando ${progress}%` : 'Cargando'}>
          <ActivityIndicator size="large" color="#FFFFFF" />
          <Text style={styles.loadingLabel}>{progress != null ? `Cargando ${progress}%` : 'Cargando'}</Text>
        </View>
      ) : null}
      <ComplaintSheet
        visible={complaint}
        pending={pending}
        duplicateMessage={null}
        onClose={() => setComplaint(false)}
        onSubmit={(reason, details) => void report(reason, details)}
      />
    </View>
  );
}

const anonymousIcon = { ios: 'eye.slash', android: 'visibility_off', web: 'visibility_off' } as const;
const namedIcon = { ios: 'person', android: 'person', web: 'person' } as const;
const sendIcon = { ios: 'paperplane.fill', android: 'send', web: 'send' } as const;

async function probePlaylist(url: string, depth = 2): Promise<void> {
  try {
    const response = await fetch(url);
    const type = response.headers.get('content-type') ?? '';
    const buffer = await response.arrayBuffer();
    liveDebug('hls-fetch', { status: response.status, type, bytes: buffer.byteLength });
    if (depth <= 0 || !type.includes('mpegurl') || buffer.byteLength > 64_000) {
      return;
    }
    const text = new TextDecoder().decode(buffer);
    for (const relative of hlsProbeTargets(text)) {
      await probePlaylist(new URL(relative, url).href, depth - 1);
    }
  } catch (cause) {
    liveDebug('hls-fetch', { status: 0, type: '', bytes: 0, detail: cause instanceof Error ? cause.message : '' });
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000000' },
  video: { ...StyleSheet.absoluteFill },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingLabel: { color: '#FFFFFF', fontFamily: theme.fontFamily.sans, fontSize: 15 },
  overlay: { flex: 1, justifyContent: 'flex-end', gap: 10 },
  middle: { flex: 1, flexShrink: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, gap: 6 },
  status: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.sansBold, fontSize: 16, lineHeight: 22, textAlign: 'center' },
  note: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.sans, fontSize: 13, lineHeight: 18, paddingHorizontal: 56 },
  dock: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12 },
  composer: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  input: { flex: 1, minHeight: 40, borderRadius: 20, paddingHorizontal: 14, color: theme.colors.textPrimary, backgroundColor: 'rgba(20,20,20,0.55)', fontFamily: theme.fontFamily.sans, fontSize: 15 },
  ghost: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(20,20,20,0.55)' },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.primary },
});
