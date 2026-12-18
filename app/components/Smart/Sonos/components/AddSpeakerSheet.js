import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import SonosSheet, { sheetStyles } from './SonosSheet';
import { SONOS_COLORS } from '../sonosTheme';
import { displayHost } from '../sonosDiscovery';

/**
 * Connect to a speaker by IP when automatic search cannot see it (e.g. separate VLANs),
 * and remove addresses added earlier.
 */
export default function AddSpeakerSheet({ visible, onClose, onSubmit, savedHosts = [], groups = [], onRemove }) {
  const [address, setAddress] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);

  const roomAt = (host) => {
    for (const group of groups) {
      const member = group.members.find((m) => m.host === host);
      if (member) return member.name;
    }
    return null;
  };

  const confirmRemove = (host) => {
    const room = roomAt(host);
    Alert.alert(
      `Remove ${displayHost(host)}?`,
      room
        ? `The app will stop connecting through ${room} and search your network again.`
        : 'The app will stop trying this address.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            setRemoving(host);
            try {
              await onRemove?.(host);
            } finally {
              setRemoving(null);
            }
          },
        },
      ],
    );
  };

  useEffect(() => {
    if (visible) {
      setError(null);
      setBusy(false);
    }
  }, [visible]);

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

  return (
    <SonosSheet
      visible={visible}
      onClose={onClose}
      title="Add speaker by IP"
      subtitle="Use this if your speakers are not found automatically. Any one speaker is enough — the rest of your system is added with it."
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
      <Text style={sheetStyles.sectionLabel}>Speaker IP address</Text>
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
        You can find a speaker's IP address in the Sonos app (system information) or in your router's list of connected devices.
      </Text>

      {savedHosts.length ? (
        <View style={styles.saved}>
          <Text style={sheetStyles.sectionLabel}>Added by you</Text>
          {savedHosts.map((host) => {
            const room = roomAt(host);
            return (
              <View key={host} style={styles.savedRow}>
                <MaterialCommunityIcons name="speaker-wireless" size={20} color="rgba(255,255,255,0.8)" />
                <View style={styles.savedText}>
                  <Text style={styles.savedHost}>{displayHost(host)}</Text>
                  <Text style={styles.savedRoom}>{room || 'Not connected'}</Text>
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
            );
          })}
        </View>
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
  hint: { color: 'rgba(255,255,255,0.65)', fontSize: 12, fontWeight: '600', marginTop: 14, lineHeight: 18 },
  saved: { marginTop: 18 },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 8,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  savedText: { flex: 1, marginLeft: 10 },
  savedHost: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
  savedRoom: { color: 'rgba(255,255,255,0.65)', fontSize: 12, fontWeight: '600', marginTop: 2 },
  removeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,138,128,0.16)',
  },
});
