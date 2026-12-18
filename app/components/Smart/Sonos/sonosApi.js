/**
 * Sonos local control API (UPnP / SOAP on port 1400).
 *
 * Every Sonos player on the home network answers these requests directly, so no Sonos
 * account, cloud credentials or backend relay are needed. Rules worth knowing:
 *  - Transport (play, pause, skip, seek, play mode, queue, sleep timer) must be sent to
 *    the group COORDINATOR; members just mirror it.
 *  - Speaker volume/mute/EQ are per player; group volume/mute go to the coordinator.
 *  - `host` is always "ip:port" (e.g. "192.168.1.20:1400"), as found in the topology.
 */
import {
  escapeXml,
  getTag,
  parseDeviceDescription,
  parseDidl,
  parseDidlItem,
  parseDuration,
  parseZoneGroupState,
  toSonosTime,
} from './sonosXml';

export const SONOS_PORT = 1400;
const DEFAULT_TIMEOUT_MS = 6000;

const SERVICES = {
  AVTransport: {
    path: '/MediaRenderer/AVTransport/Control',
    urn: 'urn:schemas-upnp-org:service:AVTransport:1',
  },
  RenderingControl: {
    path: '/MediaRenderer/RenderingControl/Control',
    urn: 'urn:schemas-upnp-org:service:RenderingControl:1',
  },
  GroupRenderingControl: {
    path: '/MediaRenderer/GroupRenderingControl/Control',
    urn: 'urn:schemas-upnp-org:service:GroupRenderingControl:1',
  },
  ZoneGroupTopology: {
    path: '/ZoneGroupTopology/Control',
    urn: 'urn:schemas-upnp-org:service:ZoneGroupTopology:1',
  },
  ContentDirectory: {
    path: '/MediaServer/ContentDirectory/Control',
    urn: 'urn:schemas-upnp-org:service:ContentDirectory:1',
  },
};

// UPnP error codes Sonos returns most often, phrased for residents rather than engineers.
const UPNP_ERRORS = {
  701: "That isn't available for what's playing right now.",
  // UPnP AVTransport codes; 800 is Sonos-specific (sent to a room that no longer leads its group).
  711: "That track or position isn't available any more.",
  712: "Shuffle and repeat aren't available for this source.",
  714: 'That source cannot be played on Sonos.',
  800: 'Your rooms were just regrouped. Please try again.',
  402: 'The speaker rejected the request.',
};

export class SonosError extends Error {
  constructor(message, { code = null, action = '', host = '', kind = 'sonos' } = {}) {
    super(message);
    this.name = 'SonosError';
    this.code = code;
    this.action = action;
    this.host = host;
    this.kind = kind; // 'sonos' (UPnP fault) | 'timeout' | 'network'
  }
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS, externalSignal = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener?.('abort', onExternalAbort);
  }
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener?.('abort', onExternalAbort);
  }
}

export function buildSoapEnvelope(serviceUrn, action, args = []) {
  const argsXml = args
    .map(([name, value]) => `<${name}>${escapeXml(value === null || value === undefined ? '' : value)}</${name}>`)
    .join('');
  return (
    '<?xml version="1.0" encoding="utf-8"?>'
    + '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
    + 's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">'
    + `<s:Body><u:${action} xmlns:u="${serviceUrn}">${argsXml}</u:${action}></s:Body>`
    + '</s:Envelope>'
  );
}

/** Sends one SOAP action and resolves with the raw response XML. */
export async function soap(host, serviceName, action, args = [], { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const service = SERVICES[serviceName];
  if (!service) throw new Error(`Unknown Sonos service ${serviceName}`);
  if (!host) throw new SonosError('Speaker address unknown.', { action, kind: 'network' });

  let response;
  try {
    response = await fetchWithTimeout(
      `http://${host}${service.path}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
          SOAPACTION: `"${service.urn}#${action}"`,
        },
        body: buildSoapEnvelope(service.urn, action, args),
      },
      timeoutMs,
    );
  } catch (error) {
    const timedOut = error?.name === 'AbortError';
    throw new SonosError(
      timedOut ? 'The speaker did not respond. Check it is powered on and on this Wi-Fi.' : 'Could not reach the speaker.',
      { action, host, kind: timedOut ? 'timeout' : 'network' },
    );
  }

  const text = await response.text();
  if (!response.ok) {
    const code = Number(getTag(text, 'errorCode')) || null;
    throw new SonosError(UPNP_ERRORS[code] || `The speaker rejected the request${code ? ` (code ${code})` : ''}.`, {
      code,
      action,
      host,
    });
  }
  return text;
}

const INSTANCE = ['InstanceID', 0];
const MASTER = ['Channel', 'Master'];

/* ------------------------------------------------------------------ device & topology */

export async function getDeviceDescription(host, { timeoutMs = 3000, signal = null } = {}) {
  const response = await fetchWithTimeout(`http://${host}/xml/device_description.xml`, {}, timeoutMs, signal);
  if (!response.ok) return null;
  const parsed = parseDeviceDescription(await response.text());
  return parsed ? { ...parsed, host } : null;
}

export async function getZoneGroups(host, options) {
  const xml = await soap(host, 'ZoneGroupTopology', 'GetZoneGroupState', [], options);
  return parseZoneGroupState(getTag(xml, 'ZoneGroupState'));
}

/* ------------------------------------------------------------------ transport */

export const play = (host) => soap(host, 'AVTransport', 'Play', [INSTANCE, ['Speed', 1]]);
export const pause = (host) => soap(host, 'AVTransport', 'Pause', [INSTANCE]);
export const stop = (host) => soap(host, 'AVTransport', 'Stop', [INSTANCE]);
export const next = (host) => soap(host, 'AVTransport', 'Next', [INSTANCE]);
export const previous = (host) => soap(host, 'AVTransport', 'Previous', [INSTANCE]);

export const seek = (host, seconds) => soap(host, 'AVTransport', 'Seek', [
  INSTANCE,
  ['Unit', 'REL_TIME'],
  ['Target', toSonosTime(seconds)],
]);

export async function getTransportState(host) {
  const xml = await soap(host, 'AVTransport', 'GetTransportInfo', [INSTANCE]);
  return getTag(xml, 'CurrentTransportState') || 'STOPPED';
}

export async function getPositionInfo(host) {
  const xml = await soap(host, 'AVTransport', 'GetPositionInfo', [INSTANCE]);
  return {
    track: Number(getTag(xml, 'Track')) || 0,
    duration: parseDuration(getTag(xml, 'TrackDuration')),
    position: parseDuration(getTag(xml, 'RelTime')),
    uri: getTag(xml, 'TrackURI') || '',
    meta: parseDidlItem(getTag(xml, 'TrackMetaData')),
  };
}

export async function getMediaInfo(host) {
  const xml = await soap(host, 'AVTransport', 'GetMediaInfo', [INSTANCE]);
  return {
    trackCount: Number(getTag(xml, 'NrTracks')) || 0,
    uri: getTag(xml, 'CurrentURI') || '',
    meta: parseDidlItem(getTag(xml, 'CurrentURIMetaData')),
  };
}

// PlayMode <-> { shuffle, repeat } mapping, as used by the Sonos apps.
const PLAY_MODES = {
  NORMAL: { shuffle: false, repeat: 'off' },
  REPEAT_ALL: { shuffle: false, repeat: 'all' },
  REPEAT_ONE: { shuffle: false, repeat: 'one' },
  SHUFFLE_NOREPEAT: { shuffle: true, repeat: 'off' },
  SHUFFLE: { shuffle: true, repeat: 'all' },
  SHUFFLE_REPEAT_ONE: { shuffle: true, repeat: 'one' },
};

export function decodePlayMode(mode) {
  return PLAY_MODES[mode] || PLAY_MODES.NORMAL;
}

export function encodePlayMode({ shuffle, repeat }) {
  const entry = Object.entries(PLAY_MODES).find(([, v]) => v.shuffle === !!shuffle && v.repeat === repeat);
  return entry ? entry[0] : 'NORMAL';
}

export async function getPlayMode(host) {
  const xml = await soap(host, 'AVTransport', 'GetTransportSettings', [INSTANCE]);
  return decodePlayMode(getTag(xml, 'PlayMode'));
}

export const setPlayMode = (host, playMode) => soap(host, 'AVTransport', 'SetPlayMode', [
  INSTANCE,
  ['NewPlayMode', encodePlayMode(playMode)],
]);

/** Remaining sleep timer in seconds, or 0 when no timer is set. */
export async function getSleepTimer(host) {
  const xml = await soap(host, 'AVTransport', 'GetRemainingSleepTimerDuration', [INSTANCE]);
  return parseDuration(getTag(xml, 'RemainingSleepTimerDuration')) || 0;
}

/** minutes <= 0 cancels the timer. */
export const setSleepTimer = (host, minutes) => soap(host, 'AVTransport', 'ConfigureSleepTimer', [
  INSTANCE,
  ['NewSleepTimerDuration', minutes > 0 ? toSonosTime(minutes * 60) : ''],
]);

/* ------------------------------------------------------------------ volume & EQ */

export async function getVolume(host) {
  const xml = await soap(host, 'RenderingControl', 'GetVolume', [INSTANCE, MASTER]);
  return Number(getTag(xml, 'CurrentVolume')) || 0;
}

export const setVolume = (host, volume) => soap(host, 'RenderingControl', 'SetVolume', [
  INSTANCE,
  MASTER,
  ['DesiredVolume', clampVolume(volume)],
]);

export async function getMute(host) {
  const xml = await soap(host, 'RenderingControl', 'GetMute', [INSTANCE, MASTER]);
  return getTag(xml, 'CurrentMute') === '1';
}

export const setMute = (host, muted) => soap(host, 'RenderingControl', 'SetMute', [
  INSTANCE,
  MASTER,
  ['DesiredMute', muted ? 1 : 0],
]);

export async function getGroupVolume(coordinatorHost) {
  const xml = await soap(coordinatorHost, 'GroupRenderingControl', 'GetGroupVolume', [INSTANCE]);
  return Number(getTag(xml, 'CurrentVolume')) || 0;
}

export const setGroupVolume = (coordinatorHost, volume) => soap(
  coordinatorHost,
  'GroupRenderingControl',
  'SetGroupVolume',
  [INSTANCE, ['DesiredVolume', clampVolume(volume)]],
);

export async function getGroupMute(coordinatorHost) {
  const xml = await soap(coordinatorHost, 'GroupRenderingControl', 'GetGroupMute', [INSTANCE]);
  return getTag(xml, 'CurrentMute') === '1';
}

export const setGroupMute = (coordinatorHost, muted) => soap(
  coordinatorHost,
  'GroupRenderingControl',
  'SetGroupMute',
  [INSTANCE, ['DesiredMute', muted ? 1 : 0]],
);

export async function getEqualizer(host) {
  const [bassXml, trebleXml, loudnessXml] = await Promise.all([
    soap(host, 'RenderingControl', 'GetBass', [INSTANCE]),
    soap(host, 'RenderingControl', 'GetTreble', [INSTANCE]),
    soap(host, 'RenderingControl', 'GetLoudness', [INSTANCE, MASTER]),
  ]);
  return {
    bass: Number(getTag(bassXml, 'CurrentBass')) || 0,
    treble: Number(getTag(trebleXml, 'CurrentTreble')) || 0,
    loudness: getTag(loudnessXml, 'CurrentLoudness') === '1',
  };
}

const clampEq = (value) => Math.max(-10, Math.min(10, Math.round(Number(value) || 0)));

export const setBass = (host, value) => soap(host, 'RenderingControl', 'SetBass', [INSTANCE, ['DesiredBass', clampEq(value)]]);
export const setTreble = (host, value) => soap(host, 'RenderingControl', 'SetTreble', [INSTANCE, ['DesiredTreble', clampEq(value)]]);
export const setLoudness = (host, enabled) => soap(host, 'RenderingControl', 'SetLoudness', [
  INSTANCE,
  MASTER,
  ['DesiredLoudness', enabled ? 1 : 0],
]);

function clampVolume(volume) {
  return Math.max(0, Math.min(100, Math.round(Number(volume) || 0)));
}

/* ------------------------------------------------------------------ grouping */

/** Makes `memberHost` join the group led by `coordinatorUuid`. */
export const joinGroup = (memberHost, coordinatorUuid) => soap(memberHost, 'AVTransport', 'SetAVTransportURI', [
  INSTANCE,
  ['CurrentURI', `x-rincon:${coordinatorUuid}`],
  ['CurrentURIMetaData', ''],
]);

/** Takes `memberHost` out of its group so it plays on its own. */
export const leaveGroup = (memberHost) => soap(memberHost, 'AVTransport', 'BecomeCoordinatorOfStandaloneGroup', [INSTANCE]);

/* ------------------------------------------------------------------ library: favorites & queue */

export async function browse(host, objectId, { start = 0, count = 100 } = {}) {
  const xml = await soap(host, 'ContentDirectory', 'Browse', [
    ['ObjectID', objectId],
    ['BrowseFlag', 'BrowseDirectChildren'],
    ['Filter', '*'],
    ['StartingIndex', start],
    ['RequestedCount', count],
    ['SortCriterion', ''],
  ], { timeoutMs: 10000 });
  return {
    items: parseDidl(getTag(xml, 'Result')),
    total: Number(getTag(xml, 'TotalMatches')) || 0,
  };
}

/** "My Sonos" favorites. */
export const getFavorites = (host) => browse(host, 'FV:2');

/** The coordinator's play queue. */
export const getQueue = (host, options) => browse(host, 'Q:0', options);

export const clearQueue = (coordinatorHost) => soap(coordinatorHost, 'AVTransport', 'RemoveAllTracksFromQueue', [INSTANCE]);

/** Plays queue entry `index` (0-based) on the group led by this coordinator. */
export async function playFromQueue(coordinator, index) {
  await soap(coordinator.host, 'AVTransport', 'SetAVTransportURI', [
    INSTANCE,
    ['CurrentURI', `x-rincon-queue:${coordinator.uuid}#0`],
    ['CurrentURIMetaData', ''],
  ]);
  await soap(coordinator.host, 'AVTransport', 'Seek', [INSTANCE, ['Unit', 'TRACK_NR'], ['Target', index + 1]]);
  await play(coordinator.host);
}

const QUEUEABLE_URI = /^(x-rincon-cpcontainer:|x-rincon-playlist:|file:\/\/\/jffs\/settings\/savedqueues\.rsq)/i;

/** Albums and playlists go through the queue; stations and single tracks play directly. */
export function isQueueableFavorite(favorite) {
  const meta = parseDidlItem(favorite?.resMD);
  return QUEUEABLE_URI.test(favorite?.uri || '') || /^object\.container/i.test(meta?.upnpClass || '');
}

export async function playFavorite(coordinator, favorite) {
  if (!favorite?.uri) {
    throw new SonosError('This favorite can only be started from the Sonos app.', { action: 'PlayFavorite' });
  }
  if (isQueueableFavorite(favorite)) {
    await clearQueue(coordinator.host);
    await soap(coordinator.host, 'AVTransport', 'AddURIToQueue', [
      INSTANCE,
      ['EnqueuedURI', favorite.uri],
      ['EnqueuedURIMetaData', favorite.resMD || ''],
      ['DesiredFirstTrackNumberEnqueued', 0],
      ['EnqueueAsNext', 0],
    ]);
    await playFromQueue(coordinator, 0);
    return;
  }
  await soap(coordinator.host, 'AVTransport', 'SetAVTransportURI', [
    INSTANCE,
    ['CurrentURI', favorite.uri],
    ['CurrentURIMetaData', favorite.resMD || ''],
  ]);
  await play(coordinator.host);
}

/* ------------------------------------------------------------------ now playing */

const RADIO_URI = /^(x-sonosapi-stream:|x-sonosapi-radio:|x-rincon-mp3radio:|x-sonosapi-hls:|hls-radio:|aac:)/i;

/** Resolves a Sonos album-art path against the speaker it came from. */
export function absoluteArtUrl(host, art) {
  if (!art) return null;
  if (/^https?:\/\//i.test(art)) return art;
  return `http://${host}${art.startsWith('/') ? '' : '/'}${art}`;
}

/**
 * Turns raw transport/position/media info into what the UI shows.
 * source: 'none' | 'queue' | 'radio' | 'tv' | 'linein' | 'stream'
 */
export function buildNowPlaying(host, transportState, position, media) {
  const trackUri = position?.uri || '';
  const mediaUri = media?.uri || '';
  const meta = position?.meta || null;
  const mediaMeta = media?.meta || null;

  let source = 'stream';
  if (!trackUri && !mediaUri) source = 'none';
  else if (/^x-sonos-htastream:/i.test(trackUri) || /^x-sonos-htastream:/i.test(mediaUri)) source = 'tv';
  else if (/^x-rincon-stream:/i.test(trackUri) || /^x-rincon-stream:/i.test(mediaUri)) source = 'linein';
  // A cleared queue keeps its x-rincon-queue URI but has nothing left to play.
  else if (/^x-rincon-queue:/i.test(mediaUri)) source = media?.trackCount === 0 && !trackUri ? 'none' : 'queue';
  else if (
    RADIO_URI.test(mediaUri)
    || RADIO_URI.test(trackUri)
    || /audioBroadcast/i.test(mediaMeta?.upnpClass || '')
    || /audioBroadcast/i.test(meta?.upnpClass || '')
  ) source = 'radio';

  let title = meta?.title || '';
  let artist = meta?.creator || '';
  let album = meta?.album || '';
  let art = meta?.albumArtUri || '';

  if (source === 'radio') {
    const station = mediaMeta?.title || title;
    const stream = (meta?.streamContent || '').trim();
    // ZPSTR_* are Sonos placeholders such as ZPSTR_CONNECTING / ZPSTR_BUFFERING.
    if (stream && !/^ZPSTR_/i.test(stream)) {
      const split = stream.indexOf(' - ');
      if (split > 0) {
        artist = stream.slice(0, split).trim();
        title = stream.slice(split + 3).trim();
      } else {
        title = stream;
        artist = '';
      }
      album = station;
    } else {
      title = station;
      artist = /^ZPSTR_CONNECTING/i.test(stream) ? 'Connecting…' : /^ZPSTR_BUFFERING/i.test(stream) ? 'Buffering…' : '';
      album = '';
    }
    art = art || mediaMeta?.albumArtUri || '';
  } else if (source === 'tv') {
    title = 'TV';
    artist = 'Home theatre audio';
    album = '';
  } else if (source === 'linein') {
    title = title || 'Line-In';
    artist = artist || 'Connected audio source';
  }

  if (source === 'none') {
    title = '';
    artist = '';
    album = '';
    art = '';
  }

  const duration = position?.duration || null;
  const isLive = source === 'radio' || source === 'tv' || source === 'linein';
  return {
    source,
    transportState: transportState || 'STOPPED',
    title: title || (source === 'none' ? '' : 'Unknown track'),
    artist,
    album,
    artUrl: absoluteArtUrl(host, art),
    duration: isLive ? null : duration,
    position: isLive ? null : position?.position ?? null,
    queueTrack: source === 'queue' ? position?.track || 0 : 0,
    canSeek: !isLive && !!duration && duration > 0,
    // Queues and service sessions (Spotify Connect etc.) can skip; radio, TV and line-in cannot.
    canSkip: !isLive && source !== 'none',
    isLive,
  };
}

export async function getNowPlaying(host) {
  const [transportState, position, media] = await Promise.all([
    getTransportState(host),
    getPositionInfo(host),
    getMediaInfo(host),
  ]);
  return buildNowPlaying(host, transportState, position, media);
}
