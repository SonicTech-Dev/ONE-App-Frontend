import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import AlbumArt from './AlbumArt';
import SonosSlider from './SonosSlider';
import { formatClock } from '../sonosXml';
import { SONOS_COLORS } from '../sonosTheme';

const volumeIcon = (volume, muted) => {
  if (muted || volume === 0) return 'volume-off';
  if (volume < 34) return 'volume-low';
  if (volume < 67) return 'volume-medium';
  return 'volume-high';
};

const ControlButton = ({ icon, onPress, disabled, active, label, size = 26 }) => (
  <TouchableOpacity
    onPress={onPress}
    disabled={disabled}
    style={[styles.controlButton, disabled && styles.dimmed]}
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityState={{ disabled: !!disabled, selected: !!active }}
    hitSlop={8}
  >
    <MaterialCommunityIcons name={icon} size={size} color={active ? SONOS_COLORS.accent : '#ffffff'} />
    {active ? <View style={styles.activeDot} /> : null}
  </TouchableOpacity>
);

export default function NowPlayingCard({
  group,
  status,
  detail,
  onTogglePlay,
  onNext,
  onPrevious,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onVolumeChange,
  onToggleMute,
  onOpenSpeakers,
  onOpenGroup,
}) {
  const { width } = useWindowDimensions();
  const [now, setNow] = useState(Date.now());
  const [seekPreview, setSeekPreview] = useState(null);
  const [volumePreview, setVolumePreview] = useState(null);

  const transportState = status?.transportState || 'STOPPED';
  const playing = transportState === 'PLAYING';
  const transitioning = transportState === 'TRANSITIONING';
  const source = status?.source || 'none';
  const hasMedia = source !== 'none';
  const reachable = status?.reachable !== false;

  // Advance the progress bar locally between polls.
  useEffect(() => {
    if (!playing) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [playing]);

  const duration = status?.duration || 0;
  let position = status?.position ?? null;
  if (position !== null && playing && status?.updatedAt) {
    position += Math.max(0, (now - status.updatedAt) / 1000);
  }
  if (position !== null && duration) position = Math.min(position, duration);

  const sleepRemaining = detail?.sleepSeconds
    ? Math.max(0, detail.sleepSeconds - Math.floor((Date.now() - (detail.sleepAt || Date.now())) / 1000))
    : 0;

  const multi = (group?.members?.length || 0) > 1;
  const volume = detail?.volume ?? 0;
  const muted = !!detail?.muted;
  const shownVolume = volumePreview !== null ? Math.round(volumePreview) : volume;
  const playMode = detail?.playMode || { shuffle: false, repeat: 'off' };
  const artSize = Math.min(220, Math.round(width * 0.56));

  const title = hasMedia ? status?.title : 'Nothing playing';
  const subtitle = hasMedia
    ? [status?.artist, status?.album].filter(Boolean).join(' · ')
    : 'Pick a favorite below to start listening';

  return (
    <LinearGradient colors={SONOS_COLORS.heroGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.card}>
      <View style={styles.bloom} />

      <View style={styles.topRow}>
        <View style={styles.roomPill}>
          <MaterialCommunityIcons name={multi ? 'speaker-multiple' : 'speaker'} size={16} color="#ffffff" />
          <Text style={styles.roomName} numberOfLines={1}>
            {group?.members?.map((m) => m.name).join(', ') || 'Sonos'}
          </Text>
        </View>
        <Pressable onPress={onOpenGroup} style={styles.groupButton} accessibilityRole="button" accessibilityLabel="Group rooms">
          <MaterialCommunityIcons name="link-variant" size={15} color="#ffffff" />
          <Text style={styles.groupButtonText}>Group</Text>
        </Pressable>
      </View>

      {!reachable ? (
        <View style={styles.warning}>
          <MaterialCommunityIcons name="wifi-off" size={14} color={SONOS_COLORS.warning} />
          <Text style={styles.warningText}>Speaker not responding — retrying…</Text>
        </View>
      ) : null}

      <View style={styles.artShadow}>
        <AlbumArt uri={status?.artUrl} size={artSize} radius={22} dark source={hasMedia ? source : 'none'} />
      </View>

      <Text style={styles.title} numberOfLines={2}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle} numberOfLines={2}>{subtitle}</Text> : null}

      {status?.isLive && hasMedia ? (
        <View style={styles.liveRow}>
          <View style={styles.livePill}>
            <View style={styles.liveDot} />
            <Text style={styles.liveText}>{source === 'radio' ? 'LIVE RADIO' : source === 'tv' ? 'TV AUDIO' : 'LINE-IN'}</Text>
          </View>
        </View>
      ) : (
        <View style={styles.progressBlock}>
          <SonosSlider
            style={styles.slider}
            value={position || 0}
            minimumValue={0}
            maximumValue={duration > 0 ? duration : 1}
            step={1}
            disabled={!status?.canSeek}
            onPreview={setSeekPreview}
            onCommit={onSeek}
            minimumTrackTintColor="#ffffff"
            maximumTrackTintColor="rgba(255,255,255,0.28)"
            thumbTintColor="#ffffff"
            accessibilityLabel="Track position"
          />
          <View style={styles.timeRow}>
            <Text style={styles.time}>{formatClock(seekPreview ?? position ?? 0)}</Text>
            <Text style={styles.time}>{duration ? formatClock(duration) : '--:--'}</Text>
          </View>
        </View>
      )}

      <View style={styles.controlsRow}>
        <ControlButton
          icon={playMode.shuffle ? 'shuffle-variant' : 'shuffle-disabled'}
          label={playMode.shuffle ? 'Shuffle on' : 'Shuffle off'}
          active={playMode.shuffle}
          disabled={!hasMedia || status?.isLive}
          onPress={onToggleShuffle}
          size={22}
        />
        <ControlButton icon="skip-previous" label="Previous" disabled={!status?.canSkip} onPress={onPrevious} size={32} />
        <TouchableOpacity
          onPress={onTogglePlay}
          style={styles.playButton}
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause' : 'Play'}
        >
          {transitioning ? (
            <ActivityIndicator color={SONOS_COLORS.primary} />
          ) : (
            <MaterialCommunityIcons name={playing ? 'pause' : 'play'} size={36} color={SONOS_COLORS.primary} />
          )}
        </TouchableOpacity>
        <ControlButton icon="skip-next" label="Next" disabled={!status?.canSkip} onPress={onNext} size={32} />
        <ControlButton
          icon={playMode.repeat === 'one' ? 'repeat-once' : playMode.repeat === 'all' ? 'repeat' : 'repeat-off'}
          label={`Repeat ${playMode.repeat}`}
          active={playMode.repeat !== 'off'}
          disabled={!hasMedia || status?.isLive}
          onPress={onCycleRepeat}
          size={22}
        />
      </View>

      <View style={styles.volumeRow}>
        <TouchableOpacity onPress={onToggleMute} style={styles.muteButton} accessibilityRole="button" accessibilityLabel={muted ? 'Unmute' : 'Mute'} hitSlop={6}>
          <MaterialCommunityIcons name={volumeIcon(shownVolume, muted)} size={22} color={muted ? SONOS_COLORS.warning : '#ffffff'} />
        </TouchableOpacity>
        <SonosSlider
          style={styles.volumeSlider}
          value={volume}
          minimumValue={0}
          maximumValue={100}
          step={1}
          disabled={!detail}
          onPreview={setVolumePreview}
          onLiveChange={onVolumeChange}
          onCommit={onVolumeChange}
          minimumTrackTintColor={SONOS_COLORS.accent}
          maximumTrackTintColor="rgba(255,255,255,0.28)"
          thumbTintColor="#ffffff"
          accessibilityLabel={multi ? 'Group volume' : 'Volume'}
        />
        <Text style={styles.volumeValue}>{detail ? shownVolume : '–'}</Text>
      </View>

      {multi || sleepRemaining > 0 ? (
        <View style={styles.footerRow}>
          {multi ? (
            <Pressable onPress={onOpenSpeakers} style={styles.footerChip} accessibilityRole="button" accessibilityLabel="Room volumes">
              <MaterialCommunityIcons name="tune-vertical" size={14} color="#ffffff" />
              <Text style={styles.footerChipText}>Room volumes</Text>
            </Pressable>
          ) : <View />}
          {sleepRemaining > 0 ? (
            <View style={styles.footerChip}>
              <MaterialCommunityIcons name="timer-outline" size={14} color={SONOS_COLORS.accent} />
              <Text style={styles.footerChipText}>Sleep in {Math.ceil(sleepRemaining / 60)} min</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 26,
    padding: 20,
    marginBottom: 18,
    overflow: 'hidden',
    alignItems: 'center',
    shadowColor: '#34225f',
    shadowOpacity: 0.3,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  bloom: {
    position: 'absolute',
    top: -80,
    right: -70,
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: SONOS_COLORS.accent,
    opacity: 0.12,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', marginBottom: 16 },
  roomPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 10,
  },
  roomName: { flex: 1, color: '#ffffff', fontSize: 14, fontWeight: '800', marginLeft: 6 },
  groupButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  groupButtonText: { color: '#ffffff', fontSize: 12, fontWeight: '800', marginLeft: 5 },
  warning: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    backgroundColor: 'rgba(251,191,36,0.12)',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 12,
  },
  warningText: { color: '#fde68a', fontSize: 12, fontWeight: '700', marginLeft: 6 },
  artShadow: {
    borderRadius: 22,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
    marginBottom: 18,
  },
  title: { color: '#ffffff', fontSize: 21, fontWeight: '800', textAlign: 'center', letterSpacing: 0.2 },
  subtitle: { color: 'rgba(255,255,255,0.7)', fontSize: 14, fontWeight: '600', textAlign: 'center', marginTop: 4 },
  progressBlock: { alignSelf: 'stretch', marginTop: 14 },
  slider: { width: '100%', height: 34 },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4, marginTop: -4 },
  time: { color: 'rgba(255,255,255,0.7)', fontSize: 12, fontWeight: '700' },
  liveRow: { marginTop: 16, marginBottom: 6 },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#ff6b61', marginRight: 6 },
  liveText: { color: '#ffffff', fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    alignSelf: 'stretch',
    marginTop: 12,
    paddingHorizontal: 4,
  },
  controlButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  activeDot: {
    position: 'absolute',
    bottom: 6,
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: SONOS_COLORS.accent,
  },
  dimmed: { opacity: 0.35 },
  playButton: {
    width: 70,
    height: 70,
    borderRadius: 35,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  volumeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    marginTop: 16,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 16,
    paddingLeft: 8,
    paddingRight: 12,
    height: 52,
  },
  muteButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  volumeSlider: { flex: 1, height: 40, marginHorizontal: 4 },
  volumeValue: { width: 30, textAlign: 'right', color: '#ffffff', fontSize: 14, fontWeight: '800' },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    alignSelf: 'stretch',
    marginTop: 12,
    minHeight: 0,
  },
  footerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  footerChipText: { color: '#ffffff', fontSize: 12, fontWeight: '800', marginLeft: 6 },
});
