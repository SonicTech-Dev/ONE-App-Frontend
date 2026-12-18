import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import AlbumArt from './AlbumArt';
import SoundPanel from './SoundPanel';
import { absoluteArtUrl } from '../sonosApi';
import { SONOS_COLORS, cardShadow } from '../sonosTheme';

const TABS = [
  { key: 'favorites', label: 'Favorites', icon: 'star' },
  { key: 'queue', label: 'Queue', icon: 'playlist-music' },
  { key: 'sound', label: 'Sound', icon: 'tune-vertical' },
];

const PanelMessage = ({ icon, text, actionLabel, onAction, loading }) => (
  <View style={styles.message}>
    {loading ? (
      <ActivityIndicator color={SONOS_COLORS.primary} />
    ) : (
      <MaterialCommunityIcons name={icon} size={32} color={SONOS_COLORS.faint} />
    )}
    <Text style={styles.messageText}>{text}</Text>
    {actionLabel ? (
      <TouchableOpacity style={styles.messageButton} onPress={onAction}>
        <Text style={styles.messageButtonText}>{actionLabel}</Text>
      </TouchableOpacity>
    ) : null}
  </View>
);

function FavoritesTab({ favorites, host, onLoad, onPlay }) {
  const [startingId, setStartingId] = useState(null);

  useEffect(() => {
    if (!favorites.loaded && !favorites.loading) onLoad();
  }, [favorites.loaded, favorites.loading, onLoad]);

  if (!favorites.loaded || (favorites.loading && !favorites.items.length)) {
    return <PanelMessage loading text="Loading your Sonos favorites…" />;
  }
  if (favorites.error) {
    return <PanelMessage icon="alert-circle-outline" text={favorites.error} actionLabel="Retry" onAction={onLoad} />;
  }
  if (!favorites.items.length) {
    return (
      <PanelMessage
        icon="star"
        text="No favorites yet. Add stations, playlists or albums to My Sonos in the Sonos app and they will appear here."
        actionLabel="Refresh"
        onAction={onLoad}
      />
    );
  }

  const handlePlay = async (item) => {
    if (startingId) return;
    setStartingId(item.id);
    await onPlay(item);
    setStartingId(null);
  };

  return (
    <View>
      {favorites.items.map((item) => {
        const starting = startingId === item.id;
        return (
          <TouchableOpacity
            key={item.id || item.title}
            style={styles.row}
            onPress={() => handlePlay(item)}
            disabled={!!startingId}
            accessibilityRole="button"
            accessibilityLabel={`Play ${item.title}`}
          >
            <AlbumArt uri={absoluteArtUrl(host, item.albumArtUri)} size={48} radius={12} />
            <View style={styles.rowText}>
              <Text style={styles.rowTitle} numberOfLines={1}>{item.title}</Text>
              {item.description ? <Text style={styles.rowSubtitle} numberOfLines={1}>{item.description}</Text> : null}
            </View>
            <View style={styles.rowAction}>
              {starting ? (
                <ActivityIndicator size="small" color={SONOS_COLORS.primary} />
              ) : (
                <MaterialCommunityIcons name="play" size={20} color={SONOS_COLORS.primary} />
              )}
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function QueueTab({ groupKey, queue, status, host, onLoad, onPlayIndex, onClear }) {
  // Reload whenever the tab is opened or the room changes: other controllers edit queues too.
  useEffect(() => {
    if (groupKey) onLoad();
  }, [groupKey, onLoad]);

  if (!queue.loaded || (queue.loading && !queue.items.length)) {
    return <PanelMessage loading text="Loading the queue…" />;
  }
  if (queue.error) {
    return <PanelMessage icon="alert-circle-outline" text={queue.error} actionLabel="Retry" onAction={onLoad} />;
  }
  if (!queue.items.length) {
    return (
      <PanelMessage
        icon="playlist-music"
        text="The queue is empty. Playing an album or playlist from Favorites fills it."
        actionLabel="Refresh"
        onAction={onLoad}
      />
    );
  }

  const currentTrack = status?.source === 'queue' ? status.queueTrack : 0;
  const confirmClear = () => {
    Alert.alert('Clear queue?', 'This removes every track from the queue for this room.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: onClear },
    ]);
  };

  return (
    <View>
      <View style={styles.queueHeader}>
        <Text style={styles.queueCount}>{queue.total} {queue.total === 1 ? 'track' : 'tracks'}</Text>
        <View style={styles.queueActions}>
          <TouchableOpacity onPress={onLoad} style={styles.iconButton} accessibilityLabel="Refresh queue" hitSlop={6}>
            {queue.loading ? (
              <ActivityIndicator size="small" color={SONOS_COLORS.primary} />
            ) : (
              <MaterialCommunityIcons name="refresh" size={18} color={SONOS_COLORS.primary} />
            )}
          </TouchableOpacity>
          <TouchableOpacity onPress={confirmClear} style={styles.clearButton} accessibilityRole="button">
            <MaterialCommunityIcons name="delete-sweep-outline" size={16} color={SONOS_COLORS.primary} />
            <Text style={styles.clearText}>Clear</Text>
          </TouchableOpacity>
        </View>
      </View>

      {queue.items.map((item, index) => {
        const current = currentTrack === index + 1;
        return (
          <TouchableOpacity
            key={item.id || `${index}-${item.title}`}
            style={[styles.row, current && styles.rowCurrent]}
            onPress={() => onPlayIndex(index)}
            accessibilityRole="button"
            accessibilityLabel={`Play ${item.title}`}
          >
            <Text style={[styles.trackNumber, current && styles.trackNumberCurrent]}>
              {current ? '' : index + 1}
            </Text>
            {current ? (
              <MaterialCommunityIcons name="equalizer" size={16} color={SONOS_COLORS.primary} style={styles.nowIcon} />
            ) : null}
            <AlbumArt uri={absoluteArtUrl(host, item.albumArtUri)} size={42} radius={10} />
            <View style={styles.rowText}>
              <Text style={[styles.rowTitle, current && styles.rowTitleCurrent]} numberOfLines={1}>{item.title || 'Unknown track'}</Text>
              {item.creator ? <Text style={styles.rowSubtitle} numberOfLines={1}>{item.creator}</Text> : null}
            </View>
          </TouchableOpacity>
        );
      })}
      {queue.total > queue.items.length ? (
        <Text style={styles.moreText}>Showing the first {queue.items.length} of {queue.total} tracks</Text>
      ) : null}
    </View>
  );
}

export default function LibraryPanel({
  group,
  status,
  detail,
  favorites,
  queue,
  models,
  onLoadFavorites,
  onPlayFavorite,
  onLoadQueue,
  onPlayQueueItem,
  onClearQueue,
  onLoadEqualizer,
  onSetEqualizer,
  onSetSleepTimer,
}) {
  const [tab, setTab] = useState('favorites');
  const host = group?.coordinator?.host;

  return (
    <View style={styles.card}>
      <View style={styles.tabs}>
        {TABS.map((t) => {
          const active = tab === t.key;
          return (
            <TouchableOpacity
              key={t.key}
              style={[styles.tab, active && styles.tabActive]}
              onPress={() => setTab(t.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              <MaterialCommunityIcons name={t.icon} size={16} color={active ? '#ffffff' : SONOS_COLORS.subtle} />
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={styles.content}>
        {tab === 'favorites' ? (
          <FavoritesTab favorites={favorites} host={host} onLoad={onLoadFavorites} onPlay={onPlayFavorite} />
        ) : null}
        {tab === 'queue' ? (
          <QueueTab
            groupKey={group?.key}
            queue={queue}
            status={status}
            host={host}
            onLoad={onLoadQueue}
            onPlayIndex={onPlayQueueItem}
            onClear={onClearQueue}
          />
        ) : null}
        {tab === 'sound' ? (
          <SoundPanel
            group={group}
            detail={detail}
            models={models}
            onLoadEqualizer={onLoadEqualizer}
            onSetEqualizer={onSetEqualizer}
            onSetSleepTimer={onSetSleepTimer}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: SONOS_COLORS.card,
    borderRadius: 22,
    padding: 14,
    marginBottom: 18,
    ...cardShadow,
  },
  tabs: {
    flexDirection: 'row',
    backgroundColor: SONOS_COLORS.primarySoft,
    borderRadius: 14,
    padding: 4,
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 11,
  },
  tabActive: { backgroundColor: SONOS_COLORS.primary },
  tabText: { color: SONOS_COLORS.subtle, fontSize: 13, fontWeight: '700', marginLeft: 5 },
  tabTextActive: { color: '#ffffff', fontWeight: '800' },
  content: { paddingTop: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 14,
  },
  rowCurrent: { backgroundColor: '#f7f3ff' },
  rowText: { flex: 1, marginLeft: 12 },
  rowTitle: { color: SONOS_COLORS.text, fontSize: 14, fontWeight: '800' },
  rowTitleCurrent: { color: SONOS_COLORS.primary },
  rowSubtitle: { color: SONOS_COLORS.muted, fontSize: 12, fontWeight: '600', marginTop: 2 },
  rowAction: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: SONOS_COLORS.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  trackNumber: { width: 26, color: SONOS_COLORS.faint, fontSize: 12, fontWeight: '800', textAlign: 'center' },
  trackNumberCurrent: { width: 0 },
  nowIcon: { width: 26, textAlign: 'center' },
  queueHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, paddingHorizontal: 4 },
  queueCount: { color: SONOS_COLORS.subtle, fontSize: 13, fontWeight: '800' },
  queueActions: { flexDirection: 'row', alignItems: 'center' },
  iconButton: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  clearButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    height: 32,
    borderRadius: 16,
    backgroundColor: SONOS_COLORS.primarySoft,
  },
  clearText: { color: SONOS_COLORS.primary, fontSize: 12, fontWeight: '800', marginLeft: 4 },
  moreText: { color: SONOS_COLORS.muted, fontSize: 12, fontWeight: '600', textAlign: 'center', marginTop: 8 },
  message: { alignItems: 'center', paddingVertical: 28, paddingHorizontal: 12 },
  messageText: { color: SONOS_COLORS.subtle, fontSize: 13, fontWeight: '600', textAlign: 'center', marginTop: 10, lineHeight: 19 },
  messageButton: { marginTop: 14, paddingVertical: 9, paddingHorizontal: 20, borderRadius: 14, backgroundColor: SONOS_COLORS.primary },
  messageButtonText: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
});
