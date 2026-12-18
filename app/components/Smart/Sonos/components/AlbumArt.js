import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { SONOS_COLORS } from '../sonosTheme';

const SOURCE_ICONS = {
  radio: 'radio',
  tv: 'television',
  linein: 'cast-audio',
  none: 'speaker-wireless',
};

/** Cover art with a themed placeholder when there is no art or it fails to load. */
export default function AlbumArt({ uri, size = 48, radius = 12, dark = false, source = null, style }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [uri]);

  const box = { width: size, height: size, borderRadius: radius };

  if (!uri || failed) {
    return (
      <View style={[styles.placeholder, box, dark ? styles.placeholderDark : styles.placeholderLight, style]}>
        <MaterialCommunityIcons
          name={SOURCE_ICONS[source] || 'music-note'}
          size={Math.round(size * 0.42)}
          color={dark ? 'rgba(255,255,255,0.75)' : SONOS_COLORS.primary}
        />
      </View>
    );
  }

  return (
    <Image
      source={{ uri }}
      style={[box, dark ? styles.placeholderDark : styles.placeholderLight, style]}
      resizeMode="cover"
      onError={() => setFailed(true)}
    />
  );
}

const styles = StyleSheet.create({
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  placeholderLight: { backgroundColor: SONOS_COLORS.primarySoft },
  placeholderDark: { backgroundColor: 'rgba(255,255,255,0.12)' },
});
