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

## Tests

`__tests__/sonos.test.js` (protocol/parsing) and `__tests__/sonosScreen.test.js`
(the real screen against a simulated household). Run `npx jest __tests__/sonos`.
