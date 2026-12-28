// Offline regression checks: no Telia account, network or television required.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const source = (name) => readFileSync(fileURLToPath(new URL('../js/' + name, import.meta.url)), 'utf8');
function context(extra = {}) {
  const c = { console, Promise, Date, Intl, setTimeout, clearTimeout, ...extra };
  c.window = c;
  vm.createContext(c);
  vm.runInContext(source('mechanics.js'), c, { filename: 'mechanics.js' });
  return c;
}
function load(c, name) { vm.runInContext(source(name), c, { filename: name }); }
const response = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const requests = [];
let answer;
const api = context({ URL, fetch: async (address, options) => {
  requests.push({ address, options });
  return answer(address, options);
} });
load(api, 'config.js'); load(api, 'api.js');

// Kids channel metadata is public; never attach cookies or a paired bearer.
answer = () => response({ kids: { packetId: { et: 123 } } });
assert.equal(await api.API.Telia.kidsPacketId(), 123);
assert.match(requests.at(-1).address, /\/3\.1\/et\/constants\?ui=tv-web$/);
assert.equal(requests.at(-1).options.credentials, 'omit');
assert.equal(requests.at(-1).options.headers.Authorization, undefined);
for (const invalid of [null, {}, { kids: { packetId: { et: '123' } } },
  { kids: { packetId: { et: 0 } } }]) {
  answer = () => response(invalid);
  await assert.rejects(api.API.Telia.kidsPacketId(), /invalid-kids-packet/);
}
answer = () => response({}, 503);
await assert.rejects(api.API.Telia.kidsPacketId(), /kids-constants-http-503/);

// Channel numbering counts resolved
// rows, not channel IDs or the server's channelNumbers map. Category rows do not
// consume a number; Inspira consumes one only outside the ALL list.
const rules = api.MECHANICS;
const numberedInput = [
  { id: 90, type: 'ABSTRACT' }, { id: 8, type: 'channel' },
  { id: 5, type: 'InSpIrA' }, { id: 91, type: 'abstract' },
  { id: 3, type: 'channel' }, { id: 2, type: 'netflix' }, { id: 1, type: 'new-type' }
];
assert.deepEqual(Array.from(rules.numberChannels(numberedInput, true), (c) => c.number), [null, 1, 0, null, 2, 3, 4]);
assert.deepEqual(Array.from(rules.numberChannels(numberedInput, false), (c) => c.number), [null, 1, 2, null, 3, 4, 5]);
assert.equal(numberedInput[0].number, undefined); // normalization does not mutate input
assert.equal(rules.channelType('new-type'), 'unknown');
// The API field is startPosition in seconds. startPos is the TV model's
// computed millisecond getter; confusing them silently starts at zero.
assert.equal(rules.archiveStartMilliseconds({ startPosition: 42.25 }), 42250);
assert.equal(rules.archiveStartMilliseconds({ startPosition: 0 }), 0);
assert.equal(rules.archiveStartMilliseconds({ startPosition: -1 }), 0);
assert.equal(rules.archiveStartMilliseconds({}), 0);
assert.throws(() => rules.archiveStartMilliseconds({ startPosition: '12s' }), /alguspositsioon/);
assert.throws(() => rules.archiveStartMilliseconds({ startPosition: 1e308 }), /alguspositsioon/);
const packetFixture = {
  1: { id: 1, isSubscribed: true, types: ['tv'] },
  2: { id: 2, isSubscribed: false, types: ['cp'] },
  3: { id: 3, isSubscribed: true, types: ['time_machine'] },
  4: { id: 4, isSubscribed: true, types: ['other', 'app'] }
};
assert.equal(rules.orderedChannelPacket([1], packetFixture), true);
assert.equal(rules.orderedChannelPacket([2, 3], packetFixture), false);
assert.equal(rules.orderedChannelPacket([4], packetFixture), true);
assert.equal(rules.orderedChannelPacket([], packetFixture), false);
assert.equal(rules.orderedChannelPacket([1], null), null);
assert.equal(rules.orderedChannelPacket(null, packetFixture), null);
// Channels without a TV/CP packet count as free here, unlike in the
// packet-match rule above.
assert.equal(rules.browserChannelAvailable([1], packetFixture), true);
assert.equal(rules.browserChannelAvailable([2], packetFixture), false);
assert.equal(rules.browserChannelAvailable([3], packetFixture), true);
assert.equal(rules.browserChannelAvailable([4], packetFixture), true);
assert.equal(rules.browserChannelAvailable([], packetFixture), true);
assert.equal(rules.browserChannelAvailable(null, packetFixture), null);
assert.equal(rules.browserChannelAvailable([1], null), null);

answer = () => response({ packets: packetFixture });
assert.equal((await api.API.Telia.packets())[1].isSubscribed, true);
assert.match(requests.at(-1).address, /\/3\.0\/et\/packets$/);
for (const invalid of [null, {}, { packets: [] }, { packets: { 1: { id: 1, types: ['tv'] } } },
  { packets: { 1: { id: 1, isSubscribed: true, types: [null] } } }]) {
  answer = () => response(invalid);
  await assert.rejects(api.API.Telia.packets(), /Paket/);
}

// Use Telia's availability rule when packet data is present. A packet reference
// that is absent from the packet table is ignored (Telia's channels reference
// internal packets such as 191); missing channel packet IDs or failed loads
// remain unknown.
const listFixture = { channels: {
  90: { id: 90, type: 'abstract', title: 'Kanalid' },
  7: { id: 7, type: 'channel', title: 'Tellitud', packetIds: [1] },
  8: { id: 8, type: 'channel', title: 'Tellimata', packetIds: [2] },
  9: { id: 9, type: 'channel', title: 'Vaba', packetIds: [] },
  10: { id: 10, type: 'channel', title: 'Teadmata' },
  11: { id: 11, type: 'channel', title: 'Puuduv pakett', packetIds: [99] },
  13: { id: 13, type: 'channel', title: 'Tellitud muu puuduva paketiga', packetIds: [1, 99] },
  14: { id: 14, type: 'channel', title: 'Tellitud rakenduse paketiga', packetIds: [2, 4] },
  15: { id: 15, type: 'channel', title: 'Rakenduse pakett ja puuduva viitega pakett', packetIds: [4, 99] },
  91: { id: 91, type: 'abstract', title: 'Tühi jaotis' },
  12: { id: 12, type: 'channel', title: 'Veel tellimata', packetIds: [2] }
}, channelLists: { tv: [{ type: 'all', channelPositions: [90, 7, 8, 9, 10, 11, 13, 14, 15, 91, 12] }] } };
answer = address => address.includes('/packets') ? response({ packets: packetFixture }) : response(listFixture);
let available = await api.API.Telia.availableChannels();
assert.deepEqual(Array.from(available, channel => channel.id), [90, 7, 9, 11, 13, 14, 15]);
assert.deepEqual(Array.from(available, channel => channel.number), [null, 1, 2, 3, 4, 5, 6]);
assert.equal(available._subscriptionsIncomplete, true); // channel 10 has no packet list
// Shape of Telia's real answer: every channel also names the catch-up packet
// and an internal packet (191) that the packet table does not contain.
const realPackets = {
  162: { id: 162, isSubscribed: true, types: ['recording', 'time_machine'] },
  447: { id: 447, isSubscribed: true, types: ['tv', 'vod'] },
  521: { id: 521, isSubscribed: false, types: ['tv'] },
  237: { id: 237, isSubscribed: false, types: ['cp'] },
  135: { id: 135, isSubscribed: false, types: ['tv', 'vod', 'kids', 'movies'] }
};
const realList = { channels: {
  1: { id: 1, type: 'channel', title: 'ETV', packetIds: [162, 191, 447] },
  1349: { id: 1349, type: 'channel', title: 'TV3 Gold', packetIds: [162, 191, 521] },
  1259: { id: 1259, type: 'channel', title: 'SVT1', packetIds: [162, 237] },
  1344: { id: 1344, type: 'channel', title: 'Smartzone', packetIds: [135, 162, 191, 494] },
  1338: { id: 1338, type: 'inspira', title: 'Inspira', packetIds: [191, 447, 472] },
  5: { id: 5, type: 'channel', title: 'Ilma järelvaatamiseta', packetIds: [191, 447] }
}, channelLists: { tv: [{ type: 'all', channelPositions: [1338, 1, 1349, 1259, 1344, 5] }] } };
answer = address => address.includes('/packets') ? response({ packets: realPackets }) : response(realList);
available = await api.API.Telia.availableChannels();
assert.deepEqual(Array.from(available, channel => channel.id), [1338, 1, 5]);
assert.equal(available._subscriptionsIncomplete, false);
assert.deepEqual(Array.from(available, channel => channel.catchupOrdered), [false, true, false]);
assert.equal(rules.channelAvailable([162, 191, 447], realPackets), true);
assert.equal(rules.channelAvailable([162, 191, 521], realPackets), false);
assert.equal(rules.channelAvailable([191], realPackets), true);
assert.equal(rules.channelAvailable([191], null), null);

// Film access: a subscribed packet or an
// active rental makes it watchable; otherwise it is a rental or needs a packet.
assert.equal(rules.vodAccess({ id: 1, packetIds: [447], price: null }, realPackets, {}), 'included');
assert.equal(rules.vodAccess({ id: 2, packetIds: [], price: 3.1 }, realPackets, { 2: { assetId: 2 } }), 'rented');
assert.equal(rules.vodAccess({ id: 2, packetIds: [], price: 3.1 }, realPackets, {}), 'rental');
assert.equal(rules.vodAccess({ id: 2, packetIds: [], price: 3.1 }, realPackets, null), 'unknown');
assert.equal(rules.vodAccess({ id: 3, packetIds: [135], price: null }, realPackets, {}), 'package');
assert.equal(rules.vodAccess({ id: 3, packetIds: [135], price: 3.1 }, realPackets, {}), 'rental');
assert.equal(rules.vodAccess({ id: 3, packetIds: [135] }, null, {}), 'unknown');
assert.equal(rules.formatPrice(3.1), '3,10 €');
assert.equal(rules.formatPrice(null), '');

// Catalogue: categories carry their own item parameters; images are relative
// to Telia's static host; only films and series become tiles.
answer = address => address.includes('/categories/1006/items') ? response({ items: [
  { id: 97963, type: 'assets', name: 'Mäss', price: 3.1, packetIds: [], images: { posterJpg: '/resized/a/b.jpg' } },
  { id: 26953, type: 'series', name: 'Sari', price: null, packetIds: [459], images: {} },
  { id: 5, type: 'epgProgrammes', name: 'Saade' }, null], hasMoreItems: true }) :
  address.includes('/categories/1006') ? response({ current: { id: 1006 }, categories: [
    { id: 1605, name: 'Toimetaja soovitab', type: 'banner', alias: 'toimetaja_soovitab', urlParameters: { sort: 'public-from', tvod: '1', type: 'assets' } },
    { id: 1006, name: 'Striimingteenused', type: 'content-providers', alias: 'contentProviders', urlParameters: {} },
    { id: 1006, name: 'Enim vaadatud', type: 'portrait', alias: 'enim-vaadatud', urlParameters: { sort: 'hot', tvod: '1', type: 'assets', nested: { no: 1 } } },
    { id: 1006, name: 'Kordus', type: 'portrait', alias: 'enim-vaadatud', urlParameters: {} }] }) :
  address.includes('/orders') ? response({ orders: { 97963: { assetId: 97963 } } }) :
  address.includes('/packets') ? response({ packets: realPackets }) : response({}, 404);
const rails = await api.API.Telia.catalogue('rental');
assert.match(requests.at(-1).address, /\/3\.4\/et\/categories\/1006\?ui=tv-web&personal=false&applicationId=30&tvod=1&type=assets&categoryTypes=banner%2Ccustom%2Ccategory$/);
assert.deepEqual(Array.from(rails, rail => rail.key), ['toimetaja_soovitab', 'enim-vaadatud']);
assert.deepEqual({ ...rails[1].params }, { sort: 'hot', tvod: '1', type: 'assets' });
const railPage = await api.API.Telia.catalogueItems('rental', rails[1], 24);
assert.match(requests.at(-1).address, /\/3\.3\/et\/categories\/1006\/items\?sort=hot&tvod=1&type=assets&ui=tv-web&limit=24&offset=24&images=posterJpg$/);
assert.equal(railPage.hasMore, true);
assert.deepEqual(Array.from(railPage.items, item => [item.id, item.type, item.title, item.price]),
  [[97963, 'vod', 'Mäss', 3.1], [26953, 'series', 'Sari', null]]);
assert.equal(railPage.items[0].image, 'https://static.teliatv.ee/resized/a/b.jpg');
assert.equal(railPage.items[1].image, undefined);
await assert.rejects(api.API.Telia.catalogue('unknown'), /jaotis/);
const entitledAccount = await api.API.Telia.entitlements(true);
assert.equal(entitledAccount.packets[447].isSubscribed, true);
assert.equal(rules.vodAccess(railPage.items[0], entitledAccount.packets, entitledAccount.orders), "rented");
// A failed rental list is unknown, not "nothing rented", and is retried later.
answer = address => address.includes('/orders') ? response({}, 503) : response({ packets: realPackets });
const partial = await api.API.Telia.entitlements(true);
assert.equal(partial.orders, null);
assert.equal(rules.vodAccess(railPage.items[0], partial.packets, partial.orders), 'unknown');
answer = address => address.includes('/orders') ? response({ orders: {} }) : response({ packets: realPackets });
assert.deepEqual({ ...(await api.API.Telia.entitlements()).orders }, {});
answer = () => response({}, 401);
await assert.rejects(api.API.Telia.entitlements(true), /not-signed-in/);

// Film and series details.
answer = address => address.includes('/series/') ? response({ series: { id: 28009, title: 'Matchbox', description: 'Kirjeldus', year: 2021,
  episodes: [{ id: 95311, title: 'Osa 2', season: 1, episode: 2, duration: 177, price: null, packetIds: [135] },
    { id: 95310, title: 'Osa 1', season: 2, episode: 1, duration: 172, price: null, packetIds: [135] }, null] } }) :
  response({ assets: { id: 97963, title: 'Mäss', description: 'Põnevik', year: 2026, price: 3.1, ageRating: 13, isAdult: false,
    packetIds: [], duration: 5469, tags: ['Põnevik', 7] } });
const film = await api.API.Telia.assetDetail({ id: 97963, type: 'vod', title: 'x' });
assert.match(requests.at(-1).address, /\/3\.3\/et\/assets\/97963\?ui=tv-web&images=posterJpg$/);
assert.deepEqual([film.title, film.duration, film.price, film.ageRating, film.adult, film.tags.length], ['Mäss', 91, 3.1, 13, false, 1]);
const show = await api.API.Telia.assetDetail({ id: 28009, type: 'series', title: 'x' });
assert.match(requests.at(-1).address, /\/3\.3\/et\/series\/28009\?/);
assert.deepEqual(Array.from(show.seasons), [1, 2]);
assert.deepEqual(Array.from(show.episodes, e => [e.id, e.season, e.duration, e.seriesTitle]), [[95311, 1, 3, 'Matchbox'], [95310, 2, 3, 'Matchbox']]);
answer = () => response({ assets: [] });
await assert.rejects(api.API.Telia.assetDetail({ id: 1, type: 'vod' }), /oodatud kujul/);
assert.equal(Object.keys(available).includes('_subscriptionsIncomplete'), false);
const knownOnly = { ...listFixture, channelLists: { tv: [{ type: 'all', channelPositions: [7, 8, 9] }] } };
answer = address => address.includes('/packets') ? response({ packets: packetFixture }) : response(knownOnly);
available = await api.API.Telia.availableChannels();
assert.deepEqual(Array.from(available, channel => channel.id), [7, 9]);
assert.equal(available._subscriptionsIncomplete, false);
// Packets are matched by their own id,
// not the map key. Distinct keys prevent a
// coincidental key match from granting access or flagging a known ID missing.
const differingPacketKeys = {
  91: { id: 1, isSubscribed: true, types: ['tv'] },
  1: { id: 2, isSubscribed: false, types: ['cp'] }
};
const idMatchChannels = { ...listFixture, channelLists: { tv: [{ type: 'all', channelPositions: [7, 8] }] } };
answer = address => address.includes('/packets') ? response({ packets: differingPacketKeys }) : response(idMatchChannels);
available = await api.API.Telia.availableChannels();
assert.deepEqual(Array.from(available, channel => channel.id), [7]);
assert.equal(available._subscriptionsIncomplete, false);
let packetAttempts = 0;
answer = address => address.includes('/packets') ?
  (++packetAttempts === 1 ? response({}, 503) : response({ packets: packetFixture })) : response(knownOnly);
available = await api.API.Telia.availableChannels();
assert.equal(packetAttempts, 2);
assert.deepEqual(Array.from(available, channel => channel.id), [7, 9]);
assert.equal(available._subscriptionsIncomplete, false);
let failedPacketAttempts = 0;
answer = address => address.includes('/packets') ? (++failedPacketAttempts, response({}, 503)) : response(listFixture);
available = await api.API.Telia.availableChannels();
assert.equal(failedPacketAttempts, 2); // bounded retry, then show only known-safe channels
assert.deepEqual(Array.from(available, channel => channel.id), [90, 9]);
assert.equal(available._subscriptionsIncomplete, true);
answer = address => address.includes('/packets') ? response({}, 403) : response(listFixture);
available = await api.API.Telia.availableChannels();
assert.equal(available._subscriptionsIncomplete, true);
assert.deepEqual(Array.from(available, channel => channel.id), [90, 9]);
answer = address => address.includes('/packets') ? response({}, 401) : response(listFixture);
await assert.rejects(api.API.Telia.availableChannels(), /not-signed-in/);

// Logging out while the retry delay is pending must not fetch data using a
// later account's cookies or turn cancellation into a successful channel list.
let retryTimer, cancelledPacketAttempts = 0;
const retryApi = context({
  setTimeout: (fn, ms) => ms === 750 ? (retryTimer = fn, 'packet-retry') : setTimeout(fn, ms),
  clearTimeout: id => { if (id !== 'packet-retry') clearTimeout(id); },
  fetch: async address => address.includes('/packets') ? (++cancelledPacketAttempts, response({}, 503)) : response(knownOnly)
});
load(retryApi, 'config.js'); load(retryApi, 'api.js');
const cancelledAvailability = retryApi.API.Telia.availableChannels();
for (let i = 0; i < 20 && !retryTimer; i++) await Promise.resolve();
assert.equal(typeof retryTimer, 'function');
retryApi.API.Telia.clearPairedSession();
retryTimer();
await assert.rejects(cancelledAvailability, /pairing-cancelled/);
assert.equal(cancelledPacketAttempts, 1);

// Programme.isNow/isFuture use strict inequalities at both exact boundaries.
const airing = { startAt: 1000, endAt: 2000 };
for (const [at, live, future, recording] of [
  [999, false, true, false], [1000, false, false, false],
  [1001, true, false, false], [1999, true, false, false],
  [2000, false, false, false], [2001, false, false, true]
]) {
  assert.equal(rules.isNow(airing, at), live);
  assert.equal(rules.isFuture(airing, at), future);
  assert.equal(rules.isRecordingAvailable(airing, { type: 'channel' }, at), recording);
}
assert.equal(rules.isRecordingAvailable(airing, { type: 'ABSTRACT' }, 2001), false);
assert.equal(rules.isRecordingAvailable(airing, null, 2001), false);
for (const [seconds, label] of [[-1, null], [0, null], [0.999, null], [1, ''], [59, ''],
  [60, '1 min'], [3599, '59 min'], [3600, '1 h'], [3660, '1 h 1 min'], [7261, '2 h 1 min']]) {
  const p = { startAt: 0, endAt: seconds * 1000 };
  assert.equal(rules.durationSeconds(p), Math.floor(seconds));
  assert.equal(rules.formattedDuration(p), label);
}

// The users answer is a plain list. Nested IDs in another
// response object must never become selectable profiles.
answer = () => response([{ id: 7, name: 'Esimene' }, { id: 8, name: 'Teine' }]);
assert.deepEqual(Array.from(await api.API.Telia.users(), (u) => u.id), ['7', '8']);
// The name is authoritative (including an empty name),
// avatarPath is nullable, and unrelated fields do not imply a child profile.
answer = () => response([{ id: 7, name: '', title: 'Wrong alias', kids: true, avatarPath: '/avatars/7.png' }]);
const recoveredUser = (await api.API.Telia.users())[0];
assert.equal(recoveredUser.name, '');
assert.equal(recoveredUser.avatarPath, '/avatars/7.png');
assert.equal(recoveredUser.kids, undefined);
for (const user of [null, { id: 7, nickname: 'Wrong alias' }, { id: '7', name: 'Wrong type' }]) {
  answer = () => response([user]);
  await assert.rejects(api.API.Telia.users(), /Kasutaja/);
}
answer = () => response([]);
assert.equal((await api.API.Telia.users()).length, 0);
for (const body of [null, { users: [{ id: 9 }] }, { diagnostics: [{ id: 99 }] }]) {
  answer = () => response(body);
  await assert.rejects(api.API.Telia.users(), /Kasutajate vastus/);
}

// The observed channel table uses title, list positions/numbers and image maps.
answer = () => response({ channels: { 7: { id: 7, title: 'Testkanal', packetIds: [1, 4], images: { logo: 'https://example.test/logo.png' },
  streams: [{ type: 'hls', sources: ['https://example.test/live.m3u8'] }] } },
  channelLists: { tv: [{ type: 'all', channelPositions: [7], channelNumbers: { 7: 12 } }] } });
const channels = await api.API.Telia.channels();
assert.equal(channels[0].number, 1);
assert.deepEqual(Array.from(channels[0].packetIds), [1, 4]);
assert.equal(channels[0].logo, 'https://example.test/logo.png');
requests.length = 0;
answer = (address) => address.endsWith('/stop') ? response(null, 204) : response({ playable: {
  streams: [{ type: 'hls', sources: ['https://example.test/entitled.m3u8'] }], drm: {} } });
const entitled = await api.API.Telia.stream(channels[0]);
assert.equal(entitled.url, 'https://example.test/entitled.m3u8');
assert.equal(entitled.subtitleTracks, undefined);
assert.ok(requests[0].address.endsWith('/3.0/et/channels/7/play'));
assert.equal(requests[0].options.method, 'POST');
await entitled.release(); await entitled.release();
assert.equal(requests.length, 2);
assert.ok(requests[1].address.endsWith('/channels/7/stop'));
// Prefer the established clear-HLS playback path when both HLS and DASH are
// available. A DRM response must retain its native protected-stream choice.
const dashSource = { type: 'multiformat_dash', sources: ['https://example.test/stream.mpd'] };
const multiHlsSource = { type: 'multiformat_hls', sources: ['https://example.test/multi.m3u8'] };
const plainHlsSource = { type: 'hls', sources: ['https://example.test/plain.m3u8'] };
const episodeTracks = [
  { language: 'est', format: 'SRT', sources: ['http://example.test/insecure.srt', 'https://u:p@example.test/private.srt',
    'https://example.test/estonian?sig=fixture', 'https://example.test/duplicate.srt'] },
  { language: 'en', sources: ['https://example.test/path/en.vtt?sig=fixture'], isAccessibilityTrack: true },
  { language: 'et', format: 'TTML', sources: ['https://example.test/track'], accessibility: true },
  { language: 'et', format: 'dvb', sources: ['https://example.test/not-text.vtt'] },
  { language: 'et', format: 'srt', sources: [] }, null,
  { language: 'et', format: 'srt', sources: [false, 'https://', 'file:///cue.srt', 'relative.srt'] }
];
answer = address => address.endsWith('/stop') ? response(null, 204) : response({ playable: {
  streams: [{ ...plainHlsSource, textTracks: [{ language: 'ru', format: 'srt', sources: ['https://example.test/other.srt'] }] },
    { ...dashSource, textTracks: episodeTracks }], drm: { widevine: 'https://example.test/license' } } });
const subtitledEpisode = await api.API.Telia.stream({ assetId: 7 });
assert.equal(subtitledEpisode.type, 'multiformat_dash');
assert.deepEqual(Array.from(subtitledEpisode.subtitleTracks, t => ({ ...t })), [
  { language: 'est', mimeType: 'text/srt', url: 'https://example.test/estonian?sig=fixture', accessibility: false },
  { language: 'en', mimeType: 'text/vtt', url: 'https://example.test/path/en.vtt?sig=fixture', accessibility: true },
  { language: 'et', mimeType: 'application/ttml+xml', url: 'https://example.test/track', accessibility: true }
]);
await subtitledEpisode.release();
answer = address => address.endsWith('/stop') ? response(null, 204) : response({ playable: {
  streams: [{ ...dashSource, text_tracks: [{ language: 'qhi', format: 'srt', sources: ['https://example.test/et-sdh.srt'] }] }] } });
const captionedEpisode = await api.API.Telia.stream({ assetId: 7 });
assert.deepEqual(Array.from(captionedEpisode.subtitleTracks, t => [t.language, t.accessibility]), [['et', true]]);
await captionedEpisode.release();
let clearMultiHlsForRouting;
for (const fixture of [
  { streams: [dashSource, multiHlsSource, plainHlsSource], drm: {}, expectedUrl: plainHlsSource.sources[0], expectedType: 'hls' },
  { streams: [dashSource, multiHlsSource], drm: {}, expectedUrl: multiHlsSource.sources[0], expectedType: 'hls' },
  { streams: [dashSource, { type: 'hls', sources: ['not-a-url'] }], drm: {}, expectedUrl: dashSource.sources[0], expectedType: 'multiformat_dash' },
  { streams: [dashSource, plainHlsSource], drm: { playready: 'https://example.test/license' }, expectedUrl: dashSource.sources[0], expectedType: 'multiformat_dash' },
  { streams: [dashSource, plainHlsSource], drm: { widevine: 'https://example.test/license' }, expectedUrl: dashSource.sources[0], expectedType: 'multiformat_dash' }
]) {
  answer = address => address.endsWith('/stop') ? response(null, 204) : response({ playable: fixture });
  const chosen = await api.API.Telia.stream(channels[0]);
  assert.equal(chosen.url, fixture.expectedUrl);
  assert.equal(chosen.type, fixture.expectedType);
  assert.equal(!!chosen.playready, !!fixture.drm.playready);
  assert.equal(!!chosen.widevine, !!fixture.drm.widevine);
  if (chosen.url === multiHlsSource.sources[0]) clearMultiHlsForRouting = { url: chosen.url, type: chosen.type };
  await chosen.release();
}
requests.length = 0;
answer = address => address.endsWith('/stop') ? response(null, 204) : response({ playable: {
  streams: [plainHlsSource], drm: { fairplay: 'https://example.test/fairplay-license' } } });
await assert.rejects(api.API.Telia.stream(channels[0]), /sobiv DRM-litsents/);
assert.equal(requests.length, 2);
assert.ok(requests[1].address.endsWith('/channels/7/stop'));
// A programme uses its own play/stop route and the raw seconds returned by
// Telia, rather than the current live channel or the computed startPos field.
requests.length = 0;
answer = address => address.endsWith('/stop') ? response(null, 204) : response({ playable: {
  startPosition: 42.25, startPos: 999, streams: [{ type: 'hls', sources: ['https://example.test/recording.m3u8'] }], drm: {} } });
const archive = await api.API.Telia.stream(channels[0], { id: 1234 });
assert.equal(archive.startPositionMs, 42250);
assert.ok(requests[0].address.endsWith('/epg/programmes/1234/play'));
await archive.release();
assert.ok(requests[1].address.endsWith('/epg/programmes/1234/stop'));
requests.length = 0;
const pauseArchive = await api.API.Telia.stream(channels[0], { id: 1234 }, { livePause: true });
assert.equal(pauseArchive.startPositionMs, undefined); // use the current live edge
assert.equal(pauseArchive.startPaused, true);
assert.equal(pauseArchive.livePause, true);
await pauseArchive.release();
requests.length = 0;
answer = address => address.endsWith('/stop') ? response(null, 204) : response({ playable: {
  maxPosition: 180.5, streams: [{ type: 'hls', sources: ['https://example.test/live.m3u8'] }], drm: {} } });
const liveMaxStream = await api.API.Telia.stream(channels[0], { id: 1234 }, { livePause: true });
assert.equal(liveMaxStream.liveMaxPositionMs, 180500);
await liveMaxStream.release(); requests.length = 0;
answer = address => address.endsWith('/stop') ? response(null, 204) : response({ playable: {
  startPosition: 'invalid', streams: [{ type: 'hls', sources: ['https://example.test/recording.m3u8'] }], drm: {} } });
await assert.rejects(api.API.Telia.stream(channels[0], { id: 1234 }), /alguspositsioon/);
assert.equal(requests.length, 2);
assert.ok(requests[1].address.endsWith('/epg/programmes/1234/stop'));
answer = address => address.endsWith('/stop') ? response(null, 204) : response({ playable: {
  streams: [{ type: 'hls', sources: ['https://example.test/entitled.m3u8'] }], drm: {} } });
// A stale response cannot stop a newer session of the same channel.
requests.length = 0;
const firstStream = api.API.Telia.stream(channels[0]);
const secondStream = api.API.Telia.stream(channels[0]);
await (await firstStream).release();
const currentStream = await secondStream;
assert.equal(requests.length, 2);
await currentStream.release();
assert.equal(requests.length, 3);
// Rapid channel changes must not send superseded requests that are still in
// the serial queue. The currently in-flight request is allowed to finish.
requests.length = 0;
let finishFirst;
const firstResponse = new Promise(resolve => { finishFirst = resolve; });
answer = address => address.includes('/channels/101/play') ? firstResponse :
  address.endsWith('/stop') ? response(null, 204) : response({ playable: {
    streams: [{ type: 'hls', sources: ['https://example.test/live.m3u8'] }], drm: {} } });
const slow = api.API.Telia.stream({ id: 101 });
for (let i = 0; i < 10; i++) await Promise.resolve();
assert.equal(requests.length, 1);
let wanted = true;
const obsolete = api.API.Telia.stream({ id: 102 }, null, null, () => wanted);
const obsoleteResult = assert.rejects(obsolete, /playback-cancelled/);
const newest = api.API.Telia.stream({ id: 103 }, null, null, () => true);
wanted = false;
finishFirst(response({ playable: { streams: [{ type: 'hls', sources: ['https://example.test/live.m3u8'] }], drm: {} } }));
const slowStream = await slow;
await obsoleteResult;
const newestStream = await newest;
assert.equal(requests.filter(r => r.address.endsWith('/play')).length, 2);
assert.ok(!requests.some(r => r.address.includes('/channels/102/play')));
await slowStream.release(); await newestStream.release();
answer = (address) => address.endsWith('/stop') ? response(null, 204) : response({ playable: { streams: [] } });
await assert.rejects(api.API.Telia.stream(channels[0]), /sobivat videovoogu/);

// Films and episodes use the assets play route and its own stop request,
// starting at the position Telia returns (seconds).
requests.length = 0;
answer = address => address.endsWith('/stop') ? response(null, 204) : response({ playable: { startPosition: 30,
  streams: [{ type: 'multiformat_hls', sources: ['https://example.test/film.m3u8'] }] } });
const selectedFilmSources = [];
const filmStream = await api.API.Telia.stream({ id: 'asset-97963', assetId: 97963 }, { id: 97963, asset: true },
  null, null, (...fields) => selectedFilmSources.push(fields));
assert.deepEqual(selectedFilmSources, [['multiformat_hls', false]]);
assert.equal(filmStream.type, 'hls');
assert.match(requests[0].address, /\/3\.0\/et\/assets\/97963\/play$/);
assert.equal(requests[0].options.method, 'POST');
assert.equal(filmStream.url, 'https://example.test/film.m3u8');
assert.equal(filmStream.startPositionMs, 30000);
await filmStream.release();
assert.match(requests.at(-1).address, /\/3\.0\/et\/assets\/97963\/stop$/);
answer = () => response({}, 403);
await assert.rejects(api.API.Telia.stream({ id: 'asset-1', assetId: 1 }, { id: 1, asset: true }), error => error.status === 403);

// Malformed play responses can still have allocated a Telia session. Release
// it exactly once and never pass malformed/non-HTTP sources to a player.
for (const streams of [{}, [null], [{ type: 'hls', sources: 'https://example.test/not-an-array' }],
  [{ type: 'hls', sources: ['javascript:invalid'] }]]) {
  requests.length = 0;
  answer = address => address.endsWith('/stop') ? response(null, 204) : response({ playable: { streams } });
  await assert.rejects(api.API.Telia.stream(channels[0]), /sobivat videovoogu/);
  assert.equal(requests.filter(request => request.address.endsWith('/play')).length, 1);
  assert.equal(requests.filter(request => request.address.endsWith('/stop')).length, 1);
}
requests.length = 0;
answer = address => address.endsWith('/stop') ? response(null, 204) : response({ playable: {
  streams: [null, { type: 'hls', sources: [null, 'https://example.test/usable.m3u8'] }] } });
const recoveredStream = await api.API.Telia.stream(channels[0]);
assert.equal(recoveredStream.url, 'https://example.test/usable.m3u8');
await recoveredStream.release();
requests.length = 0;
answer = address => address.endsWith('/play') ? response({}, 500) : response(null, 204);
await assert.rejects(api.API.Telia.stream(channels[0]), /http-500/);
assert.equal(requests.filter(request => request.address.endsWith('/stop')).length, 0);
// A successful response can still fail while its JSON body is read. In that
// case the server may already own a session and it must be released once.
requests.length = 0;
answer = address => address.endsWith('/stop') ? response(null, 204) :
  { ok: true, status: 200, json: () => Promise.reject(new SyntaxError('invalid JSON')) };
await assert.rejects(api.API.Telia.stream(channels[0]), /invalid JSON/);
assert.equal(requests.filter(request => request.address.endsWith('/stop')).length, 1);
requests.length = 0;
const previousRequestTimeout = api.CONFIG.requestTimeoutMs;
api.CONFIG.requestTimeoutMs = 20;
answer = address => address.endsWith('/stop') ? response(null, 204) :
  { ok: true, status: 200, json: () => new Promise(() => {}) };
try { await assert.rejects(api.API.Telia.stream(channels[0]), /request-timeout/); }
finally { api.CONFIG.requestTimeoutMs = previousRequestTimeout; }
assert.equal(requests.filter(request => request.address.endsWith('/stop')).length, 1);
requests.length = 0;
let rejectOldBody, playBodyCount = 0;
const oldBody = new Promise((resolve, reject) => { rejectOldBody = reject; });
answer = address => {
  if (address.endsWith('/stop')) return response(null, 204);
  if (++playBodyCount === 1) return { ok: true, status: 200, json: () => oldBody };
  return response({ playable: { streams: [{ type: 'hls', sources: ['https://example.test/new.m3u8'] }] } });
};
const oldBrokenPlay = api.API.Telia.stream(channels[0]);
const oldBrokenResult = assert.rejects(oldBrokenPlay, /old body failed/);
for (let i = 0; i < 10; i++) await Promise.resolve();
const newAfterBrokenPlay = api.API.Telia.stream(channels[0]);
rejectOldBody(new Error('old body failed'));
await oldBrokenResult;
const currentAfterBroken = await newAfterBrokenPlay;
assert.equal(requests.filter(request => request.address.endsWith('/stop')).length, 0);
await currentAfterBroken.release();
assert.equal(requests.filter(request => request.address.endsWith('/stop')).length, 1);

// An empty TV list remains empty even if the server includes other channel data.
answer = () => response({ channels: { 7: { id: 7, title: 'Hidden' } },
  channelLists: { tv: [{ type: 'all', channelPositions: [] }] } });
assert.equal((await api.API.Telia.channels()).length, 0);

// A malformed response must not masquerade as a successfully empty list.
// The absent ALL list and an explicitly empty list are still valid.
for (const invalid of [null, [], 'channels', {}, { error: 'temporary failure' },
  { channels: null, channelLists: null }, { channels: [] }, { channels: 1 },
  { channelLists: [] }, { channelLists: { tv: {} } },
  { channelLists: { tv: [{ type: 'all', channelPositions: '7' }] } }]) {
  answer = () => response(invalid);
  await assert.rejects(api.API.Telia.channels(), /Kanal/);
}
answer = () => response({ channels: {}, channelLists: {} });
assert.equal((await api.API.Telia.channels()).length, 0);

// ChannelListType/Group.fromString compare without case sensitivity. Ordered,
// theme and unknown types cannot stand in for the requested ALL TV list.
for (const group of ['tv', 'TV', 'Tv']) {
  answer = () => response({ channels: { 7: { id: 7, title: 'Recovered channel' } },
    channelLists: { [group]: [
      { type: 'ordered', channelPositions: [99] },
      { type: 'favorites', channelPositions: [99] },
      { type: 'AlL', channelPositions: [7], channelNumbers: { 7: '007' } },
      { type: 'ALL', channelPositions: [99] }
    ] } });
  const recoveredChannels = await api.API.Telia.channels();
  assert.deepEqual(Array.from(recoveredChannels, (c) => c.id), [7]);
  assert.equal(recoveredChannels[0].number, 1);
}
answer = () => response({ channels: {
  90: { id: 90, title: 'Section', type: 'abstract' },
  8: { id: 8, title: 'First', type: 'channel' },
  5: { id: 5, title: 'Inspira', type: 'inspira' },
  3: { id: 3, title: 'Second', type: 'channel' }
}, channelLists: { tv: [{ type: 'all', channelPositions: [90, 8, 404, 5, 3],
  channelNumbers: { 90: 1, 8: 88, 5: 55, 3: 33 } }] } });
const specialChannels = await api.API.Telia.channels();
assert.deepEqual(Array.from(specialChannels, (c) => [c.id, c.type, c.number]), [
  [90, 'abstract', null], [8, 'channel', 1], [5, 'inspira', 0], [3, 'channel', 2]
]);
answer = () => response({ channels: { 7: { id: 7, title: 'Hidden' } },
  channelLists: { tv: [{ rawType: 'all', channelPositions: [7] }] } });
assert.equal((await api.API.Telia.channels()).length, 0);

// BrandWebViewClient forwards held navigation keys. Its boolean predicate is
// not a throttle: repeat counts 1..6 must all reach our web navigation handler.
const keyListeners = {};
let keyNow = 0;
const keyContext = context({ Date: { now: () => keyNow },
  document: { addEventListener: (name, callback) => { keyListeners[name] = callback; } } });
load(keyContext, 'config.js'); load(keyContext, 'keys.js');
const receivedKeys = [];
keyContext.KEYS.listen((name) => { receivedKeys.push(name); });
keyListeners.keydown({ keyCode: 39, key: 'ArrowRight', target: {}, repeat: false, preventDefault() {} });
keyNow = 1500;
for (let repeat = 1; repeat <= 6; repeat++) {
  keyListeners.keydown({ keyCode: 39, key: 'ArrowRight', target: {}, repeat: true, preventDefault() {} });
}
assert.equal(receivedKeys.length, 7);
assert.ok(receivedKeys.every((name) => name === 'right'));
// Samsung's Guide and ChannelList codes must reach the application so it can
// suppress the channel-rocker shortcuts during catch-up.
for (const [code, name] of [[458, 'guide'], [10073, 'channellist']]) {
  let prevented = false;
  keyListeners.keydown({ keyCode: code, key: '', target: {}, repeat: false, preventDefault() { prevented = true; } });
  assert.equal(receivedKeys.at(-1), name); assert.equal(prevented, true);
}
// Player OK waits for release, or emits one hold action even with key repeats.
const holdEvents = {}, held = [], scheduled = new Map();
let timerSequence = 0, enabled = true;
const holdContext = context({
  setTimeout: fn => { const id = ++timerSequence; scheduled.set(id, fn); return id; },
  clearTimeout: id => scheduled.delete(id),
  document: { addEventListener: (name, fn) => { holdEvents[name] = fn; } },
  addEventListener: (name, fn) => { holdEvents[name] = fn; }
});
load(holdContext, 'keys.js');
holdContext.KEYS.listen(name => held.push(name), () => enabled);
const okEvent = () => ({ keyCode: 13, key: 'Enter', target: {}, preventDefault() {} });
holdEvents.keydown(okEvent());
assert.deepEqual(held, []);
holdEvents.keyup(okEvent());
assert.deepEqual(held, ['ok']);
assert.equal(scheduled.size, 0);
holdEvents.keydown(okEvent());
holdEvents.keydown(okEvent()); // A repeated keydown cannot open the menu.
assert.equal(scheduled.size, 1);
const fireHold = [...scheduled.values()][0]; fireHold();
holdEvents.keyup(okEvent());
assert.deepEqual(held, ['ok', 'okhold']);
holdEvents.keydown(okEvent());
holdEvents.blur();
holdEvents.keyup(okEvent());
assert.deepEqual(held, ['ok', 'okhold']);
holdEvents.keydown(okEvent()); enabled = false;
holdEvents.keyup(okEvent()); // A screen change cancels a pending short press.
assert.deepEqual(held, ['ok', 'okhold']);
// Opening a player from a menu must not reinterpret repeats of the same press
// as another OK or a long press in the new screen.
holdEvents.keydown(okEvent());
assert.deepEqual(held, ['ok', 'okhold', 'ok']);
enabled = true;
holdEvents.keydown(okEvent()); holdEvents.keydown(okEvent());
assert.equal(scheduled.size, 0);
holdEvents.keyup(okEvent());
assert.deepEqual(held, ['ok', 'okhold', 'ok']);
holdEvents.keydown(okEvent()); holdEvents.keyup(okEvent());
assert.deepEqual(held, ['ok', 'okhold', 'ok', 'ok']);
holdEvents.keydown(okEvent());
const cancelledHold = [...scheduled.values()][0];
holdEvents.keydown({ keyCode: 38, key: 'ArrowUp', target: {}, preventDefault() {} });
assert.equal(scheduled.size, 0);
cancelledHold(); holdEvents.keyup(okEvent());
assert.deepEqual(held, ['ok', 'okhold', 'ok', 'ok', 'up']);
// On TV app suspension keyup can be lost; neither the old hold timer nor a
// later keyup may trigger an action when the app becomes visible again.
holdEvents.keydown(okEvent());
const hiddenHold = [...scheduled.values()][0];
holdContext.document.hidden = true; holdEvents.visibilitychange();
assert.equal(scheduled.size, 0);
hiddenHold(); holdEvents.keyup(okEvent());
assert.deepEqual(held, ['ok', 'okhold', 'ok', 'ok', 'up']);
holdContext.document.hidden = false; holdEvents.visibilitychange();
holdEvents.keydown(okEvent()); holdEvents.keyup(okEvent());
assert.deepEqual(held, ['ok', 'okhold', 'ok', 'ok', 'up', 'ok']);

// A held Right opens the guide only once. Its repeats cannot also move the
// guide focus, while a fresh hold within the guide may repeat normally.
const transitionEvents = {}, transitionKeys = [];
let keyScreen = 'player:screen';
const transitionContext = context({ document: { addEventListener: (name, fn) => { transitionEvents[name] = fn; } },
  addEventListener: (name, fn) => { transitionEvents[name] = fn; } });
load(transitionContext, 'keys.js');
transitionContext.KEYS.listen(name => {
  transitionKeys.push(name);
  if (keyScreen === 'player:screen' && name === 'right') keyScreen = 'main:screen';
  else if (keyScreen === 'main:modal' && name === 'back') keyScreen = 'main:screen';
}, () => false, () => keyScreen);
const navEvent = (code, key, repeat = false) => ({ keyCode: code, key, repeat, target: {}, preventDefault() {} });
transitionEvents.keydown(navEvent(39, 'ArrowRight'));
transitionEvents.keydown(navEvent(39, 'ArrowRight', true));
transitionEvents.keydown(navEvent(39, 'ArrowRight', true));
assert.deepEqual(transitionKeys, ['right']);
transitionEvents.keyup(navEvent(39, 'ArrowRight'));
transitionEvents.keydown(navEvent(39, 'ArrowRight'));
transitionEvents.keydown(navEvent(39, 'ArrowRight', true));
assert.deepEqual(transitionKeys, ['right', 'right', 'right']);
keyScreen = 'main:modal';
transitionEvents.keydown(navEvent(27, 'Escape'));
transitionEvents.keydown(navEvent(27, 'Escape', true));
assert.deepEqual(transitionKeys, ['right', 'right', 'right', 'back']);
transitionEvents.keyup(navEvent(27, 'Escape'));
transitionEvents.keydown(navEvent(27, 'Escape'));
assert.deepEqual(transitionKeys, ['right', 'right', 'right', 'back', 'back']);
answer = () => response({ channels: { 7: { id: 7, title: 'Radio' } },
  channelLists: { radio: [{ type: 'all', channelPositions: [7] }] } });
assert.equal((await api.API.Telia.channels()).length, 0);

// EstonianTime.currentLocalDate derives its calendar day from Europe/Tallinn,
// including when the device uses UTC and its locale formats en-CA with slashes.
class UTCDeviceDate extends Date {
  getFullYear() { return this.getUTCFullYear(); }
  getMonth() { return this.getUTCMonth(); }
  getDate() { return this.getUTCDate(); }
}
for (const legacy of [false, true]) {
  const dateRequests = [];
  const c = context({
    Date: UTCDeviceDate,
    Intl: { DateTimeFormat: function (locale, options) {
      const formatter = new Intl.DateTimeFormat(locale, options);
      return {
        format: (date) => formatter.format(date).replace(/-/g, '/'),
        ...(legacy ? {} : { formatToParts: (date) => formatter.formatToParts(date) })
      };
    } },
    fetch: async (address) => { dateRequests.push(new URL(address)); return response({ categoryItems: {}, relations: { programmes: {} } }); }
  });
  load(c, 'config.js'); load(c, 'api.js');
  for (const [instant, date, start, end, duration] of [
    ['2026-03-29T12:00:00Z', '2026-03-29', '2026-03-28T22:00:00Z', '2026-03-29T21:00:00Z', 23],
    ['2026-10-25T12:00:00Z', '2026-10-25', '2026-10-24T21:00:00Z', '2026-10-25T22:00:00Z', 25],
    ['2026-11-10T22:30:00Z', '2026-11-11', '2026-11-10T22:00:00Z', '2026-11-11T22:00:00Z', 24]
  ]) {
    const day = c.API.calendarDay(0, Date.parse(instant));
    assert.equal(day.date, date);
    assert.equal(day.start, Date.parse(start));
    assert.equal(day.end, Date.parse(end));
    assert.equal((day.end - day.start) / 3600000, duration);
    assert.equal(c.API.calendarDay(1, Date.parse(instant)).start, day.end);
    assert.equal(c.API.formatTime(day.start), '00:00');
  }
  for (const [start, end, day] of [
    ['2026-11-10T22:30:00Z', '2026-11-10T23:00:00Z', '2026-11-10'],
    ['2026-06-10T21:30:00Z', '2026-06-10T22:00:00Z', '2026-06-10']
  ]) {
    dateRequests.length = 0;
    await c.API.Telia.guide([{ id: 7 }], Date.parse(start), Date.parse(end));
    assert.equal(dateRequests.length, 1);
    assert.equal(dateRequests[0].searchParams.get('startAt'), new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().replace('.000Z', 'Z'));
    assert.equal(dateRequests[0].searchParams.get('endAt'), day + 'T00:00:00Z');
  }
  for (const [start, end, expectedDays] of [
    ['2026-03-28T22:00:00Z', '2026-03-29T21:00:00Z', ['2026-03-28', '2026-03-29']], // 23-hour day
    ['2026-10-24T21:00:00Z', '2026-10-25T22:00:00Z', ['2026-10-24', '2026-10-25']], // 25-hour day
    ['2026-03-28T22:00:00Z', '2026-03-29T21:01:00Z', ['2026-03-28', '2026-03-29']],
    ['2026-10-24T21:00:00Z', '2026-10-25T22:01:00Z', ['2026-10-24', '2026-10-25']]
  ]) {
    dateRequests.length = 0;
    await c.API.Telia.guide([{ id: 7 }], Date.parse(start), Date.parse(end));
    assert.deepEqual(dateRequests.map((r) => r.searchParams.get('endAt').slice(0, 10)), expectedDays);
  }
}
const noTimeZone = context({ Intl: {}, fetch: async () => { throw Error('unexpected request'); } });
load(noTimeZone, 'config.js'); load(noTimeZone, 'api.js');
await assert.rejects(noTimeZone.API.Telia.guide([{ id: 7 }], Date.parse('2026-11-10T22:30:00Z'),
  Date.parse('2026-11-10T23:00:00Z')), /Europe\/Tallinn/);

// A programme shortly after Tallinn midnight starts on the previous UTC day.
// Model the API's startAt/endAt filters so a request for only the local date
// would omit it, and verify failed UTC segments don't claim complete coverage.
const guideProgrammes = [
  { id: 61, channelId: 7, startAt: '2026-11-10T22:10:00Z', endAt: '2026-11-10T22:40:00Z' },
  { id: 63, channelId: 7, startAt: '2026-11-10T23:59:59.250Z', endAt: '2026-11-10T23:59:59.750Z' },
  { id: 62, channelId: 7, startAt: '2026-11-11T10:00:00Z', endAt: '2026-11-11T11:00:00Z' }
];
let failPreviousUtc = false, utcRequests = [];
const utcContext = context({ fetch: async address => {
  const params = new URL(address).searchParams;
  const lower = Date.parse(params.get('endAt')), upper = Date.parse(params.get('startAt'));
  utcRequests.push(lower);
  if (failPreviousUtc && lower === Date.parse('2026-11-10T00:00:00Z')) return response({}, 503);
  const programmes = Object.fromEntries(guideProgrammes.filter(p => Date.parse(p.startAt) <= upper && Date.parse(p.endAt) > lower)
    .map(p => [p.id, p]));
  return response({ categoryItems: {}, relations: { programmes } });
} });
load(utcContext, 'config.js'); load(utcContext, 'api.js');
const localDayStart = Date.parse('2026-11-10T22:00:00Z'), localDayEnd = Date.parse('2026-11-11T22:00:00Z');
let fullLocalGuide = await utcContext.API.Telia.guide([{ id: 7 }], localDayStart, localDayEnd);
assert.deepEqual(Array.from(fullLocalGuide[7], p => p.id), [61, 63, 62]);
assert.equal(fullLocalGuide._coverage.partial, false);
failPreviousUtc = true;
fullLocalGuide = await utcContext.API.Telia.guide([{ id: 7 }], localDayStart, localDayEnd);
assert.deepEqual(Array.from(fullLocalGuide[7], p => p.id), [62]);
assert.equal(fullLocalGuide._coverage.partial, true);
assert.deepEqual(Array.from(fullLocalGuide._coverage.ranges, range => Array.from(range)),
  [[Date.parse('2026-11-11T00:00:00Z'), localDayEnd]]);

// Consecutive local-day searches reuse the one shared UTC response. The cache
// is bounded, tied to the session and channel set, and never keeps failures.
failPreviousUtc = false; utcRequests = [];
let segmentOptions = { segments: [] };
await utcContext.API.Telia.guide([{ id: 7 }], localDayStart, localDayEnd, segmentOptions);
await utcContext.API.Telia.guide([{ id: 7 }], Date.parse('2026-11-09T22:00:00Z'), localDayStart, segmentOptions);
assert.equal(utcRequests.length, 3); assert.ok(segmentOptions.segments.length <= 2);
await utcContext.API.Telia.guide([{ id: 8 }], Date.parse('2026-11-09T22:00:00Z'), localDayStart, segmentOptions);
assert.equal(utcRequests.length, 5); // another channel set cannot reuse entries
utcContext.API.Telia.clearPairedSession();
await utcContext.API.Telia.guide([{ id: 8 }], Date.parse('2026-11-09T22:00:00Z'), localDayStart, segmentOptions);
assert.equal(utcRequests.length, 7); // neither can a new session
utcRequests = []; segmentOptions = { segments: [] }; failPreviousUtc = true;
await utcContext.API.Telia.guide([{ id: 7 }], localDayStart, localDayEnd, segmentOptions);
failPreviousUtc = false;
await utcContext.API.Telia.guide([{ id: 7 }], localDayStart, localDayEnd, segmentOptions);
assert.equal(utcRequests.length, 3); // the failed segment is requested again

// An HTTP success without the required guide objects cannot clear an
// existing guide or mark that segment cached. Retrying must hit the service.
let malformedGuide = true, malformedRequests = 0;
const malformedContext = context({ fetch: async address => {
  malformedRequests++;
  const day = new URL(address).searchParams.get('endAt');
  if (malformedGuide && day.startsWith('2026-11-10')) return response({ error: 'temporary error' });
  return response({ categoryItems: {}, relations: { programmes: {} } });
} });
load(malformedContext, 'config.js'); load(malformedContext, 'api.js');
const malformedCache = { segments: [] };
let incompleteGuide = await malformedContext.API.Telia.guide([{ id: 7 }], localDayStart, localDayEnd, malformedCache);
assert.equal(incompleteGuide._coverage.partial, true);
assert.deepEqual(Array.from(incompleteGuide._coverage.ranges, range => Array.from(range)),
  [[Date.parse('2026-11-11T00:00:00Z'), localDayEnd]]);
malformedGuide = false;
incompleteGuide = await malformedContext.API.Telia.guide([{ id: 7 }], localDayStart, localDayEnd, malformedCache);
assert.equal(incompleteGuide._coverage.partial, false);
assert.equal(malformedRequests, 3);
for (const body of [null, {}, { categoryItems: {}, relations: { programmes: [] } }, { categoryItems: {}, relations: { programmes: 'bad' } }]) {
  answer = () => response(body);
  await assert.rejects(api.API.Telia.guide(channels, localDayStart, localDayStart + 3600000), /invalid-guide-response/);
}
// relations.programmes is nullable and then means an empty
// list, so an otherwise valid empty response must not be marked as a failure.
for (const body of [{ categoryItems: {}, relations: {} }, { categoryItems: {}, relations: { programmes: null } }]) {
  answer = () => response(body);
  const emptyGuide = await api.API.Telia.guide(channels, localDayStart, localDayStart + 3600000);
  assert.equal(emptyGuide._coverage.partial, false);
  assert.equal(emptyGuide[7].length, 0);
}
for (const body of [
  { categoryItems: { 7: {} }, relations: { programmes: {} } },
  { categoryItems: { 7: [null] }, relations: { programmes: {} } },
  { categoryItems: { 7: [{ related: 'bad' }] }, relations: { programmes: {} } },
  { categoryItems: { 7: [{ related: { programmeIds: 'bad' } }] }, relations: { programmes: {} } },
  { categoryItems: {}, relations: { programmes: { 1: { id: 1, channelId: 7, startAt: 'bad', endAt: '2026-11-11T00:00:00Z' } } } },
  { categoryItems: {}, relations: { programmes: { 1: { id: 1, channelId: 7, startAt: '2026-11-11T00:00:00Z', endAt: '2026-11-10T23:00:00Z' } } } }
]) {
  answer = () => response(body);
  await assert.rejects(api.API.Telia.guide(channels, localDayStart, localDayStart + 3600000), /invalid-guide-response/);
}

// A bad nested list must be evicted from a history-search segment cache so a
// retry can load a corrected answer for the very same UTC day.
let nestedRequests = 0, nestedMalformed = true;
const nestedContext = context({ fetch: async () => {
  nestedRequests++;
  return response({ categoryItems: { 7: [{ name: 'Saade', related: { programmeIds: nestedMalformed ? 'bad' : [71] } }] },
    relations: { programmes: { 71: { id: 71, channelId: 7, startAt: '2026-11-10T22:10:00Z', endAt: '2026-11-10T22:40:00Z' } } } });
} });
load(nestedContext, 'config.js'); load(nestedContext, 'api.js');
const nestedCache = { segments: [] };
await assert.rejects(nestedContext.API.Telia.guide([{ id: 7 }], localDayStart, localDayStart + 3600000, nestedCache), /invalid-guide-response/);
nestedMalformed = false;
const recoveredNestedGuide = await nestedContext.API.Telia.guide([{ id: 7 }], localDayStart, localDayStart + 3600000, nestedCache);
assert.equal(nestedRequests, 2);
assert.equal(recoveredNestedGuide[7][0].title, 'Saade');

// Overlapping day answers must not duplicate programmes, or include out-of-range ones.
const from = Date.parse('2026-11-10T10:00:00Z'), to = Date.parse('2026-11-11T11:00:00Z');
answer = () => response({ categoryItems: { 7: [
  { name: 'Saade', related: { programmeIds: [1, 3, 999] } },
  { name: 'Vana saade', related: { programmeIds: [2] } }
] }, relations: { programmes: {
  1: { id: 1, channelId: 7, startAt: '2026-11-10T12:00:00Z', endAt: '2026-11-10T13:00:00Z' },
  2: { id: 2, channelId: 7, startAt: '2026-11-09T12:00:00Z', endAt: '2026-11-09T13:00:00Z' },
  3: { id: 3, channelId: 7, startAt: '2026-11-11T08:00:00Z', endAt: '2026-11-11T09:00:00Z' }
} } });
requests.length = 0;
const guide = await api.API.Telia.guide(channels, from, to);
assert.equal(requests.length, 2);
assert.equal(guide[7].length, 2);
assert.equal(guide[7][0].title, 'Saade');
assert.equal(guide[7][1].id, 3);
assert.equal(guide[7][1].title, 'Saade');
assert.ok(requests.every((r) => r.options.credentials === 'include'));

// The guide goes through relations.programmes, keeps programmes
// without a ContentItem, and uses the first matching item's metadata. A content
// category is not authoritative for the airing's channel.
answer = () => response({ categoryItems: {
  7: [{ name: 'First title', related: { programmeIds: [42] } }],
  8: [{ name: 'Duplicate title', related: { programmeIds: [42] } }]
}, relations: { programmes: {
  airing: { id: 42, channelId: 8, startAt: '2026-11-10T12:00:00Z', endAt: '2026-11-10T13:00:00Z' },
  orphan: { id: 43, channelId: 8, startAt: '2026-11-10T13:00:00Z', endAt: '2026-11-10T14:00:00Z' }
} } });
const relationGuide = await api.API.Telia.guide([{ id: 7 }, { id: 8 }], from, to);
assert.equal(relationGuide[7].length, 0);
assert.equal(relationGuide[8].length, 2);
assert.equal(relationGuide[8][0].id, 42);
assert.equal(relationGuide[8][0].title, 'First title');
assert.equal(relationGuide[8][1].id, 43);
assert.equal(relationGuide[8][1].title, '');
answer = () => response({}, 401);
await assert.rejects(api.API.Telia.guide(channels, from, to), /not-signed-in/);
answer = () => response({}, 503);
await assert.rejects(api.API.Telia.guide(channels, from, to), /http-503/);

// A successful UTC segment cannot mark another failed segment as cached,
// including when the request spans the autumn clock change.
const autumnStart = Date.parse('2026-10-24T21:00:00Z');
const autumnEnd = Date.parse('2026-10-26T22:00:00Z');
answer = address => new URL(address).searchParams.get('endAt').startsWith('2026-10-26') ?
  response({}, 503) : response({ categoryItems: {}, relations: { programmes: {} } });
const partialGuide = await api.API.Telia.guide(channels, autumnStart, autumnEnd);
assert.equal(partialGuide._coverage.partial, true);
assert.deepEqual(Array.from(partialGuide._coverage.ranges, range => Array.from(range)),
  [[autumnStart, Date.parse('2026-10-25T00:00:00Z')],
    [Date.parse('2026-10-25T00:00:00Z'), Date.parse('2026-10-26T00:00:00Z')]]);
assert.equal(Object.keys(partialGuide).includes('_coverage'), false);

// Only Telia's two defined error codes mean a wrong/locked PIN. No body is
// required for a successful validation.
answer = () => ({ ok: true, status: 204, json: async () => { throw Error('no body'); } });
assert.equal((await api.API.Telia.validatePin('1234')).ok, true);
answer = () => response({ errorCode: 'E_WRONG_PIN', data: { remainingAttempts: 0 } }, 400);
let pin = await api.API.Telia.validatePin('0000');
assert.equal(pin.wrong, true);
assert.equal(pin.failed, false);
assert.equal(pin.remainingAttempts, 0);
answer = () => response({ errorCode: 'E_PIN_LOCKED', data: { lockedUntil: 1794348000 } }, 400);
pin = await api.API.Telia.validatePin('0000');
assert.equal(pin.locked, true);
assert.equal(pin.lockedUntilMs, 1794348000000);
for (const body of [null, {}, { errorCode: 'E_SESSION_EXPIRED' }]) {
  answer = () => response(body, 401);
  pin = await api.API.Telia.validatePin('0000');
  assert.equal(pin.failed, true);
  assert.equal(pin.wrong, false);
  assert.equal(pin.locked, false);
}

// A stalled connection or error body must release PIN validation, even on
// older TVs without AbortController. It is a technical error, not a wrong PIN.
for (const bodyStalls of [false, true]) {
  for (const abortAvailable of [false, true]) {
    const timers = new Map(); let next = 0, signal;
    const c = context({
      ...(abortAvailable ? { AbortController } : {}),
      setTimeout: fn => { timers.set(++next, fn); return next; },
      clearTimeout: id => timers.delete(id),
      fetch: (url, options) => {
        signal = options.signal;
        return bodyStalls ? Promise.resolve({ ok: false, status: 400, json: () => new Promise(() => {}) }) : new Promise(() => {});
      }
    });
    load(c, 'config.js'); load(c, 'api.js');
    const pendingPin = c.API.Telia.validatePin('1234');
    for (let i = 0; i < 6; i++) await Promise.resolve();
    assert.equal(timers.size, 1);
    [...timers.values()][0]();
    const result = await pendingPin;
    assert.equal(result.failed, true);
    assert.equal(result.ok, false);
    assert.equal(timers.size, 0);
    if (abortAvailable) assert.equal(signal.aborted, true);
  }
}

// Exercise the real PIN dialog handlers with an intentionally slow answer.
// Expose its closure only inside this VM; production scripts gain no test API.
const nodes = new Map();
function node(id) {
  if (!nodes.has(id)) {
    const classes = new Set(id === 'modal' ? ['hidden'] : []);
    nodes.set(id, { textContent: '', children: [], querySelector: () => null, querySelectorAll: () => [],
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c) } });
  }
  return nodes.get(id);
}
let finishPin, rejectPin, pinCalls = 0, unlocked = 0;
const dialog = context({ CONFIG: api.CONFIG,
  API: { isDemo: () => false, Telia: { clearPairedSession() {} }, calendarDay: api.API.calendarDay, formatTime: api.API.formatTime, source: { validatePin: () => {
    pinCalls++; return new Promise((resolve, reject) => { finishPin = resolve; rejectPin = reject; });
  } } },
  PLAYER: { stop() {} }, FOCUS: { get: () => null, set() {}, scope() {}, first() {} },
  document: { readyState: 'loading', addEventListener() {}, getElementById: node, querySelectorAll: () => [] },
  setInterval() {}, setTimeout() {}, clearTimeout() {} });
vm.runInContext(source('app.js').replace('  // ---------- start ----------',
  '  global.pinTest = { open: askPin, close: closeModal, login: goLogin, screen: function() { return S.screen; }, digit: function(d) { modalState.digit(d); } };\n' +
  '  global.guideTest = { load: loadAll, channels: function() { return S.channels; }, numbered: numberedChannel, label: channelLabel, show: showProgramme, now: nowProgramme, setGuide: function(g) { S.guide = g; } };\n  // ---------- start ----------'), dialog);
dialog.pinTest.open(() => unlocked++);
for (const d of '12341234') dialog.pinTest.digit(d);
assert.equal(pinCalls, 1);
dialog.pinTest.close();
dialog.pinTest.open(() => unlocked++);
finishPin({ ok: true });
await Promise.resolve();
assert.equal(unlocked, 0);
assert.equal(node('modal').classList.contains('hidden'), false);
for (const d of '1234') dialog.pinTest.digit(d);
assert.equal(pinCalls, 2);
finishPin({ ok: true });
await Promise.resolve();
assert.equal(unlocked, 1);
assert.equal(node('modal').classList.contains('hidden'), true);
// Session expiry while the PIN prompt is open must close it and discard any
// late success; the old callback must not open content after returning to login.
dialog.pinTest.open(() => unlocked++);
for (const d of '1234') dialog.pinTest.digit(d);
assert.equal(pinCalls, 3);
dialog.pinTest.login();
assert.equal(dialog.pinTest.screen(), 'login');
assert.equal(node('modal').classList.contains('hidden'), true);
finishPin({ ok: true }); await Promise.resolve();
assert.equal(unlocked, 1);
assert.equal(dialog.pinTest.screen(), 'login');
dialog.pinTest.open(() => unlocked++);
for (const d of '1234') dialog.pinTest.digit(d);
rejectPin(new Error('offline')); await Promise.resolve(); await Promise.resolve();
assert.match(node('pin-msg').textContent, /tehniline tõrge/);
for (const d of '1234') dialog.pinTest.digit(d);
assert.equal(pinCalls, 5);
finishPin({ ok: true }); await Promise.resolve();
assert.equal(unlocked, 2);

// Exercise actual screen loading and programme dialogs, not only pure rules.
dialog.API.source.channels = async () => specialChannels;
dialog.API.source.guide = async () => ({});
await dialog.guideTest.load();
assert.deepEqual(Array.from(dialog.guideTest.channels(), (c) => c.id), [90, 8, 5, 3]);
assert.equal(dialog.guideTest.numbered(0).id, 5); // null must not coerce to 0
assert.equal(dialog.guideTest.label(specialChannels[0]), 'Section');
assert.equal(dialog.guideTest.label(specialChannels[2]), '0 Inspira');
dialog.guideTest.setGuide({ 8: [airing] });
assert.equal(dialog.guideTest.now(8, 1000).now, null);
assert.equal(dialog.guideTest.now(8, 1001).now.startAt, 1000);
const pastAiring = { id: 100, title: 'Past programme', channelId: 8,
  startAt: Date.now() - 7262000, endAt: Date.now() - 1000 };
dialog.guideTest.show(pastAiring);
assert.match(node('modal-box').innerHTML, /2 h 1 min/);
assert.match(node('modal-box').innerHTML, /data-a="catchup"/);
dialog.guideTest.show({ ...pastAiring, channelId: 90 });
assert.ok(!node('modal-box').innerHTML.includes('data-a="catchup"'));

// Saved installations leave the old default; custom pages are retained.
for (const [saved, expected] of [
  ['https://inet-static.mw.elion.ee/dtv-frontend-android-live/', 'https://www.teliatv.ee/'],
  ['https://example.test/login', 'https://example.test/login']
]) {
  const c = context({ localStorage: { getItem: () => JSON.stringify({ webUrl: saved }) } });
  load(c, 'config.js');
  assert.equal(c.CONFIG.webUrl, expected);
}
for (const [saved, expected] of [
  ['https://inet-publicapi.mw.elion.ee/dtv-api/', 'https://api.teliatv.ee/dtv-api/'],
  ['https://example.test/api/', 'https://example.test/api/']
]) {
  const c = context({ localStorage: { getItem: () => JSON.stringify({ apiBase: saved }) } });
  load(c, 'config.js');
  assert.equal(c.CONFIG.apiBase, expected);
}

// Browser SSO initialization is needed only after the users endpoint rejects
// the existing API session. Successful initialization still needs verification.
requests.length = 0;
answer = () => response([]);
assert.equal(await api.API.Telia.checkSession(), true);
assert.equal(requests.length, 1);
for (const verified of [true, false]) {
  requests.length = 0;
  answer = (address, options) => options.method === 'POST' ? response({}) :
    response([], requests.length === 1 || !verified ? 401 : 200);
  assert.equal(await api.API.Telia.checkSession(), verified);
  assert.equal(requests.length, 3);
  const auth = requests[1];
  assert.equal(auth.address, 'https://api.teliatv.ee/dtv-api/3.0/et/authentication/sso');
  assert.equal(auth.options.credentials, 'include');
  assert.equal(auth.options.headers['Content-Type'], 'application/x-www-form-urlencoded');
  const form = new URLSearchParams(auth.options.body);
  assert.deepEqual([...form.keys()].sort(), ['swVersion', 'ui', 'uiVersion']);
  assert.equal(form.get('ui'), 'tv-web');
}
requests.length = 0;
answer = (address, options) => response({}, options.method === 'POST' ? 503 : 401);
await assert.rejects(api.API.Telia.checkSession(), /http-503/);

// No connection or stalled JSON body can hold session checking indefinitely,
// including on TV engines without AbortController.
for (const bodyStalls of [false, true]) {
  for (const abortAvailable of [false, true]) {
    const timers = new Map(); let next = 0, signal;
    const c = context({
      ...(abortAvailable ? { AbortController } : {}),
      setTimeout: (fn) => { timers.set(++next, fn); return next; },
      clearTimeout: (id) => timers.delete(id),
      fetch: (url, options) => {
        signal = options.signal;
        return bodyStalls ? Promise.resolve({ ok: true, status: 200, json: () => new Promise(() => {}) }) : new Promise(() => {});
      }
    });
    load(c, 'config.js'); load(c, 'api.js');
    const pending = c.API.Telia.checkSession();
    const rejected = assert.rejects(pending, /request-timeout/);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    [...timers.values()][0]();
    await rejected;
    assert.equal(timers.size, 0);
    if (abortAvailable) assert.equal(signal.aborted, true);
  }
}
answer = () => response({}, 401);
assert.equal(await api.API.Telia.checkSession(), false);
answer = () => response({}, 503);
await assert.rejects(api.API.Telia.checkSession(), /http-503/);
answer = () => { throw new TypeError('network unavailable'); };
await assert.rejects(api.API.Telia.checkSession(), /network unavailable/);

// Real sign-in handlers: first-party popup, polling/manual deduplication,
// cancellation, and stale authentication never replacing a later session.
const loginTimers = new Map(), loginNodes = new Map();
let timerId = 0, sessionCalls = 0, resolveSession, rejectSession, lastLoginFocus;
const signinWindows = [];
function loginNode(id) {
  if (!loginNodes.has(id)) {
    const classes = new Set(['hidden']);
    loginNodes.set(id, { textContent: '', src: '', focus() {},
      classList: { add: (v) => classes.add(v), remove: (v) => classes.delete(v), contains: (v) => classes.has(v) }
    });
  }
  return loginNodes.get(id);
}
const login = context({ CONFIG: api.CONFIG,
  open: (url) => {
    const popup = { url, closed: false, close() { this.closed = true; }, focus() {} };
    signinWindows.push(popup); return popup;
  },
  setInterval() {},
  API: { ...api.API, Telia: { clearPairedSession() {}, channels: () => new Promise(() => {}), checkSession: () => {
    sessionCalls++; return new Promise((resolve, reject) => { resolveSession = resolve; rejectSession = reject; });
  } }, Demo: { channels: () => new Promise(() => {}) } },
  PLAYER: { stop() {} }, FOCUS: { set(value) { lastLoginFocus = value; }, scope() {} },
  document: { readyState: 'loading', addEventListener() {}, getElementById: loginNode, querySelectorAll: () => [] },
  setTimeout: (fn) => {
    const id = ++timerId;
    loginTimers.set(id, () => { loginTimers.delete(id); fn(); }); return id;
  },
  clearTimeout: (id) => loginTimers.delete(id)
});
// Keep this fixture's demo pending, so no unrelated screens need mocking.
login.API.useDemo = function () { this.source = this.Demo; };
login.API.useTelia = function () { this.source = this.Telia; };
vm.runInContext(source('app.js').replace('  // ---------- start ----------',
  '  global.loginTest = { open: openSignin, finish: finishSignin, back: goLogin, demo: startDemo, screen: function() { return S.screen; } };\n  // ---------- start ----------'), login);
login.loginTest.open();
assert.equal(signinWindows[0].url, api.CONFIG.webUrl);
assert.match(loginNode('signin-help').textContent, /Telia veebilehel/);
assert.ok(!readFileSync(new URL('../index.html', import.meta.url), 'utf8').includes('<iframe'));
const staleHelp = [...loginTimers.values()][0];
login.loginTest.open();
assert.equal(signinWindows[0].closed, true);
assert.equal(loginTimers.size, 1);
[...loginTimers.values()][0]();
assert.equal(sessionCalls, 1);
login.loginTest.finish();
assert.equal(sessionCalls, 1); // polling and manual checks share a single request
login.loginTest.back();
assert.equal(lastLoginFocus, loginNode('btn-signin-code')); // Code login is the primary remote action.
assert.equal(loginTimers.size, 0);
assert.equal(signinWindows[1].closed, true);
resolveSession(true);
for (let i = 0; i < 5; i++) await Promise.resolve();
assert.equal(login.loginTest.screen(), 'login'); // ignored after cancellation
staleHelp();
assert.equal(loginNode('signin-status').classList.contains('hidden'), true);
login.loginTest.finish(); login.loginTest.finish();
assert.equal(sessionCalls, 2);
rejectSession(new Error('request-timeout'));
for (let i = 0; i < 5; i++) await Promise.resolve();
assert.match(loginNode('login-status').textContent, /ei vastanud/);
login.loginTest.finish();
assert.equal(sessionCalls, 3); // retry after failure is allowed
login.loginTest.demo();
resolveSession(true);
for (let i = 0; i < 5; i++) await Promise.resolve();
assert.equal(login.API.source, login.API.Demo);

// Blocked popup does not navigate away, poll, or report a successful login.
const openWindow = login.open;
login.open = () => null;
login.loginTest.open();
assert.equal(login.loginTest.screen(), 'signin');
assert.equal(loginTimers.size, 0);
assert.match(loginNode('signin-status').textContent, /ei saanud avada/);
login.open = () => { throw new Error('unsupported'); };
login.loginTest.open();
assert.equal(loginTimers.size, 0);
assert.match(loginNode('signin-status').textContent, /Ava samas aknas/);
login.open = openWindow;

// An unauthenticated response leaves the original window open for completion.
login.loginTest.open();
const popup = signinWindows.at(-1);
login.loginTest.finish();
resolveSession(false);
for (let i = 0; i < 5; i++) await Promise.resolve();
assert.equal(popup.closed, false);
assert.equal(login.loginTest.screen(), 'signin');
assert.equal(loginTimers.size, 1);
assert.match(loginNode('signin-status').textContent, /seanssi ei leitud/);

// Network failure remains retryable without discarding progress in Telia's UI.
login.loginTest.finish();
rejectSession(new TypeError('network'));
for (let i = 0; i < 5; i++) await Promise.resolve();
assert.equal(popup.closed, false);
assert.equal(loginTimers.size, 1);
assert.match(loginNode('signin-status').textContent, /ei saanud kontrollida/);

// Verified success alone switches providers, releases polling and closes login.
[...loginTimers.values()][0]();
resolveSession(true);
for (let i = 0; i < 5; i++) await Promise.resolve();
assert.equal(login.API.source, login.API.Telia);
assert.equal(popup.closed, true);
assert.equal(loginTimers.size, 0);

// A closed window gets its final scheduled check, then stops polling on failure.
login.loginTest.open();
signinWindows.at(-1).closed = true;
[...loginTimers.values()][0]();
resolveSession(false);
for (let i = 0; i < 5; i++) await Promise.resolve();
assert.equal(loginTimers.size, 0);

// Automatic waiting is bounded, but a manual check can still complete later.
login.loginTest.open();
const oldNow = login.Date;
login.Date = { now: () => Date.now() + api.CONFIG.signinWaitMs + 1 };
[...loginTimers.values()][0]();
resolveSession(false);
for (let i = 0; i < 5; i++) await Promise.resolve();
assert.equal(loginTimers.size, 0);
assert.match(loginNode('signin-status').textContent, /kontroll peatus/);
login.loginTest.finish();
resolveSession(true);
for (let i = 0; i < 5; i++) await Promise.resolve();
assert.equal(login.API.source, login.API.Telia);
login.Date = oldNow;

// Explicit browser fallback and retry keep the intended URL; neither mode
// manufactures a pairing code or treats a page load as authentication.
login.loginTest.open('web');
assert.equal(signinWindows.at(-1).url, api.CONFIG.webUrl);
assert.match(loginNode('signin-title').textContent, /Telia aknas/);
assert.ok(!loginNode('signin-help').textContent.includes('tere.teliatv.ee'));
login.loginTest.open('tv');
assert.equal(signinWindows.at(-1).url, api.CONFIG.tvSigninUrl);
login.loginTest.back();

function playerFixture(native = true, extra = {}) {
  const timers = new Map(), timeouts = new Map(), classes = new Set(), prepared = [], errors = [], calls = [];
  let seq = 0, state = 'NONE', listener, position = 25000;
  const p = {
    getState: () => state,
    open: () => { calls.push('open'); state = 'IDLE'; },
    close: () => { calls.push('close'); state = 'NONE'; },
    stop: () => { calls.push('stop'); if (state === 'IDLE') throw Error('stop in IDLE'); state = 'IDLE'; },
    setDisplayRect() {}, setDrm() {},
    setListener: (l) => { listener = l; },
    prepareAsync: (ok, fail) => prepared.push({ ok, fail }),
    getDuration: () => 100000, getCurrentTime: () => position,
    seekTo: (ms, ok) => { position = ms; calls.push('seek:' + ms); if (ok) ok(); },
    play: () => { calls.push('play'); state = 'PLAYING'; },
    pause: () => { calls.push('pause'); state = 'PAUSED'; }
  };
  const c = context({
    document: { documentElement: { classList: { add: (v) => classes.add(v), remove: (v) => classes.delete(v) } } },
    setInterval: (fn) => { timers.set(++seq, fn); return seq; }, clearInterval: (id) => timers.delete(id),
    setTimeout: (fn) => { timeouts.set(++seq, fn); return seq; }, clearTimeout: (id) => timeouts.delete(id),
    ...(native ? { webapis: { avplay: p } } : {}), ...extra
  });
  const draw = { addColorStop() {} };
  const canvas = { width: 1920, height: 1080, style: {}, getContext: () => ({
    createLinearGradient: () => draw, fillRect() {}, beginPath() {}, arc() {}, fill() {}, fillText() {}
  }) };
  let src = null;
  const video = { style: {}, paused: true, ended: false, error: null, play() { calls.push('html5-play'); this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; }, load() { this.error = null; }, getAttribute: () => src, removeAttribute: () => { src = null; },
    set src(v) { src = v; }, get src() { return src; } };
  load(c, 'player.js');
  return { player: c.PLAYER, native: p, els: { canvas, video }, classes, prepared, errors, calls, timers, timeouts,
    fail: () => listener.onerror('test-error'), progress: () => listener.oncurrentplaytime(1000),
    completionHandler: () => listener.onstreamcompleted };
}
const stream = { url: 'https://example.test/live.mpd', playready: 'https://example.test/license' };

// The normalized clear multiformat HLS result must use HTML playback even
// when AVPlay exists; otherwise the API preference would not change routing.
const clearHlsRouting = playerFixture();
assert.equal(clearHlsRouting.player.play(clearHlsRouting.els, clearMultiHlsForRouting), 'html5');
assert.equal(clearHlsRouting.calls.includes('open'), false);
clearHlsRouting.els.video.onplaying();
clearHlsRouting.player.stop(clearHlsRouting.els);

// AVPlay can issue DRM events during setup, so the listener must already be
// registered while PlayReady properties are configured in the IDLE state.
const drmOrdering = playerFixture(), drmOrder = [];
const originalListener = drmOrdering.native.setListener, originalSetDrm = drmOrdering.native.setDrm;
drmOrdering.native.setListener = listener => { drmOrder.push('listener'); originalListener(listener); };
drmOrdering.native.setDrm = (...args) => { drmOrder.push('drm'); assert.equal(drmOrdering.native.getState(), 'IDLE'); originalSetDrm(...args); };
drmOrdering.player.play(drmOrdering.els, stream);
assert.deepEqual(drmOrder, ['listener', 'drm']);
drmOrdering.player.stop(drmOrdering.els);
const synchronousDrmError = playerFixture(); let earlyDrmListener;
const previousSetListener = synchronousDrmError.native.setListener;
synchronousDrmError.native.setListener = listener => { earlyDrmListener = listener; previousSetListener(listener); };
synchronousDrmError.native.setDrm = () => earlyDrmListener.ondrmevent('PLAYREADY', { name: 'DrmError' });
synchronousDrmError.player.play(synchronousDrmError.els, stream, '', '', error => synchronousDrmError.errors.push(error));
assert.equal(synchronousDrmError.prepared.length, 0);
assert.equal(synchronousDrmError.errors.length, 1);

// A stalled player releases its stream and reports the problem. A late timeout
// from a previous channel cannot close or report an error on the next one.
let startup = playerFixture();
let startupReleases = 0;
startup.player.play(startup.els, { ...stream, release: () => startupReleases++ }, '', '', e => startup.errors.push(e));
const staleTimeout = [...startup.timeouts.values()][0];
startup.player.play(startup.els, stream, '', '', e => startup.errors.push(e));
staleTimeout();
assert.equal(startup.errors.length, 0);
assert.equal(startupReleases, 1);
[...startup.timeouts.values()][0]();
assert.equal(startup.errors.length, 1);
assert.match(startup.errors[0], /liiga kaua/);
assert.equal(startup.classes.size, 0);
startup = playerFixture();
startup.player.play(startup.els, stream);
startup.prepared[0].ok(); startup.progress();
assert.equal(startup.timeouts.size, 0);
startup.player.stop(startup.els);
// The remembered channel is updated only after playback actually starts, and
// native time notifications or HTML resume events must not report it twice.
for (const native of [true, false]) {
  const startedFixture = playerFixture(native); let startedCount = 0;
  startedFixture.player.play(startedFixture.els, native ? stream : { type: 'hls', url: 'https://example.test/live.m3u8' },
    '', '', null, false, null, () => startedCount++);
  assert.equal(startedCount, 0);
  if (native) { startedFixture.prepared[0].ok(); startedFixture.progress(); startedFixture.progress(); }
  else { startedFixture.els.video.onplaying(); startedFixture.els.video.onplaying(); }
  assert.equal(startedCount, 1);
  startedFixture.player.stop(startedFixture.els);
}
// Completion closes native resources once, informs the app, and a late event
// from that session cannot close the next programme.
startup = playerFixture();
let completed = 0, completionReleases = 0;
startup.player.play(startup.els, { ...stream, release: () => completionReleases++ }, '', '', null, false, () => completed++);
startup.prepared[0].ok(); startup.progress();
const oldCompletion = startup.completionHandler();
oldCompletion(); oldCompletion();
assert.equal(completed, 1); assert.equal(completionReleases, 1);
assert.equal(startup.calls.at(-1), 'close'); assert.equal(startup.classes.size, 0);
startup.player.play(startup.els, stream);
startup.prepared[1].ok(); oldCompletion();
assert.equal(completed, 1); assert.equal(startup.native.getState(), 'PLAYING');
startup.player.stop(startup.els);
startup = playerFixture(false);
// Clear HLS/HTML catch-up must finish just like native playback. A delayed
// completion from the previous stream must not stop its replacement.
let htmlCompleted = 0, htmlReleased = 0;
const htmlStream = { type: 'hls', url: 'https://example.test/archive.m3u8', release: () => htmlReleased++ };
startup.player.play(startup.els, htmlStream, '', '', null, false, () => htmlCompleted++);
startup.els.video.onplaying();
const oldHtmlCompletion = startup.els.video.onended;
assert.equal(typeof oldHtmlCompletion, 'function');
startup.els.video.ended = true;
oldHtmlCompletion(); oldHtmlCompletion();
assert.equal(htmlCompleted, 1); assert.equal(htmlReleased, 1);
assert.equal(startup.els.video.onended, null);
startup.player.play(startup.els, { type: 'hls', url: 'https://example.test/new.m3u8' });
startup.els.video.ended = false;
startup.els.video.onplaying(); oldHtmlCompletion();
assert.equal(htmlCompleted, 1);
assert.equal(startup.els.video.src, 'https://example.test/new.m3u8');
// Browser events are dispatched to the handler currently installed on the
// reused video element. An old queued `ended` event can therefore arrive at
// the replacement stream's handler even though that stream has not ended.
startup.els.video.onended();
assert.equal(startup.els.video.src, 'https://example.test/new.m3u8');
assert.equal(startup.els.video.paused, false);
startup.player.stop(startup.els);
let hlsDestroyed = 0, hlsCompleted = 0, hlsCompletionReleased = 0;
function FakeHls() {}
FakeHls.isSupported = () => true;
FakeHls.Events = { MANIFEST_PARSED: 'manifest', ERROR: 'error' };
FakeHls.prototype.on = function () {};
FakeHls.prototype.loadSource = function () {};
FakeHls.prototype.attachMedia = function () {};
FakeHls.prototype.destroy = function () { hlsDestroyed++; };
const hlsCompletion = playerFixture(false, { Hls: FakeHls });
assert.equal(hlsCompletion.player.play(hlsCompletion.els, { ...htmlStream, release: () => hlsCompletionReleased++ },
  '', '', null, false, () => hlsCompleted++), 'hls.js');
hlsCompletion.els.video.onplaying();
hlsCompletion.els.video.ended = true;
hlsCompletion.els.video.onended();
assert.equal(hlsCompleted, 1); assert.equal(hlsDestroyed, 1); assert.equal(hlsCompletionReleased, 1);
startup = playerFixture(false);
startup.player.play(startup.els, { type: 'hls', url: 'https://example.test/live.m3u8' });
startup.els.video.onplaying();
assert.equal(startup.timeouts.size, 0);
startup.player.stop(startup.els);
// Live-to-recording transition pauses as soon as each media engine starts.
startup = playerFixture();
startup.player.play(startup.els, { ...stream, startPaused: true });
startup.prepared[0].ok(); startup.progress(); startup.progress();
assert.equal(startup.calls.filter(call => call === 'pause').length, 1);
startup.player.stop(startup.els);
startup = playerFixture();
startup.player.play(startup.els, { ...stream, startPaused: true });
startup.player.setPaused(startup.els, false); // Play before startup cancels initial pause.
startup.prepared[0].ok(); startup.progress();
assert.equal(startup.calls.filter(call => call === 'pause').length, 0);
startup.player.stop(startup.els);
startup = playerFixture(false);
startup.player.play(startup.els, { type: 'hls', url: 'https://example.test/live.m3u8', startPaused: true });
assert.equal(startup.els.video.paused, false);
startup.els.video.onplaying();
assert.equal(startup.els.video.paused, true);
startup.player.stop(startup.els);
startup = playerFixture(false);
startup.player.play(startup.els, { type: 'hls', url: 'https://example.test/live.m3u8', startPaused: true });
startup.player.setPaused(startup.els, false);
startup.els.video.onplaying();
assert.equal(startup.els.video.paused, false);
startup.player.stop(startup.els);
startup = playerFixture(false);
startup.player.play(startup.els, { type: 'hls', url: 'https://example.test/old.m3u8', startPaused: true });
const oldPlaying = startup.els.video.onplaying;
startup.player.play(startup.els, { type: 'hls', url: 'https://example.test/new.m3u8' });
oldPlaying(); // A late old event must not pause the newly opened stream.
assert.equal(startup.els.video.paused, false);
startup.player.stop(startup.els);

// Back during prepare must close IDLE, and the delayed callback must never play.
let f = playerFixture();
f.player.play(f.els, stream, 'Test', '#123', (e) => f.errors.push(e));
assert.ok(f.classes.has('native-video'));
f.player.stop(f.els);
f.prepared[0].ok();
assert.deepEqual(f.calls, ['open', 'close']);
assert.equal(f.classes.size, 0);

// Switching channels ignores callbacks from the previous native player session.
f = playerFixture();
f.player.play(f.els, stream);
f.player.play(f.els, stream, '', '', (e) => f.errors.push(e));
f.prepared[0].ok(); f.prepared[0].fail('old-error');
assert.equal(f.calls.filter((v) => v === 'play').length, 0);
f.prepared[1].ok();
assert.equal(f.calls.filter((v) => v === 'play').length, 1);
f.fail();
assert.equal(f.errors.length, 1);
assert.equal(f.classes.size, 0);
assert.equal(f.calls.at(-1), 'close');

// Native programme playback seeks to Telia's offset before playing.
f = playerFixture();
f.player.play(f.els, { ...stream, startPositionMs: 12000 });
f.prepared[0].ok();
assert.deepEqual(f.calls, ['open', 'seek:12000', 'play']);
f.player.stop(f.els);

// While the initial programme seek is unresolved, remote seeking and progress
// must not invoke AVPlay methods concurrently with that seek.
f = playerFixture();
let initialSeekDone, initialBusyCalls = 0;
const getStateBeforeBusy = f.native.getState, getDurationBeforeBusy = f.native.getDuration,
  getTimeBeforeBusy = f.native.getCurrentTime;
f.native.seekTo = (ms, ok) => { initialSeekDone = ok; };
f.player.play(f.els, { ...stream, startPositionMs: 12000 }); f.prepared[0].ok();
f.native.getState = () => { initialBusyCalls++; throw Error('busy'); };
f.native.getDuration = () => { initialBusyCalls++; throw Error('busy'); };
f.native.getCurrentTime = () => { initialBusyCalls++; throw Error('busy'); };
assert.equal(f.player.seekBy(f.els, 10), true);
assert.equal(f.player.progress(f.els), 0);
assert.equal(initialBusyCalls, 0);
initialSeekDone();
f.native.getState = getStateBeforeBusy; f.native.getDuration = getDurationBeforeBusy; f.native.getCurrentTime = getTimeBeforeBusy;
f.progress(); initialSeekDone(); f.player.stop(f.els);

// Seeks issued during native or HTML startup are combined and applied only
// when ready, while the requested paused state is preserved.
f = playerFixture(); let startupSeekDone = 0;
f.player.play(f.els, { ...stream, startPaused: true });
assert.equal(f.player.seekBy(f.els, -10), true);
assert.equal(f.player.seekBy(f.els, 10), true);
assert.equal(f.player.seekBy(f.els, -10, () => startupSeekDone++), true);
f.prepared[0].ok(); f.progress();
assert.deepEqual(f.calls, ['open', 'play', 'pause', 'seek:15000']);
assert.equal(startupSeekDone, 1); assert.equal(f.native.getState(), 'PAUSED');
f.player.stop(f.els);
f = playerFixture(false);
f.els.video.currentTime = 50; f.els.video.duration = 100;
f.player.play(f.els, { type: 'hls', url: 'https://example.test/live.m3u8', startPaused: true });
assert.equal(f.player.seekBy(f.els, -10), true);
f.els.video.onplaying();
assert.equal(f.els.video.currentTime, 40); assert.equal(f.els.video.paused, true);
f.player.stop(f.els);
f = playerFixture(false);
f.els.video.currentTime = 50; f.els.video.duration = 100;
f.player.play(f.els, { type: 'hls', url: 'https://example.test/live.m3u8' });
assert.equal(f.player.seekBy(f.els, -10), true);
const stoppedPlaying = f.els.video.onplaying;
f.player.stop(f.els); stoppedPlaying();
assert.equal(f.els.video.currentTime, 50);

// Live-pause on native AVPlay seeks near the end of its reported DVR window,
// or to the service's valid max position when a DVR window isn't exposed.
f = playerFixture();
f.native.getStreamingProperty = key => { assert.equal(key, 'GET_LIVE_DURATION'); return '10000|90000'; };
f.player.play(f.els, { ...stream, livePause: true, startPaused: true, liveMaxPositionMs: 50000 });
f.prepared[0].ok();
assert.deepEqual(f.calls, ['open', 'seek:89000', 'play']);
f.progress(); assert.equal(f.calls.at(-1), 'pause');
// A live DVR window is not necessarily 0..duration; seeking remains possible
// when getDuration reports zero and is clamped within the actual window.
f.native.getDuration = () => 0;
assert.equal(f.player.seekBy(f.els, -10), true);
assert.ok(f.calls.includes('seek:79000'));
assert.equal(f.player.progress(f.els), 69000 / 80000);
assert.equal(f.player.seekBy(f.els, -1000), true);
assert.ok(f.calls.includes('seek:10001'));
assert.equal(f.player.seekBy(f.els, 1000), true);
assert.ok(f.calls.includes('seek:89999'));
f.player.stop(f.els);
// A queued live seek must use the DVR window that exists when the previous
// seek finishes, without asking AVPlay for properties while it is busy.
f = playerFixture();
let dvrWindow = '10000|90000', dvrBusy = false, queuedDvrSeeks = [];
f.native.getStreamingProperty = () => { assert.equal(dvrBusy, false); return dvrWindow; };
f.player.play(f.els, { ...stream, livePause: true, startPaused: true });
f.prepared[0].ok(); f.progress();
f.native.seekTo = (ms, ok) => {
  assert.equal(dvrBusy, false); dvrBusy = true;
  queuedDvrSeeks.push({ ms, finish: () => { dvrBusy = false; ok(); } });
};
assert.equal(f.player.seekBy(f.els, -10), true);
assert.equal(queuedDvrSeeks[0].ms, 79000);
assert.equal(f.player.seekBy(f.els, -10), true);
dvrWindow = '80000|140000';
queuedDvrSeeks[0].finish();
assert.equal(queuedDvrSeeks[1].ms, 80001);
queuedDvrSeeks[1].finish();
assert.equal(f.native.getState(), 'PAUSED');
f.player.stop(f.els);
f = playerFixture();
f.native.getStreamingProperty = () => { throw Error('unavailable'); };
f.player.play(f.els, { ...stream, livePause: true, liveMaxPositionMs: 50000 });
f.prepared[0].ok(); assert.deepEqual(f.calls, ['open', 'seek:49000', 'play']);
f.player.stop(f.els);
f = playerFixture();
f.native.getStreamingProperty = () => 'invalid|range';
f.player.play(f.els, { ...stream, livePause: true });
f.prepared[0].ok(); assert.deepEqual(f.calls, ['open', 'play']);
f.player.stop(f.els);

// A PC preview must not try protected video or pretend missing real video is a demo.
f = playerFixture(false);
assert.equal(f.player.play(f.els, stream, '', '', (e) => f.errors.push(e)), 'unavailable');
assert.equal(f.errors.length, 1);
assert.equal(f.calls.length, 0);
assert.equal(f.player.play(f.els, null, 'Test'), 'unavailable');
assert.equal(f.timers.size, 0);

// Demo playback pauses, resumes and releases its animation timer on exit.
assert.equal(f.player.play(f.els, null, 'Test', '#123', null, true), 'test');
assert.equal(f.timers.size, 1);
assert.equal(f.player.togglePause(f.els), 'paused');
assert.equal(f.timers.size, 0);
assert.equal(f.player.togglePause(f.els), 'playing');
assert.equal(f.timers.size, 1);
f.player.stop(f.els);
assert.equal(f.timers.size, 0);
// Discrete Play/Pause keys are idempotent, including native playback.
f = playerFixture();
f.player.play(f.els, stream); f.prepared[0].ok(); f.progress();
f.player.setPaused(f.els, true); f.player.setPaused(f.els, true);
assert.equal(f.calls.filter(call => call === 'pause').length, 1);
f.player.setPaused(f.els, false); f.player.setPaused(f.els, false);
assert.equal(f.calls.filter(call => call === 'play').length, 2); // initial play + resume
f.player.stop(f.els);
// Recorded content can be sought on both media engines without going outside
// the available range, and an unready native player must not be sought yet.
f = playerFixture();
f.player.play(f.els, stream);
assert.equal(f.player.seekBy(f.els, 10), true);
assert.ok(!f.calls.some(call => call.indexOf('seek:') === 0));
f.prepared[0].ok(); f.progress();
assert.ok(f.calls.includes('seek:35000'));
assert.equal(f.player.seekBy(f.els, 10), true);
assert.ok(f.calls.includes('seek:45000'));
assert.equal(f.player.progress(f.els), 0.45);
f.player.togglePause(f.els);
assert.equal(f.player.seekBy(f.els, 10), true);
assert.ok(f.calls.includes('seek:55000')); // Seeking while paused must work too.
assert.equal(f.player.seekBy(f.els, -1000), true);
assert.ok(f.calls.includes('seek:1'));
f.player.stop(f.els);
// Native seek failures arrive asynchronously. Report current failures but
// ignore errors from a playback session that has since been stopped.
f = playerFixture();
f.player.play(f.els, stream); f.prepared[0].ok(); f.progress();
let seekFailure, seekErrors = 0;
f.native.seekTo = (ms, ok, fail) => { seekFailure = fail; };
assert.equal(f.player.seekBy(f.els, 10, null, () => { seekErrors++; }), true);
seekFailure(); assert.equal(seekErrors, 1);
assert.equal(f.player.seekBy(f.els, 10, null, () => { seekErrors++; }), true);
f.player.stop(f.els); seekFailure(); assert.equal(seekErrors, 1);
// Repeated remote presses are combined while the first native seek is still
// in flight, without issuing concurrent seeks or losing the later presses.
f = playerFixture();
f.player.play(f.els, stream); f.prepared[0].ok(); f.progress();
const asyncSeeks = []; let seekFinished = 0;
f.native.seekTo = (ms, ok, fail) => asyncSeeks.push({ ms, ok, fail });
assert.equal(f.player.seekBy(f.els, 10, () => { seekFinished++; }), true);
assert.equal(f.player.seekBy(f.els, 10, () => { seekFinished++; }), true);
assert.equal(f.player.seekBy(f.els, -10, () => { seekFinished++; }), true);
assert.equal(f.player.seekBy(f.els, 10, () => { seekFinished++; }), true);
assert.deepEqual(asyncSeeks.map(s => s.ms), [35000]);
asyncSeeks[0].ok();
assert.deepEqual(asyncSeeks.map(s => s.ms), [35000, 45000]);
assert.equal(seekFinished, 0);
asyncSeeks[1].ok(); assert.equal(seekFinished, 1);
assert.equal(f.player.seekBy(f.els, 10, () => { seekFinished++; }), true);
assert.equal(f.player.seekBy(f.els, 10, () => { seekFinished++; }), true);
f.player.stop(f.els); asyncSeeks[2].ok();
assert.equal(asyncSeeks.length, 3); assert.equal(seekFinished, 1);
// AVPlay forbids other API calls during an asynchronous seek. Queue the most
// recent pause/play command and compute progress without querying the player.
f = playerFixture();
f.player.play(f.els, stream); f.prepared[0].ok(); f.progress();
let busy = false, illegalCalls = 0;
for (const method of ['getState', 'getDuration', 'getCurrentTime', 'play', 'pause']) {
  const original = f.native[method];
  f.native[method] = (...args) => { if (busy) { illegalCalls++; throw Error('busy'); } return original(...args); };
}
const busySeeks = [];
f.native.seekTo = (ms, ok, fail) => { busy = true; busySeeks.push({ ms,
  ok: () => { busy = false; ok(); }, fail: () => { busy = false; fail(); } }); };
assert.equal(f.player.seekBy(f.els, 10), true);
assert.equal(f.player.seekBy(f.els, 10), true);
assert.equal(f.player.setPaused(f.els, true), 'paused');
assert.equal(f.player.togglePause(f.els), 'playing');
assert.equal(f.player.togglePause(f.els), 'paused');
assert.equal(f.player.progress(f.els), 0.45);
assert.equal(illegalCalls, 0);
busySeeks[0].ok(); assert.equal(busySeeks.length, 2);
assert.equal(f.calls.filter(call => call === 'pause').length, 0);
busySeeks[1].ok();
assert.equal(f.calls.filter(call => call === 'pause').length, 1);
assert.equal(illegalCalls, 0);
// A failed seek also releases the deferred playback state.
assert.equal(f.player.seekBy(f.els, -10), true);
assert.equal(f.player.setPaused(f.els, false), 'playing');
busySeeks[2].fail();
assert.equal(f.calls.filter(call => call === 'play').length, 2);
assert.equal(illegalCalls, 0);
f.player.stop(f.els);
// A pause queued during a native seek can fail when the seek finishes. Surface
// that failure, but never report one from a cancelled playback session.
f = playerFixture();
f.player.play(f.els, stream); f.prepared[0].ok(); f.progress();
let finishDeferredPause, deferredPauseErrors = 0;
f.native.seekTo = (ms, ok) => { finishDeferredPause = ok; };
f.native.pause = () => { throw Error('pause rejected'); };
assert.equal(f.player.seekBy(f.els, 10), true);
assert.equal(f.player.setPaused(f.els, true, () => { deferredPauseErrors++; }), 'paused');
finishDeferredPause();
assert.equal(deferredPauseErrors, 1);
assert.equal(f.player.seekBy(f.els, 10), true);
f.player.setPaused(f.els, true, () => { deferredPauseErrors++; });
f.player.stop(f.els); finishDeferredPause();
assert.equal(deferredPauseErrors, 1);
// Back or channel changes during a native seek must wait for its callback
// before closing/reopening AVPlay; only the latest requested video starts.
f = playerFixture();
let nativeBusy = false, busyApiCalls = 0, completeBusySeek, oldReleased = 0, replacedReleased = 0;
const openedUrls = [];
for (const method of ['getState', 'stop', 'close', 'open']) {
  const original = f.native[method];
  f.native[method] = (...args) => {
    if (nativeBusy) { busyApiCalls++; throw Error('AVPlay busy'); }
    if (method === 'open') openedUrls.push(args[0]);
    return original(...args);
  };
}
f.player.play(f.els, { ...stream, release: () => { oldReleased++; } });
f.prepared[0].ok(); f.progress();
f.native.seekTo = (ms, ok) => { nativeBusy = true; completeBusySeek = () => { nativeBusy = false; ok(); }; };
assert.equal(f.player.seekBy(f.els, 10), true);
f.player.play(f.els, { ...stream, url: 'https://example.test/replaced.mpd', release: () => { replacedReleased++; } });
f.player.play(f.els, { ...stream, url: 'https://example.test/latest.mpd' });
assert.equal(busyApiCalls, 0);
assert.equal(oldReleased, 1); assert.equal(replacedReleased, 1);
assert.deepEqual(openedUrls, ['https://example.test/live.mpd']);
completeBusySeek();
assert.equal(busyApiCalls, 0);
assert.deepEqual(openedUrls, ['https://example.test/live.mpd', 'https://example.test/latest.mpd']);
assert.equal(f.calls.filter(call => call === 'close').length, 1);
f.prepared[1].ok(); f.progress(); f.player.stop(f.els);

// The same cancellation rule applies to a seek performed during startup.
f = playerFixture();
let startupSeekFail, initialOpenCount = 0, initBusy = false, startupBusyCalls = 0;
const originalOpen = f.native.open, originalClose = f.native.close;
f.native.open = (...args) => { if (initBusy) startupBusyCalls++; initialOpenCount++; return originalOpen(...args); };
f.native.close = (...args) => { if (initBusy) startupBusyCalls++; return originalClose(...args); };
f.native.seekTo = (ms, ok, fail) => { initBusy = true; startupSeekFail = () => { initBusy = false; fail('cancelled'); }; };
f.player.play(f.els, { ...stream, startPositionMs: 12000 }); f.prepared[0].ok();
f.player.play(f.els, stream);
assert.equal(initialOpenCount, 1); assert.equal(startupBusyCalls, 0);
startupSeekFail();
assert.equal(initialOpenCount, 2); assert.equal(startupBusyCalls, 0);
assert.equal(f.calls.filter(call => call === 'play').length, 0);
f.prepared[1].ok(); f.progress(); f.player.stop(f.els);
f = playerFixture(false);
f.els.video.currentTime = 25; f.els.video.duration = 100;
assert.equal(f.player.seekBy(f.els, 10), true);
assert.equal(f.els.video.currentTime, 35);
assert.equal(f.player.seekBy(f.els, -100), true);
assert.equal(f.els.video.currentTime, 0);
f.els.video.duration = Infinity;
assert.equal(f.player.seekBy(f.els, 10), false);
// Some catch-up manifests report infinite or offset media time even when this
// is not a live-pause session. Progress follows their actual seekable window.
f = playerFixture(false);
f.player.play(f.els, { type: 'hls', url: 'https://example.test/archive.m3u8' });
f.els.video.currentTime = 150; f.els.video.duration = Infinity;
f.els.video.seekable = { length: 1, start: () => 100, end: () => 300 };
f.els.video.onplaying();
assert.equal(f.player.progress(f.els), 0.25);
assert.equal(f.player.seekBy(f.els, 50), true);
assert.equal(f.player.progress(f.els), 0.5);
f.els.video.duration = 300;
assert.equal(f.player.progress(f.els), 0.5);
f.els.video.seekable = { length: 1, start: () => 0, end: () => 300 };
assert.equal(f.player.progress(f.els), 200 / 300);
f.player.stop(f.els);
// Clear HLS live pause reports progress against its nonzero DVR window, and
// seeking over a discontinuity lands on an available range in that direction.
f = playerFixture(false);
f.player.play(f.els, { type: 'hls', url: 'https://example.test/live.m3u8', livePause: true });
f.els.video.duration = Infinity; f.els.video.currentTime = 195;
f.els.video.seekable = { length: 2, start: i => [100, 250][i], end: i => [200, 300][i] };
f.els.video.onplaying();
assert.equal(f.player.progress(f.els), 0.475);
assert.equal(f.player.seekBy(f.els, 10), true);
assert.equal(f.els.video.currentTime, 250);
assert.equal(f.player.progress(f.els), 0.75);
assert.equal(f.player.seekBy(f.els, -10), true);
assert.equal(f.els.video.currentTime, 200);
assert.equal(f.player.seekBy(f.els, -1000), true);
assert.equal(f.els.video.currentTime, 100);
assert.equal(f.player.seekBy(f.els, 1000), true);
assert.equal(f.els.video.currentTime, 300);
f.player.stop(f.els);
// Clear HLS uses the television's HTML video path and releases the API session.
f = playerFixture();
let releasedStreams = 0;
assert.equal(f.player.play(f.els, { type: 'hls', url: 'https://example.test/live.m3u8',
  release: () => { releasedStreams++; } }), 'html5');
assert.ok(f.calls.includes('html5-play'));
f.player.stop(f.els); f.player.stop(f.els);
assert.equal(releasedStreams, 1);
f = playerFixture();
f.player.play(f.els, { type: 'hls', url: 'https://example.test/broken.m3u8',
  release: () => { releasedStreams++; } }, '', '', (e) => f.errors.push(e));
f.els.video.error = { code: 3 };
f.els.video.onerror();
assert.equal(releasedStreams, 2);
assert.equal(f.errors.length, 1);
f = playerFixture(false);
assert.equal(f.player.play(f.els, { ...stream, release: () => { releasedStreams++; } }), 'unavailable');
assert.equal(releasedStreams, 3);
// Unsupported players release the entitled session without waiting for Back.
for (const native of [false, true]) {
  f = playerFixture(native);
  let released = 0;
  const protectedStream = { url: stream.url, release: () => { released++; },
    ...(native ? { widevine: 'https://example.test/license' } : { playready: stream.playready }) };
  assert.equal(f.player.play(f.els, protectedStream, '', '', (e) => f.errors.push(e)), 'unavailable');
  assert.equal(released, 1);
  assert.equal(f.errors.length, 1);
  f.player.stop(f.els);
  assert.equal(released, 1);
}
// Buffered HLS owns and destroys its engine. Stale manifest/error callbacks
// after Back must never restart playback or release a newer stream.
const hlsInstances = [];
class BufferedHls {
  static isSupported() { return true; }
  static Events = { MANIFEST_PARSED: 'manifest', ERROR: 'error' };
  constructor(config) { this.config = config; this.events = new Map(); hlsInstances.push(this); }
  on(name, callback) { this.events.set(name, callback); }
  loadSource(url) { this.url = url; }
  attachMedia(video) { this.video = video; }
  destroy() { this.destroyed = true; }
}
// Estonian translation subtitles are selected after HLS finishes updating its
// group. Do not select hearing-accessibility tracks or revive an old stream.
class SubtitleHls extends BufferedHls {
  static Events = { ...BufferedHls.Events, SUBTITLE_TRACKS_UPDATED: 'subtitle-tracks' };
  constructor(config) { super(config); this.subtitleTrack = -1; this.subtitleDisplay = false; this.subtitleTracks = []; }
  setSubtitleOption(track) { this.subtitleTrack = this.subtitleTracks.indexOf(track); return this.subtitleTracks[this.subtitleTrack]; }
}
const subtitleFixture = playerFixture(true, { Hls: SubtitleHls });
subtitleFixture.player.play(subtitleFixture.els, { type: 'hls', url: 'https://example.test/archive.m3u8' });
const subtitleHls = hlsInstances.at(-1);
subtitleHls.subtitleTracks = [
  { lang: 'et', name: 'Eesti vaegkuuljatele' },
  { lang: 'ru', name: 'Russian' },
  { lang: 'et', name: 'Eesti' }
];
subtitleHls.events.get('subtitle-tracks')();
assert.equal(subtitleHls.subtitleTrack, -1, 'selection waits for the updated HLS group');
[...subtitleFixture.timeouts.values()].at(-1)();
assert.equal(subtitleHls.subtitleTrack, 2);
assert.equal(subtitleHls.subtitleDisplay, true);
subtitleHls.subtitleTrack = -1;
subtitleHls.subtitleTracks = [{ lang: 'est', attrs: { CHARACTERISTICS: 'public.accessibility.transcribes-spoken-dialog' } }];
subtitleHls.events.get('subtitle-tracks')(); [...subtitleFixture.timeouts.values()].at(-1)();
assert.equal(subtitleHls.subtitleTrack, -1, 'accessibility-only track stays off');
subtitleHls.subtitleTracks = [{ lang: 'et' }];
subtitleHls.events.get('subtitle-tracks')();
const lateSubtitleSelection = [...subtitleFixture.timeouts.values()].at(-1);
subtitleFixture.player.stop(subtitleFixture.els); lateSubtitleSelection();
assert.equal(subtitleHls.subtitleTrack, -1, 'stopped player must not select a track');
subtitleFixture.player.play(subtitleFixture.els, { type: 'hls', url: 'https://example.test/film.m3u8', preferEstonianSubtitles: true });
const filmHls = hlsInstances.at(-1);
filmHls.subtitleTracks = [{ lang: 'en', name: 'English' }, { lang: 'qhi' }, { lang: 'et', name: 'Eesti' }];
filmHls.subtitleTrack = 0;
filmHls.events.get('manifest')();
filmHls.events.get('subtitle-tracks')();
[...subtitleFixture.timeouts.values()].at(-1)();
const filmLanguages = subtitleFixture.player.subtitleOptions();
assert.deepEqual(Array.from(filmLanguages, item => item.language), ['', 'en', 'et', 'et']);
assert.equal(filmLanguages[3].selected, true, 'Estonian replaces a foreign HLS default when available');
assert.equal(await subtitleFixture.player.selectSubtitle(filmLanguages[1].id), true);
assert.equal(filmHls.subtitleTrack, 0);
assert.equal(filmHls.subtitleDisplay, true);
assert.equal(await subtitleFixture.player.selectSubtitle('off'), true);
filmHls.subtitleTrack = 2;
filmHls.events.get('subtitle-tracks')(); [...subtitleFixture.timeouts.values()].at(-1)();
assert.equal(filmHls.subtitleTrack, -1, 'the explicit Off choice survives a subtitle group update');
assert.equal(subtitleFixture.player.subtitleOptions()[0].selected, true);
subtitleFixture.player.stop(subtitleFixture.els);
assert.equal(subtitleFixture.player.subtitleOptions(), null);
f = playerFixture(true, { Hls: BufferedHls });
let hlsReleased = 0;
const bufferedStream = { type: 'hls', url: 'https://example.test/live.m3u8', release: () => { hlsReleased++; } };
assert.equal(f.player.play(f.els, bufferedStream, '', '', (e) => f.errors.push(e)), 'hls.js');
const oldHls = hlsInstances.at(-1);
assert.equal(oldHls.config.enableWorker, false);
assert.equal(oldHls.config.startPosition, -1); // Live keeps its live-edge behavior.
assert.equal(f.calls.includes('html5-play'), false);
oldHls.events.get('manifest')();
assert.equal(f.calls.filter(c => c === 'html5-play').length, 1);
f.els.video.onplaying();
// HLS may own a MediaSource before a src attribute is exposed.
assert.equal(f.player.setPaused(f.els, true), 'paused');
assert.equal(f.els.video.paused, true);
assert.equal(f.player.setPaused(f.els, true), 'paused');
assert.equal(f.player.setPaused(f.els, false), 'playing');
assert.equal(f.els.video.paused, false);
assert.equal(f.calls.filter(c => c === 'html5-play').length, 2);
f.player.stop(f.els);
assert.equal(oldHls.destroyed, true);
assert.equal(hlsReleased, 1);
oldHls.events.get('manifest')(); oldHls.events.get('error')('error', { fatal: true });
assert.equal(f.calls.filter(c => c === 'html5-play').length, 2);
assert.equal(f.errors.length, 0);
// A rejected HTML resume is visible and retryable; a late rejection after a
// new pause or closing the player must not affect the new state.
let resumeFixture = playerFixture(false), resumeErrors = 0, rejectResume;
resumeFixture.player.play(resumeFixture.els, { type: 'hls', url: 'https://example.test/live.m3u8' });
resumeFixture.els.video.onplaying();
resumeFixture.player.setPaused(resumeFixture.els, true);
resumeFixture.els.video.play = function () { return new Promise((resolve, reject) => { rejectResume = reject; }); };
resumeFixture.player.setPaused(resumeFixture.els, false, () => { resumeErrors++; });
rejectResume(new Error('resume-failed')); await Promise.resolve();
assert.equal(resumeErrors, 1);
resumeFixture.player.setPaused(resumeFixture.els, false, () => { resumeErrors++; });
resumeFixture.player.setPaused(resumeFixture.els, true);
rejectResume(new Error('obsolete-resume')); await Promise.resolve();
assert.equal(resumeErrors, 1);
resumeFixture.player.setPaused(resumeFixture.els, false, () => { resumeErrors++; });
resumeFixture.player.stop(resumeFixture.els);
rejectResume(new Error('closed-player')); await Promise.resolve();
assert.equal(resumeErrors, 1);
f.player.play(f.els, bufferedStream, '', '', (e) => f.errors.push(e));
hlsInstances.at(-1).events.get('error')('error', { fatal: true });
assert.equal(hlsInstances.at(-1).destroyed, true);
assert.equal(hlsReleased, 2);
assert.equal(f.errors.length, 1);
f = playerFixture(true, { Hls: BufferedHls });
f.player.play(f.els, { type: 'hls', url: 'https://example.test/archive.m3u8', startPositionMs: 12000 });
assert.equal(hlsInstances.at(-1).config.startPosition, 12);
f.player.stop(f.els);
f.player.play(f.els, { type: 'hls', url: 'https://example.test/archive.m3u8', startPositionMs: 0 });
assert.equal(hlsInstances.at(-1).config.startPosition, 0);
f.player.stop(f.els);

// A delayed duplicate HTML video error cannot release or report twice.
f = playerFixture();
let failedReleases = 0;
f.player.play(f.els, { type: 'hls', url: 'https://example.test/live.m3u8',
  release: () => { failedReleases++; } }, '', '', (e) => f.errors.push(e));
const previousVideoError = f.els.video.onerror;
f.els.video.error = { code: 3 };
previousVideoError(); previousVideoError();
assert.equal(failedReleases, 1);
assert.equal(f.errors.length, 1);
assert.equal(f.els.video.src, null);

// A queued DOM error from the previous resource can reach the new handler.
// Loading the next resource clears video.error; only its own error may stop it.
f = playerFixture(false);
let oldHtmlReleased = 0, newHtmlReleased = 0;
f.player.play(f.els, { type: 'hls', url: 'https://example.test/old.m3u8',
  release: () => { oldHtmlReleased++; } }, '', '', e => f.errors.push(e));
f.els.video.error = { code: 3 };
f.player.play(f.els, { type: 'hls', url: 'https://example.test/new.m3u8',
  release: () => { newHtmlReleased++; } }, '', '', e => f.errors.push(e));
f.els.video.onerror();
assert.equal(oldHtmlReleased, 1);
assert.equal(newHtmlReleased, 0);
assert.equal(f.errors.length, 0);
assert.equal(f.els.video.src, 'https://example.test/new.m3u8');
f.els.video.error = { code: 4 };
f.els.video.onerror();
assert.equal(newHtmlReleased, 1);
assert.equal(f.errors.length, 1);
console.log('PASS: channel numbering/order, Inspira zero selection, category rows, strict programme boundaries, duration labels, catch-up eligibility; sign-in, session checks/cancellation, Tallinn midnight/DST, repeated guide airings, PIN handling, playback cleanup and demo pause/resume');
