/* Channel numbering, playback and programme guide rules. */
(function (global) {
  'use strict';

  function channelType(value) {
    var type = typeof value === 'string' ? value.toLowerCase() : 'unknown';
    return ['channel', 'abstract', 'inspira', 'netflix'].indexOf(type) >= 0 ? type : 'unknown';
  }

  // Count the resolved
  // channels in list order; ABSTRACT does not consume a number. INSPIRA is 0
  // in ALL and does not consume a number there; elsewhere it counts normally.
  function numberChannels(channels, allList) {
    var next = 1;
    return channels.map(function (channel) {
      var result = {};
      Object.keys(channel).forEach(function (key) { result[key] = channel[key]; });
      result.type = channelType(channel.type);
      result.number = result.type === 'abstract' ? null :
        (result.type === 'inspira' && allList ? 0 : next++);
      return result;
    });
  }

  // The response gives startPosition in seconds; the player needs
  // milliseconds. A missing or
  // non-positive position means the start; malformed values are not accepted.
  function archiveStartMilliseconds(playable) {
    var seconds = playable && playable.startPosition;
    if (seconds === null || seconds === undefined) return 0;
    if (typeof seconds !== 'number' || !isFinite(seconds) || !isFinite(seconds * 1000)) throw new Error('Saate alguspositsioon ei ole sobiv.');
    return Math.max(0, seconds * 1000);
  }

  // Checks a channel's packet IDs against subscribed
  // packets of type tv, cp, or app. Missing packet data is unknown, not false.
  function orderedChannelPacket(packetIds, packets) {
    if (!Array.isArray(packetIds) || !packets || typeof packets !== 'object' || Array.isArray(packets)) return null;
    return Object.keys(packets).some(function (key) {
      var packet = packets[key];
      return !!packet && packet.isSubscribed === true && Array.isArray(packet.types) &&
        packetIds.indexOf(packet.id) >= 0 && packet.types.some(function (type) {
          return type === 'tv' || type === 'cp' || type === 'app';
        });
    });
  }

  // Free channels are told apart from packages: no associated TV/CP
  // packet means available; otherwise one of those packets must be subscribed.
  // This rule is staged until the account's actual packet response is checked.
  function browserChannelAvailable(packetIds, packets) {
    if (!Array.isArray(packetIds) || !packets || typeof packets !== 'object' || Array.isArray(packets)) return null;
    var orderable = Object.keys(packets).map(function (key) { return packets[key]; }).filter(function (packet) {
      return !!packet && packetIds.indexOf(packet.id) >= 0 && Array.isArray(packet.types) &&
        packet.types.some(function (type) { return type === 'tv' || type === 'cp'; });
    });
    return !orderable.length || orderable.some(function (packet) { return packet.isSubscribed === true; });
  }

  // Channel list rule used with a loaded packet table. Telia's channel data
  // also references packets that are absent from the table (for example the
  // internal base packet 191, referenced by nearly every channel).
  // Those references are ignored.
  function channelAvailable(packetIds, packets) {
    if (orderedChannelPacket(packetIds, packets) === true) return true;
    return browserChannelAvailable(packetIds, packets);
  }

  // Content is watchable when any of its packets is
  // subscribed or an active rental order exists for it.
  // Returns included | rented | rental | package | unknown.
  function vodAccess(item, packets, orders) {
    if (!item || !packets || typeof packets !== 'object') return 'unknown';
    var ids = Array.isArray(item.packetIds) ? item.packetIds : [];
    var subscribed = Object.keys(packets).some(function (key) {
      var packet = packets[key];
      return !!packet && packet.isSubscribed === true && ids.indexOf(packet.id) >= 0;
    });
    if (subscribed) return 'included';
    if (orders && typeof orders === 'object' && orders[String(item.id)]) return 'rented';
    if (typeof item.price === 'number' && isFinite(item.price)) return orders ? 'rental' : 'unknown';
    return 'package';
  }
  function formatPrice(price) {
    return typeof price === 'number' && isFinite(price) ? price.toFixed(2).replace('.', ',') + ' €' : '';
  }

  // Both checks use strict comparisons.
  function isNow(programme, at) {
    return !!programme && programme.startAt < at && at < programme.endAt;
  }
  function isFuture(programme, at) {
    return !!programme && at < programme.startAt;
  }
  // This UI eligibility rule
  // establishes neither entitlement nor a connected catch-up playback endpoint.
  function isRecordingAvailable(programme, channel, at) {
    return !!channel && channelType(channel.type) !== 'abstract' &&
      !!programme && at > programme.endAt;
  }

  // Whole seconds.
  function durationSeconds(programme) {
    return Math.floor((programme.endAt - programme.startAt) / 1000);
  }
  // Omit zero units and seconds.
  function formattedDuration(programme) {
    var seconds = durationSeconds(programme);
    if (!isFinite(seconds) || seconds <= 0) return null;
    var hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60);
    var result = hours > 0 ? hours + ' h' : '';
    return minutes > 0 ? result + (result ? ' ' : '') + minutes + ' min' : result;
  }

  global.MECHANICS = { channelType: channelType, numberChannels: numberChannels, archiveStartMilliseconds: archiveStartMilliseconds,
    orderedChannelPacket: orderedChannelPacket, browserChannelAvailable: browserChannelAvailable,
    channelAvailable: channelAvailable, vodAccess: vodAccess, formatPrice: formatPrice,
    isNow: isNow, isFuture: isFuture, isRecordingAvailable: isRecordingAvailable,
    durationSeconds: durationSeconds, formattedDuration: formattedDuration };
})(window);
