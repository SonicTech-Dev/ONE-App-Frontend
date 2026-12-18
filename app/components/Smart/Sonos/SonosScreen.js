import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import Screen from '../../Screen';
import { useBottomSpacing, useTabBarHeight } from '../../../navigation/tabBarLayout';
import { EXTERNAL_APPS, openExternalApp } from '../ConnectedServices/externalApps';
import useSonosSystem from './useSonosSystem';
import NowPlayingCard from './components/NowPlayingCard';
import RoomStrip from './components/RoomStrip';
import LibraryPanel from './components/LibraryPanel';
import GroupSheet from './components/GroupSheet';
import SpeakersSheet from './components/SpeakersSheet';
import AddSpeakerSheet from './components/AddSpeakerSheet';
import NoticeBanner from './components/NoticeBanner';
import { SONOS_COLORS, cardShadow } from './sonosTheme';

const HeaderButton = ({ icon, onPress, label }) => (
  <TouchableOpacity style={styles.headerButton} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}>
    <MaterialCommunityIcons name={icon} size={22} color={SONOS_COLORS.heading} />
  </TouchableOpacity>
);

function SearchingState({ stage, progress }) {
  const percent = progress?.total ? Math.round((progress.checked / progress.total) * 100) : 0;
  return (
    <View style={styles.stateCard}>
      <View style={styles.stateIcon}>
        <ActivityIndicator color={SONOS_COLORS.primary} />
      </View>
      <Text style={styles.stateTitle}>{stage === 'scan' ? 'Looking for Sonos speakers…' : 'Connecting to your speakers…'}</Text>
      <Text style={styles.stateText}>
        {stage === 'scan'
          ? 'Searching your home Wi-Fi. This usually takes a few seconds.'
          : 'Reaching the speakers you used last time.'}
      </Text>
      {stage === 'scan' ? (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.max(4, percent)}%` }]} />
        </View>
      ) : null}
    </View>
  );
}

function EmptyState({ problem, removedCount, onRetry, onAddSpeaker, onRestore, onOpenApp }) {
  const noWifi = problem?.kind === 'no-wifi';
  return (
    <View style={styles.stateCard}>
      <View style={styles.stateIcon}>
        <MaterialCommunityIcons name={noWifi ? 'wifi-off' : 'speaker-off'} size={30} color={SONOS_COLORS.primary} />
      </View>
      <Text style={styles.stateTitle}>{noWifi ? 'Not on your home Wi-Fi' : 'No Sonos speakers found'}</Text>
      <Text style={styles.stateText}>
        {problem?.message && problem.kind !== 'no-wifi'
          ? problem.message
          : noWifi
            ? 'Sonos is controlled over your home network. Connect this phone to the same Wi-Fi as your speakers, then search again.'
            : removedCount > 0
              ? 'Speakers you removed are hidden from search. Add one by IP, or show them again to bring them back.'
              : 'Make sure this phone is on the same Wi-Fi as your Sonos system and the speakers are switched on.'}
      </Text>
      <TouchableOpacity style={styles.primaryButton} onPress={onRetry} accessibilityRole="button">
        <MaterialCommunityIcons name="refresh" size={18} color="#ffffff" />
        <Text style={styles.primaryButtonText}>Search again</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.secondaryButton} onPress={onAddSpeaker} accessibilityRole="button">
        <MaterialCommunityIcons name="ip-network" size={18} color={SONOS_COLORS.primary} />
        <Text style={styles.secondaryButtonText}>Add speaker by IP</Text>
      </TouchableOpacity>
      {removedCount > 0 ? (
        <TouchableOpacity style={styles.linkButton} onPress={onRestore} accessibilityRole="button">
          <Text style={styles.linkText}>
            {`Show ${removedCount} removed ${removedCount === 1 ? 'speaker' : 'speakers'} again`}
          </Text>
          <MaterialCommunityIcons name="eye-outline" size={14} color={SONOS_COLORS.primary} />
        </TouchableOpacity>
      ) : null}
      <TouchableOpacity style={styles.linkButton} onPress={onOpenApp} accessibilityRole="button">
        <Text style={styles.linkText}>Open the Sonos app instead</Text>
        <MaterialCommunityIcons name="arrow-top-right" size={14} color={SONOS_COLORS.primary} />
      </TouchableOpacity>
    </View>
  );
}

export default function SonosScreen({ navigation }) {
  const sonos = useSonosSystem();
  const bottomSpacing = useBottomSpacing(24);
  const tabBarHeight = useTabBarHeight();
  const [refreshing, setRefreshing] = useState(false);
  const [groupSheetOpen, setGroupSheetOpen] = useState(false);
  const [speakersSheetOpen, setSpeakersSheetOpen] = useState(false);
  const [addSheetOpen, setAddSheetOpen] = useState(false);

  const { phase, groups, selectedGroup, statuses, detail, models } = sonos;
  const selectedStatus = selectedGroup ? statuses[selectedGroup.key] : null;
  const roomCount = groups.reduce((sum, g) => sum + g.members.length, 0);

  const subtitle = phase === 'ready'
    ? `${roomCount} ${roomCount === 1 ? 'room' : 'rooms'} · Home Wi-Fi`
    : phase === 'discovering' ? 'Searching…' : 'Not connected';

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await sonos.refreshAll();
    } finally {
      setRefreshing(false);
    }
  };

  const openSonosApp = async () => {
    const result = await openExternalApp(EXTERNAL_APPS.sonos);
    if (result === 'failed') Alert.alert("Couldn't open Sonos", 'Please open the Sonos app manually.');
  };

  return (
    <Screen style={styles.screen}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: bottomSpacing }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          phase === 'discovering'
            ? undefined
            : <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={SONOS_COLORS.primary} colors={[SONOS_COLORS.primary]} />
        }
      >
        <View style={styles.headerRow}>
          <HeaderButton icon="arrow-left" label="Go back" onPress={() => navigation.goBack()} />
          <View style={styles.headerTextBlock}>
            <Text style={styles.title}>Sonos</Text>
            <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text>
          </View>
          <HeaderButton icon="cog-outline" label="Manage speakers" onPress={() => setAddSheetOpen(true)} />
          <View style={styles.headerGap} />
          <HeaderButton icon="arrow-top-right" label="Open the Sonos app" onPress={openSonosApp} />
        </View>

        {phase === 'discovering' ? <SearchingState stage={sonos.stage} progress={sonos.scanProgress} /> : null}

        {phase === 'empty' ? (
          <EmptyState
            problem={sonos.problem}
            removedCount={sonos.removedCount}
            onRetry={sonos.discover}
            onAddSpeaker={() => setAddSheetOpen(true)}
            onRestore={sonos.restoreRemoved}
            onOpenApp={openSonosApp}
          />
        ) : null}

        {phase === 'ready' && selectedGroup ? (
          <>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Rooms</Text>
              <Text style={styles.sectionHint}>Tap a room to control it</Text>
            </View>
            <RoomStrip
              groups={groups}
              statuses={statuses}
              selectedKey={selectedGroup.key}
              models={models}
              onSelect={sonos.selectGroup}
              onTogglePlay={sonos.togglePlayPause}
            />

            <NowPlayingCard
              group={selectedGroup}
              status={selectedStatus}
              detail={detail}
              onTogglePlay={() => sonos.togglePlayPause(selectedGroup.key)}
              onNext={sonos.next}
              onPrevious={sonos.previous}
              onSeek={sonos.seekTo}
              onToggleShuffle={sonos.toggleShuffle}
              onCycleRepeat={sonos.cycleRepeat}
              onVolumeChange={sonos.setGroupVolume}
              onToggleMute={sonos.toggleGroupMute}
              onOpenSpeakers={() => setSpeakersSheetOpen(true)}
              onOpenGroup={() => setGroupSheetOpen(true)}
            />

            <LibraryPanel
              group={selectedGroup}
              status={selectedStatus}
              detail={detail}
              favorites={sonos.favorites}
              queue={sonos.queue}
              models={models}
              onLoadFavorites={sonos.loadFavorites}
              onPlayFavorite={sonos.playFavorite}
              onLoadQueue={sonos.loadQueue}
              onPlayQueueItem={sonos.playQueueItem}
              onClearQueue={sonos.clearQueue}
              onLoadEqualizer={sonos.loadEqualizer}
              onSetEqualizer={sonos.setEqualizer}
              onSetSleepTimer={sonos.setSleepTimer}
            />
          </>
        ) : null}
      </ScrollView>

      <NoticeBanner notice={sonos.notice} bottom={tabBarHeight + 12} onDismiss={sonos.dismissNotice} />

      <GroupSheet
        visible={groupSheetOpen && !!selectedGroup}
        onClose={() => setGroupSheetOpen(false)}
        group={selectedGroup}
        groups={groups}
        statuses={statuses}
        models={models}
        onApply={sonos.applyGroupMembers}
      />
      <SpeakersSheet
        visible={speakersSheetOpen && !!selectedGroup && selectedGroup.members.length > 1}
        onClose={() => setSpeakersSheetOpen(false)}
        group={selectedGroup}
        detail={detail}
        models={models}
        onGroupVolume={sonos.setGroupVolume}
        onToggleGroupMute={sonos.toggleGroupMute}
        onMemberVolume={sonos.setMemberVolume}
        onToggleMemberMute={sonos.toggleMemberMute}
      />
      <AddSpeakerSheet
        visible={addSheetOpen}
        onClose={() => setAddSheetOpen(false)}
        onSubmit={sonos.addSpeaker}
        savedHosts={sonos.manualHosts}
        groups={sonos.groups}
        onRemove={sonos.removeSpeaker}
        onRemoveAll={sonos.removeAllSpeakers}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: SONOS_COLORS.background },
  scroll: { flex: 1 },
  content: { flexGrow: 1, padding: 18 },
  headerRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 20 },
  headerButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: SONOS_COLORS.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerGap: { width: 8 },
  headerTextBlock: { flex: 1, marginLeft: 12, marginRight: 8 },
  title: { color: SONOS_COLORS.heading, fontSize: 26, fontWeight: '800' },
  subtitle: { color: SONOS_COLORS.muted, fontSize: 13, fontWeight: '600', marginTop: 3 },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 4, paddingHorizontal: 2 },
  sectionTitle: { color: SONOS_COLORS.heading, fontSize: 16, fontWeight: '800' },
  sectionHint: { color: SONOS_COLORS.muted, fontSize: 12, fontWeight: '600' },
  stateCard: {
    backgroundColor: SONOS_COLORS.card,
    borderRadius: 22,
    padding: 24,
    alignItems: 'center',
    marginTop: 12,
    ...cardShadow,
  },
  stateIcon: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: SONOS_COLORS.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  stateTitle: { color: SONOS_COLORS.heading, fontSize: 18, fontWeight: '800', textAlign: 'center' },
  stateText: { color: SONOS_COLORS.subtle, fontSize: 14, fontWeight: '600', textAlign: 'center', marginTop: 8, lineHeight: 20 },
  progressTrack: {
    alignSelf: 'stretch',
    height: 6,
    borderRadius: 3,
    backgroundColor: SONOS_COLORS.primarySoft,
    marginTop: 20,
    overflow: 'hidden',
  },
  progressFill: { height: 6, borderRadius: 3, backgroundColor: SONOS_COLORS.primary },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
    height: 50,
    borderRadius: 16,
    backgroundColor: SONOS_COLORS.primary,
    marginTop: 22,
  },
  primaryButtonText: { color: '#ffffff', fontSize: 15, fontWeight: '800', marginLeft: 8 },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
    height: 50,
    borderRadius: 16,
    backgroundColor: SONOS_COLORS.primarySoft,
    marginTop: 10,
  },
  secondaryButtonText: { color: SONOS_COLORS.primary, fontSize: 15, fontWeight: '800', marginLeft: 8 },
  linkButton: { flexDirection: 'row', alignItems: 'center', marginTop: 16, padding: 4 },
  linkText: { color: SONOS_COLORS.primary, fontSize: 13, fontWeight: '800', marginRight: 4 },
});
