// Colours shared by the Sonos screens; values follow the Smart screens (Climate, Scenes, AC sheet).
export const SONOS_COLORS = {
  background: '#f8f6fc',
  card: '#ffffff',
  primary: '#6f4bd8',
  primarySoft: '#f0eaff',
  primaryBorder: '#e6d9ff',
  heading: '#34225f',
  text: '#2f2853',
  muted: '#8975b5',
  subtle: '#7c6a9e',
  faint: '#b9a7e7',
  accent: '#32d2d6',
  success: '#34c759',
  warning: '#fbbf24',
  danger: '#ff3b30',
  sheet: '#6f4bd8',
  heroGradient: ['#2a1b52', '#4a2f9c', '#6f4bd8'],
};

export const cardShadow = {
  shadowColor: '#6f4bd8',
  shadowOpacity: 0.1,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 3,
};

// Picks an icon from the player model reported by the speaker.
export function speakerIcon(modelName = '') {
  const model = String(modelName).toLowerCase();
  if (/arc|beam|ray|playbar|playbase/.test(model)) return 'soundbar';
  if (/sub/.test(model)) return 'speaker';
  if (/port|amp|connect|boost|bridge/.test(model)) return 'cast-audio';
  return 'speaker';
}
