import {
  absoluteMediaUrl,
  alertModal,
  confirm,
  AppError,
  classifyWriteError,
  asNumber,
  categoriesUnder,
  categoryHasChildren,
  defaultApiUrl,
  feedbackMessages,
  formatDistance,
  mapRealtimeOf,
  notify,
  publishBlock,
  readApiUrl,
  relativeTime,
  sites,
  rollbackReaction,
  toggleReaction,
  toMapMarkers,
  zoomFromLongitudeDelta,
} from '@situ/shared';
import type { AuthorPresentation, ReportCategory } from '@situ/shared';
import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import MapView, { Marker, PROVIDER_DEFAULT, PROVIDER_GOOGLE } from 'react-native-maps';
import type { Region } from 'react-native-maps';

import { CategoryMark } from '@/features/reports/category-mark';
import { PhotoViewer } from '@/features/reports/photo-viewer';
import { SituRadial } from '@/features/reports/situ-radial';
import { LiveVideoPin, ReplayReportPin } from '@/features/live/live-video-pin';
import { locatedStreams } from '@/features/live/logic';
import { ReplayPreview } from '@/features/live/replay-poster';
import { refreshLiveRoster, useLiveRoster } from '@/features/live/roster';
import { beginPublicLive } from '@/features/live/start-public';
import { blockContent } from '@/features/interaction/block-content';
import { ComplaintSheet } from '@/features/interaction/complaint-sheet';
import type { ComplaintTarget } from '@/features/interaction/complaint-sheet';
import { responseCommitment } from '@/features/interaction/support-copy';
import { api } from '@/lib/api';
import { supportFallbackUrl } from '@/lib/store-links';
import { theme } from '@/theme/theme';

import { useMapFilters } from './filters';
import { setMapFocus, useMapFocus } from './focus';
import { MapErrorBoundary, MapUnavailable } from './map-unavailable';
import { useMapProvider } from './map-provider';
import { setMapPlace, useMapPlace } from './place';
import { useMapRealtime } from './realtime/use-map-realtime';
import { useAppConfig } from './use-app-config';
import { useMe } from './use-me';
import { useReportCatalog } from './use-catalog';

const closeIcon = { ios: 'xmark', android: 'close', web: 'close' } as const;
const clockIcon = { ios: 'clock', android: 'schedule', web: 'schedule' } as const;
const likeIcon = { ios: 'hand.thumbsup', android: 'thumb_up', web: 'thumb_up' } as const;
const likeOnIcon = { ios: 'hand.thumbsup.fill', android: 'thumb_up', web: 'thumb_up' } as const;
const commentIcon = { ios: 'bubble.left', android: 'chat', web: 'chat' } as const;
const shareIcon = { ios: 'square.and.arrow.up', android: 'share', web: 'share' } as const;
const flagIcon = { ios: 'flag', android: 'flag', web: 'flag' } as const;
const blockIcon = { ios: 'nosign', android: 'block', web: 'block' } as const;

const avatar = require('../../assets/images/brand/situ-isotipo-naranja-claro.png');
const darkMap = require('../../mapStyles/dark.json');

const bogota = { latitude: 4.711, longitude: -74.072 };
const apiBase = readApiUrl(process.env.EXPO_PUBLIC_API_URL, defaultApiUrl);

export function MapScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const catalog = useReportCatalog();
  const me = useMe();
  const appConfig = useAppConfig();
  const homeRef = useRef(bogota);
  const homeCity = me.data?.homeCity;
  if (homeCity) {
    homeRef.current = {
      latitude: asNumber(homeCity.latitude),
      longitude: asNumber(homeCity.longitude),
    };
  }
  const filters = useMapFilters();
  const focus = useMapFocus();
  const place = useMapPlace();
  const mapChoice = useMapProvider();
  const sheetRef = useRef<BottomSheet>(null);
  const mapRef = useRef<MapView>(null);
  const userRef = useRef<{ latitude: number; longitude: number } | null>(null);
  const [region, setRegion] = useState<Region | null>(null);
  const [settled, setSettled] = useState<Region | null>(null);
  const [follow, setFollow] = useState(false);
  const [user, setUser] = useState<{ latitude: number; longitude: number } | null>(null);
  userRef.current = user;
  const [gate, setGate] = useState<'checking' | 'explain' | 'ready'>('checking');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedReplayId, setSelectedReplayId] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const lives = useLiveRoster();
  const livePoints = locatedStreams(lives.streams);
  const replayPoints = locatedStreams(lives.replays);
  const selectedReplay = replayPoints.find((item) => item.id === selectedReplayId) ?? null;
  const [sheetIndex, setSheetIndex] = useState(-1);
  const [parentId, setParentId] = useState<string | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [mapAttempt, setMapAttempt] = useState(0);
  const [complaint, setComplaint] = useState<ComplaintTarget | null>(null);
  const [complaintPending, setComplaintPending] = useState(false);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function prepare() {
      const current = await Location.getForegroundPermissionsAsync();
      if (cancelled) {
        return;
      }
      if (current.granted) {
        await centerOnUser();
        setGate('ready');
        return;
      }
      setGate('explain');
    }
    void prepare();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!follow || !user || !mapRef.current) {
      return;
    }
    mapRef.current.animateToRegion({ ...user, latitudeDelta: 0.02, longitudeDelta: 0.02 }, reduceMotion ? 0 : 400);
  }, [follow, reduceMotion, user]);

  useEffect(() => {
    if (gate !== 'ready') {
      return;
    }
    let subscription: Location.LocationSubscription | null = null;
    let cancelled = false;
    void Location.watchPositionAsync(
      { accuracy: Location.Accuracy.Balanced, distanceInterval: 30 },
      (position) => setUser({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
    ).then((next) => {
      if (cancelled) {
        next.remove();
        return;
      }
      subscription = next;
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [gate]);

  useEffect(() => {
    if (!focus || !mapRef.current) {
      return;
    }
    setSelectedReplayId(null);
    setSelectedId(focus.id);
    mapRef.current.animateToRegion({ latitude: focus.latitude, longitude: focus.longitude, latitudeDelta: 0.01, longitudeDelta: 0.01 }, reduceMotion ? 0 : 450);
    setMapFocus(null);
  }, [focus, reduceMotion]);

  useEffect(() => {
    if (!place) {
      return;
    }
    const next = { latitude: place.latitude, longitude: place.longitude, latitudeDelta: 0.02, longitudeDelta: 0.02 };
    setFollow(false);
    setRegion(next);
    setSettled(next);
    mapRef.current?.animateToRegion(next, reduceMotion ? 0 : 400);
    setMapPlace(null);
  }, [place, reduceMotion]);

  const zoom = settled ? zoomFromLongitudeDelta(settled.longitudeDelta) : 14;
  const mapQuery = useQuery({
    queryKey: ['reports-map', settled, filters],
    enabled: settled !== null,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => {
      if (!settled) {
        throw new Error('region');
      }
      return api.mapReports({
        minLat: settled.latitude - settled.latitudeDelta / 2,
        maxLat: settled.latitude + settled.latitudeDelta / 2,
        minLon: settled.longitude - settled.longitudeDelta / 2,
        maxLon: settled.longitude + settled.longitudeDelta / 2,
        zoom,
        categories: filters.categoryCodes,
        since: filters.since === 'all' ? null : filters.since,
        friendsOnly: filters.friendsOnly,
        latitude: userRef.current?.latitude ?? null,
        longitude: userRef.current?.longitude ?? null,
      }, signal);
    },
  });
  const showBar = useDelayed(mapQuery.isFetching, 300);
  const focused = useIsFocused();
  useEffect(() => {
    if (focused) {
      refreshLiveRoster();
    }
  }, [focused]);
  const grid = mapRealtimeOf(appConfig.data);
  const realtime = useMapRealtime({
    mapVisible: focused && gate === 'ready',
    region: settled,
    cellDegrees: grid.cellDegrees,
    maxCells: grid.maxCells,
    onResync: () => {
      void mapQuery.refetch();
    },
    onRemove: (ids) => {
      setSelectedId((current) => (current && ids.includes(current) ? null : current));
    },
  });

  useEffect(() => {
    if (!mapQuery.isError || mapQuery.isFetching) {
      return;
    }
    notify.error(mapQuery.error, { action: { label: 'Reintentar', onPress: () => void mapQuery.refetch() } });
  }, [mapQuery.errorUpdatedAt]);

  const markers = toMapMarkers(mapQuery.data?.items ?? []);
  const categories = catalog.data?.categories ?? [];
  const selected = markers.find((item) => item.kind === 'point' && item.id === selectedId);
  const selectedPoint = selected?.kind === 'point' ? selected : null;
  const detail = useQuery({
    queryKey: ['report', selectedId],
    enabled: selectedId !== null,
    queryFn: () => api.report(selectedId ?? ''),
  });
  const liked = detail.data?.report.myReaction === 'Like';
  const likeCount = detail.data?.report.reactionCounts.reduce((sum, item) => item.type === 'Like' ? sum + Number(item.count) : sum, 0) ?? 0;

  const onRegion = useCallback((next: Region) => {
    setRegion(next);
    if (debounce.current) {
      clearTimeout(debounce.current);
    }
    debounce.current = setTimeout(() => setSettled(next), 500);
  }, []);

  async function allowLocation() {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) {
      const openSettings = await confirm({
        title: feedbackMessages.locationDeniedTitle,
        message: feedbackMessages.locationDeniedBody,
        type: 'warning',
        confirmText: feedbackMessages.openSettings,
        cancelText: 'Ahora no',
      });
      if (openSettings) {
        await Linking.openSettings();
      }
      move(homeRef.current, false);
      setGate('ready');
      return;
    }
    await centerOnUser();
    setGate('ready');
  }

  async function centerOnUser() {
    try {
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const next = { latitude: position.coords.latitude, longitude: position.coords.longitude };
      setUser(next);
      move(next, true);
    } catch {
      move(homeRef.current, false);
    }
  }

  async function openPublish() {
    if (me.isPending) {
      return;
    }

    const block = publishBlock(me.data?.canPublish === true, me.data?.publishBlockedReason);
    if (!me.data || block.kind === 'allowed') {
      sheetRef.current?.snapToIndex(0);
      return;
    }

    if (block.kind === 'confirm-email') {
      await alertModal({
        title: 'Confirma tu correo para publicar',
        message: 'Te enviamos un enlace cuando creaste la cuenta. Podemos enviar otro.',
        type: 'warning',
        buttonText: 'Reenviar correo',
      });
      await api.resendMyConfirmationEmail().catch((cause: unknown) => notify.error(cause));
      return;
    }

    if (block.kind === 'guardian') {
      await alertModal({
        title: 'Falta la autorización',
        message: 'Tu representante todavía no autoriza la cuenta.',
        type: 'warning',
        buttonText: 'Continuar',
      });
      router.push('/esperando-autorizacion');
      return;
    }

    await alertModal({ title: 'No puedes publicar', message: block.message, type: 'warning' });
  }

  function move(center: { latitude: number; longitude: number }, tracking: boolean) {
    const next = { ...center, latitudeDelta: 0.05, longitudeDelta: 0.05 };
    setFollow(tracking);
    setRegion(next);
    setSettled(next);
    mapRef.current?.animateToRegion(next, reduceMotion ? 0 : 400);
  }

  async function vote(type: 'StillThere' | 'GoneNow') {
    if (!selectedId) {
      return;
    }
    if (!user) {
      await alertModal({ title: 'Necesitamos tu ubicación', message: 'Activa la ubicación para confirmar lo que ves en el lugar.', type: 'warning' });
      return;
    }
    try {
      await api.confirmReport(selectedId, { type, latitude: user.latitude, longitude: user.longitude });
      await queryClient.invalidateQueries({ queryKey: ['report', selectedId] });
      await queryClient.invalidateQueries({ queryKey: ['reports-map'] });
      notify.success(type === 'StillThere' ? 'Marcaste que sigue ahí.' : 'Marcaste que ya no está.');
    } catch (error) {
      if (error instanceof AppError && (error.apiCode === 'report.confirmation_too_far' || error.apiCode === 'report.confirmation_own')) {
        await alertModal({ title: 'No se pudo confirmar', message: error.userMessage, type: 'warning' });
        return;
      }
      notify.error(error, { action: { label: 'Reintentar', onPress: () => void vote(type) } });
    }
  }

  async function reactToReport(id: string, type: string) {
    const current = detail.data;
    if (!current || current.report.id !== id) {
      return;
    }
    const snapshot = {
      counts: current.report.reactionCounts.map((item) => ({ type: item.type, count: Number(item.count) })),
      mine: current.report.myReaction,
    };
    const next = toggleReaction(snapshot, type);
    queryClient.setQueryData<typeof current>(['report', id], (value) => value ? {
      ...value,
      report: { ...value.report, reactionCounts: next.counts, myReaction: next.mine },
    } : value);
    try {
      if (next.mine === null) {
        await api.clearReportReaction(id);
      } else {
        await api.setReportReaction(id, next.mine);
      }
    } catch (error) {
      queryClient.setQueryData(['report', id], current);
      void rollbackReaction(snapshot);
      notify.error(error, { action: { label: feedbackMessages.retry, onPress: () => void reactToReport(id, type) } });
    }
  }

  async function submitComplaint(reason: Parameters<typeof api.submitComplaint>[0]['reason'], details: string) {
    if (!complaint) {
      return;
    }
    setComplaintPending(true);
    try {
      await api.submitComplaint({ targetType: complaint.type, targetId: complaint.id, reason, details: details || null });
      setComplaint(null);
      setDuplicate(null);
      notify.success(feedbackMessages.complaintThanks);
    } catch (error) {
      const failure = classifyWriteError(error instanceof AppError ? error : { code: 'UNKNOWN' });
      if (failure.kind === 'duplicate') {
        setDuplicate(failure.message);
        return;
      }
      notify.error(error);
    } finally {
      setComplaintPending(false);
    }
  }

  if (gate !== 'ready') {
    return (
      <View style={styles.gate}>
        {gate === 'checking' ? <ActivityIndicator color={theme.colors.primary} /> : (
          <>
            <Text style={styles.gateTitle}>Para mostrarte lo que pasa cerca</Text>
            <Text style={styles.gateBody}>SITU usa tu ubicación mientras la app está abierta para centrar el mapa, calcular distancias y confirmar que estás cerca de un reporte. También queda en el reporte o la transmisión que publiques. No la usamos en segundo plano ni la compartimos de forma permanente. Si no la concedes, el mapa sigue disponible en tu ciudad.</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Continuar" onPress={() => void allowLocation()} style={styles.gateButton}>
              <Text style={styles.gateButtonLabel}>Continuar</Text>
            </Pressable>
          </>
        )}
      </View>
    );
  }

  const visibleCategories = categoriesUnder(categories, parentId);

  return (
    <View style={styles.fill}>
      {showBar ? <View style={styles.bar} /> : null}
      {realtime.mode === 'live' || realtime.mode === 'down' ? (
        <View
          accessibilityRole="text"
          accessibilityLabel={realtime.mode === 'live' ? 'Mapa en tiempo real' : 'Sin conexión en tiempo real'}
          style={styles.live}
        >
          <View style={[styles.liveDot, realtime.mode === 'down' && styles.liveDotDown]} />
          {realtime.mode === 'down' ? <Text style={styles.liveText}>Sin conexión en tiempo real</Text> : null}
        </View>
      ) : null}
      {Platform.OS === 'web' ? (
        <View style={styles.gate}><Text style={styles.gateBody}>El mapa nativo está en la app de iOS y Android.</Text></View>
      ) : mapChoice.status === 'unavailable' ? (
        <MapUnavailable key={mapAttempt} missingVariable={mapChoice.missingVariable} onRetry={() => setMapAttempt((value) => value + 1)} />
      ) : (
        <MapErrorBoundary>
          <MapView
          ref={mapRef}
          style={styles.fill}
          provider={mapChoice.status === 'google' ? PROVIDER_GOOGLE : PROVIDER_DEFAULT}
          customMapStyle={mapChoice.status === 'google' ? darkMap : undefined}
          userInterfaceStyle={mapChoice.status === 'apple' ? mapChoice.userInterfaceStyle : undefined}
          initialRegion={region ?? { ...bogota, latitudeDelta: 0.05, longitudeDelta: 0.05 }}
          showsUserLocation={user !== null}
          onPanDrag={() => setFollow(false)}
          onRegionChangeComplete={onRegion}
        >
          {markers.map((item) => (
            <Marker
              key={item.kind === 'cluster' ? item.key : item.id}
              coordinate={{ latitude: item.latitude, longitude: item.longitude }}
              tracksViewChanges={item.kind === 'point' && realtime.freshIds.has(item.id)}
              accessibilityLabel={item.kind === 'cluster' ? `${item.count} reportes` : item.categoryCode ?? 'Reporte'}
              onPress={() => {
                if (item.kind === 'cluster') {
                  const current = region ?? settled;
                  mapRef.current?.animateToRegion({
                    latitude: item.latitude,
                    longitude: item.longitude,
                    latitudeDelta: (current?.latitudeDelta ?? 0.05) / 2,
                    longitudeDelta: (current?.longitudeDelta ?? 0.05) / 2,
                  }, reduceMotion ? 0 : 350);
                  return;
                }
                setSelectedReplayId(null);
                setSelectedId(item.id);
              }}
            >
              {item.kind === 'cluster' ? (
                <View style={styles.cluster}><Text style={styles.clusterText}>{item.count}</Text></View>
              ) : (
                <PointPin fresh={realtime.freshIds.has(item.id)} reduceMotion={reduceMotion}>
                  <CategoryMark code={item.categoryCode} remotePath={categories.find((category) => category.code === item.categoryCode)?.mapIconUrl ?? null} kind="map" style={styles.pin} />
                  {item.isMine ? <Text style={styles.mine}>Tuyo</Text> : null}
                </PointPin>
              )}
            </Marker>
          ))}
          {livePoints.map((item) => (
            <Marker
              key={`live-${item.id}`}
              coordinate={{ latitude: item.latitude, longitude: item.longitude }}
              tracksViewChanges={livePoints.length <= 8}
              anchor={{ x: 0.5, y: 0.5 }}
              accessibilityLabel="Transmisión en vivo"
              onPress={() => {
                setSelectedId(null);
                setSelectedReplayId(null);
                router.push({ pathname: '/en-vivo/[id]', params: { id: item.id } });
              }}
            >
              <LiveVideoPin />
            </Marker>
          ))}
          {replayPoints.map((item) => (
            <Marker
              key={`replay-${item.id}`}
              coordinate={{ latitude: item.latitude, longitude: item.longitude }}
              tracksViewChanges={replayPoints.length <= 12}
              accessibilityLabel="Transmisión"
              onPress={() => {
                setSelectedId(null);
                setSelectedReplayId(item.id);
              }}
            >
              <PointPin fresh={false} reduceMotion={reduceMotion}>
                <ReplayReportPin />
              </PointPin>
            </Marker>
          ))}
          </MapView>
        </MapErrorBoundary>
      )}
      {selectedReplay && sheetIndex < 0 ? (
        <ReplayMapCard item={selectedReplay} onClose={() => setSelectedReplayId(null)} />
      ) : null}
      {selectedPoint && !selectedReplay && sheetIndex < 0 ? (
        <View style={styles.card}>
          <View style={styles.cardHead}>
            <Pressable accessibilityRole="button" accessibilityLabel="Ver detalle del reporte" onPress={() => router.push({ pathname: '/reporte/[id]', params: { id: selectedPoint.id } })} style={styles.cardBody}>
              <Text style={styles.cardTitle} numberOfLines={2}>{categoryName(categories, selectedPoint.categoryCode)}</Text>
              <View style={styles.timeRow}>
                <SymbolView name={clockIcon} tintColor={theme.colors.textSecondary} size={12} />
                <Text style={styles.cardMeta} numberOfLines={1}>{relativeTime(selectedPoint.createdAt ?? '')}</Text>
                {formatDistance(selectedPoint.distanceMeters) ? <Text style={styles.cardMeta} numberOfLines={1}>{`· ${formatDistance(selectedPoint.distanceMeters)}`}</Text> : null}
              </View>
              {detail.data?.report.description ? <Text style={styles.cardText} numberOfLines={3}>{detail.data.report.description}</Text> : null}
              <AuthorLine author={selectedPoint.author} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" onPress={() => setSelectedId(null)} style={styles.close}>
              <SymbolView name={closeIcon} tintColor={theme.colors.textSecondary} size={16} />
            </Pressable>
          </View>
          <MediaThumbs media={detail.data?.media ?? []} fallbackUrl={selectedPoint.previewUrl} onOpen={setPhoto} />
          <View style={styles.actions}>
            <VoteButton label="Sigue ahí" selected={detail.data?.myConfirmation === 'StillThere'} onPress={() => void vote('StillThere')} />
            <VoteButton label="Ya no está" selected={detail.data?.myConfirmation === 'GoneNow'} onPress={() => void vote('GoneNow')} />
          </View>
          <View style={styles.cardActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={liked ? 'Quitar me gusta' : 'Me gusta'}
              accessibilityState={{ selected: liked }}
              onPress={() => void reactToReport(selectedPoint.id, 'Like')}
              style={styles.cardAction}
            >
              <SymbolView name={liked ? likeOnIcon : likeIcon} tintColor={liked ? theme.colors.primary : theme.colors.textSecondary} size={16} />
              <Text style={[styles.cardActionLabel, liked && styles.cardActionOn]} numberOfLines={1}>{likeCount > 0 ? `Me gusta ${likeCount}` : 'Me gusta'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Comentar" onPress={() => router.push({ pathname: '/reporte/[id]', params: { id: selectedPoint.id, focus: 'comentarios' } })} style={styles.cardAction}>
              <SymbolView name={commentIcon} tintColor={theme.colors.textSecondary} size={16} />
              <Text style={styles.cardActionLabel} numberOfLines={1}>Comentar</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Compartir" onPress={() => void Share.share({ message: `${categoryName(categories, selectedPoint.categoryCode)} en SITU\n${sites.web}/r/${selectedPoint.id}` })} style={styles.cardAction}>
              <SymbolView name={shareIcon} tintColor={theme.colors.textSecondary} size={16} />
              <Text style={styles.cardActionLabel} numberOfLines={1}>Compartir</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Denunciar" onPress={() => { setDuplicate(null); setComplaint({ type: 'Report', id: selectedPoint.id }); }} style={styles.cardAction}>
              <SymbolView name={flagIcon} tintColor={theme.colors.textSecondary} size={16} />
              <Text style={styles.cardActionLabel} numberOfLines={1}>Denunciar</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Bloquear" onPress={() => void blockContent(queryClient, { anonymous: selectedPoint.isAnonymous, reportId: selectedPoint.id, userId: detail.data?.report.author.userId })} style={styles.cardAction}>
              <SymbolView name={blockIcon} tintColor={theme.colors.textSecondary} size={16} />
              <Text style={styles.cardActionLabel} numberOfLines={1}>Bloquear</Text>
            </Pressable>
          </View>
          {!selectedPoint.isAnonymous && detail.data?.report.author.userId ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Denunciar usuario" onPress={() => { setDuplicate(null); setComplaint({ type: 'User', id: detail.data?.report.author.userId ?? '' }); }}>
              <Text style={styles.cardLink} numberOfLines={2}>Denunciar usuario</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="link" accessibilityLabel="¿Apareces en este chisme?" onPress={() => void Linking.openURL(`${sites.web}/retiro-de-contenido?reporte=${selectedPoint.id}`)}>
            <Text style={styles.cardLink} numberOfLines={2}>¿Apareces en este chisme?</Text>
          </Pressable>
        </View>
      ) : null}
      <ComplaintSheet
        visible={complaint !== null}
        pending={complaintPending}
        duplicateMessage={duplicate}
        commitment={responseCommitment(appConfig.data?.legal.responseCommitment)}
        supportUrl={appConfig.data?.legal.supportUrl || supportFallbackUrl()}
        animationType={reduceMotion ? 'none' : 'slide'}
        onClose={() => { setComplaint(null); setDuplicate(null); }}
        onSubmit={(reason, details) => void submitComplaint(reason, details)}
      />
      <Pressable accessibilityRole="button" accessibilityLabel="¿Dónde estoy?" onPress={() => void centerOnUser()} style={styles.locate}>
        <View style={styles.locateDot} />
      </Pressable>
      <PhotoViewer uri={photo} onClose={() => setPhoto(null)} />
      <SituRadial onReport={() => void openPublish()} onTransmit={() => void beginPublicLive(router, me.data)} />
      <BottomSheet
        ref={sheetRef}
        index={-1}
        snapPoints={['46%', '88%']}
        onChange={setSheetIndex}
        enablePanDownToClose
        enableDynamicSizing={false}
        animateOnMount={false}
        backgroundStyle={{ backgroundColor: theme.colors.surface }}
        handleIndicatorStyle={{ backgroundColor: theme.colors.border }}
      >
        <Text style={styles.sheetTitle}>¿Qué pasó?</Text>
        <BottomSheetScrollView contentContainerStyle={styles.grid}>
          {parentId ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Volver a las categorías" onPress={() => setParentId(null)} style={styles.back}>
              <Text style={styles.backLabel}>Volver</Text>
            </Pressable>
          ) : null}
          {catalog.isLoading && categories.length === 0 ? <SkeletonGrid /> : null}
          {catalog.isError && categories.length === 0 ? (
            <ErrorState onRetry={() => void catalog.refetch()} />
          ) : visibleCategories.map((category) => (
            <Pressable
              key={category.id}
              accessibilityRole="button"
              accessibilityLabel={category.name}
              onPress={() => {
                if (categoryHasChildren(categories, category.id)) {
                  setParentId(category.id);
                  return;
                }
                router.push({ pathname: '/reportar', params: { categoryId: category.id } });
              }}
              style={styles.cell}
            >
              <CategoryMark code={category.code} remotePath={category.buttonIconUrl} kind="button" style={styles.icon} />
              <Text style={styles.cellTitle}>{category.name}</Text>
              <Text style={styles.cellBody} numberOfLines={2}>{category.description}</Text>
            </Pressable>
          ))}
        </BottomSheetScrollView>
      </BottomSheet>
    </View>
  );
}

function ReplayMapCard({ item, onClose }: { item: { id: string; title: string; startedAt: string }; onClose: () => void }) {
  const router = useRouter();
  const [liked, setLiked] = useState(false);
  const [pending, setPending] = useState(false);
  const title = item.title || 'Transmisión';

  function open() {
    router.push({ pathname: '/en-vivo/[id]', params: { id: item.id, replay: '1' } });
  }

  async function like() {
    if (pending) {
      return;
    }
    const next = !liked;
    setLiked(next);
    setPending(true);
    try {
      await api.setLiveReaction(item.id, next ? 'Like' : null);
    } catch (error) {
      setLiked(!next);
      notify.error(error);
    } finally {
      setPending(false);
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={open} style={styles.cardBody}>
          <Text style={styles.cardTitle} numberOfLines={2}>{title}</Text>
          <View style={styles.timeRow}>
            <SymbolView name={clockIcon} tintColor={theme.colors.textSecondary} size={12} />
            <Text style={styles.cardMeta} numberOfLines={1}>{relativeTime(item.startedAt)}</Text>
          </View>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" onPress={onClose} style={styles.close}>
          <SymbolView name={closeIcon} tintColor={theme.colors.textSecondary} size={16} />
        </Pressable>
      </View>
      <ReplayPreview id={item.id} title={title} compact onPress={open} />
      <View style={styles.cardActions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={liked ? 'Quitar me gusta' : 'Me gusta'}
          accessibilityState={{ selected: liked }}
          onPress={() => void like()}
          style={styles.cardAction}
        >
          <SymbolView name={liked ? likeOnIcon : likeIcon} tintColor={liked ? theme.colors.primary : theme.colors.textSecondary} size={16} />
          <Text style={[styles.cardActionLabel, liked && styles.cardActionOn]} numberOfLines={1}>Me gusta</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Comentar" onPress={open} style={styles.cardAction}>
          <SymbolView name={commentIcon} tintColor={theme.colors.textSecondary} size={16} />
          <Text style={styles.cardActionLabel} numberOfLines={1}>Comentar</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Compartir"
          onPress={() => void Share.share({ message: `${title} en SITU\n${sites.web}` })}
          style={styles.cardAction}
        >
          <SymbolView name={shareIcon} tintColor={theme.colors.textSecondary} size={16} />
          <Text style={styles.cardActionLabel} numberOfLines={1}>Compartir</Text>
        </Pressable>
      </View>
    </View>
  );
}

function PointPin({ fresh, reduceMotion, children }: { fresh: boolean; reduceMotion: boolean; children: ReactNode }) {
  const opacity = useRef(new Animated.Value(fresh && !reduceMotion ? 0 : 1)).current;
  useEffect(() => {
    if (!fresh || reduceMotion) {
      opacity.setValue(1);
      return;
    }
    Animated.timing(opacity, { toValue: 1, duration: 280, useNativeDriver: true }).start();
  }, [fresh, opacity, reduceMotion]);
  return <Animated.View style={{ opacity }}>{children}</Animated.View>;
}

function VoteButton({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={label} onPress={onPress} style={[styles.vote, selected && styles.voteOn]}>
      <Text style={styles.voteLabel} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

function SkeletonGrid() {
  return (
    <View style={styles.grid}>
      {[0, 1, 2, 3].map((item) => <View key={item} style={styles.skeleton} />)}
    </View>
  );
}

function ErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.errorBox}>
      <Image source={avatar} style={styles.icon} resizeMode="contain" />
      <Text style={styles.cardMeta}>No pudimos cargar las categorías.</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Reintentar" onPress={onRetry} style={styles.vote}>
        <Text style={styles.voteLabel}>Reintentar</Text>
      </Pressable>
    </View>
  );
}

function categoryName(categories: ReportCategory[], code: string | null): string {
  return categories.find((category) => category.code === code)?.name ?? 'Reporte';
}

function useDelayed(active: boolean, delay: number): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }
    const timer = setTimeout(() => setVisible(true), delay);
    return () => clearTimeout(timer);
  }, [active, delay]);
  return visible;
}

function MediaThumbs({ media, fallbackUrl, onOpen }: { media: { id: string; type: string; url: string; thumbnailUrl: string | null }[]; fallbackUrl: string | null; onOpen: (uri: string) => void }) {
  if (media.length === 0) {
    const preview = absoluteMediaUrl(apiBase, fallbackUrl);
    return preview ? (
      <Pressable accessibilityRole="imagebutton" accessibilityLabel="Ver foto" onPress={() => onOpen(preview)}>
        <Image source={{ uri: preview }} style={styles.preview} />
      </Pressable>
    ) : null;
  }

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbs}>
      {media.map((item) => {
        const full = absoluteMediaUrl(apiBase, item.type === 'Video' ? item.thumbnailUrl : item.url);
        const uri = absoluteMediaUrl(apiBase, item.thumbnailUrl ?? (item.type === 'Video' ? null : item.url));
        return (
          <Pressable key={item.id} accessibilityRole="imagebutton" accessibilityLabel={item.type === 'Video' ? 'Ver video' : 'Ver foto'} onPress={() => { if (full && item.type !== 'Video') onOpen(full); }} style={styles.thumb}>
            {uri ? <Image source={{ uri }} style={styles.thumbImage} /> : null}
            {item.type === 'Video' ? <Text style={styles.thumbLabel}>Video</Text> : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function AuthorLine({ author }: { author: AuthorPresentation }) {
  return (
    <View style={styles.authorRow}>
      {author.anonymous ? <Image source={avatar} style={styles.avatar} /> : null}
      <View style={styles.authorCopy}>
        <Text style={styles.cardAuthor} numberOfLines={1}>{author.name}</Text>
        {author.memberSince ? <Text style={styles.cardMeta} numberOfLines={1}>{author.memberSince}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: theme.colors.mapWater },
  bar: { position: 'absolute', top: 0, left: 0, right: 0, height: 2, backgroundColor: theme.colors.primary, zIndex: 5 },
  live: { position: 'absolute', top: 64, left: 12, zIndex: 4, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12, backgroundColor: theme.colors.surfaceElevated },
  sharing: { position: 'absolute', top: 100, left: 12, right: 12, zIndex: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: theme.colors.surfaceElevated },
  sharingOff: { minHeight: 36, paddingHorizontal: 12, borderRadius: 10, backgroundColor: theme.colors.danger, alignItems: 'center', justifyContent: 'center' },
  sharingOffLabel: { color: theme.colors.textOnDanger, fontFamily: theme.fontFamily.sansBold, fontSize: 14 },
  avatarPin: { width: 36, height: 36, borderRadius: 18, backgroundColor: theme.colors.primary, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarImage: { width: 36, height: 36 },
  avatarLetter: { color: theme.colors.textOnPrimary, fontFamily: theme.fontFamily.sansBold, fontSize: 16 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.success },
  liveDotDown: { backgroundColor: theme.colors.warning },
  liveText: { color: theme.colors.textSecondary, fontFamily: theme.fontFamily.sans, fontSize: 12 },
  gate: { flex: 1, justifyContent: 'center', gap: 16, padding: 24, backgroundColor: theme.colors.bg },
  gateTitle: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.display, fontSize: 28 },
  gateBody: { color: theme.colors.textSecondary, fontFamily: theme.fontFamily.sans, fontSize: 16, lineHeight: 24 },
  gateButton: { minHeight: 48, borderRadius: theme.radius.button, backgroundColor: theme.colors.primary, alignItems: 'center', justifyContent: 'center' },
  gateButtonLabel: { color: theme.colors.textOnPrimary, fontFamily: theme.fontFamily.sansBold, fontSize: 16 },
  filters: { position: 'absolute', top: 8, left: 0, right: 0, zIndex: 4, maxHeight: 52 },
  filterContent: { paddingHorizontal: 12, gap: 8, alignItems: 'center' },
  chip: { minHeight: 44, paddingHorizontal: 12, borderRadius: 22, justifyContent: 'center', backgroundColor: theme.colors.surfaceElevated },
  chipOn: { backgroundColor: theme.colors.primary },
  chipLabel: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.sans, fontSize: 13 },
  pin: { width: 32, height: 40 },
  mine: { marginTop: -6, textAlign: 'center', color: theme.colors.primary, fontFamily: theme.fontFamily.sansBold, fontSize: 10 },
  cluster: { width: 44, height: 44, borderRadius: 22, backgroundColor: theme.colors.primary, alignItems: 'center', justifyContent: 'center' },
  clusterText: { color: theme.colors.textOnPrimary, fontFamily: theme.fontFamily.sansBold, fontSize: 14 },
  card: { position: 'absolute', left: 12, right: 12, bottom: 168, gap: 8, padding: 12, borderRadius: 16, backgroundColor: theme.colors.surfaceElevated, zIndex: 3, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  cardBody: { flex: 1, minWidth: 0, gap: 4 },
  close: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.sansBold, fontSize: 17, lineHeight: 22 },
  cardText: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.sans, fontSize: 15, lineHeight: 21 },
  cardMeta: { flexShrink: 1, color: theme.colors.textSecondary, fontFamily: theme.fontFamily.sans, fontSize: 13, lineHeight: 18 },
  timeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  cardAuthor: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.sans, fontSize: 14, lineHeight: 18 },
  cardLink: { color: theme.colors.textSecondary, fontFamily: theme.fontFamily.sans, fontSize: 13, lineHeight: 18 },
  cardActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border, marginHorizontal: -4 },
  cardAction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40, paddingHorizontal: 8 },
  cardActionLabel: { flexShrink: 1, color: theme.colors.textSecondary, fontFamily: theme.fontFamily.sans, fontSize: 13 },
  cardActionOn: { color: theme.colors.primary },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  authorCopy: { flex: 1, minWidth: 0 },
  avatar: { width: 28, height: 28 },
  preview: { height: 92, borderRadius: 12, backgroundColor: theme.colors.skeleton },
  thumbs: { gap: 8 },
  thumb: { width: 72, height: 72, borderRadius: 12, overflow: 'hidden', backgroundColor: theme.colors.skeleton, alignItems: 'center', justifyContent: 'center' },
  thumbImage: { width: 72, height: 72 },
  thumbLabel: { position: 'absolute', color: theme.colors.textOnPrimary, fontFamily: theme.fontFamily.sansBold, fontSize: 11 },
  actions: { flexDirection: 'row', gap: 8 },
  vote: { flex: 1, minHeight: 44, borderRadius: theme.radius.button, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.surface },
  voteOn: { backgroundColor: theme.colors.primary },
  voteLabel: { flexShrink: 1, color: theme.colors.textPrimary, fontFamily: theme.fontFamily.sansBold, fontSize: 13 },
  locate: { position: 'absolute', left: 16, bottom: 108, width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.surfaceElevated, zIndex: 3 },
  locateDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: theme.colors.primary },
  fab: { position: 'absolute', right: 16, bottom: 100, width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.surfaceElevated, borderWidth: 2, borderColor: theme.colors.primary, zIndex: 3 },
  fabMark: { width: 36, height: 46 },
  sheetTitle: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.display, fontSize: 20, paddingHorizontal: 16 },
  sheetSubtitle: { color: theme.colors.textSecondary, fontFamily: theme.fontFamily.sans, fontSize: 14, paddingHorizontal: 16, marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 16 },
  cell: { width: '47%', minHeight: 120, gap: 6, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: theme.colors.border },
  cellTitle: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.sansBold, fontSize: 14 },
  cellBody: { color: theme.colors.textSecondary, fontFamily: theme.fontFamily.sans, fontSize: 12 },
  icon: { width: 36, height: 36 },
  skeleton: { width: '47%', height: 120, borderRadius: 16, backgroundColor: theme.colors.skeleton },
  back: { minHeight: 44, justifyContent: 'center' },
  backLabel: { color: theme.colors.primary, fontFamily: theme.fontFamily.sansBold, fontSize: 16 },
  errorBox: { gap: 8, padding: 12 },
});
