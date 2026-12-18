import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import SonosSheet, { sheetStyles } from './SonosSheet';
import { SONOS_COLORS } from '../sonosTheme';
import { displayHost } from '../sonosDiscovery';

const listNames = (unsorted) => {
  const names = [...unsorted].sort((a, b) => a.localeCompare(b));
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};

/**
 * "Manage speakers": the connected rooms, addresses added by hand, removing them, and
 * connecting to a speaker by IP when automatic search cannot see it (e.g. separate VLANs).
 */
export default function AddSpeakerSheet({
  visible, onClose, onSubmit, savedHosts = [], groups = [], onRemove, onRemoveAll,
}) {
  const [address, setAddress] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);

  useEffect(() => {
    if (visible) {
      setError(null);
      setBusy(false);
    }
  }, [visible]);

  const rooms = groups.flatMap((g) => g.members);
  const roomAt = (host) => rooms.find((m) => m.host === host)?.name || null;

  const runRemoval = async (key, action) => {
    setRemoving(key);
    try {
      await action();
    } catch (e) {
      setError(e?.message || 'Could not remove that speaker.');
    } finally {
      setRemoving(null);
    }
  };

  const confirmRemove = (host) => {
    const room = roomAt(host);
    Alert.alert(
      `Remove ${displayHost(host)}?`,
      room
        ? `${listNames(rooms.map((m) => m.name))} will be removed from the app and not found automatically. You can add them back by IP.`
        : 'The app will stop trying this address.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => runRemoval(host, () => onRemove?.(host)) },
      ],
    );
  };

  const confirmRemoveAll = () => {
    Alert.alert(
      'Remove all speakers?',
      `${rooms.length ? `${listNames(rooms.map((m) => m.name))} will be removed from the app` : 'Every saved speaker will be removed'} and not found automatically. You can add them back by IP.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove all', style: 'destructive', onPress: () => runRemoval('*', () => onRemoveAll?.()) },
      ],
    );
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(address.trim());
      setAddress('');
      onClose();
    } catch (e) {
      setError(e?.message || 'Could not connect to that speaker.');
    } finally {
      setBusy(false);
    }
  };

  const canRemoveAll = rooms.length > 0 || savedHosts.length > 0;

  return (
    <SonosSheet
      visible={visible}
      onClose={onClose}
      title="Manage speakers"
      subtitle="Add a speaker by its IP address, or remove speakers from the app."
      footer={(
        <TouchableOpacity
          style={[sheetStyles.primaryButton, (!address.trim() || busy) && sheetStyles.disabled]}
          onPress={submit}
          disabled={!address.trim() || busy}
          accessibilityRole="button"
        >
          {busy ? <ActivityIndicator color={SONOS_COLORS.primary} /> : <Text style={sheetStyles.primaryButtonText}>Connect</Text>}
        </TouchableOpacity>
      )}
    >
      <Text style={sheetStyles.sectionLabel}>Add speaker by IP</Text>
      <View style={[styles.inputWrap, error && styles.inputError]}>
        <MaterialCommunityIcons name="ip-network" size={20} color="rgba(255,255,255,0.75)" />
        <TextInput
          style={styles.input}
          value={address}
          onChangeText={(text) => {
            setAddress(text);
            if (error) setError(null);
          }}
          placeholder="192.168.1.40"
          placeholderTextColor="rgba(255,255,255,0.4)"
          keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'default'}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={submit}
          editable={!busy}
          accessibilityLabel="Speaker IP address"
        />
      </View>
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
      <Text style={styles.hint}>
        Use this if your speakers are not found automatically; any one speaker brings the rest of the system with it.
        The IP address is in the Sonos app (system information) or your router's list of devices.
      </Text>

      {rooms.length ? (
        <View style={styles.section}>
          <Text style={sheetStyles.sectionLabel}>Connected rooms</Text>
          {rooms.map((room) => (
            <View key={room.uuid} style={styles.row}>
              <MaterialCommunityIcons name="speaker" size={20} color="rgba(255,255,255,0.8)" />
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>{room.name}</Text>
                <Text style={styles.rowSub}>{displayHost(room.host)}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {savedHosts.length ? (
        <View style={styles.section}>
          <Text style={sheetStyles.sectionLabel}>Added by you</Text>
          {savedHosts.map((host) => (
            <View key={host} style={styles.row}>
              <MaterialCommunityIcons name="speaker-wireless" size={20} color="rgba(255,255,255,0.8)" />
              <View style={styles.rowText}>
                <Text style={styles.rowTitle}>{displayHost(host)}</Text>
                <Text style={styles.rowSub}>{roomAt(host) || 'Not connected'}</Text>
              </View>
              <TouchableOpacity
                onPress={() => confirmRemove(host)}
                disabled={!!removing}
                style={styles.removeButton}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${displayHost(host)}`}
                hitSlop={6}
              >
                {removing === host
                  ? <ActivityIndicator size="small" color="#ffffff" />
                  : <MaterialCommunityIcons name="trash-can-outline" size={20} color="#ffd0ca" />}
              </TouchableOpacity>
            </View>
          ))}
        </View>
      ) : null}

      {canRemoveAll ? (
        <TouchableOpacity
          style={[styles.removeAll, !!removing && sheetStyles.disabled]}
          onPress={confirmRemoveAll}
          disabled={!!removing}
          accessibilityRole="button"
          accessibilityLabel="Remove all speakers"
        >
          {removing === '*'
            ? <ActivityIndicator size="small" color="#ffd0ca" />
            : <MaterialCommunityIcons name="trash-can-outline" size={18} color="#ffd0ca" />}
          <Text style={styles.removeAllText}>Remove all speakers</Text>
        </TouchableOpacity>
      ) : null}
    </SonosSheet>
  );
}

const styles = StyleSheet.create({
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 54,
    borderRadius: 16,
    paddingHorizontal: 14,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  inputError: { borderColor: '#ff8a80' },
  input: { flex: 1, color: '#ffffff', fontSize: 17, fontWeight: '700', marginLeft: 10, paddingVertical: 0 },
  errorText: { color: '#ffd0ca', fontSize: 13, fontWeight: '700', marginTop: 8 },
  hint: { color: 'rgba(255,255,255,0.65)', fontSize: 12, fontWeight: '600', marginTop: 12, lineHeight: 18 },
  section: { marginTop: 18 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 8,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  rowText: { flex: 1, marginLeft: 10 },
  rowTitle: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
  rowSub: { color: 'rgba(255,255,255,0.65)', fontSize: 12, fontWeight: '600', marginTop: 2 },
  removeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,138,128,0.16)',
  },
  removeAll: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 48,
    marginTop: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,138,128,0.5)',
    backgroundColor: 'rgba(255,138,128,0.12)',
  },
  removeAllText: { color: '#ffd0ca', fontSize: 14, fontWeight: '800', marginLeft: 8 },
});
