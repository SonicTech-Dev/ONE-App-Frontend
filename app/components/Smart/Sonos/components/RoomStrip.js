import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import AlbumArt from './AlbumArt';
import { SONOS_COLORS, cardShadow, speakerIcon } from '../sonosTheme';

export function describeStatus(status) {
  if (!status) return 'Connecting…';
  if (status.reachable === false) return 'Not responding';
  if (status.source === 'none') return 'Idle';
  const what = status.title || 'Audio';
  if (status.transportState === 'PLAYING' || status.transportState === 'TRANSITIONING') return what;
  return `Paused · ${what}`;
}

const RoomCard = ({ group, status, selected, model, onSelect, onTogglePlay }) => {
  const playing = status?.transportState === 'PLAYING' || status?.transportState === 'TRANSITIONING';
  const extra = group.members.length - 1;
  const hasMedia = status && status.source !== 'none';

  return (
    <Pressable
      onPress={() => onSelect(group.key)}
      style={[styles.card, selected && styles.cardSelected]}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${group.members.map((m) => m.name).join(', ')}. ${describeStatus(status)}`}
    >
      <View style={styles.cardTop}>
        <AlbumArt uri={status?.artUrl} size={46} radius={12} source={hasMedia ? status.source : 'none'} />
        {hasMedia ? (
          <TouchableOpacity
            onPress={() => onTogglePlay(group.key)}
            style={[styles.miniPlay, playing && styles.miniPlayActive]}
            accessibilityRole="button"
            accessibilityLabel={playing ? `Pause ${group.coordinator.name}` : `Play ${group.coordinator.name}`}
            hitSlop={6}
          >
            <MaterialCommunityIcons name={playing ? 'pause' : 'play'} size={18} color={playing ? '#ffffff' : SONOS_COLORS.primary} />
          </TouchableOpacity>
        ) : (
          <MaterialCommunityIcons name={speakerIcon(model)} size={20} color={SONOS_COLORS.faint} />
        )}
      </View>

      <View style={styles.nameRow}>
        {playing ? <MaterialCommunityIcons name="equalizer" size={14} color={SONOS_COLORS.primary} style={styles.eq} /> : null}
        <Text style={styles.name} numberOfLines={1}>{group.coordinator.name}</Text>
      </View>
      <Text style={styles.members} numberOfLines={1}>
        {extra > 0 ? `+ ${group.members.slice(1).map((m) => m.name).join(', ')}` : 'Single room'}
      </Text>
      <Text style={[styles.status, status?.reachable === false && styles.statusWarn]} numberOfLines={1}>
        {describeStatus(status)}
      </Text>
    </Pressable>
  );
};

export default function RoomStrip({ groups, statuses, selectedKey, models, onSelect, onTogglePlay }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.strip}
      style={styles.stripWrap}
    >
      {groups.map((group) => (
        <RoomCard
          key={group.key}
          group={group}
          status={statuses[group.key]}
          selected={group.key === selectedKey}
          model={models[group.coordinator.uuid]}
          onSelect={onSelect}
          onTogglePlay={onTogglePlay}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  stripWrap: { marginHorizontal: -18, marginBottom: 16 },
  strip: { paddingHorizontal: 18, paddingVertical: 6 },
  card: {
    width: 158,
    backgroundColor: SONOS_COLORS.card,
    borderRadius: 20,
    padding: 12,
    marginRight: 12,
    borderWidth: 2,
    borderColor: 'transparent',
    ...cardShadow,
  },
  cardSelected: { borderColor: SONOS_COLORS.primary, backgroundColor: '#fbf9ff' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 },
  miniPlay: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: SONOS_COLORS.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniPlayActive: { backgroundColor: SONOS_COLORS.primary },
  nameRow: { flexDirection: 'row', alignItems: 'center' },
  eq: { marginRight: 4 },
  name: { flex: 1, color: SONOS_COLORS.heading, fontSize: 15, fontWeight: '800' },
  members: { color: SONOS_COLORS.muted, fontSize: 11, fontWeight: '700', marginTop: 2 },
  status: { color: SONOS_COLORS.subtle, fontSize: 12, fontWeight: '600', marginTop: 6 },
  statusWarn: { color: '#c2410c' },
});
