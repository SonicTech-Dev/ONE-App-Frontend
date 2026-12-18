/**
 * Sonos local-control layer: XML parsing, SOAP requests and discovery.
 * Fixtures mirror real responses from S2 players (escaped payloads included).
 */
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: jest.fn() },
}));
jest.mock('react-native-network-info', () => ({
  NetworkInfo: { getIPV4Address: jest.fn() },
}));

import NetInfo from '@react-native-community/netinfo';

import {
  decodeXml,
  escapeXml,
  formatClock,
  getTag,
  parseDeviceDescription,
  parseDidl,
  parseDuration,
  parseZoneGroupState,
  toSonosTime,
} from '../app/components/Smart/Sonos/sonosXml';
import * as sonos from '../app/components/Smart/Sonos/sonosApi';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  addSpeakerByAddress,
  buildScanList,
  discoverSonos,
  displayHost,
  forgetHost,
  getIgnoredHosts,
  getManualHosts,
  getSavedHosts,
  isPrivateIpv4,
  normalizeHost,
  removeSpeakers,
  restoreRemovedSpeakers,
  scanForSonos,
} from '../app/components/Smart/Sonos/sonosDiscovery';

const soapResponse = (action, urn, inner) => (
  '<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
  + 's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>'
  + `<u:${action}Response xmlns:u="${urn}">${inner}</u:${action}Response></s:Body></s:Envelope>`
);

const TOPOLOGY_XML = (
  '<ZoneGroupState><ZoneGroups>'
  // Living Room: Arc with a Sub satellite, playing together with the kitchen pair.
  + '<ZoneGroup Coordinator="RINCON_ARC01400" ID="RINCON_ARC01400:1234567">'
  + '<ZoneGroupMember UUID="RINCON_ARC01400" Location="http://192.168.1.20:1400/xml/device_description.xml" ZoneName="Living Room" Icon="" Configuration="1" Invisible="0">'
  + '<Satellite UUID="RINCON_SUB01400" Location="http://192.168.1.21:1400/xml/device_description.xml" ZoneName="Living Room" Invisible="1"/>'
  + '</ZoneGroupMember>'
  + '<ZoneGroupMember UUID="RINCON_KITL1400" Location="http://192.168.1.30:1400/xml/device_description.xml" ZoneName="Kitchen &amp; Dining"/>'
  // Right speaker of the kitchen stereo pair: hidden.
  + '<ZoneGroupMember UUID="RINCON_KITR1400" Location="http://192.168.1.31:1400/xml/device_description.xml" ZoneName="Kitchen &amp; Dining" Invisible="1"/>'
  + '</ZoneGroup>'
  + '<ZoneGroup Coordinator="RINCON_BED01400" ID="RINCON_BED01400:42">'
  + '<ZoneGroupMember UUID="RINCON_BED01400" Location="http://192.168.1.40:1400/xml/device_description.xml" ZoneName="Bedroom"/>'
  + '</ZoneGroup>'
  // A BOOST on its own: not a room.
  + '<ZoneGroup Coordinator="RINCON_BOOST1400" ID="RINCON_BOOST1400:7">'
  + '<ZoneGroupMember UUID="RINCON_BOOST1400" Location="http://192.168.1.50:1400/xml/device_description.xml" ZoneName="BOOST" IsZoneBridge="1"/>'
  + '</ZoneGroup>'
  + '</ZoneGroups><VanishedDevices></VanishedDevices></ZoneGroupState>'
);

const FAVORITE_RADIO_META = '<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">'
  + '<item id="R:0/0/0" parentID="R:0/0" restricted="true"><dc:title>Jazz FM</dc:title>'
  + '<upnp:class>object.item.audioItem.audioBroadcast</upnp:class>'
  + '<desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">SA_RINCON65031_</desc></item></DIDL-Lite>';

const FAVORITE_PLAYLIST_META = '<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">'
  + '<item id="1006206cspotify%3aplaylist%3a37i9" parentID="10fe2064" restricted="true"><dc:title>Chill Mix</dc:title>'
  + '<upnp:class>object.container.playlistContainer</upnp:class>'
  + '<desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">SA_RINCON3079_X_#Svc3079-0-Token</desc></item></DIDL-Lite>';

const FAVORITES_DIDL = '<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">'
  + '<item id="FV:2/1" parentID="FV:2" restricted="false"><dc:title>Jazz FM</dc:title>'
  + '<upnp:class>object.itemobject.item.sonos-favorite</upnp:class><r:ordinal>0</r:ordinal>'
  + '<res protocolInfo="x-sonosapi-stream:*:*:*">x-sonosapi-stream:s1234?sid=254&amp;flags=8224&amp;sn=0</res>'
  + '<upnp:albumArtURI>https://cdn-radiotime-logos.tunein.com/s1234q.png</upnp:albumArtURI>'
  + `<r:type>instantPlay</r:type><r:description>TuneIn Station</r:description><r:resMD>${escapeXml(FAVORITE_RADIO_META)}</r:resMD></item>`
  + '<item id="FV:2/2" parentID="FV:2" restricted="false"><dc:title>Chill Mix</dc:title>'
  + '<upnp:class>object.itemobject.item.sonos-favorite</upnp:class>'
  + '<res protocolInfo="x-rincon-cpcontainer:*:*:*">x-rincon-cpcontainer:1006206cspotify%3aplaylist%3a37i9?sid=12&amp;flags=8300&amp;sn=1</res>'
  + '<upnp:albumArtURI>/getaa?s=1&amp;u=x-sonos-spotify%3a</upnp:albumArtURI>'
  + `<r:description>Spotify Playlist</r:description><r:resMD>${escapeXml(FAVORITE_PLAYLIST_META)}</r:resMD></item>`
  + '</DIDL-Lite>';

/* ------------------------------------------------------------------ fetch mock */

let routes;
const calls = () => global.fetch.mock.calls.map(([url, options]) => ({
  url,
  action: (options?.headers?.SOAPACTION || '').replace(/"/g, '').split('#')[1] || null,
  body: options?.body || '',
}));

beforeEach(() => {
  routes = [];
  global.fetch = jest.fn((url, options = {}) => {
    const action = (options.headers?.SOAPACTION || '').replace(/"/g, '').split('#')[1];
    const route = routes.find((r) => (r.url ? r.url.test(url) : true) && (!r.action || r.action === action));
    if (!route) return Promise.reject(new TypeError('Network request failed'));
    const { status = 200, body = '' } = typeof route.respond === 'function' ? route.respond(url, options) : route.respond;
    return Promise.resolve({ ok: status >= 200 && status < 300, status, text: () => Promise.resolve(body) });
  });
});

const on = (action, respond, url) => routes.push({ action, respond, url });

/* ------------------------------------------------------------------ XML helpers */

describe('sonosXml', () => {
  it('decodes exactly one level of entities and escapes symmetrically', () => {
    expect(decodeXml('a &amp;lt;b&amp;gt; &#39;c&#x27; &quot;d&quot;')).toBe('a &lt;b&gt; \'c\' "d"');
    const raw = `<x a="1">Tom & Jerry's "show"</x>`;
    expect(decodeXml(escapeXml(raw))).toBe(raw);
  });

  it('reads tags with attributes, empty and self-closing elements', () => {
    const xml = '<r><res protocolInfo="x">uri&amp;1</res><Empty></Empty><Self/></r>';
    expect(getTag(xml, 'res')).toBe('uri&1');
    expect(getTag(xml, 'Empty')).toBe('');
    expect(getTag(xml, 'Self')).toBe('');
    expect(getTag(xml, 'Missing')).toBeNull();
    // "res" must not match the r:resMD element.
    expect(getTag('<r:resMD>meta</r:resMD>', 'res')).toBeNull();
  });

  it('converts Sonos times', () => {
    expect(parseDuration('0:03:45')).toBe(225);
    expect(parseDuration('1:02:03')).toBe(3723);
    expect(parseDuration('NOT_IMPLEMENTED')).toBeNull();
    expect(parseDuration('')).toBeNull();
    expect(toSonosTime(3723)).toBe('01:02:03');
    expect(toSonosTime(-5)).toBe('00:00:00');
    expect(formatClock(225)).toBe('3:45');
    expect(formatClock(3723)).toBe('1:02:03');
    expect(formatClock(null)).toBe('--:--');
  });

  it('parses the zone group topology into visible rooms', () => {
    const groups = parseZoneGroupState(TOPOLOGY_XML);
    expect(groups).toHaveLength(2); // BOOST dropped
    const [bedroom, living] = groups; // sorted by coordinator name
    expect(bedroom).toMatchObject({ key: 'RINCON_BED01400', name: 'Bedroom' });
    expect(bedroom.coordinator.host).toBe('192.168.1.40:1400');
    expect(living.key).toBe('RINCON_ARC01400');
    expect(living.id).toBe('RINCON_ARC01400:1234567');
    expect(living.members.map((m) => m.name)).toEqual(['Living Room', 'Kitchen & Dining']);
    expect(living.members.map((m) => m.host)).toEqual(['192.168.1.20:1400', '192.168.1.30:1400']);
    expect(living.name).toBe('Living Room + 1');
  });

  it('parses favorites, keeping resMD as a ready-to-send DIDL string', () => {
    const [radio, playlist] = parseDidl(FAVORITES_DIDL);
    expect(radio).toMatchObject({
      kind: 'item',
      id: 'FV:2/1',
      title: 'Jazz FM',
      uri: 'x-sonosapi-stream:s1234?sid=254&flags=8224&sn=0',
      description: 'TuneIn Station',
      albumArtUri: 'https://cdn-radiotime-logos.tunein.com/s1234q.png',
    });
    expect(radio.resMD).toBe(FAVORITE_RADIO_META);
    expect(playlist.uri).toBe('x-rincon-cpcontainer:1006206cspotify%3aplaylist%3a37i9?sid=12&flags=8300&sn=1');
    expect(playlist.albumArtUri).toBe('/getaa?s=1&u=x-sonos-spotify%3a');
  });

  it('recognises Sonos device descriptions only', () => {
    const desc = '<root><device><deviceType>urn:schemas-upnp-org:device:ZonePlayer:1</deviceType>'
      + '<manufacturer>Sonos, Inc.</manufacturer><modelName>Sonos Arc</modelName>'
      + '<UDN>uuid:RINCON_ARC01400</UDN><roomName>Living Room</roomName></device></root>';
    expect(parseDeviceDescription(desc)).toEqual({
      uuid: 'RINCON_ARC01400',
      roomName: 'Living Room',
      modelName: 'Sonos Arc',
      displayName: '',
    });
    expect(parseDeviceDescription('<root><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType></device></root>')).toBeNull();
  });
});

/* ------------------------------------------------------------------ SOAP API */

const AVT = 'urn:schemas-upnp-org:service:AVTransport:1';
const ZGT = 'urn:schemas-upnp-org:service:ZoneGroupTopology:1';
const RC = 'urn:schemas-upnp-org:service:RenderingControl:1';
const CD = 'urn:schemas-upnp-org:service:ContentDirectory:1';

describe('sonosApi', () => {
  it('builds a well-formed, escaped SOAP envelope', () => {
    const body = sonos.buildSoapEnvelope(AVT, 'SetAVTransportURI', [
      ['InstanceID', 0],
      ['CurrentURI', 'x-sonosapi-stream:s1?sid=254&flags=1'],
      ['CurrentURIMetaData', '<DIDL-Lite/>'],
    ]);
    expect(body).toContain(`<u:SetAVTransportURI xmlns:u="${AVT}">`);
    expect(body).toContain('<InstanceID>0</InstanceID>');
    expect(body).toContain('<CurrentURI>x-sonosapi-stream:s1?sid=254&amp;flags=1</CurrentURI>');
    expect(body).toContain('<CurrentURIMetaData>&lt;DIDL-Lite/&gt;</CurrentURIMetaData>');
  });

  it('sends the SOAPACTION header to the right control URL', async () => {
    on('Play', { body: soapResponse('Play', AVT, '') });
    await sonos.play('192.168.1.20:1400');
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe('http://192.168.1.20:1400/MediaRenderer/AVTransport/Control');
    expect(options.method).toBe('POST');
    expect(options.headers.SOAPACTION).toBe(`"${AVT}#Play"`);
    expect(options.body).toContain('<Speed>1</Speed>');
  });

  it('turns UPnP faults into SonosError with a readable message', async () => {
    on('Next', {
      status: 500,
      body: '<s:Envelope><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring>'
        + '<detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>701</errorCode></UPnPError></detail>'
        + '</s:Fault></s:Body></s:Envelope>',
    });
    await expect(sonos.next('h:1400')).rejects.toMatchObject({ name: 'SonosError', code: 701, kind: 'sonos' });
  });

  it('reports unreachable speakers as network errors', async () => {
    await expect(sonos.play('10.0.0.9:1400')).rejects.toMatchObject({ name: 'SonosError', kind: 'network' });
  });

  it('reads the topology from GetZoneGroupState', async () => {
    on('GetZoneGroupState', { body: soapResponse('GetZoneGroupState', ZGT, `<ZoneGroupState>${escapeXml(TOPOLOGY_XML)}</ZoneGroupState>`) });
    const groups = await sonos.getZoneGroups('192.168.1.20:1400');
    expect(groups.map((g) => g.key)).toEqual(['RINCON_BED01400', 'RINCON_ARC01400']);
    expect(groups[1].members[1].name).toBe('Kitchen & Dining');
  });

  it('maps play modes both ways', () => {
    expect(sonos.decodePlayMode('SHUFFLE')).toEqual({ shuffle: true, repeat: 'all' });
    expect(sonos.decodePlayMode('REPEAT_ONE')).toEqual({ shuffle: false, repeat: 'one' });
    expect(sonos.decodePlayMode('UNKNOWN')).toEqual({ shuffle: false, repeat: 'off' });
    expect(sonos.encodePlayMode({ shuffle: true, repeat: 'off' })).toBe('SHUFFLE_NOREPEAT');
    expect(sonos.encodePlayMode({ shuffle: true, repeat: 'one' })).toBe('SHUFFLE_REPEAT_ONE');
    expect(sonos.encodePlayMode({ shuffle: false, repeat: 'all' })).toBe('REPEAT_ALL');
  });

  it('clamps volume and EQ values before sending', async () => {
    on('SetVolume', { body: soapResponse('SetVolume', RC, '') });
    on('SetBass', { body: soapResponse('SetBass', RC, '') });
    await sonos.setVolume('h:1400', 140.6);
    await sonos.setBass('h:1400', -14);
    expect(calls()[0].body).toContain('<DesiredVolume>100</DesiredVolume>');
    expect(calls()[0].body).toContain('<Channel>Master</Channel>');
    expect(calls()[1].body).toContain('<DesiredBass>-10</DesiredBass>');
  });

  it('formats and cancels the sleep timer', async () => {
    on('ConfigureSleepTimer', { body: soapResponse('ConfigureSleepTimer', AVT, '') });
    await sonos.setSleepTimer('h:1400', 45);
    await sonos.setSleepTimer('h:1400', 0);
    expect(calls()[0].body).toContain('<NewSleepTimerDuration>00:45:00</NewSleepTimerDuration>');
    expect(calls()[1].body).toContain('<NewSleepTimerDuration></NewSleepTimerDuration>');
  });

  it('groups and ungroups rooms', async () => {
    on('SetAVTransportURI', { body: soapResponse('SetAVTransportURI', AVT, '') });
    on('BecomeCoordinatorOfStandaloneGroup', { body: soapResponse('BecomeCoordinatorOfStandaloneGroup', AVT, '') });
    await sonos.joinGroup('192.168.1.40:1400', 'RINCON_ARC01400');
    await sonos.leaveGroup('192.168.1.30:1400');
    const [join, leave] = calls();
    expect(join.url).toBe('http://192.168.1.40:1400/MediaRenderer/AVTransport/Control');
    expect(join.body).toContain('<CurrentURI>x-rincon:RINCON_ARC01400</CurrentURI>');
    expect(leave.action).toBe('BecomeCoordinatorOfStandaloneGroup');
    expect(leave.url).toBe('http://192.168.1.30:1400/MediaRenderer/AVTransport/Control');
  });

  it('browses favorites from FV:2', async () => {
    on('Browse', { body: soapResponse('Browse', CD, `<Result>${escapeXml(FAVORITES_DIDL)}</Result><NumberReturned>2</NumberReturned><TotalMatches>2</TotalMatches><UpdateID>1</UpdateID>`) });
    const result = await sonos.getFavorites('h:1400');
    expect(calls()[0].body).toContain('<ObjectID>FV:2</ObjectID>');
    expect(result.total).toBe(2);
    expect(result.items.map((i) => i.title)).toEqual(['Jazz FM', 'Chill Mix']);
  });

  it('plays a station favorite directly with its metadata', async () => {
    on('SetAVTransportURI', { body: soapResponse('SetAVTransportURI', AVT, '') });
    on('Play', { body: soapResponse('Play', AVT, '') });
    const [radio] = parseDidl(FAVORITES_DIDL);
    expect(sonos.isQueueableFavorite(radio)).toBe(false);
    await sonos.playFavorite({ uuid: 'RINCON_ARC01400', host: '192.168.1.20:1400' }, radio);
    const [setUri, play] = calls();
    expect(setUri.action).toBe('SetAVTransportURI');
    expect(setUri.body).toContain('<CurrentURI>x-sonosapi-stream:s1234?sid=254&amp;flags=8224&amp;sn=0</CurrentURI>');
    // Metadata goes back escaped exactly once.
    expect(setUri.body).toContain(`<CurrentURIMetaData>${escapeXml(FAVORITE_RADIO_META)}</CurrentURIMetaData>`);
    expect(play.action).toBe('Play');
  });

  it('plays a playlist favorite through the queue', async () => {
    ['RemoveAllTracksFromQueue', 'AddURIToQueue', 'SetAVTransportURI', 'Seek', 'Play'].forEach((action) => (
      on(action, { body: soapResponse(action, AVT, '') })
    ));
    const [, playlist] = parseDidl(FAVORITES_DIDL);
    expect(sonos.isQueueableFavorite(playlist)).toBe(true);
    await sonos.playFavorite({ uuid: 'RINCON_ARC01400', host: '192.168.1.20:1400' }, playlist);
    const sequence = calls();
    expect(sequence.map((c) => c.action)).toEqual(['RemoveAllTracksFromQueue', 'AddURIToQueue', 'SetAVTransportURI', 'Seek', 'Play']);
    expect(sequence[1].body).toContain(`<EnqueuedURIMetaData>${escapeXml(FAVORITE_PLAYLIST_META)}</EnqueuedURIMetaData>`);
    expect(sequence[2].body).toContain('<CurrentURI>x-rincon-queue:RINCON_ARC01400#0</CurrentURI>');
    expect(sequence[3].body).toContain('<Unit>TRACK_NR</Unit><Target>1</Target>');
  });

  it('refuses favorites without a playable URI', async () => {
    await expect(sonos.playFavorite({ uuid: 'u', host: 'h:1400' }, { title: 'Shortcut', uri: '' }))
      .rejects.toMatchObject({ name: 'SonosError' });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------ now playing */

describe('buildNowPlaying', () => {
  const host = '192.168.1.20:1400';
  const trackMeta = {
    title: 'So What',
    creator: 'Miles Davis',
    album: 'Kind of Blue',
    albumArtUri: '/getaa?s=1&u=x-sonos-spotify',
    upnpClass: 'object.item.audioItem.musicTrack',
    streamContent: '',
  };

  it('describes a queue track with seekable progress', () => {
    const np = sonos.buildNowPlaying(
      host,
      'PLAYING',
      { track: 3, duration: 545, position: 61, uri: 'x-sonos-spotify:spotify%3atrack%3a1', meta: trackMeta },
      { uri: 'x-rincon-queue:RINCON_ARC01400#0', meta: null },
    );
    expect(np).toMatchObject({
      source: 'queue',
      title: 'So What',
      artist: 'Miles Davis',
      album: 'Kind of Blue',
      artUrl: 'http://192.168.1.20:1400/getaa?s=1&u=x-sonos-spotify',
      duration: 545,
      position: 61,
      queueTrack: 3,
      canSeek: true,
      canSkip: true,
      isLive: false,
    });
  });

  it('splits radio stream content into artist and title under the station name', () => {
    const np = sonos.buildNowPlaying(
      host,
      'PLAYING',
      { track: 1, duration: null, position: 12, uri: 'x-sonosapi-stream:s1234?sid=254', meta: { ...trackMeta, title: 'x', streamContent: 'Nina Simone - Feeling Good', albumArtUri: '' } },
      { uri: 'x-sonosapi-stream:s1234?sid=254', meta: { title: 'Jazz FM', albumArtUri: 'https://logo/jazz.png', upnpClass: 'object.item.audioItem.audioBroadcast' } },
    );
    expect(np).toMatchObject({
      source: 'radio',
      title: 'Feeling Good',
      artist: 'Nina Simone',
      album: 'Jazz FM',
      artUrl: 'https://logo/jazz.png',
      isLive: true,
      canSeek: false,
      canSkip: false,
      duration: null,
      position: null,
    });
  });

  it('shows the station while a stream is connecting', () => {
    const np = sonos.buildNowPlaying(
      host,
      'TRANSITIONING',
      { uri: 'x-rincon-mp3radio:http://stream', meta: { title: '', streamContent: 'ZPSTR_CONNECTING' } },
      { uri: 'x-rincon-mp3radio:http://stream', meta: { title: 'City Radio' } },
    );
    expect(np).toMatchObject({ source: 'radio', title: 'City Radio', artist: 'Connecting…' });
  });

  it('recognises TV, line-in and an idle player', () => {
    expect(sonos.buildNowPlaying(host, 'PLAYING', { uri: 'x-sonos-htastream:RINCON_ARC01400:spdif' }, { uri: '' }))
      .toMatchObject({ source: 'tv', title: 'TV', isLive: true });
    expect(sonos.buildNowPlaying(host, 'PLAYING', { uri: 'x-rincon-stream:RINCON_X' }, { uri: 'x-rincon-stream:RINCON_X' }))
      .toMatchObject({ source: 'linein', title: 'Line-In' });
    expect(sonos.buildNowPlaying(host, 'STOPPED', { uri: '' }, { uri: '' }))
      .toMatchObject({ source: 'none', title: '', artUrl: null, canSkip: false });
  });

  it('treats a cleared queue as nothing playing', () => {
    expect(sonos.buildNowPlaying(host, 'STOPPED', { uri: '' }, { uri: 'x-rincon-queue:RINCON_ARC01400#0', trackCount: 0 }))
      .toMatchObject({ source: 'none', title: '', canSkip: false });
  });

  it('combines the three transport calls in getNowPlaying', async () => {
    on('GetTransportInfo', { body: soapResponse('GetTransportInfo', AVT, '<CurrentTransportState>PAUSED_PLAYBACK</CurrentTransportState><CurrentTransportStatus>OK</CurrentTransportStatus><CurrentSpeed>1</CurrentSpeed>') });
    const didl = '<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/"><item id="-1" parentID="-1"><dc:title>So What</dc:title><dc:creator>Miles Davis</dc:creator><upnp:album>Kind of Blue</upnp:album></item></DIDL-Lite>';
    on('GetPositionInfo', { body: soapResponse('GetPositionInfo', AVT, `<Track>2</Track><TrackDuration>0:09:05</TrackDuration><TrackMetaData>${escapeXml(didl)}</TrackMetaData><TrackURI>x-file-cifs://nas/so-what.flac</TrackURI><RelTime>0:01:01</RelTime>`) });
    on('GetMediaInfo', { body: soapResponse('GetMediaInfo', AVT, '<NrTracks>12</NrTracks><CurrentURI>x-rincon-queue:RINCON_ARC01400#0</CurrentURI><CurrentURIMetaData></CurrentURIMetaData>') });
    const np = await sonos.getNowPlaying(host);
    expect(np).toMatchObject({
      transportState: 'PAUSED_PLAYBACK',
      source: 'queue',
      title: 'So What',
      artist: 'Miles Davis',
      duration: 545,
      position: 61,
      queueTrack: 2,
    });
  });
});

/* ------------------------------------------------------------------ discovery */

describe('sonosDiscovery', () => {
  const DEVICE_DESCRIPTION = '<root><device><deviceType>urn:schemas-upnp-org:device:ZonePlayer:1</deviceType>'
    + '<manufacturer>Sonos, Inc.</manufacturer><modelName>Sonos Era 100</modelName>'
    + '<UDN>uuid:RINCON_BED01400</UDN><roomName>Bedroom</roomName></device></root>';

  it('normalises addresses typed by the user', () => {
    expect(normalizeHost('192.168.1.40')).toBe('192.168.1.40:1400');
    expect(normalizeHost(' 192.168.1.40:1443 ')).toBe('192.168.1.40:1443');
    expect(normalizeHost('http://10.0.0.5/')).toBe('10.0.0.5:1400');
    expect(normalizeHost('192.168.1.400')).toBeNull();
    expect(normalizeHost('speaker.local')).toBeNull();
  });

  it('knows private ranges and builds the /24 scan list', () => {
    expect(isPrivateIpv4('192.168.1.7')).toBe(true);
    expect(isPrivateIpv4('172.20.0.1')).toBe(true);
    expect(isPrivateIpv4('10.1.2.3')).toBe(true);
    expect(isPrivateIpv4('8.8.8.8')).toBe(false);
    const list = buildScanList('192.168.1.7');
    expect(list).toHaveLength(253);
    expect(list).not.toContain('192.168.1.7');
    expect(list[0]).toBe('192.168.1.1');
    expect(list[list.length - 1]).toBe('192.168.1.254');
  });

  it('finds a speaker on the subnet and reports progress', async () => {
    on(null, { body: DEVICE_DESCRIPTION }, /^http:\/\/192\.168\.1\.40:1400\/xml\/device_description\.xml$/);
    const progress = jest.fn();
    const found = await scanForSonos('192.168.1.7', { onProgress: progress, concurrency: 16, timeoutMs: 200 });
    expect(found).toMatchObject({ host: '192.168.1.40:1400', roomName: 'Bedroom', modelName: 'Sonos Era 100' });
    expect(progress).toHaveBeenCalled();
  });

  it('resolves null when nothing answers', async () => {
    const found = await scanForSonos('192.168.1.7', { concurrency: 64, timeoutMs: 50 });
    expect(found).toBeNull();
  });

  it('discovers the household from a scan hit', async () => {
    NetInfo.fetch.mockResolvedValue({ type: 'wifi', details: { ipAddress: '192.168.1.7' } });
    on(null, { body: DEVICE_DESCRIPTION }, /^http:\/\/192\.168\.1\.40:1400\/xml\/device_description\.xml$/);
    on('GetZoneGroupState', { body: soapResponse('GetZoneGroupState', ZGT, `<ZoneGroupState>${escapeXml(TOPOLOGY_XML)}</ZoneGroupState>`) }, /192\.168\.1\.40:1400/);
    const result = await discoverSonos();
    expect(result.host).toBe('192.168.1.40:1400');
    expect(result.groups).toHaveLength(2);
  });

  it('asks for Wi-Fi when the phone is on mobile data', async () => {
    NetInfo.fetch.mockResolvedValue({ type: 'cellular', details: {} });
    await expect(discoverSonos()).rejects.toMatchObject({ kind: 'no-wifi' });
  });

  it('adds and removes speakers typed by the user', async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem('@one/sonos/knownHosts', JSON.stringify(['192.168.1.20:1400', '192.168.1.40:1400']));
    on(null, { body: DEVICE_DESCRIPTION }, /^http:\/\/192\.168\.1\.40:1400\/xml\/device_description\.xml$/);
    on(null, { body: DEVICE_DESCRIPTION }, /^http:\/\/192\.168\.1\.41:1400\/xml\/device_description\.xml$/);
    await addSpeakerByAddress('192.168.1.40');
    await addSpeakerByAddress('192.168.1.41');
    expect(await getManualHosts()).toEqual(['192.168.1.41:1400', '192.168.1.40:1400']);

    // Removing one address keeps the rest of what the app knows.
    await forgetHost('192.168.1.41:1400');
    expect(await getManualHosts()).toEqual(['192.168.1.40:1400']);
    expect(await getSavedHosts()).toEqual(['192.168.1.40:1400', '192.168.1.20:1400']);

    // Removing the connected system hides it from saved hosts and from the scan.
    await removeSpeakers(['192.168.1.40:1400', '192.168.1.20:1400']);
    expect(await getManualHosts()).toEqual([]);
    expect(await getSavedHosts()).toEqual([]);
    expect(await getIgnoredHosts()).toEqual(['192.168.1.40:1400', '192.168.1.20:1400']);
    // The scan skips removed speakers: .40 answers but .41 (forgotten, not removed) is found.
    const found = await scanForSonos('192.168.1.7', { exclude: await getIgnoredHosts(), concurrency: 1, timeoutMs: 50 });
    expect(found.host).toBe('192.168.1.41:1400');

    // Adding it back by IP un-hides it.
    await addSpeakerByAddress('192.168.1.40');
    expect(await getIgnoredHosts()).toEqual(['192.168.1.20:1400']);
    expect(await getSavedHosts()).toEqual(['192.168.1.40:1400']);

    // Remove all forgets every saved address; restore clears the hidden list.
    await removeSpeakers([], { all: true });
    expect(await getSavedHosts()).toEqual([]);
    expect(await getIgnoredHosts()).toEqual(['192.168.1.40:1400', '192.168.1.20:1400']);
    await restoreRemovedSpeakers();
    expect(await getIgnoredHosts()).toEqual([]);

    expect(displayHost('192.168.1.40:1400')).toBe('192.168.1.40');
    expect(displayHost('192.168.1.40:1401')).toBe('192.168.1.40:1401');
  });
});
