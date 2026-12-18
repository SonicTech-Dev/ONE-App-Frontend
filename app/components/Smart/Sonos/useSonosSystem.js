import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';

import * as sonos from './sonosApi';
import {
  addSpeakerByAddress, discoverSonos, displayHost, forgetHost, getIgnoredHosts, getManualHosts,
  rememberHosts, removeSpeakers, restoreRemovedSpeakers,
} from './sonosDiscovery';

const POLL_MS = 2500;
const ALL_GROUPS_EVERY_TICKS = 3; // other rooms refresh every ~7.5 s, the selected one every tick
const TOPOLOGY_EVERY_TICKS = 8; // regroups made from other controllers show up within ~20 s
const HOLD_MS = 2500; // how long an optimistic value wins over polled values
const DEFAULT_PLAY_MODE = { shuffle: false, repeat: 'off' };
const REPEAT_CYCLE = { off: 'all', all: 'one', one: 'off' };

const settle = (promises) => Promise.all(promises.map((p) => p.then(() => null, (error) => error)));

/**
 * Serialises sends for one control (e.g. a volume slider) and drops intermediate values:
 * at most one request in flight, and the latest value always wins.
 */
function createLatestSender(send, onError) {
  let busy = false;
  let pending = null;
  const run = async (payload) => {
    if (busy) {
      pending = payload;
      return;
    }
    busy = true;
    try {
      await send(payload);
    } catch (error) {
      onError(error);
    } finally {
      busy = false;
      if (pending) {
        const nextPayload = pending;
        pending = null;
        run(nextPayload);
      }
    }
  };
  return run;
}

/**
 * State and actions for the household's Sonos system, controlled over the local network.
 *
 * phase: 'discovering' | 'ready' | 'empty' ('empty' carries `problem` when the search
 * could not run, e.g. not on Wi-Fi).
 */
export default function useSonosSystem() {
  const [phase, setPhase] = useState('discovering');
  const [stage, setStage] = useState('saved');
  const [problem, setProblem] = useState(null);
  const [scanProgress, setScanProgress] = useState(null);
  const [groups, setGroups] = useState([]);
  const [selectedKey, setSelectedKey] = useState(null);
  const [statuses, setStatuses] = useState({});
  const [detail, setDetail] = useState(null);
  const [models, setModels] = useState({});
  const [favorites, setFavorites] = useState({ items: [], total: 0, loading: false, loaded: false, error: null });
  const [queue, setQueue] = useState({ key: null, items: [], total: 0, loading: false, loaded: false, error: null });
  const [notice, setNotice] = useState(null);
  const [manualHosts, setManualHosts] = useState([]);
  const [removedCount, setRemovedCount] = useState(0);

  const mountedRef = useRef(true);
  const phaseRef = useRef(phase);
  const groupsRef = useRef([]);
  const selectedKeyRef = useRef(null);
  const statusesRef = useRef({});
  const detailRef = useRef(null);
  const holdsRef = useRef({});
  const sendersRef = useRef(new Map());
  const discoverAbortRef = useRef(null);
  const topologyFailuresRef = useRef(0);
  const modelRequestedRef = useRef(new Set());
  const noticeTimerRef = useRef(null);
  const appStateRef = useRef(AppState.currentState);
  const pollTimersRef = useRef(new Set());
  const initialPickDoneRef = useRef(false);
  const userPickedRef = useRef(false);

  phaseRef.current = phase;
  statusesRef.current = statuses;
  detailRef.current = detail;

  useEffect(() => {
    mountedRef.current = true;
    const sub = AppState.addEventListener('change', (state) => {
      appStateRef.current = state;
    });
    const timers = pollTimersRef.current;
    return () => {
      mountedRef.current = false;
      sub.remove();
      discoverAbortRef.current?.abort();
      clearTimeout(noticeTimerRef.current);
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

  /* ---------------------------------------------------------------- helpers */

  const showNotice = useCallback((message, tone = 'error') => {
    if (!mountedRef.current || !message) return;
    clearTimeout(noticeTimerRef.current);
    setNotice({ id: Date.now(), message, tone });
    noticeTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setNotice(null);
    }, 3500);
  }, []);

  const reportError = useCallback((error, fallback = 'Something went wrong talking to Sonos.') => {
    console.warn('[Sonos]', error?.action || '', error?.message || error);
    showNotice(error?.message || fallback, 'error');
  }, [showNotice]);

  const hold = (field, ms = HOLD_MS) => {
    holdsRef.current[field] = Date.now() + ms;
  };
  const release = (field) => {
    delete holdsRef.current[field];
  };
  const isHeld = (field) => (holdsRef.current[field] || 0) > Date.now();

  const getGroup = (key = selectedKeyRef.current) => groupsRef.current.find((g) => g.key === key) || null;

  const findMember = (uuid) => {
    for (const group of groupsRef.current) {
      const member = group.members.find((m) => m.uuid === uuid);
      if (member) return member;
    }
    return null;
  };

  const getSender = (id, send) => {
    let sender = sendersRef.current.get(id);
    if (!sender) {
      sender = createLatestSender(send, (error) => reportError(error));
      sendersRef.current.set(id, sender);
    }
    return sender;
  };

  const schedule = (fn, ms) => {
    const timer = setTimeout(() => {
      pollTimersRef.current.delete(timer);
      if (mountedRef.current) fn();
    }, ms);
    pollTimersRef.current.add(timer);
  };

  const patchStatus = (key, patch) => {
    setStatuses((prev) => ({ ...prev, [key]: { ...(prev[key] || {}), ...patch } }));
  };

  const patchDetail = (key, updater) => {
    setDetail((prev) => (prev && prev.key === key ? { ...prev, ...updater(prev) } : prev));
  };

  /* ---------------------------------------------------------------- topology */

  const fetchModels = useCallback((nextGroups) => {
    nextGroups.forEach((group) => group.members.forEach((member) => {
      if (modelRequestedRef.current.has(member.uuid)) return;
      modelRequestedRef.current.add(member.uuid);
      sonos.getDeviceDescription(member.host)
        .then((device) => {
          if (device?.modelName && mountedRef.current) {
            setModels((prev) => ({ ...prev, [member.uuid]: device.modelName }));
          }
        })
        .catch(() => modelRequestedRef.current.delete(member.uuid));
    }));
  }, []);

  const applyTopology = useCallback((nextGroups) => {
    groupsRef.current = nextGroups;
    setGroups(nextGroups);

    // Keep the selection on the same room even when its group is merged or split.
    const current = selectedKeyRef.current;
    let nextKey = null;
    if (current) {
      const same = nextGroups.find((g) => g.key === current);
      const containing = nextGroups.find((g) => g.members.some((m) => m.uuid === current));
      nextKey = (same || containing)?.key || null;
    }
    if (!nextKey && nextGroups.length) nextKey = nextGroups[0].key;
    if (nextKey !== current) {
      selectedKeyRef.current = nextKey;
      setSelectedKey(nextKey);
    }

    rememberHosts(nextGroups.flatMap((g) => g.members.map((m) => m.host)));
    fetchModels(nextGroups);
  }, [fetchModels]);

  const discover = useCallback(async () => {
    discoverAbortRef.current?.abort();
    const controller = new AbortController();
    discoverAbortRef.current = controller;
    const stillCurrent = () => mountedRef.current && !controller.signal.aborted;

    phaseRef.current = 'discovering';
    setPhase('discovering');
    setStage('saved');
    setProblem(null);
    setScanProgress(null);
    try {
      const result = await discoverSonos({
        signal: controller.signal,
        onStage: (next) => stillCurrent() && setStage(next),
        onProgress: (progress) => stillCurrent() && setScanProgress(progress),
      });
      if (!stillCurrent()) return;
      if (!result) {
        phaseRef.current = 'empty';
        setPhase('empty');
        return;
      }
      topologyFailuresRef.current = 0;
      applyTopology(result.groups);
      phaseRef.current = 'ready';
      setPhase('ready');
    } catch (error) {
      if (!stillCurrent()) return;
      setProblem({ kind: error?.kind || 'error', message: error?.message || 'Unable to search for Sonos speakers.' });
      phaseRef.current = 'empty';
      setPhase('empty');
    }
  }, [applyTopology]);

  useEffect(() => {
    discover();
  }, [discover]);

  const refreshTopology = useCallback(async () => {
    const selected = getGroup();
    const hosts = [
      ...(selected ? [selected.coordinator.host] : []),
      ...groupsRef.current.flatMap((g) => g.members.map((m) => m.host)),
    ];
    const candidates = [...new Set(hosts)].slice(0, 4);
    for (const host of candidates) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const next = await sonos.getZoneGroups(host, { timeoutMs: 4000 });
        if (next.length) {
          if (!mountedRef.current) return true;
          topologyFailuresRef.current = 0;
          applyTopology(next);
          return true;
        }
      } catch (_) {
        // Try the next speaker.
      }
    }
    topologyFailuresRef.current += 1;
    if (topologyFailuresRef.current >= 2 && mountedRef.current && phaseRef.current === 'ready') {
      showNotice('Lost connection to your speakers. Searching again…');
      discover();
    }
    return false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyTopology, discover, showNotice]);

  /* ---------------------------------------------------------------- polling */

  const pollGroupStatus = useCallback(async (group) => {
    try {
      const nowPlaying = await sonos.getNowPlaying(group.coordinator.host);
      if (!mountedRef.current) return null;
      setStatuses((prev) => {
        const previous = prev[group.key];
        const keepTransport = previous && isHeld(`transport:${group.key}`);
        const keepPosition = previous && isHeld(`position:${group.key}`);
        return {
          ...prev,
          [group.key]: {
            ...nowPlaying,
            transportState: keepTransport ? previous.transportState : nowPlaying.transportState,
            position: keepPosition ? previous.position : nowPlaying.position,
            updatedAt: keepPosition ? previous.updatedAt : Date.now(),
            reachable: true,
          },
        };
      });
      return nowPlaying;
    } catch (_) {
      if (!mountedRef.current) return null;
      setStatuses((prev) => (prev[group.key] ? { ...prev, [group.key]: { ...prev[group.key], reachable: false } } : prev));
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pollStatuses = useCallback(async (includeAll) => {
    const targets = includeAll ? groupsRef.current : [getGroup()].filter(Boolean);
    const results = await Promise.all(targets.map(pollGroupStatus));

    // First full sweep: open on a room that is actually playing, unless the user already chose one.
    if (includeAll && !initialPickDoneRef.current && targets.length && mountedRef.current) {
      initialPickDoneRef.current = true;
      if (!userPickedRef.current) {
        const isPlaying = (np) => np && (np.transportState === 'PLAYING' || np.transportState === 'TRANSITIONING');
        const selectedIndex = targets.findIndex((g) => g.key === selectedKeyRef.current);
        if (!isPlaying(results[selectedIndex])) {
          const playingIndex = results.findIndex(isPlaying);
          if (playingIndex >= 0) {
            selectedKeyRef.current = targets[playingIndex].key;
            setSelectedKey(targets[playingIndex].key);
          }
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pollGroupStatus]);

  const pollDetail = useCallback(async () => {
    const group = getGroup();
    if (!group) return;
    const { key, coordinator } = group;
    const multi = group.members.length > 1;
    try {
      const [volume, muted, playMode, sleepSeconds, memberStates] = await Promise.all([
        multi ? sonos.getGroupVolume(coordinator.host) : sonos.getVolume(coordinator.host),
        multi ? sonos.getGroupMute(coordinator.host) : sonos.getMute(coordinator.host),
        sonos.getPlayMode(coordinator.host).catch(() => null),
        sonos.getSleepTimer(coordinator.host).catch(() => null),
        Promise.all(group.members.map(async (member) => {
          try {
            const [memberVolume, memberMuted] = await Promise.all([
              sonos.getVolume(member.host),
              sonos.getMute(member.host),
            ]);
            return [member.uuid, { volume: memberVolume, muted: memberMuted }];
          } catch (_) {
            return [member.uuid, null];
          }
        })),
      ]);
      if (!mountedRef.current || selectedKeyRef.current !== key) return;

      setDetail((prev) => {
        const base = prev && prev.key === key ? prev : null;
        const members = {};
        memberStates.forEach(([uuid, state]) => {
          const previous = base?.members?.[uuid];
          if (!state) {
            if (previous) members[uuid] = previous;
            return;
          }
          members[uuid] = {
            volume: previous && isHeld(`member:${uuid}:volume`) ? previous.volume : state.volume,
            muted: previous && isHeld(`member:${uuid}:muted`) ? previous.muted : state.muted,
          };
        });
        const sleepHeld = base && isHeld(`sleep:${key}`);
        return {
          key,
          volume: base && isHeld(`group:${key}:volume`) ? base.volume : volume,
          muted: base && isHeld(`group:${key}:muted`) ? base.muted : muted,
          playMode: base && isHeld(`playMode:${key}`) ? base.playMode : (playMode || base?.playMode || DEFAULT_PLAY_MODE),
          sleepSeconds: sleepHeld ? base.sleepSeconds : (sleepSeconds ?? base?.sleepSeconds ?? 0),
          sleepAt: sleepHeld ? base.sleepAt : Date.now(),
          members,
        };
      });
    } catch (_) {
      // Coordinator unreachable: the status poll marks the room, topology refresh recovers.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll only while this screen is focused and the app is in the foreground.
  useFocusEffect(useCallback(() => {
    let active = true;
    let timer = null;
    let tick = 0;
    const loop = async () => {
      if (!active) return;
      // Only skip while backgrounded: currentState can be 'unknown' at launch and must not stall polling.
      if (phaseRef.current === 'ready' && appStateRef.current !== 'background') {
        tick += 1;
        try {
          await Promise.all([pollStatuses(tick % ALL_GROUPS_EVERY_TICKS === 1), pollDetail()]);
          if (tick % TOPOLOGY_EVERY_TICKS === 0) await refreshTopology();
        } catch (_) {
          // Individual polls handle their own failures.
        }
      }
      if (active) timer = setTimeout(loop, POLL_MS);
    };
    loop();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pollStatuses, pollDetail, refreshTopology]));

  // As soon as the system is found, fill every room's status.
  useEffect(() => {
    if (phase === 'ready') pollStatuses(true);
  }, [phase, pollStatuses]);

  // New selection: show its volume/play mode quickly.
  useEffect(() => {
    if (!selectedKey) return;
    setDetail((prev) => (prev && prev.key === selectedKey ? prev : null));
    pollDetail();
  }, [selectedKey, pollDetail]);

  const refreshSoon = (group, ms = 600) => {
    schedule(() => {
      pollGroupStatus(group);
      if (group.key === selectedKeyRef.current) pollDetail();
    }, ms);
  };

  /* ---------------------------------------------------------------- library */

  const loadFavorites = useCallback(async () => {
    const group = getGroup() || groupsRef.current[0];
    if (!group) return;
    setFavorites((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const result = await sonos.getFavorites(group.coordinator.host);
      if (!mountedRef.current) return;
      setFavorites({
        items: result.items.filter((item) => item.kind === 'item' && item.title),
        total: result.total,
        loading: false,
        loaded: true,
        error: null,
      });
    } catch (error) {
      if (!mountedRef.current) return;
      setFavorites((prev) => ({ ...prev, loading: false, loaded: true, error: error?.message || 'Unable to load favorites.' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadQueue = useCallback(async () => {
    const group = getGroup();
    if (!group) return;
    const { key } = group;
    setQueue((prev) => ({ ...(prev.key === key ? prev : { items: [], total: 0, loaded: false }), key, loading: true, error: null }));
    try {
      const result = await sonos.getQueue(group.coordinator.host);
      if (!mountedRef.current || selectedKeyRef.current !== key) return;
      setQueue({ key, items: result.items, total: result.total, loading: false, loaded: true, error: null });
    } catch (error) {
      if (!mountedRef.current || selectedKeyRef.current !== key) return;
      setQueue((prev) => ({ ...prev, key, loading: false, loaded: true, error: error?.message || 'Unable to load the queue.' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------------------------------------------------------- transport */

  const selectGroup = useCallback((key) => {
    userPickedRef.current = true;
    if (!key || key === selectedKeyRef.current) return;
    selectedKeyRef.current = key;
    setSelectedKey(key);
  }, []);

  const togglePlayPause = useCallback(async (key = selectedKeyRef.current) => {
    const group = getGroup(key);
    if (!group) return;
    const host = group.coordinator.host;
    const previousState = statusesRef.current[key]?.transportState;
    const playing = previousState === 'PLAYING' || previousState === 'TRANSITIONING';

    hold(`transport:${key}`, 1500);
    patchStatus(key, { transportState: playing ? 'PAUSED_PLAYBACK' : 'PLAYING', updatedAt: Date.now() });
    try {
      if (playing) {
        try {
          await sonos.pause(host);
        } catch (error) {
          // Live radio and some streams cannot pause, only stop.
          if (error?.code === 701) await sonos.stop(host);
          else throw error;
        }
      } else {
        await sonos.play(host);
      }
    } catch (error) {
      release(`transport:${key}`);
      patchStatus(key, { transportState: previousState });
      if (!playing && error?.code === 701) showNotice('Nothing to play here yet. Choose a favorite below.');
      else reportError(error);
    }
    refreshSoon(group);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportError, showNotice]);

  const skip = useCallback(async (direction) => {
    const group = getGroup();
    if (!group) return;
    try {
      if (direction === 'next') await sonos.next(group.coordinator.host);
      else await sonos.previous(group.coordinator.host);
    } catch (error) {
      reportError(error);
    }
    refreshSoon(group, 400);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportError]);

  const seekTo = useCallback(async (seconds) => {
    const group = getGroup();
    if (!group) return;
    const { key } = group;
    hold(`position:${key}`, 2000);
    patchStatus(key, { position: seconds, updatedAt: Date.now() });
    try {
      await sonos.seek(group.coordinator.host, seconds);
    } catch (error) {
      release(`position:${key}`);
      reportError(error);
    }
    refreshSoon(group, 500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportError]);

  const changePlayMode = async (patch) => {
    const group = getGroup();
    if (!group) return;
    const { key } = group;
    const previous = (detailRef.current?.key === key && detailRef.current.playMode) || DEFAULT_PLAY_MODE;
    const nextMode = { ...previous, ...patch(previous) };
    hold(`playMode:${key}`);
    patchDetail(key, () => ({ playMode: nextMode }));
    try {
      await sonos.setPlayMode(group.coordinator.host, nextMode);
    } catch (error) {
      release(`playMode:${key}`);
      patchDetail(key, () => ({ playMode: previous }));
      reportError(error);
    }
  };

  const toggleShuffle = () => changePlayMode((mode) => ({ shuffle: !mode.shuffle }));

  const cycleRepeat = () => changePlayMode((mode) => ({ repeat: REPEAT_CYCLE[mode.repeat] || 'off' }));

  /* ---------------------------------------------------------------- volume */

  const setGroupVolume = useCallback((value) => {
    const group = getGroup();
    if (!group) return;
    const { key, coordinator } = group;
    const multi = group.members.length > 1;
    const volume = Math.round(value);
    hold(`group:${key}:volume`);
    if (!multi) hold(`member:${coordinator.uuid}:volume`);
    patchDetail(key, (prev) => ({
      volume,
      members: multi ? prev.members : { ...prev.members, [coordinator.uuid]: { ...(prev.members?.[coordinator.uuid] || {}), volume } },
    }));
    getSender('groupVolume', ({ host, level, isGroup }) => (
      isGroup ? sonos.setGroupVolume(host, level) : sonos.setVolume(host, level)
    ))({ host: coordinator.host, level: volume, isGroup: multi });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportError]);

  const toggleGroupMute = useCallback(async () => {
    const group = getGroup();
    if (!group) return;
    const { key, coordinator } = group;
    const multi = group.members.length > 1;
    const previous = detailRef.current?.key === key ? !!detailRef.current.muted : false;
    hold(`group:${key}:muted`);
    patchDetail(key, () => ({ muted: !previous }));
    try {
      if (multi) await sonos.setGroupMute(coordinator.host, !previous);
      else await sonos.setMute(coordinator.host, !previous);
    } catch (error) {
      release(`group:${key}:muted`);
      patchDetail(key, () => ({ muted: previous }));
      reportError(error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportError]);

  const setMemberVolume = useCallback((uuid, value) => {
    const member = findMember(uuid);
    const group = getGroup();
    if (!member || !group) return;
    const volume = Math.round(value);
    hold(`member:${uuid}:volume`);
    patchDetail(group.key, (prev) => ({
      members: { ...prev.members, [uuid]: { ...(prev.members?.[uuid] || {}), volume } },
    }));
    getSender(`memberVolume:${uuid}`, ({ host, level }) => sonos.setVolume(host, level))({ host: member.host, level: volume });
    // Group volume is derived from the members; let the next poll recompute it.
    schedule(pollDetail, 900);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportError, pollDetail]);

  const toggleMemberMute = useCallback(async (uuid) => {
    const member = findMember(uuid);
    const group = getGroup();
    if (!member || !group) return;
    const previous = !!detailRef.current?.members?.[uuid]?.muted;
    hold(`member:${uuid}:muted`);
    patchDetail(group.key, (prev) => ({
      members: { ...prev.members, [uuid]: { ...(prev.members?.[uuid] || {}), muted: !previous } },
    }));
    try {
      await sonos.setMute(member.host, !previous);
    } catch (error) {
      release(`member:${uuid}:muted`);
      patchDetail(group.key, (prev) => ({
        members: { ...prev.members, [uuid]: { ...(prev.members?.[uuid] || {}), muted: previous } },
      }));
      reportError(error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportError]);

  /* ---------------------------------------------------------------- favorites, queue, sleep */

  const playFavorite = useCallback(async (favorite) => {
    const group = getGroup();
    if (!group) return false;
    hold(`transport:${group.key}`, 1500);
    patchStatus(group.key, { transportState: 'TRANSITIONING' });
    try {
      await sonos.playFavorite(group.coordinator, favorite);
      showNotice(`Playing ${favorite.title} in ${group.name}`, 'success');
      if (sonos.isQueueableFavorite(favorite)) schedule(loadQueue, 800);
      refreshSoon(group, 700);
      return true;
    } catch (error) {
      release(`transport:${group.key}`);
      reportError(error);
      refreshSoon(group, 100);
      return false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadQueue, reportError, showNotice]);

  const playQueueItem = useCallback(async (index) => {
    const group = getGroup();
    if (!group) return;
    try {
      await sonos.playFromQueue(group.coordinator, index);
    } catch (error) {
      reportError(error);
    }
    refreshSoon(group, 500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportError]);

  const clearQueue = useCallback(async () => {
    const group = getGroup();
    if (!group) return;
    try {
      await sonos.clearQueue(group.coordinator.host);
      setQueue({ key: group.key, items: [], total: 0, loading: false, loaded: true, error: null });
      showNotice('Queue cleared', 'success');
    } catch (error) {
      reportError(error);
    }
    refreshSoon(group, 400);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportError, showNotice]);

  const setSleepTimer = useCallback(async (minutes) => {
    const group = getGroup();
    if (!group) return;
    const { key } = group;
    const previous = detailRef.current?.key === key
      ? { sleepSeconds: detailRef.current.sleepSeconds, sleepAt: detailRef.current.sleepAt }
      : null;
    hold(`sleep:${key}`);
    patchDetail(key, () => ({ sleepSeconds: minutes * 60, sleepAt: Date.now() }));
    try {
      await sonos.setSleepTimer(group.coordinator.host, minutes);
      showNotice(minutes > 0 ? `${group.name} will stop in ${minutes} min` : 'Sleep timer off', 'success');
    } catch (error) {
      release(`sleep:${key}`);
      if (previous) patchDetail(key, () => previous);
      reportError(error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportError, showNotice]);

  /* ---------------------------------------------------------------- EQ (per speaker) */

  const loadEqualizer = useCallback(async (uuid) => {
    const member = findMember(uuid);
    if (!member) throw new sonos.SonosError('Speaker not found.');
    return sonos.getEqualizer(member.host);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setEqualizer = useCallback(async (uuid, field, value) => {
    const member = findMember(uuid);
    if (!member) return false;
    try {
      if (field === 'bass') await sonos.setBass(member.host, value);
      else if (field === 'treble') await sonos.setTreble(member.host, value);
      else if (field === 'loudness') await sonos.setLoudness(member.host, value);
      return true;
    } catch (error) {
      reportError(error);
      return false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportError]);

  /* ---------------------------------------------------------------- grouping */

  /** Makes the selected group contain exactly `memberUuids` (its coordinator always stays). */
  const applyGroupMembers = useCallback(async (memberUuids) => {
    const group = getGroup();
    if (!group) return false;
    const coordinatorUuid = group.coordinator.uuid;
    const wanted = new Set(memberUuids);
    wanted.add(coordinatorUuid);
    const current = new Set(group.members.map((m) => m.uuid));
    const everyone = groupsRef.current.flatMap((g) => g.members);

    const joins = everyone.filter((m) => wanted.has(m.uuid) && !current.has(m.uuid));
    const leaves = group.members.filter((m) => m.uuid !== coordinatorUuid && !wanted.has(m.uuid));
    if (!joins.length && !leaves.length) return true;

    const errors = (await settle([
      ...joins.map((m) => sonos.joinGroup(m.host, coordinatorUuid)),
      ...leaves.map((m) => sonos.leaveGroup(m.host)),
    ])).filter(Boolean);

    // Sonos needs a moment to publish the new topology.
    await new Promise((resolve) => setTimeout(resolve, 900));
    if (!mountedRef.current) return false;
    await refreshTopology();
    await pollStatuses(true);

    if (errors.length) {
      reportError(errors[0], 'Some rooms could not be regrouped.');
      return false;
    }
    showNotice('Rooms updated', 'success');
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pollStatuses, refreshTopology, reportError, showNotice]);

  /* ---------------------------------------------------------------- misc */

  const refreshManualHosts = useCallback(async () => {
    const [list, ignored] = await Promise.all([getManualHosts(), getIgnoredHosts()]);
    if (!mountedRef.current) return;
    setManualHosts(list);
    setRemovedCount(ignored.length);
  }, []);

  /** Drops the connected system from the screen and shows the empty state. */
  const clearSystem = () => {
    discoverAbortRef.current?.abort();
    groupsRef.current = [];
    selectedKeyRef.current = null;
    initialPickDoneRef.current = false;
    userPickedRef.current = false;
    setGroups([]);
    setSelectedKey(null);
    setStatuses({});
    setDetail(null);
    setFavorites({ items: [], total: 0, loading: false, loaded: false, error: null });
    setQueue({ key: null, items: [], total: 0, loading: false, loaded: false, error: null });
    setProblem(null);
    phaseRef.current = 'empty';
    setPhase('empty');
  };

  const currentHosts = () => groupsRef.current.flatMap((g) => g.members.map((m) => m.host));

  useEffect(() => {
    refreshManualHosts();
  }, [refreshManualHosts]);

  const addSpeaker = useCallback(async (address) => {
    await addSpeakerByAddress(address); // throws a user-readable SonosError
    refreshManualHosts();
    discover();
  }, [discover, refreshManualHosts]);

  /**
   * Removes an address added by hand. If it belongs to the connected system, that whole
   * system is removed and hidden from automatic search (it would otherwise come straight back).
   */
  const removeSpeaker = useCallback(async (host) => {
    const hosts = currentHosts();
    const inUse = hosts.includes(host);
    if (inUse) {
      await removeSpeakers([host, ...hosts]);
      clearSystem();
    } else {
      await forgetHost(host);
    }
    await refreshManualHosts();
    showNotice(`Removed ${displayHost(host)}`, 'success');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshManualHosts, showNotice]);

  /** Removes every speaker from the app and hides them from automatic search. */
  const removeAllSpeakers = useCallback(async () => {
    await removeSpeakers(currentHosts(), { all: true });
    clearSystem();
    await refreshManualHosts();
    showNotice('All speakers removed', 'success');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshManualHosts, showNotice]);

  /** Lets automatic search find removed speakers again, then searches. */
  const restoreRemoved = useCallback(async () => {
    await restoreRemovedSpeakers();
    await refreshManualHosts();
    discover();
  }, [discover, refreshManualHosts]);

  const refreshAll = useCallback(async () => {
    if (phaseRef.current !== 'ready') {
      await discover();
      return;
    }
    await refreshTopology();
    await Promise.all([pollStatuses(true), pollDetail()]);
  }, [discover, pollDetail, pollStatuses, refreshTopology]);

  return {
    phase,
    stage,
    problem,
    scanProgress,
    groups,
    selectedKey,
    selectedGroup: groups.find((g) => g.key === selectedKey) || null,
    statuses,
    detail: detail && detail.key === selectedKey ? detail : null,
    models,
    favorites,
    queue: queue.key === selectedKey ? queue : { key: selectedKey, items: [], total: 0, loading: false, loaded: false, error: null },
    notice,
    dismissNotice: () => setNotice(null),
    discover,
    refreshAll,
    selectGroup,
    togglePlayPause,
    next: () => skip('next'),
    previous: () => skip('previous'),
    seekTo,
    toggleShuffle,
    cycleRepeat,
    setGroupVolume,
    toggleGroupMute,
    setMemberVolume,
    toggleMemberMute,
    loadFavorites,
    loadQueue,
    playFavorite,
    playQueueItem,
    clearQueue,
    setSleepTimer,
    loadEqualizer,
    setEqualizer,
    applyGroupMembers,
    addSpeaker,
    manualHosts,
    removedCount,
    removeSpeaker,
    removeAllSpeakers,
    restoreRemoved,
  };
}
