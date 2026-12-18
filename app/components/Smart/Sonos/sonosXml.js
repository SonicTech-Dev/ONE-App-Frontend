/**
 * Minimal XML helpers for the Sonos UPnP (SOAP) API.
 *
 * Sonos responses are small and regular, so a few targeted regexes are enough and avoid
 * pulling an XML parser into the bundle. Every helper here is pure and covered by
 * __tests__/sonosXml.test.js.
 */

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decodes one level of XML entities (so "&amp;lt;" becomes "&lt;", not "<"). */
export function decodeXml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (match, entity) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X'
        ? parseInt(entity.slice(2), 16)
        : parseInt(entity.slice(1), 10);
      try {
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      } catch (_) {
        return match;
      }
    }
    return NAMED_ENTITIES[entity];
  });
}

/** Escapes text for use inside an XML element or attribute. */
export function escapeXml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Returns the decoded text content of the first <tag> element, or null when absent.
 * `tag` is matched exactly, including any namespace prefix ("dc:title", "res").
 */
export function getTag(xml, tag) {
  if (!xml) return null;
  const name = escapeRegex(tag);
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  if (match) return decodeXml(match[1]);
  // Self-closing / empty element: present but without content.
  if (new RegExp(`<${name}(?:\\s[^>]*)?/>`).test(xml)) return '';
  return null;
}

/** Parses `a="1" b="x &amp; y"` into { a: '1', b: 'x & y' }. */
export function parseAttributes(attributeText) {
  const attributes = {};
  if (!attributeText) return attributes;
  const re = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
  let match = re.exec(attributeText);
  while (match) {
    attributes[match[1]] = decodeXml(match[2]);
    match = re.exec(attributeText);
  }
  return attributes;
}

/** "http://192.168.1.20:1400/xml/device_description.xml" -> "192.168.1.20:1400". */
export function hostFromLocation(location) {
  const match = /^https?:\/\/([^/]+)/i.exec(String(location || ''));
  return match ? match[1] : null;
}

/** "1:02:03" -> 3723. Returns null for "", "NOT_IMPLEMENTED" and other non-times. */
export function parseDuration(value) {
  const match = /^(\d+):(\d{1,2}):(\d{1,2})(?:\.\d+)?$/.exec(String(value || '').trim());
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

/** 3723 -> "01:02:03" (the form Sonos expects for Seek and the sleep timer). */
export function toSonosTime(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/** 225 -> "3:45", 3723 -> "1:02:03". For display. */
export function formatClock(totalSeconds) {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds)) return '--:--';
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = String(safe % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

/**
 * Parses a DIDL-Lite document (track metadata, favorites, queue) into plain objects.
 * `r:resMD` is returned decoded, i.e. as a DIDL-Lite string ready to be re-sent.
 */
export function parseDidl(didl) {
  if (!didl || typeof didl !== 'string') return [];
  const items = [];
  const re = /<(item|container)\b([^>]*)>([\s\S]*?)<\/\1>/g;
  let match = re.exec(didl);
  while (match) {
    const [, kind, attributeText, body] = match;
    const attributes = parseAttributes(attributeText);
    items.push({
      kind,
      id: attributes.id || '',
      parentId: attributes.parentID || '',
      title: getTag(body, 'dc:title') || '',
      creator: getTag(body, 'dc:creator') || getTag(body, 'upnp:artist') || '',
      album: getTag(body, 'upnp:album') || '',
      albumArtUri: getTag(body, 'upnp:albumArtURI') || '',
      upnpClass: getTag(body, 'upnp:class') || '',
      uri: getTag(body, 'res') || '',
      resMD: getTag(body, 'r:resMD') || '',
      description: getTag(body, 'r:description') || '',
      streamContent: getTag(body, 'r:streamContent') || '',
      radioShow: getTag(body, 'r:radioShowMd') || '',
    });
    match = re.exec(didl);
  }
  return items;
}

/** First DIDL item, or null (e.g. TrackMetaData of "NOT_IMPLEMENTED"). */
export function parseDidlItem(didl) {
  return parseDidl(didl)[0] || null;
}

/**
 * Parses ZoneGroupTopology#GetZoneGroupState into groups of visible rooms.
 * Hidden members are skipped: the second speaker of a stereo pair, home-theatre
 * satellites/subs (nested <Satellite> elements) and BOOST/Bridge devices.
 */
export function parseZoneGroupState(stateXml) {
  if (!stateXml) return [];
  const groups = [];
  const groupRe = /<ZoneGroup\s([^>]*)>([\s\S]*?)<\/ZoneGroup>/g;
  let groupMatch = groupRe.exec(stateXml);
  while (groupMatch) {
    const groupAttributes = parseAttributes(groupMatch[1]);
    const memberRe = /<ZoneGroupMember\s([^>]*?)\/?>/g;
    const allMembers = [];
    let memberMatch = memberRe.exec(groupMatch[2]);
    while (memberMatch) {
      const attributes = parseAttributes(memberMatch[1]);
      allMembers.push({
        uuid: attributes.UUID,
        name: attributes.ZoneName || 'Sonos',
        host: hostFromLocation(attributes.Location),
        invisible: attributes.Invisible === '1' || attributes.IsZoneBridge === '1',
      });
      memberMatch = memberRe.exec(groupMatch[2]);
    }

    const coordinatorUuid = groupAttributes.Coordinator;
    const visible = allMembers.filter((m) => m.uuid && m.host && !m.invisible);
    const coordinator = visible.find((m) => m.uuid === coordinatorUuid)
      || allMembers.find((m) => m.uuid === coordinatorUuid && m.host);

    if (visible.length && coordinator) {
      const others = visible
        .filter((m) => m.uuid !== coordinator.uuid)
        .sort((a, b) => a.name.localeCompare(b.name));
      const members = [
        { uuid: coordinator.uuid, name: coordinator.name, host: coordinator.host },
        ...others.map(({ uuid, name, host }) => ({ uuid, name, host })),
      ];
      groups.push({
        // The coordinator UUID is used as the key: the topology "ID" changes on every regroup.
        key: coordinator.uuid,
        id: groupAttributes.ID || coordinator.uuid,
        coordinator: members[0],
        members,
        name: members.length > 1 ? `${members[0].name} + ${members.length - 1}` : members[0].name,
      });
    }
    groupMatch = groupRe.exec(stateXml);
  }
  return groups.sort((a, b) => a.coordinator.name.localeCompare(b.coordinator.name));
}

/** Parses /xml/device_description.xml. Returns null when it is not a Sonos player. */
export function parseDeviceDescription(xml) {
  if (!xml || !/ZonePlayer/i.test(xml) || !/Sonos/i.test(xml)) return null;
  const udn = getTag(xml, 'UDN') || '';
  return {
    uuid: udn.replace(/^uuid:/, ''),
    roomName: getTag(xml, 'roomName') || '',
    modelName: getTag(xml, 'modelName') || '',
    displayName: getTag(xml, 'displayName') || '',
  };
}
