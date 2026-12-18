import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import SonosSheet, { sheetStyles } from './SonosSheet';
import SonosSlider from './SonosSlider';
import { SONOS_COLORS, speakerIcon } from '../sonosTheme';

const VolumeRow = ({ title, icon, volume, muted, onVolume, onToggleMute, emphasis = false }) => {
  const [preview, setPreview] = useState(null);
  const shown = preview !== null ? Math.round(preview) : volume;
  const known = Number.isFinite(volume);
  return (
    <View style={[sheetStyles.row, styles.volumeCard, emphasis && styles.emphasis]}>
      <View style={styles.titleRow}>
        <View style={sheetStyles.rowIcon}>
          <MaterialCommunityIcons name={icon} size={20} color="#ffffff" />
        </View>
        <Text style={[sheetStyles.rowTitle, styles.title]} numberOfLines={1}>{title}</Text>
        <Text style={styles.value}>{known ? shown : '–'}</Text>
      </View>
      <View style={styles.sliderRow}>
        <TouchableOpacity onPress={onToggleMute} style={styles.mute} accessibilityRole="button" accessibilityLabel={muted ? `Unmute ${title}` : `Mute ${title}`} hitSlop={6}>
          <MaterialCommunityIcons name={muted ? 'volume-off' : 'volume-high'} size={20} color={muted ? SONOS_COLORS.warning : '#ffffff'} />
        </TouchableOpacity>
        <SonosSlider
          style={styles.slider}
          value={known ? volume : 0}
          disabled={!known}
          onPreview={setPreview}
          onLiveChange={onVolume}
          onCommit={onVolume}
          minimumTrackTintColor={SONOS_COLORS.accent}
          maximumTrackTintColor="rgba(255,255,255,0.28)"
          thumbTintColor="#ffffff"
          accessibilityLabel={`${title} volume`}
        />
      </View>
    </View>
  );
};

/** Group volume plus an individual volume for every room in the group. */
export default function SpeakersSheet({ visible, onClose, group, detail, models, onGroupVolume, onToggleGroupMute, onMemberVolume, onToggleMemberMute }) {
  if (!group) return null;
  return (
    <SonosSheet visible={visible} onClose={onClose} title="Room volumes" subtitle={group.members.map((m) => m.name).join(', ')}>
      <VolumeRow
        title="All rooms"
        icon="speaker-multiple"
        volume={detail?.volume}
        muted={!!detail?.muted}
        onVolume={onGroupVolume}
        onToggleMute={onToggleGroupMute}
        emphasis
      />
      <Text style={sheetStyles.sectionLabel}>Each room</Text>
      {group.members.map((member) => {
        const state = detail?.members?.[member.uuid];
        return (
          <VolumeRow
            key={member.uuid}
            title={member.name}
            icon={speakerIcon(models[member.uuid])}
            volume={state?.volume}
            muted={!!state?.muted}
            onVolume={(v) => onMemberVolume(member.uuid, v)}
            onToggleMute={() => onToggleMemberMute(member.uuid)}
          />
        );
      })}
    </SonosSheet>
  );
}

const styles = StyleSheet.create({
  volumeCard: { flexDirection: 'column', alignItems: 'stretch' },
  emphasis: { backgroundColor: 'rgba(255,255,255,0.14)' },
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  title: { flex: 1 },
  value: { color: '#ffffff', fontSize: 15, fontWeight: '800', minWidth: 28, textAlign: 'right' },
  sliderRow: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  mute: { width: 38, alignItems: 'center' },
  slider: { flex: 1, height: 40 },
});
