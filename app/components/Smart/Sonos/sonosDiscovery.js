/**
 * Finds Sonos players on the home network.
 *
 * 1. Speakers remembered from earlier sessions (and any added by IP) are asked for the
 *    household topology first, which is near-instant on a known network.
 * 2. Otherwise the phone's /24 subnet is probed on port 1400 for a Sonos device
 *    description. One hit is enough: any player returns the whole household topology.
 *
 * SSDP multicast would need a native UDP module; a bounded HTTP sweep works on both
 * platforms with what the app already ships.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NetworkInfo } from 'react-native-network-info';

import { SONOS_PORT, SonosError, getDeviceDescription, getZoneGroups } from './sonosApi';

const KNOWN_HOSTS_KEY = '@one/sonos/knownHosts';
const MANUAL_HOSTS_KEY = '@one/sonos/manualHosts';
const MAX_KNOWN_HOSTS = 32;

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)){3}$/;

export function isIpv4(value) {
  return IPV4.test(String(value || '').trim());
}

export function isPrivateIpv4(ip) {
  if (!isIpv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** "192.168.1.5" or "192.168.1.5:1400" -> "192.168.1.5:1400"; anything else -> null. */
export function normalizeHost(input) {
  const match = /^\s*(?:https?:\/\/)?([0-9.]+)(?::(\d{1,5}))?\/?\s*$/i.exec(String(input || ''));
  if (!match || !isIpv4(match[1])) return null;
  const port = match[2] ? Number(match[2]) : SONOS_PORT;
  if (!(port > 0 && port < 65536)) return null;
  return `${match[1]}:${port}`;
}

/** Every other address in the phone's /24, e.g. 192.168.1.1 … 192.168.1.254. */
export function buildScanList(ip) {
  if (!isIpv4(ip)) return [];
  const parts = ip.split('.');
  const prefix = parts.slice(0, 3).join('.');
  const own = Number(parts[3]);
  const list = [];
  for (let n = 1; n <= 254; n += 1) {
    if (n !== own) list.push(`${prefix}.${n}`);
  }
  return list;
}

async function readList(key) {
  try {
    const raw = await AsyncStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((h) => typeof h === 'string' && normalizeHost(h)) : [];
  } catch (_) {
    return [];
  }
}

async function writeList(key, list) {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(list));
  } catch (_) {
    // Cache only: discovery still works without it.
  }
}

/** Remembers the speakers of the current household so the next launch skips the scan. */
export async function rememberHosts(hosts) {
  const unique = [...new Set((hosts || []).map(normalizeHost).filter(Boolean))].slice(0, MAX_KNOWN_HOSTS);
  if (unique.length) await writeList(KNOWN_HOSTS_KEY, unique);
}

/** Addresses the user added by hand, newest first. */
export function getManualHosts() {
  return readList(MANUAL_HOSTS_KEY);
}

/**
 * Stops the app connecting to an address the user added. With `forgetHousehold` the
 * remembered addresses of the current system are dropped too, so the next search
 * starts fresh instead of reconnecting through them.
 */
export async function forgetHost(host, { forgetHousehold = false } = {}) {
  const target = normalizeHost(host);
  if (!target) return;
  const [manual, known] = await Promise.all([readList(MANUAL_HOSTS_KEY), readList(KNOWN_HOSTS_KEY)]);
  await writeList(MANUAL_HOSTS_KEY, manual.filter((h) => h !== target));
  await writeList(KNOWN_HOSTS_KEY, forgetHousehold ? [] : known.filter((h) => h !== target));
}

/** "192.168.1.40:1400" -> "192.168.1.40"; other ports are kept. */
export function displayHost(host) {
  return String(host || '').replace(new RegExp(`:${SONOS_PORT}$`), '');
}

export async function getSavedHosts() {
  const [manual, known] = await Promise.all([readList(MANUAL_HOSTS_KEY), readList(KNOWN_HOSTS_KEY)]);
  return [...new Set([...manual, ...known])];
}

/** Resolves with the first truthy result of fn(item), or null when none succeed. */
function firstSuccessful(items, fn) {
  return new Promise((resolve) => {
    if (!items.length) {
      resolve(null);
      return;
    }
    let pending = items.length;
    let settled = false;
    items.forEach((item) => {
      Promise.resolve()
        .then(() => fn(item))
        .then((result) => {
          if (result && !settled) {
            settled = true;
            resolve(result);
          }
        }, () => {})
        .finally(() => {
          pending -= 1;
          if (pending === 0 && !settled) {
            settled = true;
            resolve(null);
          }
        });
    });
  });
}

async function topologyFrom(host, timeoutMs) {
  const groups = await getZoneGroups(host, { timeoutMs });
  return groups.length ? { groups, host } : null;
}

// NetInfo throws at import time when its native module is missing (e.g. a build made
// before pods were installed), so it is loaded lazily and treated as optional.
function loadNetInfo() {
  try {
    // eslint-disable-next-line global-require
    const mod = require('@react-native-community/netinfo');
    return mod?.default || mod;
  } catch (_) {
    return null;
  }
}

export async function getLocalNetwork() {
  let ip = null;
  let type = null;
  try {
    const state = await loadNetInfo()?.fetch();
    type = state?.type || null;
    ip = state?.details?.ipAddress || null;
  } catch (_) {
    // NetInfo unavailable: fall back below.
  }
  if (!isIpv4(ip)) {
    try {
      ip = await NetworkInfo.getIPV4Address();
    } catch (_) {
      ip = null;
    }
  }
  return { ip: isIpv4(ip) ? ip : null, type };
}

/** Probes the /24 around `ip`; resolves with the first Sonos device description found. */
export function scanForSonos(ip, { signal = null, onProgress = null, concurrency = 40, timeoutMs = 1500 } = {}) {
  const candidates = buildScanList(ip);
  const total = candidates.length;
  const sweep = new AbortController();
  const onExternalAbort = () => sweep.abort();
  if (signal) {
    if (signal.aborted) sweep.abort();
    else signal.addEventListener?.('abort', onExternalAbort);
  }

  return new Promise((resolve) => {
    let nextIndex = 0;
    let checked = 0;
    let running = 0;
    let finished = false;

    const finish = (result) => {
      if (finished) return;
      finished = true;
      sweep.abort(); // cancel probes still in flight
      signal?.removeEventListener?.('abort', onExternalAbort);
      resolve(result);
    };

    const launch = () => {
      while (!finished && running < concurrency && nextIndex < total) {
        if (sweep.signal.aborted) {
          finish(null);
          return;
        }
        const candidate = candidates[nextIndex];
        nextIndex += 1;
        running += 1;
        getDeviceDescription(`${candidate}:${SONOS_PORT}`, { timeoutMs, signal: sweep.signal })
          .catch(() => null)
          .then((device) => {
            running -= 1;
            checked += 1;
            if (finished) return;
            onProgress?.({ checked, total });
            if (device) finish(device);
            else if (checked >= total) finish(null);
            else launch();
          });
      }
      if (!finished && total === 0) finish(null);
    };

    launch();
  });
}

/**
 * Resolves { groups, host } for the household, or null when no Sonos player answers.
 * Throws SonosError(kind 'no-wifi') when the phone is not on a local network.
 */
export async function discoverSonos({ signal = null, onProgress = null, onStage = null } = {}) {
  const saved = await getSavedHosts();
  if (saved.length) {
    onStage?.('saved');
    const fromSaved = await firstSuccessful(saved, (host) => topologyFrom(host, 2500));
    if (fromSaved) return fromSaved;
  }
  if (signal?.aborted) return null;

  const network = await getLocalNetwork();
  if (network.type === 'cellular' || !network.ip || !isPrivateIpv4(network.ip)) {
    throw new SonosError('Connect to your home Wi-Fi to find your Sonos speakers.', { kind: 'no-wifi' });
  }

  onStage?.('scan');
  const device = await scanForSonos(network.ip, { signal, onProgress });
  if (!device || signal?.aborted) return null;
  return topologyFrom(device.host, 5000);
}

/** Checks an address typed by the user and remembers it when it is a Sonos player. */
export async function addSpeakerByAddress(input) {
  const host = normalizeHost(input);
  if (!host) throw new SonosError('Enter an IP address such as 192.168.1.40.', { kind: 'input' });
  let device = null;
  try {
    device = await getDeviceDescription(host, { timeoutMs: 4000 });
  } catch (_) {
    device = null;
  }
  if (!device) {
    throw new SonosError('No Sonos speaker answered at that address.', { kind: 'network', host });
  }
  const manual = await readList(MANUAL_HOSTS_KEY);
  await writeList(MANUAL_HOSTS_KEY, [host, ...manual.filter((h) => h !== host)].slice(0, MAX_KNOWN_HOSTS));
  return device;
}
