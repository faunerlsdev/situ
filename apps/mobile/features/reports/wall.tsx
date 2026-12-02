import {
  absoluteMediaUrl,
  defaultApiUrl,
  notify,
  readApiUrl,
  relativeTime,
  rollbackReaction,
  sites,
  toggleReaction,
} from '@situ/shared';
import type { ReactionSnapshot, ReportFeedPage, WallReplay } from '@situ/shared';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import type { InfiniteData } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Image, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';

import { ReplayPreview } from '@/features/live/replay-poster';
import { api } from '@/lib/api';
import { theme } from '@/theme/theme';

import { useReportCatalog } from './use-catalog';

const emptyImage = require('../../assets/images/icons/situ-noticias-dark.png');
const apiBase = readApiUrl(process.env.EXPO_PUBLIC_API_URL, defaultApiUrl);
const clockIcon = { ios: 'clock', android: 'schedule', web: 'schedule' } as const;
const likeIcon = { ios: 'hand.thumbsup', android: 'thumb_up', web: 'thumb_up' } as const;
const likeOnIcon = { ios: 'hand.thumbsup.fill', android: 'thumb_up', web: 'thumb_up' } as const;
const commentIcon = { ios: 'bubble.left', android: 'chat', web: 'chat' } as const;
const shareIcon = { ios: 'square.and.arrow.up', android: 'share', web: 'share' } as const;

export function ReportWall() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const catalog = useReportCatalog();
  const query = useInfiniteQuery({
    queryKey: ['reports-feed'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.reportFeed(pageParam, 20),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const reports = query.data?.pages.flatMap((page) => page.reports) ?? [];
  const replays = query.data?.pages[0]?.replays ?? [];
  const oldest = reports.at(-1)?.createdAt;
  const shownReplays = query.hasNextPage && oldest
    ? replays.filter((item) => item.endedAt >= oldest)
    : replays;

  function titleOf(code: string | null): string {
    return catalog.data?.categories.find((category) => category.code === code)?.name ?? 'Reporte';
  }

  async function like(report: (typeof reports)[number]) {
    const key = ['reports-feed'] as const;
    const previous = queryClient.getQueryData<InfiniteData<ReportFeedPage>>(key);
    const snapshot: ReactionSnapshot = {
      counts: report.reactionCounts.map((item) => ({ type: item.type, count: Number(item.count) })),
      mine: report.myReaction,
    };
    const next = toggleReaction(snapshot, report.myReaction ?? 'Like');
    queryClient.setQueryData<InfiniteData<ReportFeedPage>>(key, (current) => current ? {
      ...current,
      pages: current.pages.map((page) => ({
        ...page,
        reports: page.reports.map((item) => item.id === report.id ? { ...item, reactionCounts: next.counts, myReaction: next.mine } : item),
      })),
    } : current);
    try {
      if (next.mine === null) {
        await api.clearReportReaction(report.id);
      } else {
        await api.setReportReaction(report.id, next.mine);
      }
    } catch (error) {
      queryClient.setQueryData(key, previous);
      void rollbackReaction(snapshot);
      notify.error(error);
    }
  }

  async function likeReplay(live: WallReplay) {
    const key = ['reports-feed'] as const;
    const previous = queryClient.getQueryData<InfiniteData<ReportFeedPage>>(key);
    const nextMine = live.myReaction === 'Like' ? null : 'Like';
    const delta = nextMine === 'Like' ? 1 : -1;
    queryClient.setQueryData<InfiniteData<ReportFeedPage>>(key, (current) => current ? {
      ...current,
      pages: current.pages.map((page, index) => index === 0 ? {
        ...page,
        replays: (page.replays ?? []).map((item) => item.id === live.id
          ? { ...item, myReaction: nextMine, likeCount: Math.max(0, item.likeCount + delta) }
          : item),
      } : page),
    } : current);
    try {
      await api.setLiveReaction(live.id, nextMine);
    } catch (error) {
      queryClient.setQueryData(key, previous);
      notify.error(error);
    }
  }

  function openReplay(id: string) {
    router.push({ pathname: '/en-vivo/[id]', params: { id, replay: '1' } });
  }

  const refreshing = query.isRefetching && !query.isFetchingNextPage;
  const refresh = (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={() => void query.refetch()}
      tintColor={theme.colors.primary}
      colors={[theme.colors.primary]}
    />
  );

  if (query.isLoading) {
    return (
      <View style={styles.page}>
        {[0, 1, 2].map((item) => <View key={item} style={styles.skeleton} />)}
      </View>
    );
  }

  if (query.isError) {
    return (
      <ScrollView style={styles.fill} contentContainerStyle={styles.empty} refreshControl={refresh}>
        <Text style={styles.emptyTitle}>No pudimos cargar el muro.</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Reintentar" onPress={() => void query.refetch()} style={styles.button}>
          <Text style={styles.buttonLabel}>Reintentar</Text>
        </Pressable>
      </ScrollView>
    );
  }

  if (reports.length === 0 && shownReplays.length === 0) {
    return (
      <ScrollView style={styles.fill} contentContainerStyle={styles.empty} refreshControl={refresh}>
        <Image source={emptyImage} style={styles.emptyImage} resizeMode="contain" />
        <Text style={styles.emptyTitle}>Todavía no hay chismes en el muro.</Text>
      </ScrollView>
    );
  }

  const items = [
    ...reports.map((report) => ({ kind: 'report' as const, at: report.createdAt, report })),
    ...shownReplays.map((live) => ({ kind: 'live' as const, at: live.endedAt, live })),
  ].sort((left, right) => right.at.localeCompare(left.at));

  return (
    <ScrollView style={styles.fill} contentContainerStyle={styles.page} refreshControl={refresh}>
      {items.map((item) => item.kind === 'live' ? (
        <View key={`live-${item.live.id}`} style={styles.card}>
          <Pressable accessibilityRole="button" accessibilityLabel={item.live.title || 'Transmisión'} onPress={() => openReplay(item.live.id)} style={styles.copy}>
            <Text style={styles.title}>{item.live.title || 'Transmisión'}</Text>
            <View style={styles.timeRow}>
              <SymbolView name={clockIcon} tintColor={theme.colors.textSecondary} size={12} />
              <Text style={styles.time}>{relativeTime(item.live.endedAt)}</Text>
            </View>
          </Pressable>
          <ReplayPreview id={item.live.id} title={item.live.title || 'Transmisión'} onPress={() => openReplay(item.live.id)} />
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={item.live.myReaction === 'Like' ? 'Quitar me gusta' : 'Me gusta'}
              accessibilityState={{ selected: item.live.myReaction === 'Like' }}
              onPress={() => void likeReplay(item.live)}
              style={styles.action}
            >
              <SymbolView name={item.live.myReaction === 'Like' ? likeOnIcon : likeIcon} tintColor={item.live.myReaction === 'Like' ? theme.colors.primary : theme.colors.textSecondary} size={16} />
              <Text style={[styles.actionLabel, item.live.myReaction === 'Like' && styles.actionOn]}>Me gusta{item.live.likeCount > 0 ? ` ${item.live.likeCount}` : ''}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Comentar" onPress={() => openReplay(item.live.id)} style={styles.action}>
              <SymbolView name={commentIcon} tintColor={theme.colors.textSecondary} size={16} />
              <Text style={styles.actionLabel}>Comentar{item.live.commentCount > 0 ? ` ${item.live.commentCount}` : ''}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Compartir"
              onPress={() => void Share.share({ message: `${item.live.title || 'Transmisión'} en SITU\n${sites.web}` })}
              style={styles.action}
            >
              <SymbolView name={shareIcon} tintColor={theme.colors.textSecondary} size={16} />
              <Text style={styles.actionLabel}>Compartir</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        (() => {
        const report = item.report;
        const title = titleOf(report.categoryCode);
        const preview = absoluteMediaUrl(apiBase, report.previewUrl);
        const liked = report.myReaction === 'Like';
        const likes = report.reactionCounts.reduce((sum, item) => sum + Number(item.count), 0);
        return (
          <View key={`report-${report.id}`} style={styles.card}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={title}
              onPress={() => router.push({ pathname: '/reporte/[id]', params: { id: report.id } })}
              style={styles.copy}
            >
              <Text style={styles.title}>{title}</Text>
              <View style={styles.timeRow}>
                <SymbolView name={clockIcon} tintColor={theme.colors.textSecondary} size={12} />
                <Text style={styles.time}>{relativeTime(report.createdAt)}</Text>
                {report.status === 'Expired' ? <Text style={styles.time}>· Ya no está en el mapa</Text> : null}
              </View>
              {report.description ? <Text style={styles.body}>{report.description}</Text> : null}
            </Pressable>
            {preview ? (
              <Pressable
                accessibilityRole="imagebutton"
                accessibilityLabel="Ver foto"
                onPress={() => router.push({ pathname: '/reporte/[id]', params: { id: report.id, foto: '1' } })}
              >
                <Image source={{ uri: preview }} style={styles.photo} />
              </Pressable>
            ) : null}
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={liked ? 'Quitar me gusta' : 'Me gusta'}
                accessibilityState={{ selected: liked }}
                onPress={() => void like(report)}
                style={styles.action}
              >
                <SymbolView name={liked ? likeOnIcon : likeIcon} tintColor={liked ? theme.colors.primary : theme.colors.textSecondary} size={16} />
                <Text style={[styles.actionLabel, liked && styles.actionOn]}>Me gusta{likes > 0 ? ` ${likes}` : ''}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Comentar"
                onPress={() => router.push({ pathname: '/reporte/[id]', params: { id: report.id, focus: 'comentarios' } })}
                style={styles.action}
              >
                <SymbolView name={commentIcon} tintColor={theme.colors.textSecondary} size={16} />
                <Text style={styles.actionLabel}>Comentar</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Compartir"
                onPress={() => void Share.share({ message: `${title} en SITU\n${sites.web}/r/${report.id}` })}
                style={styles.action}
              >
                <SymbolView name={shareIcon} tintColor={theme.colors.textSecondary} size={16} />
                <Text style={styles.actionLabel}>Compartir</Text>
              </Pressable>
            </View>
          </View>
        );
        })()
      ))}
      {query.hasNextPage ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Cargar más" onPress={() => void query.fetchNextPage()} style={styles.button}>
          <Text style={styles.buttonLabel}>{query.isFetchingNextPage ? 'Cargando…' : 'Cargar más'}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { gap: 10, paddingBottom: 24 },
  card: { backgroundColor: theme.colors.surface },
  copy: { gap: 6, paddingHorizontal: 16, paddingTop: 14 },
  title: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.sansBold, fontSize: 18, lineHeight: 24 },
  timeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  time: { color: theme.colors.textSecondary, fontFamily: theme.fontFamily.sans, fontSize: 13 },
  body: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.sans, fontSize: 15, lineHeight: 21 },
  photo: { width: '100%', height: 240, marginTop: 10, backgroundColor: theme.colors.skeleton },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border,
  },
  action: { flex: 1, minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  actionLabel: { color: theme.colors.textSecondary, fontFamily: theme.fontFamily.sans, fontSize: 13 },
  actionOn: { color: theme.colors.primary },
  empty: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  emptyImage: { width: 96, height: 68 },
  emptyTitle: { color: theme.colors.textPrimary, fontFamily: theme.fontFamily.sans, fontSize: 16, textAlign: 'center' },
  button: { minHeight: 44, marginHorizontal: 16, borderRadius: theme.radius.button, backgroundColor: theme.colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonLabel: { color: theme.colors.textOnPrimary, fontFamily: theme.fontFamily.sansBold, fontSize: 16 },
  skeleton: { height: 180, marginHorizontal: 16, borderRadius: 12, backgroundColor: theme.colors.skeleton },
});
