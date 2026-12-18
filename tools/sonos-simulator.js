#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Sonos household simulator, for testing the in-app Sonos screen without hardware.
 *
 * Runs fake speakers on this computer that answer the same local UPnP/SOAP API a
 * real Sonos speaker serves on port 1400: playback, queue, favorites, grouping,
 * volume, EQ, sleep timer, album art. No dependencies; needs Node 18+.
 *
 *   node tools/sonos-simulator.js            (or: npm run sonos:sim)
 *
 * Rooms: Living Room :1400 (grouped with Kitchen :1401, playing an album)
 *        Bedroom     :1402 (idle)
 *
 * The phone must be able to reach this computer (same Wi-Fi; allow Node through the
 * Windows firewall on Private networks). The app finds it by scanning port 1400, or
 * use "+ Add speaker by IP" with this computer's IP. On the Android emulator the
 * computer is 10.0.2.2.
 *
 * While running, type `help` for commands (take a room offline, switch to TV, ...).
 */
'use strict';

const http = require('http');
const os = require('os');
const zlib = require('zlib');
const readline = require('readline');

/* ------------------------------------------------------------------ options */

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};
const BASE_PORT = Number(option('port', 1400));
const LATENCY_MS = Number(option('latency', 0));
const QUIET = argv.includes('--quiet');

/* ------------------------------------------------------------------ xml helpers */

const escapeXml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const decodeXml = (value) => String(value ?? '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&amp;/g, '&');

const argOf = (body, name) => {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(body);
  return match ? decodeXml(match[1]) : '';
};

const pad = (n) => String(n).padStart(2, '0');
const toTime = (seconds) => {
  const s = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
};
const fromTime = (value) => {
  const m = /^(\d+):(\d{1,2}):(\d{1,2})/.exec(String(value || ''));
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));

/* ------------------------------------------------------------------ album art (generated PNGs) */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const artCache = new Map();
/** A 160x160 diagonal two-colour gradient, so every album/station looks different. */
function artPng([r1, g1, b1], [r2, g2, b2]) {
  const key = `${r1},${g1},${b1}-${r2},${g2},${b2}`;
  if (artCache.has(key)) return artCache.get(key);
  const size = 160;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const t = (x + y) / (2 * (size - 1));
      const i = row + 1 + x * 3;
      raw[i] = Math.round(r1 + (r2 - r1) * t);
      raw[i + 1] = Math.round(g1 + (g2 - g1) * t);
      raw[i + 2] = Math.round(b1 + (b2 - b1) * t);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  artCache.set(key, png);
  return png;
}

/* ------------------------------------------------------------------ music library (all fictional) */

const ALBUMS = {
  neon: {
    title: 'Neon Coastline', artist: 'Harbor Lights', colors: [[111, 75, 216], [50, 210, 214]],
    tracks: [['Tidewater', 214], ['Glass Pier', 187], ['Night Ferry', 243], ['Saltwind', 199], ['Last Lighthouse', 262]],
  },
  quiet: {
    title: 'Quiet Hours', artist: 'Lena Marsh', colors: [[52, 34, 95], [240, 160, 120]],
    tracks: [['Kettle Song', 176], ['Paper Moon Road', 221], ['Sundays', 198], ['Window Seat', 233]],
  },
  pulse: {
    title: 'Pulse Theory', artist: 'Kilo Static', colors: [[20, 20, 40], [255, 70, 140]],
    tracks: [['Voltage', 201], ['Afterimage', 189], ['Signal / Noise', 247]],
  },
  desert: {
    title: 'Desert Bloom', artist: 'Amira Sol', colors: [[240, 180, 90], [190, 70, 60]],
    tracks: [['Dune Line', 229], ['Mirage', 204], ['Caravan at Dawn', 266], ['Oasis', 191], ['Sandglass', 238], ['Evening Call', 275]],
  },
  chill: {
    title: 'Sunday Lo-Fi', artist: 'Beanbag Beats', colors: [[120, 170, 150], [40, 60, 80]],
    tracks: [['Rainy Window', 142], ['Cold Brew', 128], ['Pages', 155], ['Slow Clouds', 137], ['Couch Fort', 149], ['Late Bus', 133], ['Lamp Light', 161], ['Nap Time', 144]],
  },
  symphony: {
    title: 'Symphony No. 1 "Aurora"', artist: 'Aurora Philharmonic', colors: [[15, 40, 70], [130, 220, 200]],
    tracks: [['I. Allegro con brio', 812], ['II. Adagio', 1034], ['III. Scherzo', 498], ['IV. Finale: Presto', 1187]],
  },
  tiny: {
    title: 'Thirty Seconds', artist: 'Microsongs', colors: [[250, 230, 80], [250, 120, 40]],
    tracks: [['Blink', 21], ['Hiccup', 27], ['Snap', 18], ['Jingle', 33], ['Outro', 25]],
  },
  // Names that test escaping, truncation and right-to-left / CJK text.
  garage: {
    title: 'Rock & Roll "Live" at Rick\'s <Garage>', artist: 'Volt & Rivet', colors: [[60, 60, 60], [230, 50, 50]],
    tracks: [['Amp <Loud>', 203], ['"Encore" & Out', 247], ["Rick's Riff", 188]],
  },
  long: {
    title: 'An Extremely Long Album Title That Should Be Truncated Nicely On Small Phone Screens',
    artist: 'The Orchestra of Unreasonably Long Band Names and Their Many Friends',
    colors: [[90, 60, 160], [250, 200, 230]],
    tracks: [['A Track Whose Name Goes On And On And On Until It Surely Has To Wrap Or Be Cut Off', 305], ['Short', 180]],
  },
  arabic: {
    title: 'رحلة', artist: 'ليلى حداد', colors: [[20, 90, 90], [220, 190, 120]],
    tracks: [['صباح الخير', 214], ['قمر', 251], ['البحر', 236], ['طريق البيت', 199]],
  },
  japanese: {
    title: '夜の街', artist: '野村 風', colors: [[30, 20, 60], [255, 120, 200]],
    tracks: [['ネオン', 222], ['終電', 245], ['雨の音', 208], ['朝焼け', 263]],
  },
};

const trackList = (albumKey) => ALBUMS[albumKey].tracks.map(([title, duration], i) => ({
  id: `${albumKey}-${i + 1}`,
  title,
  duration,
  artist: ALBUMS[albumKey].artist,
  album: ALBUMS[albumKey].title,
  art: `/getaa?s=1&u=album-${albumKey}`,
  uri: `x-file-cifs://onesim/music/${albumKey}/${String(i + 1).padStart(2, '0')}.flac`,
}));

const ALL_TRACKS = Object.keys(ALBUMS).flatMap(trackList);
const shuffled = (list) => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};
const randomTracks = (count) => Array.from({ length: count }, () => ALL_TRACKS[Math.floor(Math.random() * ALL_TRACKS.length)]);

const PLAYLISTS = {
  mix: { title: 'Morning Mix', colors: [[50, 210, 214], [240, 160, 120]], tracks: () => [trackList('neon')[1], trackList('quiet')[2], trackList('chill')[1], trackList('desert')[3], trackList('pulse')[0], trackList('neon')[3]] },
  workout: { title: 'Workout', colors: [[255, 70, 140], [250, 200, 60]], tracks: () => [...trackList('pulse'), ...trackList('garage'), ...trackList('tiny')] },
  everything: { title: 'Shuffle Everything', colors: [[111, 75, 216], [255, 120, 200]], tracks: () => shuffled(ALL_TRACKS) },
  random: { title: 'Random 20', colors: [[40, 40, 40], [111, 75, 216]], tracks: () => randomTracks(20) },
};

// Stations with songs rotate "Artist - Title" every 30 s, like real radio metadata.
const STATIONS = {
  jazz: {
    title: 'ONE Radio Jazz', uri: 'x-sonosapi-stream:s90001?sid=254&flags=8224&sn=0',
    colors: [[200, 120, 40], [60, 30, 10]],
    songs: ['Harbor Lights - Tidewater (Live)', 'Lena Marsh - Blue Hour', 'The Low Tides - Late Train'],
  },
  news: {
    title: 'City News 24', uri: 'x-rincon-mp3radio://onesim/news.mp3',
    colors: [[30, 60, 120], [200, 210, 230]],
    songs: [],
  },
  lofi: {
    title: 'Lo-Fi Beats 24/7', uri: 'x-sonosapi-hls:onesim-lofi?sid=284&flags=8232&sn=0',
    colors: [[120, 170, 150], [250, 220, 180]],
    songs: ['Beanbag Beats - Rainy Window', 'Beanbag Beats - Cold Brew', 'Desk Plant - Focus', 'Mellow Kettle - Steam'],
  },
  gulf: {
    title: 'Gulf Breeze FM', uri: 'x-rincon-mp3radio://onesim/gulfbreeze.mp3',
    colors: [[20, 120, 180], [250, 210, 120]],
    songs: ['Amira Sol - Mirage', 'ليلى حداد - قمر', 'Harbor Lights - Saltwind', 'Kilo Static - Voltage'],
  },
  classics: {
    title: 'Classic Hits Radio', uri: 'x-sonosapi-stream:s90005?sid=254&flags=8224&sn=0',
    colors: [[180, 40, 60], [250, 230, 200]],
    songs: ['Volt & Rivet - Rick\'s Riff', 'The Low Tides - Harbour Wall', 'Aurora Philharmonic - Finale'],
  },
};

const didlWrap = (inner) => '<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">'
  + `${inner}</DIDL-Lite>`;

const trackDidl = (track, id = '-1', parent = '-1') => didlWrap(
  `<item id="${escapeXml(id)}" parentID="${escapeXml(parent)}" restricted="true">`
  + `<res protocolInfo="x-file-cifs:*:audio/flac:*" duration="${toTime(track.duration)}">${escapeXml(track.uri)}</res>`
  + `<upnp:albumArtURI>${escapeXml(track.art)}</upnp:albumArtURI>`
  + `<dc:title>${escapeXml(track.title)}</dc:title>`
  + '<upnp:class>object.item.audioItem.musicTrack</upnp:class>'
  + `<dc:creator>${escapeXml(track.artist)}</dc:creator>`
  + `<upnp:album>${escapeXml(track.album)}</upnp:album></item>`,
);

const stationDidl = (key) => didlWrap(
  `<item id="F00092020s${key}" parentID="L" restricted="true"><dc:title>${escapeXml(STATIONS[key].title)}</dc:title>`
  + '<upnp:class>object.item.audioItem.audioBroadcast</upnp:class>'
  + '<desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">SA_RINCON65031_</desc></item>',
);

const containerDidl = (id, title, cls) => didlWrap(
  `<item id="${escapeXml(id)}" parentID="-1" restricted="true"><dc:title>${escapeXml(title)}</dc:title>`
  + `<upnp:class>${cls}</upnp:class>`
  + '<desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">RINCON_AssociatedZPUDN</desc></item>',
);

/** "My Sonos" favorites: stations, albums and playlists. */
const radioFav = (key, description) => ({
  kind: 'radio', key, title: STATIONS[key].title, description, uri: STATIONS[key].uri,
  art: `/getaa?s=1&u=station-${key}`, resMD: stationDidl(key),
});
const albumFav = (key) => ({
  kind: 'album', key, title: ALBUMS[key].title, description: `Album · ${ALBUMS[key].artist}`,
  uri: `x-rincon-cpcontainer:1004206calbum-${key}`, art: `/getaa?s=1&u=album-${key}`,
  resMD: containerDidl(`1004206calbum-${key}`, ALBUMS[key].title, 'object.container.album.musicAlbum'),
});
const playlistFav = (key, n) => ({
  kind: 'playlist', key, title: PLAYLISTS[key].title, description: 'Sonos playlist',
  uri: `file:///jffs/settings/savedqueues.rsq#${n}`, art: `/getaa?s=1&u=playlist-${key}`,
  resMD: containerDidl(`SQ:${n}`, PLAYLISTS[key].title, 'object.container.playlistContainer'),
});

const FAVORITES = [
  radioFav('jazz', 'Radio station'),
  radioFav('news', 'Radio station'),
  radioFav('lofi', 'Radio station'),
  radioFav('gulf', 'Radio station'),
  radioFav('classics', 'Radio station'),
  albumFav('quiet'),
  albumFav('pulse'),
  albumFav('desert'),
  albumFav('chill'),
  albumFav('symphony'),
  albumFav('tiny'),
  albumFav('garage'),
  albumFav('long'),
  albumFav('arabic'),
  albumFav('japanese'),
  playlistFav('mix', 7),
  playlistFav('workout', 8),
  playlistFav('everything', 9),
  playlistFav('random', 10),
];

const tracksForUri = (uri) => {
  const fav = FAVORITES.find((f) => f.uri === uri);
  if (fav?.kind === 'album') return trackList(fav.key);
  if (fav?.kind === 'playlist') return PLAYLISTS[fav.key].tracks();
  const track = ALL_TRACKS.find((t) => t.uri === uri);
  return track ? [track] : null;
};

const ART = {};
Object.entries(ALBUMS).forEach(([key, album]) => { ART[`album-${key}`] = album.colors; });
Object.entries(STATIONS).forEach(([key, station]) => { ART[`station-${key}`] = station.colors; });
Object.entries(PLAYLISTS).forEach(([key, playlist]) => { ART[`playlist-${key}`] = playlist.colors; });

/* ------------------------------------------------------------------ household state */

const ROOMS = [
  { uuid: 'RINCON_0E5B5B5B5B5B01400', name: 'Living Room', model: 'Sonos Arc', modelNumber: 'S19' },
  { uuid: 'RINCON_0E5B5B5B5B5B01401', name: 'Kitchen', model: 'Sonos One', modelNumber: 'S18' },
  { uuid: 'RINCON_0E5B5B5B5B5B01402', name: 'Bedroom', model: 'Sonos Era 100', modelNumber: 'S39' },
];

const speakers = {};
ROOMS.forEach((room, i) => {
  speakers[room.uuid] = {
    ...room,
    port: BASE_PORT + i,
    coordinator: room.uuid,
    volume: [28, 18, 12][i],
    mute: false,
    bass: 0,
    treble: 0,
    loudness: true,
    offline: false,
  };
});
const [LIVING, KITCHEN, BEDROOM] = ROOMS.map((r) => r.uuid);
speakers[KITCHEN].coordinator = LIVING;

const newGroupState = () => ({
  transport: 'STOPPED',
  source: 'none', // none | queue | radio | stream | tv
  queue: [],
  index: 0,
  posBase: 0,
  posAt: 0,
  playMode: 'NORMAL',
  sleepEnd: 0,
  station: null,
  stream: null,
});

const groupState = {};
ROOMS.forEach((r) => { groupState[r.uuid] = newGroupState(); });
Object.assign(groupState[LIVING], { source: 'queue', queue: trackList('neon'), index: 1, posBase: 42 });
groupState[LIVING].transport = 'PLAYING';
groupState[LIVING].posAt = Date.now();

let topologyVersion = 1;

const membersOf = (coord) => Object.values(speakers).filter((s) => s.coordinator === coord);
const coordinatorOf = (uuid) => speakers[speakers[uuid].coordinator];
const position = (g) => (g.transport === 'PLAYING' ? g.posBase + (Date.now() - g.posAt) / 1000 : g.posBase);
const setPosition = (g, seconds) => { g.posBase = Math.max(0, seconds); g.posAt = Date.now(); };
const setTransport = (g, state) => {
  g.posBase = position(g);
  g.posAt = Date.now();
  g.transport = state;
};
const currentTrack = (g) => (g.source === 'queue' ? g.queue[g.index] || null : null);

const shuffleOn = (mode) => mode.startsWith('SHUFFLE');
const repeatOne = (mode) => mode === 'REPEAT_ONE' || mode === 'SHUFFLE_REPEAT_ONE';
const repeatAll = (mode) => mode === 'REPEAT_ALL' || mode === 'SHUFFLE';

function moveTrack(g, direction, natural) {
  if (!g.queue.length) return;
  if (natural && repeatOne(g.playMode)) {
    setPosition(g, 0);
    return;
  }
  if (shuffleOn(g.playMode) && g.queue.length > 1) {
    let next = g.index;
    while (next === g.index) next = Math.floor(Math.random() * g.queue.length);
    g.index = next;
  } else {
    let next = g.index + direction;
    if (next >= g.queue.length) {
      if (natural && !repeatAll(g.playMode)) {
        g.index = 0;
        setPosition(g, 0);
        g.transport = 'STOPPED';
        return;
      }
      next = 0;
    }
    g.index = Math.max(0, next);
  }
  setPosition(g, 0);
}

/** A room leaves its group; if it was leading others, the next member takes the music over. */
function detach(uuid) {
  const speaker = speakers[uuid];
  if (speaker.coordinator === uuid) {
    const rest = membersOf(uuid).filter((s) => s.uuid !== uuid);
    if (rest.length) {
      const heir = rest[0].uuid;
      groupState[heir] = { ...groupState[uuid], queue: [...groupState[uuid].queue] };
      rest.forEach((s) => { s.coordinator = heir; });
    }
  }
  speaker.coordinator = uuid;
  groupState[uuid] = newGroupState();
  topologyVersion += 1;
}

setInterval(() => {
  const now = Date.now();
  Object.entries(groupState).forEach(([uuid, g]) => {
    if (speakers[uuid].coordinator !== uuid) return;
    if (g.sleepEnd && now >= g.sleepEnd) {
      g.sleepEnd = 0;
      setTransport(g, 'PAUSED_PLAYBACK');
      log(uuid, 'sleep timer ended → paused');
    }
    const track = currentTrack(g);
    if (g.transport === 'PLAYING' && track && position(g) >= track.duration) moveTrack(g, 1, true);
  });
}, 500);

/* ------------------------------------------------------------------ SOAP */

class UpnpError extends Error {
  constructor(code) { super(`UPnP error ${code}`); this.code = code; }
}

const SERVICE_BY_PATH = {
  '/MediaRenderer/AVTransport/Control': 'urn:schemas-upnp-org:service:AVTransport:1',
  '/MediaRenderer/RenderingControl/Control': 'urn:schemas-upnp-org:service:RenderingControl:1',
  '/MediaRenderer/GroupRenderingControl/Control': 'urn:schemas-upnp-org:service:GroupRenderingControl:1',
  '/ZoneGroupTopology/Control': 'urn:schemas-upnp-org:service:ZoneGroupTopology:1',
  '/MediaServer/ContentDirectory/Control': 'urn:schemas-upnp-org:service:ContentDirectory:1',
};

const envelope = (inner) => '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>'
  + `${inner}</s:Body></s:Envelope>`;

const fault = (code) => envelope('<s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring>'
  + `<detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>${code}</errorCode></UPnPError></detail></s:Fault>`);

function topologyXml(advertiseHost) {
  const coords = [...new Set(Object.values(speakers).map((s) => s.coordinator))];
  const groups = coords.map((coord) => {
    const members = membersOf(coord).map((s) => `<ZoneGroupMember UUID="${s.uuid}" Location="http://${advertiseHost}:${s.port}/xml/device_description.xml" ZoneName="${escapeXml(s.name)}" Icon="" Configuration="1" SoftwareVersion="80.1-55240" SWGen="2" MinCompatibleVersion="79.0-00000" LegacyCompatibleVersion="58.0-00000" BootSeq="42" TVConfigurationError="0" HdmiCecAvailable="0" WirelessMode="0" WirelessLeafOnly="0" ChannelFreq="2412" BehindWifiExtender="0" WifiEnabled="1" EthLink="0" Orientation="0" RoomCalibrationState="4" SecureRegState="3" VoiceConfigState="0" MicEnabled="0" AirPlayEnabled="1" IdleState="1" MoreInfo=""/>`).join('');
    return `<ZoneGroup Coordinator="${coord}" ID="${coord}:${topologyVersion}">${members}</ZoneGroup>`;
  });
  return `<ZoneGroupState><ZoneGroups>${groups.join('')}</ZoneGroups><VanishedDevices></VanishedDevices></ZoneGroupState>`;
}

function positionInfo(g) {
  const track = currentTrack(g);
  if (track) {
    return `<Track>${g.index + 1}</Track><TrackDuration>${toTime(track.duration)}</TrackDuration>`
      + `<TrackMetaData>${escapeXml(trackDidl(track))}</TrackMetaData><TrackURI>${escapeXml(track.uri)}</TrackURI>`
      + `<RelTime>${toTime(position(g))}</RelTime><AbsTime>NOT_IMPLEMENTED</AbsTime><RelCount>2147483647</RelCount><AbsCount>2147483647</AbsCount>`;
  }
  if (g.source === 'radio') {
    const station = STATIONS[g.station];
    const song = station.songs.length ? station.songs[Math.floor(Date.now() / 30000) % station.songs.length] : '';
    const meta = didlWrap('<item id="-1" parentID="-1" restricted="true"><res protocolInfo="sonos.com-http:*:audio/mpeg:*"></res>'
      + `<r:streamContent>${escapeXml(g.transport === 'PLAYING' ? song : 'ZPSTR_CONNECTING')}</r:streamContent>`
      + '<dc:title>stream</dc:title><upnp:class>object.item</upnp:class></item>');
    return `<Track>1</Track><TrackDuration>0:00:00</TrackDuration><TrackMetaData>${escapeXml(meta)}</TrackMetaData>`
      + `<TrackURI>${escapeXml(station.uri)}</TrackURI><RelTime>${toTime(position(g))}</RelTime><AbsTime>NOT_IMPLEMENTED</AbsTime><RelCount>2147483647</RelCount><AbsCount>2147483647</AbsCount>`;
  }
  if (g.source === 'tv') {
    return '<Track>1</Track><TrackDuration>0:00:00</TrackDuration><TrackMetaData></TrackMetaData>'
      + `<TrackURI>x-sonos-htastream:${LIVING}:spdif</TrackURI><RelTime>0:00:00</RelTime><AbsTime>NOT_IMPLEMENTED</AbsTime><RelCount>2147483647</RelCount><AbsCount>2147483647</AbsCount>`;
  }
  if (g.source === 'stream' && g.stream) {
    return `<Track>1</Track><TrackDuration>0:00:00</TrackDuration><TrackMetaData>${escapeXml(g.stream.meta)}</TrackMetaData>`
      + `<TrackURI>${escapeXml(g.stream.uri)}</TrackURI><RelTime>${toTime(position(g))}</RelTime><AbsTime>NOT_IMPLEMENTED</AbsTime><RelCount>2147483647</RelCount><AbsCount>2147483647</AbsCount>`;
  }
  return '<Track>0</Track><TrackDuration>0:00:00</TrackDuration><TrackMetaData></TrackMetaData><TrackURI></TrackURI>'
    + '<RelTime>0:00:00</RelTime><AbsTime>NOT_IMPLEMENTED</AbsTime><RelCount>2147483647</RelCount><AbsCount>2147483647</AbsCount>';
}

function mediaInfo(uuid, g) {
  let uri = '';
  let meta = '';
  let count = 0;
  if (g.source === 'queue' && g.queue.length) { uri = `x-rincon-queue:${uuid}#0`; count = g.queue.length; }
  if (g.source === 'radio') { uri = STATIONS[g.station].uri; meta = stationDidl(g.station); count = 1; }
  if (g.source === 'tv') { uri = `x-sonos-htastream:${LIVING}:spdif`; count = 1; }
  if (g.source === 'stream' && g.stream) { uri = g.stream.uri; meta = g.stream.meta; count = 1; }
  return `<NrTracks>${count}</NrTracks><MediaDuration>NOT_IMPLEMENTED</MediaDuration><CurrentURI>${escapeXml(uri)}</CurrentURI>`
    + `<CurrentURIMetaData>${escapeXml(meta)}</CurrentURIMetaData><NextURI></NextURI><NextURIMetaData></NextURIMetaData>`
    + '<PlayMedium>NETWORK</PlayMedium><RecordMedium>NOT_IMPLEMENTED</RecordMedium><WriteStatus>NOT_IMPLEMENTED</WriteStatus>';
}

const groupVolume = (coord) => {
  const list = membersOf(coord);
  return Math.round(list.reduce((sum, s) => sum + s.volume, 0) / list.length);
};

/** Returns the inner XML of the response, or throws UpnpError. */
function runAction(me, action, body, advertiseHost) {
  const speaker = speakers[me];
  const coord = coordinatorOf(me);
  const g = groupState[coord.uuid];
  const arg = (name) => argOf(body, name);
  const requireCoordinator = () => { if (coord.uuid !== me) throw new UpnpError(800); };

  switch (action) {
    /* topology */
    case 'GetZoneGroupState': return `<ZoneGroupState>${escapeXml(topologyXml(advertiseHost))}</ZoneGroupState>`;

    /* transport (coordinator) */
    case 'GetTransportInfo':
      return `<CurrentTransportState>${g.transport}</CurrentTransportState><CurrentTransportStatus>OK</CurrentTransportStatus><CurrentSpeed>1</CurrentSpeed>`;
    case 'GetPositionInfo': return positionInfo(g);
    case 'GetMediaInfo':
      if (coord.uuid !== me) {
        return `<NrTracks>1</NrTracks><MediaDuration>NOT_IMPLEMENTED</MediaDuration><CurrentURI>x-rincon:${coord.uuid}</CurrentURI><CurrentURIMetaData></CurrentURIMetaData><NextURI></NextURI><NextURIMetaData></NextURIMetaData><PlayMedium>NETWORK</PlayMedium><RecordMedium>NOT_IMPLEMENTED</RecordMedium><WriteStatus>NOT_IMPLEMENTED</WriteStatus>`;
      }
      return mediaInfo(me, g);
    case 'GetTransportSettings': return `<PlayMode>${g.playMode}</PlayMode><RecQualityMode>NOT_IMPLEMENTED</RecQualityMode>`;
    case 'SetPlayMode': {
      requireCoordinator();
      const mode = arg('NewPlayMode');
      if (!['NORMAL', 'REPEAT_ALL', 'REPEAT_ONE', 'SHUFFLE_NOREPEAT', 'SHUFFLE', 'SHUFFLE_REPEAT_ONE'].includes(mode)) throw new UpnpError(712);
      g.playMode = mode;
      return '';
    }
    case 'Play':
      requireCoordinator();
      if (g.source === 'none' || (g.source === 'queue' && !g.queue.length)) throw new UpnpError(701);
      setTransport(g, 'PLAYING');
      return '';
    case 'Pause':
      requireCoordinator();
      if (g.source === 'tv') throw new UpnpError(701);
      setTransport(g, 'PAUSED_PLAYBACK');
      return '';
    case 'Stop':
      requireCoordinator();
      setTransport(g, 'STOPPED');
      if (g.source === 'queue') setPosition(g, 0);
      return '';
    case 'Next':
    case 'Previous':
      requireCoordinator();
      if (g.source !== 'queue' || !g.queue.length) throw new UpnpError(701);
      if (action === 'Previous' && !shuffleOn(g.playMode) && g.index === 0) setPosition(g, 0);
      else moveTrack(g, action === 'Next' ? 1 : -1, false);
      return '';
    case 'Seek': {
      requireCoordinator();
      const unit = arg('Unit');
      const target = arg('Target');
      if (unit === 'TRACK_NR') {
        const n = Number(target);
        if (g.source !== 'queue' || !(n >= 1 && n <= g.queue.length)) throw new UpnpError(711);
        g.index = n - 1;
        setPosition(g, 0);
        return '';
      }
      if (unit === 'REL_TIME') {
        const seconds = fromTime(target);
        const track = currentTrack(g);
        if (seconds === null || !track || seconds > track.duration) throw new UpnpError(711);
        setPosition(g, seconds);
        return '';
      }
      throw new UpnpError(710);
    }
    case 'SetAVTransportURI': {
      const uri = arg('CurrentURI');
      const meta = arg('CurrentURIMetaData');
      if (uri.startsWith('x-rincon:')) {
        const target = uri.slice('x-rincon:'.length);
        if (!speakers[target] || target === me) throw new UpnpError(714);
        detach(me);
        speaker.coordinator = speakers[target].coordinator;
        topologyVersion += 1;
        return '';
      }
      // A member that is given its own music leaves the group first, as on a real Sonos.
      if (coord.uuid !== me) detach(me);
      const state = groupState[me];
      state.transport = 'STOPPED';
      setPosition(state, 0);
      state.station = null;
      state.stream = null;
      if (uri.startsWith('x-rincon-queue:')) {
        state.source = 'queue';
        state.index = 0;
        return '';
      }
      const station = Object.keys(STATIONS).find((k) => STATIONS[k].uri === uri);
      if (station) {
        state.source = 'radio';
        state.station = station;
        return '';
      }
      const single = tracksForUri(uri);
      if (single?.length === 1) {
        state.source = 'stream';
        state.stream = { uri, meta: trackDidl(single[0]) };
        return '';
      }
      if (!uri) throw new UpnpError(714);
      state.source = 'stream';
      state.stream = { uri, meta: meta || didlWrap('<item id="-1" parentID="-1" restricted="true"><dc:title>Stream</dc:title><upnp:class>object.item.audioItem</upnp:class></item>') };
      return '';
    }
    case 'BecomeCoordinatorOfStandaloneGroup':
      if (coord.uuid === me && membersOf(me).length === 1) return '';
      detach(me);
      return `<DelegatedGroupCoordinatorID></DelegatedGroupCoordinatorID><NewGroupID>${me}:${topologyVersion}</NewGroupID>`;
    case 'RemoveAllTracksFromQueue':
      requireCoordinator();
      g.queue = [];
      g.index = 0;
      if (g.source === 'queue') { g.transport = 'STOPPED'; setPosition(g, 0); }
      return '';
    case 'AddURIToQueue': {
      requireCoordinator();
      const tracks = tracksForUri(arg('EnqueuedURI'));
      if (!tracks) throw new UpnpError(714);
      const first = g.queue.length + 1;
      g.queue.push(...tracks);
      return `<FirstTrackNumberEnqueued>${first}</FirstTrackNumberEnqueued><NumTracksAdded>${tracks.length}</NumTracksAdded><NewQueueLength>${g.queue.length}</NewQueueLength>`;
    }
    case 'ConfigureSleepTimer': {
      requireCoordinator();
      const seconds = fromTime(arg('NewSleepTimerDuration'));
      g.sleepEnd = seconds ? Date.now() + seconds * 1000 : 0;
      return '';
    }
    case 'GetRemainingSleepTimerDuration': {
      const left = g.sleepEnd ? Math.max(0, Math.ceil((g.sleepEnd - Date.now()) / 1000)) : 0;
      return `<RemainingSleepTimerDuration>${left ? toTime(left) : ''}</RemainingSleepTimerDuration><CurrentSleepTimerGeneration>1</CurrentSleepTimerGeneration>`;
    }

    /* rendering (per speaker) */
    case 'GetVolume': return `<CurrentVolume>${speaker.volume}</CurrentVolume>`;
    case 'SetVolume': speaker.volume = clamp(arg('DesiredVolume'), 0, 100); return '';
    case 'SetRelativeVolume':
      speaker.volume = clamp(speaker.volume + Number(arg('Adjustment')), 0, 100);
      return `<NewVolume>${speaker.volume}</NewVolume>`;
    case 'GetMute': return `<CurrentMute>${speaker.mute ? 1 : 0}</CurrentMute>`;
    case 'SetMute': speaker.mute = arg('DesiredMute') === '1'; return '';
    case 'GetBass': return `<CurrentBass>${speaker.bass}</CurrentBass>`;
    case 'SetBass': speaker.bass = clamp(arg('DesiredBass'), -10, 10); return '';
    case 'GetTreble': return `<CurrentTreble>${speaker.treble}</CurrentTreble>`;
    case 'SetTreble': speaker.treble = clamp(arg('DesiredTreble'), -10, 10); return '';
    case 'GetLoudness': return `<CurrentLoudness>${speaker.loudness ? 1 : 0}</CurrentLoudness>`;
    case 'SetLoudness': speaker.loudness = arg('DesiredLoudness') === '1'; return '';

    /* group rendering (coordinator) */
    case 'GetGroupVolume': requireCoordinator(); return `<CurrentVolume>${groupVolume(me)}</CurrentVolume>`;
    case 'SetGroupVolume': {
      requireCoordinator();
      // Like Sonos: keep each room's offset, shift the whole group.
      const delta = clamp(arg('DesiredVolume'), 0, 100) - groupVolume(me);
      membersOf(me).forEach((s) => { s.volume = clamp(s.volume + delta, 0, 100); });
      return '';
    }
    case 'SnapshotGroupVolume': return '';
    case 'GetGroupMute': requireCoordinator(); return `<CurrentMute>${membersOf(me).every((s) => s.mute) ? 1 : 0}</CurrentMute>`;
    case 'SetGroupMute': {
      requireCoordinator();
      const muted = arg('DesiredMute') === '1';
      membersOf(me).forEach((s) => { s.mute = muted; });
      return '';
    }

    /* content directory */
    case 'Browse': {
      const objectId = arg('ObjectID');
      const start = Number(arg('StartingIndex')) || 0;
      const requested = Number(arg('RequestedCount')) || 100;
      let items = [];
      if (objectId === 'FV:2') {
        items = FAVORITES.map((f, i) => `<item id="FV:2/${i + 1}" parentID="FV:2" restricted="false">`
          + `<dc:title>${escapeXml(f.title)}</dc:title><upnp:class>object.itemobject.item.sonos-favorite</upnp:class>`
          + `<r:ordinal>${i}</r:ordinal><res protocolInfo="x-rincon-cpcontainer:*:*:*">${escapeXml(f.uri)}</res>`
          + `<upnp:albumArtURI>${escapeXml(f.art)}</upnp:albumArtURI><r:type>instantPlay</r:type>`
          + `<r:description>${escapeXml(f.description)}</r:description><r:resMD>${escapeXml(f.resMD)}</r:resMD></item>`);
      } else if (objectId === 'Q:0') {
        items = g.queue.map((t, i) => `<item id="Q:0/${i + 1}" parentID="Q:0" restricted="true">`
          + `<res protocolInfo="x-file-cifs:*:audio/flac:*" duration="${toTime(t.duration)}">${escapeXml(t.uri)}</res>`
          + `<upnp:albumArtURI>${escapeXml(t.art)}</upnp:albumArtURI><dc:title>${escapeXml(t.title)}</dc:title>`
          + `<upnp:class>object.item.audioItem.musicTrack</upnp:class><dc:creator>${escapeXml(t.artist)}</dc:creator>`
          + `<upnp:album>${escapeXml(t.album)}</upnp:album></item>`);
      } else {
        throw new UpnpError(701);
      }
      const page = items.slice(start, start + requested);
      return `<Result>${escapeXml(didlWrap(page.join('')))}</Result><NumberReturned>${page.length}</NumberReturned>`
        + `<TotalMatches>${items.length}</TotalMatches><UpdateID>1</UpdateID>`;
    }
    default:
      log(me, `(not simulated) ${action}`);
      return '';
  }
}

/* ------------------------------------------------------------------ HTTP */

const LISTENERS = new Map();

function lanAddresses() {
  const list = [];
  Object.values(os.networkInterfaces()).forEach((ifaces) => (ifaces || []).forEach((i) => {
    if (i.family === 'IPv4' && !i.internal) list.push(i.address);
  }));
  const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  return list.sort((a, b) => Number(isPrivate(b)) - Number(isPrivate(a)));
}
const DEFAULT_HOST = option('host', lanAddresses()[0] || '127.0.0.1');

/** Advertise rooms at the address this client used, so phone, emulator and PC all work. */
function advertiseHostFor(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) && host !== '127.0.0.1' ? host : DEFAULT_HOST;
}

function deviceDescription(speaker) {
  return '<?xml version="1.0" encoding="utf-8" ?><root xmlns="urn:schemas-upnp-org:device-1-0"><specVersion><major>1</major><minor>0</minor></specVersion><device>'
    + '<deviceType>urn:schemas-upnp-org:device:ZonePlayer:1</deviceType>'
    + `<friendlyName>${escapeXml(speaker.name)} - ${escapeXml(speaker.model)}</friendlyName>`
    + '<manufacturer>Sonos, Inc.</manufacturer><manufacturerURL>http://www.sonos.com</manufacturerURL>'
    + `<modelNumber>${speaker.modelNumber}</modelNumber><modelDescription>Simulated speaker</modelDescription>`
    + `<modelName>${escapeXml(speaker.model)}</modelName><softwareVersion>80.1-55240</softwareVersion>`
    + `<roomName>${escapeXml(speaker.name)}</roomName><displayName>${escapeXml(speaker.model.replace(/^Sonos /, ''))}</displayName>`
    + `<UDN>uuid:${speaker.uuid}</UDN></device></root>`;
}

function log(uuid, message) {
  if (QUIET) return;
  const time = new Date().toTimeString().slice(0, 8);
  console.log(`${time}  ${speakers[uuid].name.padEnd(12)} ${message}`);
}

const QUIET_ACTIONS = new Set(['GetTransportInfo', 'GetPositionInfo', 'GetMediaInfo', 'GetTransportSettings',
  'GetRemainingSleepTimerDuration', 'GetVolume', 'GetMute', 'GetGroupVolume', 'GetGroupMute', 'GetZoneGroupState',
  'GetBass', 'GetTreble', 'GetLoudness']);

function handleRequest(uuid, req, res) {
  const speaker = speakers[uuid];
  if (speaker.offline) {
    req.socket.destroy(); // like a speaker that dropped off the network
    return;
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => setTimeout(() => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && url.pathname === '/xml/device_description.xml') {
      res.writeHead(200, { 'Content-Type': 'text/xml; charset="utf-8"' });
      res.end(deviceDescription(speaker));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/getaa') {
      const colors = ART[url.searchParams.get('u')] || [[111, 75, 216], [52, 34, 95]];
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=3600' });
      res.end(artPng(colors[0], colors[1]));
      return;
    }
    const service = SERVICE_BY_PATH[url.pathname];
    const soapAction = String(req.headers.soapaction || '').replace(/"/g, '');
    const action = soapAction.split('#')[1];
    if (req.method !== 'POST' || !service || !action) {
      res.writeHead(404);
      res.end();
      return;
    }
    const body = Buffer.concat(chunks).toString('utf8');
    try {
      const inner = runAction(uuid, action, body, advertiseHostFor(req));
      if (!QUIET_ACTIONS.has(action)) {
        const args = [...body.matchAll(/<(Desired\w+|New\w+|Target|Unit|CurrentURI|EnqueuedURI)>([^<]*)</g)]
          .map(([, k, v]) => `${k}=${decodeXml(v)}`).join(' ');
        log(uuid, `${action}${args ? `  ${args}` : ''}`);
      }
      res.writeHead(200, { 'Content-Type': 'text/xml; charset="utf-8"' });
      res.end(envelope(`<u:${action}Response xmlns:u="${service}">${inner}</u:${action}Response>`));
    } catch (error) {
      const code = error instanceof UpnpError ? error.code : 501;
      log(uuid, `${action}  → UPnP error ${code}`);
      res.writeHead(500, { 'Content-Type': 'text/xml; charset="utf-8"' });
      res.end(fault(code));
    }
  }, LATENCY_MS));
}

/* ------------------------------------------------------------------ start */

let started = 0;
Object.values(speakers).forEach((speaker) => {
  const server = http.createServer((req, res) => handleRequest(speaker.uuid, req, res));
  server.on('error', (error) => {
    console.error(`\nCould not open port ${speaker.port} for ${speaker.name}: ${error.message}`);
    if (error.code === 'EADDRINUSE') console.error('Another simulator (or program) is using it. Stop it, or pass --port <other>.');
    process.exit(1);
  });
  server.listen(speaker.port, '0.0.0.0', () => {
    LISTENERS.set(speaker.uuid, server);
    started += 1;
    if (started === ROOMS.length) printBanner();
  });
});

function printBanner() {
  const ips = lanAddresses();
  console.log('\nSonos simulator running (fictional music, no audio is played)\n');
  Object.values(speakers).forEach((s) => console.log(`  ${s.name.padEnd(12)} ${s.model.padEnd(14)} port ${s.port}`));
  console.log('\nReach it from the ONE app at:');
  ips.forEach((ip) => console.log(`  ${ip}        (phone on the same Wi-Fi)`));
  console.log('  10.0.2.2           (Android emulator)');
  if (BASE_PORT !== 1400) console.log(`\nNote: the app's network scan only looks at port 1400; add by IP as <ip>:${BASE_PORT}.`);
  console.log('\nType `help` for commands. Ctrl+C to stop.\n');
}

const findRoom = (text) => Object.values(speakers).find((s) => s.name.toLowerCase().startsWith(String(text || '').toLowerCase().trim()));

if (process.stdin.readable) {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    const [typed, ...rest] = line.trim().split(/\s+/);
    const command = (typed || '').toLowerCase();
    const count = /^\d+$/.test(rest[rest.length - 1] || '') ? Number(rest.pop()) : null;
    const room = findRoom(rest.join(' '));
    switch (command) {
      case '':
        break;
      case 'help':
        console.log('  state               show every room');
        console.log('  offline <room>      room stops answering (tests "not responding")');
        console.log('  online <room>       bring it back');
        console.log('  tv <room>           room switches to TV audio (as if the TV turned on)');
        console.log('  play <room> / pause <room>   change playback as if from another app');
        console.log('  random <room> [n]   replace the queue with n random songs (default 15) and play');
        console.log('  add <room> [n]      add n random songs (default 5) to the end of the queue');
        console.log('  library             list the albums, playlists and stations');
        console.log('  quit');
        break;
      case 'state':
        Object.values(speakers).forEach((s) => {
          const g = groupState[s.coordinator];
          const track = currentTrack(g);
          const what = s.coordinator !== s.uuid ? `grouped with ${speakers[s.coordinator].name}`
            : `${g.transport.toLowerCase()} · ${g.source}${track ? ` · ${track.title} ${toTime(position(g))}` : ''}${g.station ? ` · ${STATIONS[g.station].title}` : ''} · ${g.playMode}`;
          console.log(`  ${s.name.padEnd(12)} vol ${String(s.volume).padStart(3)}${s.mute ? ' (muted)' : ''}  ${s.offline ? 'OFFLINE  ' : ''}${what}`);
        });
        break;
      case 'offline':
      case 'online':
        if (!room) { console.log('  which room?'); break; }
        room.offline = command === 'offline';
        console.log(`  ${room.name} is ${room.offline ? 'offline' : 'online'}`);
        break;
      case 'tv': {
        if (!room) { console.log('  which room?'); break; }
        if (room.coordinator !== room.uuid) detach(room.uuid);
        const g = groupState[room.uuid];
        Object.assign(g, { source: 'tv', station: null, stream: null });
        setTransport(g, 'PLAYING');
        console.log(`  ${room.name} is playing TV audio`);
        break;
      }
      case 'play':
      case 'pause': {
        if (!room) { console.log('  which room?'); break; }
        const g = groupState[room.coordinator];
        if (command === 'play' && (g.source === 'none' || (g.source === 'queue' && !g.queue.length))) {
          console.log('  nothing to play there');
          break;
        }
        setTransport(g, command === 'play' ? 'PLAYING' : 'PAUSED_PLAYBACK');
        console.log(`  ${speakers[room.coordinator].name}: ${g.transport}`);
        break;
      }
      case 'random':
      case 'add': {
        if (!room) { console.log('  which room?'); break; }
        const g = groupState[room.coordinator];
        const songs = randomTracks(count || (command === 'random' ? 15 : 5));
        if (command === 'random' || g.source !== 'queue') {
          Object.assign(g, { source: 'queue', queue: songs, index: 0, station: null, stream: null });
          setPosition(g, 0);
          g.transport = 'PLAYING';
        } else {
          g.queue.push(...songs);
        }
        console.log(`  ${speakers[room.coordinator].name}: ${g.queue.length} songs in the queue`);
        songs.forEach((t) => console.log(`    ${t.title} · ${t.artist}`));
        break;
      }
      case 'library':
        Object.values(ALBUMS).forEach((a) => console.log(`  album     ${a.title} · ${a.artist} (${a.tracks.length} songs)`));
        Object.values(PLAYLISTS).forEach((p) => console.log(`  playlist  ${p.title}`));
        Object.values(STATIONS).forEach((st) => console.log(`  station   ${st.title}`));
        console.log(`  ${ALL_TRACKS.length} songs in total; all are in the Favorites tab`);
        break;
      case 'quit':
      case 'exit':
        process.exit(0);
        break;
      default:
        console.log('  unknown command; type `help`');
    }
  });
}
