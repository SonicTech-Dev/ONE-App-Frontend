/**
 * End-to-end check of the Sonos screen against a simulated household on the LAN:
 * the real hook, API layer and components, with only `fetch` faked.
 */
import 'react-native';
import React from 'react';
import { Alert, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('@react-navigation/native', () => {
  const ReactActual = jest.requireActual('react');
  return {
    useFocusEffect: (effect) => ReactActual.useEffect(effect, [effect]),
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: { fetch: jest.fn(() => Promise.resolve({ type: 'wifi', details: { ipAddress: '192.168.1.7' } })) },
}));
jest.mock('react-native-network-info', () => ({ NetworkInfo: { getIPV4Address: jest.fn() } }));
jest.mock('../app/components/Smart/ConnectedServices/externalApps', () => ({
  EXTERNAL_APPS: { sonos: { key: 'sonos', name: 'Sonos' } },
  openExternalApp: jest.fn(() => Promise.resolve('opened')),
}));

import { StoreContext } from '../app/context/StoreContext';
import SonosScreen from '../app/components/Smart/Sonos/SonosScreen';
import { escapeXml, getTag } from '../app/components/Smart/Sonos/sonosXml';

/* ------------------------------------------------------------------ simulated household */

const SPEAKERS = {
  ARC: { uuid: 'RINCON_ARC', ip: '192.168.1.20', name: 'Living Room', model: 'Sonos Arc' },
  KIT: { uuid: 'RINCON_KIT', ip: '192.168.1.30', name: 'Kitchen', model: 'Sonos One' },
  BED: { uuid: 'RINCON_BED', ip: '192.168.1.40', name: 'Bedroom', model: 'Sonos Era 100' },
};
const byIp = (ip) => Object.values(SPEAKERS).find((s) => s.ip === ip);
const byUuid = (uuid) => Object.values(SPEAKERS).find((s) => s.uuid === uuid);

const RADIO_META = '<DIDL-Lite><item id="R:0/0/0" parentID="R:0/0"><dc:title>Jazz FM</dc:title><upnp:class>object.item.audioItem.audioBroadcast</upnp:class></item></DIDL-Lite>';
const FAVORITES = '<DIDL-Lite>'
  + '<item id="FV:2/1" parentID="FV:2"><dc:title>Jazz FM</dc:title><res>x-sonosapi-stream:s1?sid=254&amp;flags=8224</res>'
  + `<r:description>TuneIn Station</r:description><r:resMD>${escapeXml(RADIO_META)}</r:resMD></item>`
  + '</DIDL-Lite>';
const TRACK_META = '<DIDL-Lite><item id="-1" parentID="-1"><dc:title>So What</dc:title><dc:creator>Miles Davis</dc:creator><upnp:album>Kind of Blue</upnp:album></item></DIDL-Lite>';
const QUEUE = '<DIDL-Lite>'
  + '<item id="Q:0/1" parentID="Q:0"><dc:title>So What</dc:title><dc:creator>Miles Davis</dc:creator><res>x-file-cifs://nas/1.flac</res></item>'
  + '<item id="Q:0/2" parentID="Q:0"><dc:title>Freddie Freeloader</dc:title><dc:creator>Miles Davis</dc:creator><res>x-file-cifs://nas/2.flac</res></item>'
  + '</DIDL-Lite>';

let house;
let log;

function resetHouse() {
  log = [];
  house = {
    coordinatorOf: { RINCON_ARC: 'RINCON_ARC', RINCON_KIT: 'RINCON_ARC', RINCON_BED: 'RINCON_BED' },
    transport: { RINCON_ARC: 'PLAYING', RINCON_BED: 'STOPPED' },
    media: { RINCON_ARC: 'queue', RINCON_BED: 'none' },
    volume: { RINCON_ARC: 30, RINCON_KIT: 20, RINCON_BED: 10 },
    mute: { RINCON_ARC: false, RINCON_KIT: false, RINCON_BED: false },
    playMode: { RINCON_ARC: 'NORMAL', RINCON_BED: 'NORMAL' },
  };
}

const respond = (action, inner = '') => (
  `<s:Envelope><s:Body><u:${action}Response xmlns:u="x">${inner}</u:${action}Response></s:Body></s:Envelope>`
);

function topologyXml() {
  const coordinators = [...new Set(Object.values(house.coordinatorOf))];
  const groups = coordinators.map((coord) => {
    const members = Object.keys(house.coordinatorOf).filter((u) => house.coordinatorOf[u] === coord);
    return `<ZoneGroup Coordinator="${coord}" ID="${coord}:1">${members.map((u) => {
      const s = byUuid(u);
      return `<ZoneGroupMember UUID="${u}" Location="http://${s.ip}:1400/xml/device_description.xml" ZoneName="${s.name}"/>`;
    }).join('')}</ZoneGroup>`;
  });
  return `<ZoneGroupState><ZoneGroups>${groups.join('')}</ZoneGroups></ZoneGroupState>`;
}

function handle(url, options = {}) {
  const ip = /^http:\/\/([\d.]+):1400/.exec(url)?.[1];
  const speaker = byIp(ip);
  if (!speaker) return Promise.reject(new TypeError('Network request failed'));
  if (url.endsWith('/xml/device_description.xml')) {
    return ok(`<root><device><deviceType>urn:schemas-upnp-org:device:ZonePlayer:1</deviceType><manufacturer>Sonos, Inc.</manufacturer><modelName>${speaker.model}</modelName><UDN>uuid:${speaker.uuid}</UDN><roomName>${speaker.name}</roomName></device></root>`);
  }
  const action = options.headers.SOAPACTION.replace(/"/g, '').split('#')[1];
  const arg = (name) => getTag(options.body, name);
  const me = speaker.uuid;
  const members = (coord) => Object.keys(house.coordinatorOf).filter((u) => house.coordinatorOf[u] === coord);
  log.push({ ip, action, body: options.body });

  switch (action) {
    case 'GetZoneGroupState': return ok(respond(action, `<ZoneGroupState>${escapeXml(topologyXml())}</ZoneGroupState>`));
    case 'GetTransportInfo': return ok(respond(action, `<CurrentTransportState>${house.transport[me] || 'STOPPED'}</CurrentTransportState>`));
    case 'GetPositionInfo':
      if (house.media[me] === 'queue') {
        return ok(respond(action, `<Track>1</Track><TrackDuration>0:09:05</TrackDuration><TrackMetaData>${escapeXml(TRACK_META)}</TrackMetaData><TrackURI>x-file-cifs://nas/1.flac</TrackURI><RelTime>0:01:00</RelTime>`));
      }
      if (house.media[me] === 'radio') {
        return ok(respond(action, '<Track>1</Track><TrackDuration>0:00:00</TrackDuration><TrackMetaData></TrackMetaData><TrackURI>x-sonosapi-stream:s1?sid=254&amp;flags=8224</TrackURI><RelTime>0:00:05</RelTime>'));
      }
      return ok(respond(action, '<Track>0</Track><TrackDuration>0:00:00</TrackDuration><TrackMetaData></TrackMetaData><TrackURI></TrackURI><RelTime>0:00:00</RelTime>'));
    case 'GetMediaInfo':
      if (house.media[me] === 'queue') return ok(respond(action, `<NrTracks>2</NrTracks><CurrentURI>x-rincon-queue:${me}#0</CurrentURI><CurrentURIMetaData></CurrentURIMetaData>`));
      if (house.media[me] === 'radio') return ok(respond(action, `<NrTracks>1</NrTracks><CurrentURI>x-sonosapi-stream:s1?sid=254&amp;flags=8224</CurrentURI><CurrentURIMetaData>${escapeXml(RADIO_META)}</CurrentURIMetaData>`));
      return ok(respond(action, '<NrTracks>0</NrTracks><CurrentURI></CurrentURI><CurrentURIMetaData></CurrentURIMetaData>'));
    case 'GetTransportSettings': return ok(respond(action, `<PlayMode>${house.playMode[me] || 'NORMAL'}</PlayMode>`));
    case 'SetPlayMode': house.playMode[me] = arg('NewPlayMode'); return ok(respond(action));
    case 'GetRemainingSleepTimerDuration': return ok(respond(action, '<RemainingSleepTimerDuration></RemainingSleepTimerDuration>'));
    case 'GetVolume': return ok(respond(action, `<CurrentVolume>${house.volume[me]}</CurrentVolume>`));
    case 'GetMute': return ok(respond(action, `<CurrentMute>${house.mute[me] ? 1 : 0}</CurrentMute>`));
    case 'GetGroupVolume': {
      const list = members(me);
      return ok(respond(action, `<CurrentVolume>${Math.round(list.reduce((s, u) => s + house.volume[u], 0) / list.length)}</CurrentVolume>`));
    }
    case 'GetGroupMute': return ok(respond(action, `<CurrentMute>${members(me).every((u) => house.mute[u]) ? 1 : 0}</CurrentMute>`));
    case 'SetMute': house.mute[me] = arg('DesiredMute') === '1'; return ok(respond(action));
    case 'SetGroupMute': members(me).forEach((u) => { house.mute[u] = arg('DesiredMute') === '1'; }); return ok(respond(action));
    case 'SetVolume': house.volume[me] = Number(arg('DesiredVolume')); return ok(respond(action));
    case 'SetGroupVolume': members(me).forEach((u) => { house.volume[u] = Number(arg('DesiredVolume')); }); return ok(respond(action));
    case 'Play': house.transport[me] = 'PLAYING'; return ok(respond(action));
    case 'Pause': house.transport[me] = 'PAUSED_PLAYBACK'; return ok(respond(action));
    case 'SetAVTransportURI': {
      const uri = arg('CurrentURI');
      if (uri.startsWith('x-rincon:')) {
        house.coordinatorOf[me] = uri.slice('x-rincon:'.length);
        delete house.transport[me];
      } else if (uri.startsWith('x-sonosapi-stream:')) {
        house.media[me] = 'radio';
      }
      return ok(respond(action));
    }
    case 'BecomeCoordinatorOfStandaloneGroup':
      house.coordinatorOf[me] = me;
      house.transport[me] = 'STOPPED';
      house.media[me] = 'none';
      return ok(respond(action));
    case 'Browse':
      if (arg('ObjectID') === 'FV:2') return ok(respond(action, `<Result>${escapeXml(FAVORITES)}</Result><NumberReturned>1</NumberReturned><TotalMatches>1</TotalMatches>`));
      return ok(respond(action, `<Result>${escapeXml(QUEUE)}</Result><NumberReturned>2</NumberReturned><TotalMatches>2</TotalMatches>`));
    case 'GetBass': return ok(respond(action, '<CurrentBass>2</CurrentBass>'));
    case 'GetTreble': return ok(respond(action, '<CurrentTreble>-1</CurrentTreble>'));
    case 'GetLoudness': return ok(respond(action, '<CurrentLoudness>1</CurrentLoudness>'));
    default:
      return ok(respond(action));
  }
}

function ok(body) {
  return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(body) });
}

/* ------------------------------------------------------------------ test helpers */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const textOf = (node) => {
  const children = Array.isArray(node.children) ? node.children : [];
  return children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
};

const allText = (root) => root.findAll((n) => n.type === Text).map(textOf);

async function waitFor(check, timeout = 4000) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeout) {
    try {
      const result = check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    // eslint-disable-next-line no-await-in-loop
    await act(async () => { await sleep(40); });
  }
  throw lastError || new Error('waitFor timed out');
}

const pressable = (root, label) => {
  const found = root.findAll((n) => n.props?.accessibilityLabel === label && typeof n.props.onPress === 'function');
  if (!found.length) throw new Error(`No pressable labelled "${label}"`);
  return found[0];
};

const press = async (root, label) => {
  await act(async () => {
    pressable(root, label).props.onPress();
  });
};

/* ------------------------------------------------------------------ the test */

jest.setTimeout(20000);

beforeEach(async () => {
  resetHouse();
  global.fetch = jest.fn(handle);
  await AsyncStorage.clear();
});

it('discovers the household and controls playback, volume, grouping and favorites', async () => {
  await AsyncStorage.setItem('@one/sonos/knownHosts', JSON.stringify(['192.168.1.20:1400']));
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };

  let tree;
  await act(async () => {
    tree = renderer.create(
      <StoreContext.Provider value={{}}>
        <SonosScreen navigation={navigation} />
      </StoreContext.Provider>,
    );
  });
  const root = tree.root;

  try {
    // Rooms appear and the playing room (Living Room) is opened rather than idle Bedroom.
    await waitFor(() => allText(root).includes('Miles Davis · Kind of Blue'));
    const texts = allText(root);
    expect(texts).toContain('3 rooms · Home Wi-Fi');
    expect(texts).toContain('Living Room');
    expect(texts).toContain('Bedroom');
    expect(texts).toContain('+ Kitchen');
    expect(texts).toContain('Living Room, Kitchen');

    // Group volume is the average of Living Room (30) and Kitchen (20).
    await waitFor(() => allText(root).includes('25'));

    // Pause from the hero card goes to the coordinator.
    await press(root, 'Pause');
    expect(house.transport.RINCON_ARC).toBe('PAUSED_PLAYBACK');
    await waitFor(() => pressable(root, 'Play'));

    // Shuffle toggles the coordinator's play mode.
    await press(root, 'Shuffle off');
    expect(house.playMode.RINCON_ARC).toBe('SHUFFLE_NOREPEAT');

    // Group mute is sent to the coordinator.
    await press(root, 'Mute');
    expect(house.mute.RINCON_ARC && house.mute.RINCON_KIT).toBe(true);
    expect(log.some((c) => c.action === 'SetGroupMute' && c.ip === '192.168.1.20')).toBe(true);
    await waitFor(() => pressable(root, 'Unmute'));

    // Per-room volume sheet lists both rooms.
    await press(root, 'Room volumes');
    await waitFor(() => pressable(root, 'Mute Kitchen'));
    await press(root, 'Mute Kitchen');
    expect(log.some((c) => c.action === 'SetMute' && c.ip === '192.168.1.30')).toBe(true);

    // Group Bedroom into the Living Room group.
    await press(root, 'Group rooms');
    await waitFor(() => allText(root).includes('Choose the rooms that play together with Living Room. Rooms you add switch to this music.'));
    const bedroomCheckbox = root.findAll((n) => n.props?.accessibilityRole === 'checkbox' && typeof n.props.onPress === 'function'
      && n.findAll((c) => c.type === Text && textOf(c) === 'Bedroom').length > 0)[0];
    await act(async () => { bedroomCheckbox.props.onPress(); });
    const done = root.findAll((n) => typeof n.props?.onPress === 'function'
      && n.findAll((c) => c.type === Text && textOf(c) === 'Done').length > 0)[0];
    await act(async () => { done.props.onPress(); });
    await waitFor(() => house.coordinatorOf.RINCON_BED === 'RINCON_ARC');
    expect(log.find((c) => c.action === 'SetAVTransportURI' && c.ip === '192.168.1.40').body)
      .toContain('<CurrentURI>x-rincon:RINCON_ARC</CurrentURI>');
    await waitFor(() => allText(root).includes('+ Bedroom, Kitchen'));
    expect(allText(root)).toContain('3 rooms · Home Wi-Fi');

    // Play a favorite in the selected group.
    await waitFor(() => pressable(root, 'Play Jazz FM'));
    await press(root, 'Play Jazz FM');
    await waitFor(() => house.media.RINCON_ARC === 'radio');
    const setUri = log.filter((c) => c.action === 'SetAVTransportURI' && c.ip === '192.168.1.20').pop();
    expect(setUri.body).toContain('x-sonosapi-stream:s1?sid=254&amp;flags=8224');
    await waitFor(() => allText(root).includes('LIVE RADIO'));
    expect(house.transport.RINCON_ARC).toBe('PLAYING');
    expect(allText(root)).toContain('Jazz FM');
  } finally {
    await act(async () => { tree.unmount(); });
  }
});

it('opens on the first room when nothing is playing and lets the user switch rooms', async () => {
  house.transport.RINCON_ARC = 'STOPPED';
  house.media.RINCON_ARC = 'none';
  await AsyncStorage.setItem('@one/sonos/knownHosts', JSON.stringify(['192.168.1.40:1400']));
  let tree;
  await act(async () => {
    tree = renderer.create(
      <StoreContext.Provider value={{}}>
        <SonosScreen navigation={{ goBack: jest.fn() }} />
      </StoreContext.Provider>,
    );
  });
  const root = tree.root;
  try {
    await waitFor(() => allText(root).includes('Nothing playing'));
    // Bedroom (alphabetically first) is the hero; its volume is 10.
    await waitFor(() => allText(root).includes('10'));
    const livingCard = root.findAll((n) => typeof n.props?.accessibilityLabel === 'string'
      && n.props.accessibilityLabel.startsWith('Living Room, Kitchen.') && typeof n.props.onPress === 'function')[0];
    await act(async () => { livingCard.props.onPress(); });
    await waitFor(() => allText(root).includes('Living Room, Kitchen') && allText(root).includes('25'));

    // Sound tab reads the speaker EQ.
    const soundTab = root.findAll((n) => n.props?.accessibilityRole === 'tab' && typeof n.props.onPress === 'function'
      && n.findAll((c) => c.type === Text && textOf(c) === 'Sound').length > 0)[0];
    await act(async () => { soundTab.props.onPress(); });
    await waitFor(() => allText(root).includes('+2') && allText(root).includes('-1'));

    // Queue tab lists the coordinator's queue and plays the chosen track.
    const queueTab = root.findAll((n) => n.props?.accessibilityRole === 'tab' && typeof n.props.onPress === 'function'
      && n.findAll((c) => c.type === Text && textOf(c) === 'Queue').length > 0)[0];
    await act(async () => { queueTab.props.onPress(); });
    await waitFor(() => allText(root).includes('2 tracks'));
    await press(root, 'Play Freddie Freeloader');
    const queueCalls = log.filter((c) => c.ip === '192.168.1.20').map((c) => c.action);
    expect(queueCalls.slice(-3)).toEqual(['SetAVTransportURI', 'Seek', 'Play']);
    const seekCall = log.filter((c) => c.action === 'Seek').pop();
    expect(seekCall.body).toContain('<Unit>TRACK_NR</Unit><Target>2</Target>');
  } finally {
    await act(async () => { tree.unmount(); });
  }
});

it('removes speakers so they stay gone, and can show them again', async () => {
  await AsyncStorage.setItem('@one/sonos/manualHosts', JSON.stringify(['192.168.1.40:1400']));
  await AsyncStorage.setItem('@one/sonos/knownHosts', JSON.stringify(['192.168.1.40:1400', '192.168.1.20:1400']));
  const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const confirm = async (buttonText) => {
    const button = alertSpy.mock.calls[alertSpy.mock.calls.length - 1][2].find((b) => b.text === buttonText);
    await act(async () => { await button.onPress(); });
  };
  let tree;
  await act(async () => {
    tree = renderer.create(
      <StoreContext.Provider value={{}}>
        <SonosScreen navigation={{ goBack: jest.fn() }} />
      </StoreContext.Provider>,
    );
  });
  const root = tree.root;
  try {
    await waitFor(() => allText(root).includes('3 rooms · Home Wi-Fi'));
    await press(root, 'Manage speakers');
    await waitFor(() => allText(root).includes('Added by you') && allText(root).includes('Connected rooms'));
    expect(allText(root)).toEqual(expect.arrayContaining(['192.168.1.40', 'Living Room', 'Kitchen', 'Bedroom']));

    // Removing the address of the connected system removes the whole system...
    await press(root, 'Remove 192.168.1.40');
    expect(alertSpy).toHaveBeenLastCalledWith(
      'Remove 192.168.1.40?',
      'Bedroom, Kitchen and Living Room will be removed from the app and not found automatically. You can add them back by IP.',
      expect.any(Array),
    );
    await confirm('Remove');
    await waitFor(() => allText(root).includes('No Sonos speakers found'));
    expect(JSON.parse(await AsyncStorage.getItem('@one/sonos/manualHosts'))).toEqual([]);

    // ...and it stays gone when searching again, although the speakers still answer.
    const searchAgain = root.findAll((n) => typeof n.props?.onPress === 'function'
      && n.findAll((c) => c.type === Text && textOf(c) === 'Search again').length > 0)[0];
    await act(async () => { searchAgain.props.onPress(); });
    await waitFor(() => allText(root).includes('No Sonos speakers found'), 15000);
    expect(allText(root)).toContain('Show 3 removed speakers again');

    // Showing them again brings the system back.
    const restore = root.findAll((n) => typeof n.props?.onPress === 'function'
      && n.findAll((c) => c.type === Text && textOf(c) === 'Show 3 removed speakers again').length > 0)[0];
    await act(async () => { restore.props.onPress(); });
    await waitFor(() => allText(root).includes('3 rooms · Home Wi-Fi'), 15000);

    // Remove all clears everything.
    await press(root, 'Manage speakers');
    await waitFor(() => pressable(root, 'Remove all speakers'));
    await press(root, 'Remove all speakers');
    expect(alertSpy.mock.calls[alertSpy.mock.calls.length - 1][0]).toBe('Remove all speakers?');
    await confirm('Remove all');
    await waitFor(() => allText(root).includes('No Sonos speakers found'));
    expect(JSON.parse(await AsyncStorage.getItem('@one/sonos/knownHosts'))).toEqual([]);
    expect(JSON.parse(await AsyncStorage.getItem('@one/sonos/ignoredHosts')).sort())
      .toEqual(['192.168.1.20:1400', '192.168.1.30:1400', '192.168.1.40:1400']);
  } finally {
    alertSpy.mockRestore();
    await act(async () => { tree.unmount(); });
  }
});

it('shows the empty state when nothing answers', async () => {
  global.fetch = jest.fn(() => Promise.reject(new TypeError('Network request failed')));
  let tree;
  await act(async () => {
    tree = renderer.create(
      <StoreContext.Provider value={{}}>
        <SonosScreen navigation={{ goBack: jest.fn() }} />
      </StoreContext.Provider>,
    );
  });
  try {
    await waitFor(() => allText(tree.root).includes('No Sonos speakers found'), 15000);
    expect(allText(tree.root)).toContain('Add speaker by IP');
  } finally {
    await act(async () => { tree.unmount(); });
  }
});
