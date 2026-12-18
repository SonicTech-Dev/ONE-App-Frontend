# Sonos (in-app control)

Smart → Voice & Audio → **Sonos** opens `SonosScreen`, which controls the household's
Sonos system directly over the home network. No Sonos account, API key or backend is involved.

## How it works

Every Sonos player serves a UPnP/SOAP control API on port `1400` (the same API used by
Home Assistant and SoCo). The app talks to it with plain `fetch`.

| File | Role |
| --- | --- |
| `sonosXml.js` | XML escaping/parsing, topology + DIDL-Lite parsing, time helpers (pure) |
| `sonosApi.js` | SOAP client and every command: transport, volume, EQ, grouping, favorites, queue, sleep timer |
| `sonosDiscovery.js` | Finds speakers: remembered hosts first, then a /24 sweep of port 1400; manual IP fallback |
| `useSonosSystem.js` | Screen state: discovery, polling (only while focused + foregrounded), optimistic updates |
| `SonosScreen.js` + `components/` | UI, styled like the other Smart screens |

Rules that matter when changing it:

- Transport, queue, play mode and sleep timer go to the **group coordinator**.
- Speaker volume/mute/EQ go to each player; group volume/mute go to the coordinator.
- Groups are keyed by coordinator UUID (the topology `ID` changes on every regroup).

## Requirements on the phone

- Same Wi-Fi/LAN as the speakers (the screen explains this when it can't find them).
- iOS asks once for Local Network access (`NSLocalNetworkUsageDescription` in `Info.plist`).
- If speakers sit on a different subnet/VLAN, use **+ → Add speaker by IP**; one speaker is enough.
- **Manage speakers** (gear in the header) lists connected rooms and addresses added by IP, with
  remove buttons and **Remove all speakers**. Removed speakers are hidden from automatic search
  (`@one/sonos/ignoredHosts`), so they don't come straight back while still on the network;
  adding one by IP, or **Show removed speakers again** on the empty screen, brings them back.

## Tests

`__tests__/sonos.test.js` (protocol/parsing) and `__tests__/sonosScreen.test.js`
(the real screen against a simulated household). Run `npx jest __tests__/sonos`.

`__tests__/sonosSimulator.int.test.js` is an opt-in live test: it starts the simulator
below and drives the real screen over real HTTP, including the network scan.
Run it with `SONOS_SIM=1 npx jest sonosSimulator` (PowerShell: `$env:SONOS_SIM=1; npx jest sonosSimulator`).

## Testing without a Sonos speaker

`npm run sonos:sim` starts `tools/sonos-simulator.js`: three fake rooms on this computer
that answer the same local API a real Sonos does (fictional music, no sound).

| Room        | Model         | Port | Starts as                         |
|-------------|---------------|------|-----------------------------------|
| Living Room | Sonos Arc     | 1400 | playing an album, grouped with Kitchen |
| Kitchen     | Sonos One     | 1401 | in Living Room's group            |
| Bedroom     | Sonos Era 100 | 1402 | idle                              |

1. Run `npm run sonos:sim` on a computer on the same Wi-Fi as the phone. The first time,
   allow Node.js through Windows Firewall on **Private** networks.
2. Open Smart → Sonos in the app. It finds the simulator by scanning port 1400; if not,
   use **+ → Add speaker by IP** with the address the simulator prints.
   On the Android emulator the computer is **10.0.2.2**.
3. Every command the app sends is printed in the simulator window.

Music (all fictional, no sound): 11 albums / 48 songs, 4 playlists (incl. "Shuffle Everything"
and "Random 20") and 5 radio stations, all in the Favorites tab. Some names are deliberately
awkward: very long titles, `& < > "` characters, Arabic and Japanese. A 30-second-songs album
shows tracks advancing on their own; a symphony has 10-20 minute movements for seeking.

Commands in the simulator window:

| Command | Does |
|---|---|
| `random bedroom 10` | replace the room's queue with 10 random songs and play |
| `add bedroom 5` | add 5 random songs to the end of the queue |
| `library` | list albums, playlists and stations |
| `state` | show every room |
| `offline kitchen` / `online kitchen` | room stops / starts answering |
| `tv living` | TV audio, as when the TV turns on |
| `play bedroom` / `pause living` | change playback as if from another app |
| `help` | list commands |

The simulator covers the API the app uses; real speakers can still differ (music services,
error codes, timing), so check on real hardware before release.
