import React, { useEffect, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Animated } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import FontAwesome6 from 'react-native-vector-icons/FontAwesome6';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';

const SWITCH_TRACK_WIDTH = 52;
const SWITCH_KNOB_SIZE = 24;
const SWITCH_PADDING = 3;
const SWITCH_TRAVEL = SWITCH_TRACK_WIDTH - SWITCH_KNOB_SIZE - SWITCH_PADDING * 2;

// Sensors report a generic on/off state; translate it into words that describe
// what the sensor actually saw, so it never reads like a power control.
const getSensorState = (title, status, isOn) => {
  const name = title.toLowerCase();
  const raw = String(status || '').trim();
  const isBinary = !raw || /^(on|off)$/i.test(raw);

  if (!isBinary) {
    const alert = isOn || /open|alarm|alert|detect|trigger|leak|smoke/i.test(raw);
    return { label: raw, alert };
  }

  if (name.includes('door') || name.includes('window')) {
    return { label: isOn ? 'Open' : 'Closed', alert: isOn };
  }
  if (name.includes('motion') || name.includes('presence') || name.includes('presense')) {
    return { label: isOn ? 'Detected' : 'Clear', alert: isOn };
  }
  return { label: isOn ? 'Alarm' : 'Normal', alert: isOn };
};

const getSensorIcon = (title, alert) => {
  const name = title.toLowerCase();
  if (name.includes('door') || name.includes('window')) {
    return alert ? 'door-open' : 'door-closed-lock';
  }
  return alert ? 'alert-circle' : 'shield-check';
};

const PowerSwitch = ({ isOn, onPress, disabled }) => {
  const progress = useRef(new Animated.Value(isOn ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(progress, {
      toValue: isOn ? 1 : 0,
      duration: 180,
      useNativeDriver: false,
    }).start();
  }, [isOn, progress]);

  const trackColor = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ['#e6e1ef', '#6f4bd8'],
  });
  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, SWITCH_TRAVEL],
  });

  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.8}
      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      accessibilityRole="switch"
      accessibilityState={{ checked: !!isOn, disabled: !!disabled }}
      style={disabled ? styles.switchDisabled : null}
    >
      <Animated.View style={[styles.switchTrack, { backgroundColor: trackColor }]}>
        <Animated.View style={[styles.switchKnob, { transform: [{ translateX }] }]}>
          <MaterialCommunityIcons name="power" size={14} color={isOn ? '#6f4bd8' : '#a9a1bb'} />
        </Animated.View>
      </Animated.View>
    </TouchableOpacity>
  );
};

const DeviceTile = ({
  selectedOption,
  title,
  location,
  status,
  color,
  isOn,
  iconName,
  library,
  onToggle,
  commandPair,
  onPress,
  disabled,
  style,
}) => {
  const handleToggle = () => {
    if (onToggle) {
      const newControl = isOn ? 'off' : 'on';
      onToggle(newControl);
    }
  };

  const Wrapper = onPress ? TouchableOpacity : View;
  const wrapperProps = onPress
    ? { onPress, activeOpacity: 0.85, disabled }
    : {};

  // Don't show interactive power controls if device is a sensor or panel
  const isSensor = title.toLowerCase().includes("sensor") || 
                   title.toLowerCase().includes("detector");
  const isPanel = title.toLowerCase().includes("hypanel");
  const hideStatusForPanel =
    title.toLowerCase().includes('hypanel supreme') ||
    title.toLowerCase().includes('hypanel lux');

  const sensorState = isSensor ? getSensorState(title, status, isOn) : null;

  // Keep tile surface consistent with the Smart page's purple-white visual language.
  const glassStyle = {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e8dbff',
  };

  return (
    <Wrapper style={[styles.tileContainer, glassStyle, style]} {...wrapperProps}>
      <View style={styles.topRow}>
        <View style={[styles.iconContainer, { backgroundColor: color }]}>
          {iconName && library === 'Ionicons' && <Ionicons name={iconName} size={28} color="#ffffff" />}
          {iconName && library === 'MaterialCommunityIcons' && <MaterialCommunityIcons name={iconName} size={28} color="#ffffff" />}
          {iconName && library === 'FontAwesome6' && <FontAwesome6 name={iconName} size={26} color="#ffffff" />}
          {iconName && library === 'MaterialIcons' && <MaterialIcons name={iconName} size={30} color="#ffffff" />}
        </View>
        
        {/* Sensor state: read-only chip, colour-coded by safe / alert */}
        {isSensor && (
          <View style={[styles.sensorBadge, sensorState.alert ? styles.sensorBadgeAlert : styles.sensorBadgeSafe]}>
            <MaterialCommunityIcons
              name={getSensorIcon(title, sensorState.alert)}
              size={14}
              color={sensorState.alert ? '#d93a30' : '#1f8a4c'}
            />
            <Text style={[styles.sensorText, sensorState.alert ? styles.sensorTextAlert : styles.sensorTextSafe]}>
              {sensorState.label}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.content}>
        <Text style={styles.title} numberOfLines={2}>{title}</Text>
        <Text style={styles.location}>{location}</Text>
      </View>

      <View style={styles.footer}>
        {!isSensor && !hideStatusForPanel ? (
          <Text style={[styles.status, isOn ? styles.statusOn : styles.statusOff]}>{status}</Text>
        ) : <View />}

        {/* Power switch: the only tappable control on a tile */}
        {onToggle && !isSensor && !isPanel && (
          <PowerSwitch isOn={isOn} onPress={handleToggle} disabled={disabled} />
        )}
      </View>
    </Wrapper>
  );
};

export default DeviceTile;

const styles = StyleSheet.create({
  tileContainer: {
    flex: 1,
    padding: 18,
    borderRadius: 22,
    marginRight: 16,
    shadowColor: '#7f58e2',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 5,
    justifyContent: 'space-between',
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    width: '100%',
    marginBottom: 16,
  },
  iconContainer: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#6f4bd8',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
  },
  content: {
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
    minHeight: 58,
    marginBottom: 20,
    width: '100%',
  },
  title: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '800',
    color: '#2f2853',
    letterSpacing: 0.1,
    marginBottom: 4,
  },
  location: {
    fontSize: 13,
    color: '#8a7cae',
    fontWeight: '600',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    width: '100%',
  },
  status: {
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  statusOn: {
    color: '#6a4ab8',
  },
  statusOff: {
    color: '#9a93ab',
  },

  // Power Switch Styles
  switchTrack: {
    width: SWITCH_TRACK_WIDTH,
    height: SWITCH_KNOB_SIZE + SWITCH_PADDING * 2,
    borderRadius: (SWITCH_KNOB_SIZE + SWITCH_PADDING * 2) / 2,
    padding: SWITCH_PADDING,
    justifyContent: 'center',
  },
  switchKnob: {
    width: SWITCH_KNOB_SIZE,
    height: SWITCH_KNOB_SIZE,
    borderRadius: SWITCH_KNOB_SIZE / 2,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#2f2853',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 3,
  },
  switchDisabled: {
    opacity: 0.45,
  },

  // Sensor Badge Styles
  sensorBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    paddingLeft: 8,
    paddingRight: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  sensorBadgeSafe: {
    backgroundColor: '#eaf8ef',
    borderColor: '#c9ecd6',
  },
  sensorBadgeAlert: {
    backgroundColor: '#ffeeed',
    borderColor: '#ffcdc9',
  },
  sensorText: {
    marginLeft: 5,
    fontSize: 12,
    fontWeight: '700',
  },
  sensorTextSafe: {
    color: '#1f8a4c',
  },
  sensorTextAlert: {
    color: '#d93a30',
  },
});