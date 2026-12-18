/**
 * Opt-in live test: starts tools/sonos-simulator.js and drives the real Sonos screen
 * against it over real HTTP, including the network scan. Needs ports 1400-1402 free
 * and a LAN connection, so it is skipped unless asked for:
 *
 *   SONOS_SIM=1 npx jest sonosSimulator        (PowerShell: $env:SONOS_SIM=1; npx jest sonosSimulator)
 */
import 'react-native';
import React from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';

const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ENABLED = !!process.env.SONOS_SIM;
const lanIp = Object.values(os.networkInterfaces()).flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i.address)
  .sort((a, b) => Number(/^(10\.|192\.168\.|172\.)/.test(b)) - Number(/^(10\.|192\.168\.|172\.)/.test(a)))[0] || '127.0.0.1';
const parts = lanIp.split('.');
const phoneIp = `${parts.slice(0, 3).join('.')}.${parts[3] === '250' ? 251 : 250}`;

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
  default: { fetch: jest.fn(() => Promise.resolve({ type: 'wifi', details: { ipAddress: global.__PHONE_IP__ } })) },
}));
jest.mock('react-native-network-info', () => ({ NetworkInfo: { getIPV4Address: jest.fn() } }));
jest.mock('../app/components/Smart/ConnectedServices/externalApps', () => ({
  EXTERNAL_APPS: { sonos: { key: 'sonos', name: 'Sonos' } },
  openExternalApp: jest.fn(() => Promise.resolve('opened')),
}));

import { StoreContext } from '../app/context/StoreContext';
import SonosScreen from '../app/components/Smart/Sonos/SonosScreen';
import { clearQueue, getNowPlaying } from '../app/components/Smart/Sonos/sonosApi';

function httpFetch(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const abortError = () => Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const req = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: opts.method || 'GET', headers: opts.headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text: () => Promise.resolve(body) });
      });
    });
    req.on('error', () => reject(new TypeError('Network request failed')));
    if (opts.signal) {
      if (opts.signal.aborted) { req.destroy(); reject(abortError()); return; }
      opts.signal.addEventListener('abort', () => { req.destroy(); reject(abortError()); });
    }
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const textOf = (node) => (Array.isArray(node.children) ? node.children : [])
  .map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
const allText = (root) => root.findAll((n) => n.type === Text).map(textOf);
async function waitFor(check, timeout = 10000) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeout) {
    try { const r = check(); if (r) return r; } catch (e) { lastError = e; }
    // eslint-disable-next-line no-await-in-loop
    await act(async () => { await sleep(100); });
  }
  throw lastError || new Error('waitFor timed out');
}
const pressable = (root, label) => {
  const found = root.findAll((n) => n.props?.accessibilityLabel === label && typeof n.props.onPress === 'function');
  if (!found.length) throw new Error(`No pressable labelled "${label}"`);
  return found[0];
};
const press = async (root, label) => { await act(async () => { pressable(root, label).props.onPress(); }); };
const pressText = async (root, text, role) => {
  const node = root.findAll((n) => typeof n.props?.onPress === 'function' && (!role || n.props.accessibilityRole === role)
    && n.findAll((c) => c.type === Text && textOf(c) === text).length > 0)[0];
  if (!node) throw new Error(`No pressable with text ${text}`);
  await act(async () => { node.props.onPress(); });
};

jest.setTimeout(90000);
let sim;
const originalFetch = global.fetch;

beforeAll(async () => {
  if (!ENABLED) return;
  global.__PHONE_IP__ = phoneIp;
  global.fetch = httpFetch;
  sim = spawn(process.execPath, [path.join(__dirname, '..', 'tools', 'sonos-simulator.js')], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    let out = '';
    sim.stdout.on('data', (d) => { out += d; process.stdout.write(`[sim] ${d}`); if (out.includes('Sonos simulator running')) resolve(); });
    sim.stderr.on('data', (d) => process.stdout.write(`[sim:err] ${d}`));
    sim.on('exit', (code) => reject(new Error(`simulator exited ${code}: ${out}`)));
  });
  await AsyncStorage.clear();
});
afterAll(() => {
  sim?.kill();
  global.fetch = originalFetch;
});

(ENABLED ? it : it.skip)('finds the simulator by scanning and controls it end to end', async () => {
  let tree;
  await act(async () => {
    tree = renderer.create(<StoreContext.Provider value={{}}><SonosScreen navigation={{ goBack: jest.fn() }} /></StoreContext.Provider>);
  });
  const root = tree.root;
  const dump = () => console.log(allText(root).join(' | '));
  try {
    await waitFor(() => allText(root).includes('Glass Pier'), 45000);
    expect(allText(root)).toContain('Harbor Lights · Neon Coastline');
    expect(allText(root)).toContain('3 rooms · Home Wi-Fi');
    expect(allText(root)).toContain('Living Room, Kitchen');

    await press(root, 'Next');
    await waitFor(() => allText(root).includes('Night Ferry'));

    await press(root, 'Pause');
    await waitFor(() => pressable(root, 'Play'));

    await press(root, 'Group rooms');
    await waitFor(() => allText(root).some((t) => t.startsWith('Choose the rooms')));
    const bedroom = root.findAll((n) => n.props?.accessibilityRole === 'checkbox' && typeof n.props.onPress === 'function'
      && n.findAll((c) => c.type === Text && textOf(c) === 'Bedroom').length > 0)[0];
    await act(async () => { bedroom.props.onPress(); });
    await pressText(root, 'Done');
    await waitFor(() => allText(root).includes('+ Bedroom, Kitchen'), 15000);

    await waitFor(() => pressable(root, 'Play Quiet Hours'));
    await press(root, 'Play Quiet Hours');
    await waitFor(() => allText(root).includes('Kettle Song'));
    expect(allText(root)).toContain('Lena Marsh · Quiet Hours');
    await waitFor(() => pressable(root, 'Pause'));

    await pressText(root, 'Queue', 'tab');
    await waitFor(() => allText(root).includes('4 tracks'));
    await press(root, 'Play Window Seat');
    await waitFor(() => allText(root).filter((t) => t === 'Window Seat').length >= 2);

    await act(async () => { await clearQueue(`${lanIp}:1400`); });
    await waitFor(() => allText(root).includes('Nothing playing'));

    await pressText(root, 'Favorites', 'tab');
    await waitFor(() => pressable(root, 'Play ONE Radio Jazz'));
    await press(root, 'Play ONE Radio Jazz');
    await waitFor(() => allText(root).includes('LIVE RADIO'));
    await waitFor(() => allText(root).some((t) => t.includes('ONE Radio Jazz')));
  } catch (e) {
    dump();
    console.log('Simulator state:', JSON.stringify(await getNowPlaying(`${lanIp}:1400`).catch(() => null)));
    throw e;
  } finally {
    await act(async () => { tree.unmount(); });
  }
});
