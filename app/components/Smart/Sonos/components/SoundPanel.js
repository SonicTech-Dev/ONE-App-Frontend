import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import SonosSlider from './SonosSlider';
import { SONOS_COLORS, speakerIcon } from '../sonosTheme';

const SLEEP_OPTIONS = [0, 15, 30, 45, 60, 90];
const signed = (value) => (value > 0 ? `+${value}` : String(value));

const EqSlider = ({ label, value, onCommit, disabled }) => {
  const [preview, setPreview] = useState(null);
  const shown = Math.round(preview ?? value);
  return (
    <View style={styles.eqRow}>
      <View style={styles.eqLabelRow}>
        <Text style={styles.eqLabel}>{label}</Text>
        <Text style={styles.eqValue}>{signed(shown)}</Text>
      </View>
      <SonosSlider
        style={styles.slider}
        value={value}
        minimumValue={-10}
        maximumValue={10}
        step={1}
        disabled={disabled}
        onPreview={setPreview}
        onCommit={(next) => onCommit(Math.round(next))}
        minimumTrackTintColor={SONOS_COLORS.primary}
        maximumTrackTintColor={SONOS_COLORS.primaryBorder}
        thumbTintColor={SONOS_COLORS.primary}
        accessibilityLabel={label}
      />
    </View>
  );
};

export default function SoundPanel({ group, detail, models, onLoadEqualizer, onSetEqualizer, onSetSleepTimer }) {
  const members = group?.members || [];
  const [speakerUuid, setSpeakerUuid] = useState(members[0]?.uuid || null);
  const [eq, setEq] = useState(null);
  const [eqError, setEqError] = useState(null);
  const [loadingEq, setLoadingEq] = useState(false);
  const requestRef = useRef(0);

  // Keep the chosen speaker valid when the group changes.
  useEffect(() => {
    if (!members.some((m) => m.uuid === speakerUuid)) setSpeakerUuid(members[0]?.uuid || null);
  }, [members, speakerUuid]);

  const loadEq = useCallback(async () => {
    if (!speakerUuid) return;
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setLoadingEq(true);
    setEqError(null);
    try {
      const next = await onLoadEqualizer(speakerUuid);
      if (requestRef.current === requestId) setEq(next);
    } catch (error) {
      if (requestRef.current === requestId) setEqError(error?.message || 'Unable to read sound settings.');
    } finally {
      if (requestRef.current === requestId) setLoadingEq(false);
    }
  }, [onLoadEqualizer, speakerUuid]);

  useEffect(() => {
    setEq(null);
    loadEq();
  }, [loadEq]);

  const update = async (field, value) => {
    const previous = eq;
    setEq((prev) => ({ ...(prev || {}), [field]: value }));
    const ok = await onSetEqualizer(speakerUuid, field, value);
    if (!ok) setEq(previous);
  };

  const sleepSeconds = detail?.sleepSeconds
    ? Math.max(0, detail.sleepSeconds - Math.floor((Date.now() - (detail.sleepAt || Date.now())) / 1000))
    : 0;

  return (
    <View>
      <Text style={styles.sectionLabel}>Speaker EQ</Text>
      {members.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll} contentContainerStyle={styles.chips}>
          {members.map((member) => {
            const active = member.uuid === speakerUuid;
            return (
              <TouchableOpacity
                key={member.uuid}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => setSpeakerUuid(member.uuid)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <MaterialCommunityIcons
                  name={speakerIcon(models[member.uuid])}
                  size={14}
                  color={active ? '#ffffff' : SONOS_COLORS.subtle}
                />
                <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>{member.name}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      ) : null}

      {eqError ? (
        <View style={styles.inlineMessage}>
          <Text style={styles.inlineMessageText}>{eqError}</Text>
          <TouchableOpacity onPress={loadEq}><Text style={styles.link}>Retry</Text></TouchableOpacity>
        </View>
      ) : !eq ? (
        <View style={styles.inlineMessage}>
          {loadingEq ? <ActivityIndicator color={SONOS_COLORS.primary} /> : null}
        </View>
      ) : (
        <View style={styles.eqCard}>
          <EqSlider label="Bass" value={eq.bass ?? 0} onCommit={(v) => update('bass', v)} />
          <EqSlider label="Treble" value={eq.treble ?? 0} onCommit={(v) => update('treble', v)} />
          <View style={styles.loudnessRow}>
            <View style={styles.loudnessText}>
              <Text style={styles.eqLabel}>Loudness</Text>
              <Text style={styles.hint}>Boosts bass and treble at low volume</Text>
            </View>
            <Switch
              value={!!eq.loudness}
              onValueChange={(v) => update('loudness', v)}
              trackColor={{ false: SONOS_COLORS.primaryBorder, true: SONOS_COLORS.primary }}
              thumbColor="#ffffff"
              ios_backgroundColor={SONOS_COLORS.primaryBorder}
            />
          </View>
          {(eq.bass !== 0 || eq.treble !== 0) ? (
            <TouchableOpacity
              style={styles.resetButton}
              onPress={async () => {
                await update('bass', 0);
                await update('treble', 0);
              }}
            >
              <MaterialCommunityIcons name="refresh" size={14} color={SONOS_COLORS.primary} />
              <Text style={styles.resetText}>Reset EQ</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      )}

      <Text style={[styles.sectionLabel, styles.sleepLabel]}>Sleep timer</Text>
      <Text style={styles.hint}>
        {sleepSeconds > 0
          ? `Music stops in ${Math.ceil(sleepSeconds / 60)} min${members.length > 1 ? ' in all grouped rooms' : ''}.`
          : 'Stop the music automatically after a while.'}
      </Text>
      <View style={styles.sleepRow}>
        {SLEEP_OPTIONS.map((minutes) => {
          const active = minutes === 0 ? sleepSeconds === 0 : false;
          return (
            <TouchableOpacity
              key={minutes}
              style={[styles.sleepChip, active && styles.chipActive]}
              onPress={() => onSetSleepTimer(minutes)}
              accessibilityRole="button"
              accessibilityLabel={minutes ? `Sleep in ${minutes} minutes` : 'Turn sleep timer off'}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>{minutes ? `${minutes}m` : 'Off'}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionLabel: {
    color: SONOS_COLORS.subtle,
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  sleepLabel: { marginTop: 18, marginBottom: 4 },
  chipsScroll: { marginBottom: 10 },
  chips: { paddingHorizontal: 2 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    height: 34,
    borderRadius: 17,
    backgroundColor: SONOS_COLORS.primarySoft,
    marginRight: 8,
    maxWidth: 170,
  },
  chipActive: { backgroundColor: SONOS_COLORS.primary },
  chipText: { color: SONOS_COLORS.subtle, fontSize: 12, fontWeight: '800', marginLeft: 4 },
  chipTextActive: { color: '#ffffff' },
  eqCard: { backgroundColor: '#fbf9ff', borderRadius: 16, padding: 12, borderWidth: 1, borderColor: SONOS_COLORS.primarySoft },
  eqRow: { marginBottom: 6 },
  eqLabelRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4 },
  eqLabel: { color: SONOS_COLORS.text, fontSize: 14, fontWeight: '800' },
  eqValue: { color: SONOS_COLORS.primary, fontSize: 14, fontWeight: '800' },
  slider: { width: '100%', height: 38 },
  loudnessRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, paddingTop: 6 },
  loudnessText: { flex: 1, paddingRight: 10 },
  hint: { color: SONOS_COLORS.muted, fontSize: 12, fontWeight: '600', marginTop: 2, paddingHorizontal: 4 },
  resetButton: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', marginTop: 12, marginLeft: 4 },
  resetText: { color: SONOS_COLORS.primary, fontSize: 12, fontWeight: '800', marginLeft: 4 },
  inlineMessage: { minHeight: 80, alignItems: 'center', justifyContent: 'center' },
  inlineMessageText: { color: SONOS_COLORS.subtle, fontSize: 13, fontWeight: '600', textAlign: 'center' },
  link: { color: SONOS_COLORS.primary, fontSize: 13, fontWeight: '800', marginTop: 8 },
  sleepRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 },
  sleepChip: {
    minWidth: 52,
    height: 36,
    borderRadius: 18,
    paddingHorizontal: 12,
    backgroundColor: SONOS_COLORS.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
    marginBottom: 8,
  },
});
