import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import SonosSheet, { sheetStyles } from './SonosSheet';
import { describeStatus } from './RoomStrip';
import { SONOS_COLORS, speakerIcon } from '../sonosTheme';

/** Choose which rooms play together with the selected room. */
export default function GroupSheet({ visible, onClose, group, groups, statuses, models, onApply }) {
  const [selected, setSelected] = useState(new Set());
  const [busy, setBusy] = useState(false);

  const rooms = useMemo(() => {
    const list = [];
    groups.forEach((g) => g.members.forEach((member) => list.push({ ...member, groupKey: g.key })));
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [groups]);

  // Start from the current membership each time the sheet opens (not on every background
  // topology refresh, which would wipe the user's unsaved choices).
  const groupKey = group?.key;
  useEffect(() => {
    if (visible && group) setSelected(new Set(group.members.map((m) => m.uuid)));
    if (!visible) setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, groupKey]);

  if (!group) return null;
  const leaderUuid = group.coordinator.uuid;
  const allSelected = rooms.every((room) => selected.has(room.uuid));
  const changed = rooms.some((room) => selected.has(room.uuid) !== group.members.some((m) => m.uuid === room.uuid));

  const toggle = (uuid) => {
    if (uuid === leaderUuid || busy) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(uuid)) next.delete(uuid);
      else next.add(uuid);
      return next;
    });
  };

  const toggleAll = () => {
    if (busy) return;
    setSelected(allSelected ? new Set([leaderUuid]) : new Set(rooms.map((r) => r.uuid)));
  };

  const apply = async () => {
    setBusy(true);
    const ok = await onApply([...selected]);
    setBusy(false);
    if (ok) onClose();
  };

  const subtitleFor = (room) => {
    if (room.uuid === leaderUuid) return 'Group leader · keeps playing';
    if (room.groupKey === group.key) return 'In this group';
    const status = statuses[room.groupKey];
    return describeStatus(status);
  };

  return (
    <SonosSheet
      visible={visible}
      onClose={onClose}
      title="Group rooms"
      subtitle={`Choose the rooms that play together with ${group.coordinator.name}. Rooms you add switch to this music.`}
      footer={(
        <View style={styles.footer}>
          <TouchableOpacity style={[sheetStyles.secondaryButton, styles.footerButton]} onPress={toggleAll} disabled={busy}>
            <Text style={sheetStyles.secondaryButtonText}>{allSelected ? 'Deselect all' : 'Select all'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[sheetStyles.primaryButton, styles.footerButton, styles.footerPrimary, (!changed || busy) && sheetStyles.disabled]}
            onPress={apply}
            disabled={!changed || busy}
            accessibilityRole="button"
          >
            {busy ? <ActivityIndicator color={SONOS_COLORS.primary} /> : <Text style={sheetStyles.primaryButtonText}>Done</Text>}
          </TouchableOpacity>
        </View>
      )}
    >
      {rooms.map((room) => {
        const checked = selected.has(room.uuid);
        const leader = room.uuid === leaderUuid;
        return (
          <TouchableOpacity
            key={room.uuid}
            style={[sheetStyles.row, checked && styles.rowChecked]}
            onPress={() => toggle(room.uuid)}
            disabled={leader || busy}
            accessibilityRole="checkbox"
            accessibilityState={{ checked, disabled: leader }}
          >
            <View style={sheetStyles.rowIcon}>
              <MaterialCommunityIcons name={speakerIcon(models[room.uuid])} size={20} color="#ffffff" />
            </View>
            <View style={styles.rowText}>
              <Text style={sheetStyles.rowTitle} numberOfLines={1}>{room.name}</Text>
              <Text style={sheetStyles.rowSubtitle} numberOfLines={1}>{subtitleFor(room)}</Text>
            </View>
            <MaterialCommunityIcons
              name={checked ? 'check-circle' : 'checkbox-blank-circle-outline'}
              size={26}
              color={checked ? (leader ? 'rgba(255,255,255,0.55)' : SONOS_COLORS.accent) : 'rgba(255,255,255,0.45)'}
            />
          </TouchableOpacity>
        );
      })}
    </SonosSheet>
  );
}

const styles = StyleSheet.create({
  rowText: { flex: 1, paddingRight: 10 },
  rowChecked: { backgroundColor: 'rgba(255,255,255,0.14)' },
  footer: { flexDirection: 'row' },
  footerButton: { flex: 1 },
  footerPrimary: { marginLeft: 10 },
});
