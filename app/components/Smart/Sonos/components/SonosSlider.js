import React, { useRef } from 'react';
import Slider from '@react-native-community/slider';

/**
 * Slider tuned for remote devices.
 *  - The value prop is frozen while the finger is down, so polling/optimistic updates
 *    never yank the thumb mid-drag.
 *  - onLiveChange is throttled (speaker updates while dragging); onCommit fires on release.
 *  - onPreview reports the dragged value (null on release) for labels.
 *  - @react-native-community/slider 4.5 treats value 0 as "unset" and leaves the thumb
 *    where it was, so 0 is nudged to a value that rounds to 0.
 */
export default function SonosSlider({
  value,
  minimumValue = 0,
  maximumValue = 100,
  step = 1,
  disabled = false,
  onPreview,
  onLiveChange,
  onCommit,
  liveIntervalMs = 250,
  minimumTrackTintColor,
  maximumTrackTintColor,
  thumbTintColor,
  style,
  accessibilityLabel,
}) {
  const draggingRef = useRef(false);
  const frozenRef = useRef(value);
  const lastLiveRef = useRef(0);

  const safeValue = Number.isFinite(value) ? Math.max(minimumValue, Math.min(maximumValue, value)) : minimumValue;
  const shownValue = draggingRef.current ? frozenRef.current : safeValue;

  const handleStart = (next) => {
    draggingRef.current = true;
    frozenRef.current = safeValue;
    lastLiveRef.current = 0;
    onPreview?.(next);
  };

  const handleChange = (next) => {
    if (!draggingRef.current) return;
    onPreview?.(next);
    const now = Date.now();
    if (onLiveChange && now - lastLiveRef.current >= liveIntervalMs) {
      lastLiveRef.current = now;
      onLiveChange(next);
    }
  };

  const handleComplete = (next) => {
    const wasDragging = draggingRef.current;
    draggingRef.current = false;
    onPreview?.(null);
    if (wasDragging || next !== safeValue) onCommit?.(next);
  };

  return (
    <Slider
      style={style}
      value={shownValue === 0 ? 0.000001 : shownValue}
      minimumValue={minimumValue}
      maximumValue={maximumValue}
      step={step}
      disabled={disabled}
      onSlidingStart={handleStart}
      onValueChange={handleChange}
      onSlidingComplete={handleComplete}
      minimumTrackTintColor={minimumTrackTintColor}
      maximumTrackTintColor={maximumTrackTintColor}
      thumbTintColor={thumbTintColor}
      accessibilityLabel={accessibilityLabel}
    />
  );
}
