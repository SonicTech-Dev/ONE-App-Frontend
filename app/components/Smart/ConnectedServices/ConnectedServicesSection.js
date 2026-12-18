import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { useNavigation } from '@react-navigation/native';

import { EXTERNAL_APPS, isExternalAppInstalled, openExternalApp } from './externalApps';

const SERVICES = [
  {
    app: EXTERNAL_APPS.alexa,
    title: 'Alexa',
    subtitle: 'Voice, routines & smart home',
    gradient: ['#0a1630', '#0f2f63', '#0a78b8'],
    accent: '#3fd2ff',
    glyph: 'alexa',
  },
  {
    app: EXTERNAL_APPS.sonos,
    title: 'Sonos',
    subtitle: 'Play, group & control rooms',
    // Controlled inside the ONE app over the home network (see components/Smart/Sonos).
    screen: 'SonosScreen',
    gradient: ['#0d0d0f', '#1f1f24', '#34343b'],
    accent: '#f2e6cf',
    glyph: 'sonos',
  },
];

// Alexa's look is a glowing ring; drawn here rather than shipping a brand asset.
const AlexaGlyph = ({ accent }) => (
  <View style={[glyphStyles.ringHalo, { shadowColor: accent }]}>
    <View style={[glyphStyles.ring, { borderColor: accent }]}>
      <View style={[glyphStyles.ringCore, { backgroundColor: accent }]} />
    </View>
  </View>
);

const SonosGlyph = ({ accent }) => (
  <View style={glyphStyles.speakerPlate}>
    <MaterialCommunityIcons name="speaker-wireless" size={26} color={accent} />
  </View>
);

const ServiceCard = ({ service }) => {
  const { app, title, subtitle, gradient, accent, glyph, screen } = service;
  const navigation = useNavigation();
  const scale = useRef(new Animated.Value(1)).current;
  const [installed, setInstalled] = useState(null); // null = still checking
  const [opening, setOpening] = useState(false);

  const refreshInstalled = useCallback(async () => {
    setInstalled(await isExternalAppInstalled(app));
  }, [app]);

  useEffect(() => {
    // In-app services don't depend on the external app being installed.
    if (screen) return undefined;
    refreshInstalled();
    // Re-check when the user comes back, e.g. after installing the app from the store.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshInstalled();
    });
    return () => sub.remove();
  }, [refreshInstalled]);

  const animateTo = (toValue) => {
    Animated.spring(scale, { toValue, useNativeDriver: true, speed: 30, bounciness: 6 }).start();
  };

  const handlePress = async () => {
    if (screen) {
      navigation.navigate(screen);
      return;
    }
    if (opening) return;
    setOpening(true);
    const result = await openExternalApp(app);
    setOpening(false);
    if (result === 'failed') {
      Alert.alert(`Couldn't open ${title}`, `Please open the ${app.name} app manually.`);
    }
  };

  const ctaLabel = screen ? 'Control' : installed === false ? 'Get the app' : `Open ${title}`;
  const ctaIcon = screen ? 'chevron-right' : installed === false ? 'download' : 'arrow-top-right';
  const statusLabel = screen ? 'In-app' : installed === null ? 'Checking…' : installed ? 'Installed' : 'Not installed';
  const statusColor = screen || installed ? '#4ade80' : installed === false ? '#fbbf24' : '#9ca3af';

  return (
    <Animated.View style={[styles.cardShadow, { shadowColor: gradient[1], transform: [{ scale }] }]}>
      <Pressable
        onPress={handlePress}
        onPressIn={() => animateTo(0.96)}
        onPressOut={() => animateTo(1)}
        accessibilityRole="button"
        accessibilityLabel={
          screen ? `Control ${title}` : installed === false ? `Get the ${app.name} app` : `Open the ${app.name} app`
        }
        accessibilityHint={screen ? `Opens ${title} controls` : 'Leaves the ONE app'}
      >
        <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.card}>
          {/* soft light bloom in the corner */}
          <View style={[styles.bloom, { backgroundColor: accent }]} />

          <View style={styles.cardTop}>
            {glyph === 'alexa' ? <AlexaGlyph accent={accent} /> : <SonosGlyph accent={accent} />}
            <View style={styles.statusChip}>
              <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
              <Text style={styles.statusText}>{statusLabel}</Text>
            </View>
          </View>

          <Text style={styles.cardTitle}>{title}</Text>
          <Text style={styles.cardSubtitle} numberOfLines={2}>{subtitle}</Text>

          <View style={[styles.cta, { borderColor: `${accent}55` }]}>
            {opening ? (
              <ActivityIndicator size="small" color={accent} />
            ) : (
              <>
                <Text style={[styles.ctaText, { color: accent }]}>{ctaLabel}</Text>
                <MaterialCommunityIcons name={ctaIcon} size={16} color={accent} />
              </>
            )}
          </View>
        </LinearGradient>
      </Pressable>
    </Animated.View>
  );
};

export default function ConnectedServicesSection() {
  return (
    <View style={styles.section}>
      <View style={styles.headerRow}>
        <View style={styles.headerIcon}>
          <MaterialCommunityIcons name="link-variant" size={16} color="#6f4bd8" />
        </View>
        <View style={styles.headerTextWrap}>
          <Text style={styles.headerTitle}>Voice & Audio</Text>
          <Text style={styles.headerSubtitle}>Manage your connected services</Text>
        </View>
      </View>

      <View style={styles.cardRow}>
        {SERVICES.map((service) => (
          <View key={service.app.key} style={styles.cardSlot}>
            <ServiceCard service={service} />
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginBottom: 18,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  headerIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#f2ebff',
    borderWidth: 1,
    borderColor: '#e6d9ff',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  headerTextWrap: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#2f2853',
    letterSpacing: 0.2,
  },
  headerSubtitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#8a7cae',
    marginTop: 1,
  },
  cardRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  cardSlot: {
    flex: 1,
    marginHorizontal: 4,
  },
  cardShadow: {
    borderRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 14,
    elevation: 8,
  },
  card: {
    borderRadius: 22,
    padding: 16,
    minHeight: 188,
    overflow: 'hidden',
    justifyContent: 'space-between',
  },
  bloom: {
    position: 'absolute',
    top: -50,
    right: -50,
    width: 130,
    height: 130,
    borderRadius: 65,
    opacity: 0.16,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 5,
  },
  statusText: {
    fontSize: 10,
    fontWeight: '700',
    color: 'rgba(255,255,255,0.85)',
    letterSpacing: 0.3,
  },
  cardTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: 0.3,
  },
  cardSubtitle: {
    fontSize: 12,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.62)',
    marginTop: 3,
    marginBottom: 14,
    minHeight: 32,
  },
  cta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  ctaText: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
});

const glyphStyles = StyleSheet.create({
  ringHalo: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 10,
  },
  ring: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  ringCore: {
    width: 8,
    height: 8,
    borderRadius: 4,
    opacity: 0.9,
  },
  speakerPlate: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
});
