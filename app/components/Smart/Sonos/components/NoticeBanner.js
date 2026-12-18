import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { SONOS_COLORS } from '../sonosTheme';

/** Short-lived confirmation / error message floating above the tab bar. */
export default function NoticeBanner({ notice, bottom = 24, onDismiss }) {
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!notice) return;
    opacity.setValue(0);
    Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }).start();
  }, [notice, opacity]);

  if (!notice) return null;
  const success = notice.tone === 'success';

  return (
    <Animated.View style={[styles.wrap, { bottom, opacity }]} pointerEvents="box-none">
      <Pressable style={styles.banner} onPress={onDismiss} accessibilityRole="alert" accessibilityLiveRegion="polite">
        <View style={[styles.iconDot, { backgroundColor: success ? 'rgba(52,199,89,0.18)' : 'rgba(255,59,48,0.18)' }]}>
          <MaterialCommunityIcons
            name={success ? 'check' : 'alert-circle-outline'}
            size={16}
            color={success ? SONOS_COLORS.success : '#ff6b61'}
          />
        </View>
        <Text style={styles.text} numberOfLines={3}>{notice.message}</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 18, right: 18 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SONOS_COLORS.heading,
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 14,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  iconDot: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  text: { flex: 1, color: '#ffffff', fontSize: 13, fontWeight: '700' },
});
