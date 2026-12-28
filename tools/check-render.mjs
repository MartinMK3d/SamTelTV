// Exercise the real page renderers with delayed and failed catalogue requests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = name => readFileSync(new URL('../js/' + name, import.meta.url), 'utf8');
const nodes = new Map(), listeners = {};
function node(id) {
  if (!nodes.has(id)) {
    const classes = new Set(), eventHandlers = new Map();
    nodes.set(id, { innerHTML: '', textContent: '', style: {}, children: [], eventHandlers,
      removeAttribute(name) { delete this[name]; },
      querySelectorAll: () => [], querySelector: () => null,
      addEventListener(type, fn) { if (!eventHandlers.has(type)) eventHandlers.set(type, new Set()); eventHandlers.get(type).add(fn); },
      removeEventListener(type, fn) { if (eventHandlers.has(type)) eventHandlers.get(type).delete(fn); },
      classList: { add: v => classes.add(v), remove: v => classes.delete(v), contains: v => classes.has(v),
        toggle(v, force) { if (force === undefined ? !classes.has(v) : force) classes.add(v); else classes.delete(v); } } });
  }
  return nodes.get(id);
}
const ctx = { console, Promise, Date, Intl, URL, setTimeout, clearTimeout, setInterval() {},
  location: { href: 'file:///index.html', search: '' },
  document: { readyState: 'loading', addEventListener(name, fn) { listeners[name] = fn; }, getElementById: node,
    querySelectorAll: () => [], body: { contains: () => true } },
  localStorage: { getItem: () => null, setItem() {} },
  FOCUS: { get: () => null, set() {}, scope() {}, first() {} }, PLAYER: { stop() {} } };
ctx.window = ctx;
vm.createContext(ctx);
for (const file of ['config.js', 'mechanics.js', 'demo-data.js', 'api.js']) vm.runInContext(source(file), ctx);
vm.runInContext(source('app.js').replace('  // ---------- start ----------',
  '  global.renderTest = { state: S, render: RENDER, nowProgramme: nowProgramme, search: runSearch, loadAll: loadAll, loadGuide: loadGuide, startApp: startApp, openInitialView: openInitialView, showProfiles: showProfiles, openPage: openPage, playChannel: playChannel, refreshLiveGuide: refreshLiveGuide, tick: tick, modal: modal, keepGuideLabelsVisible: keepGuideLabelsVisible, guideProgrammeNear: guideProgrammeNear, channelOptions: channelOptions, openGuideForChannel: openGuideForChannel, remoteInputContext: remoteInputContext, showProgramme: showProgramme, onKey: onKey, showInfo: showInfo, showAsset: showAsset, playAsset: playAsset, openPairing: openPairing, retryPairing: retryPairing, confirmPairing: confirmPairing, goLogin: goLogin };\n  // ---------- start ----------'), ctx);
const pending = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const drain = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

// A gap in the schedule should still show the first upcoming programme.
const oldAiring = { startAt: 100, endAt: 200 }, nextAiring = { startAt: 300, endAt: 400 };
ctx.renderTest.state.guide = { 1: [oldAiring, nextAiring] };
assert.equal(ctx.renderTest.nowProgramme(1, 199).now, oldAiring);
assert.equal(ctx.renderTest.nowProgramme(1, 199).next, nextAiring);
assert.equal(ctx.renderTest.nowProgramme(1, 200).now, null);
assert.equal(ctx.renderTest.nowProgramme(1, 200).next, nextAiring);
assert.equal(ctx.renderTest.nowProgramme(1, 50).next, oldAiring);
assert.equal(ctx.renderTest.nowProgramme(1, 300).now, null);
assert.equal(ctx.renderTest.nowProgramme(1, 300).next, nextAiring);
assert.equal(ctx.renderTest.nowProgramme(1, 301).now, nextAiring);
assert.equal(ctx.renderTest.nowProgramme(1, 400).next, null);
assert.equal(ctx.renderTest.nowProgramme(2, 200).next, null);
ctx.renderTest.state.guide = {};

// A slow profile request initiated in Settings must not interrupt navigation,
// even if the viewer leaves and returns to Settings before it resolves.
const delayedProfiles = pending();
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'settings';
ctx.API.source = { users: () => delayedProfiles.promise };
ctx.renderTest.showProfiles();
ctx.renderTest.openPage('channels', false);
ctx.renderTest.openPage('settings', false);
delayedProfiles.resolve([{ id: '1', name: 'Vaataja', color: '#000' }]);
await drain();
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(ctx.renderTest.state.page, 'settings');
const delayedProfileError = pending();
ctx.API.source = { users: () => delayedProfileError.promise };
ctx.renderTest.showProfiles();
ctx.renderTest.openPage('channels', false);
delayedProfileError.reject(new Error('not-signed-in'));
await drain();
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(ctx.renderTest.state.page, 'channels');
// Opening another dialog also supersedes the pending profile request.
const dialogProfileError = pending();
ctx.API.source = { users: () => dialogProfileError.promise };
ctx.renderTest.showProfiles();
ctx.renderTest.modal('<h2>Teine valik</h2>', null);
dialogProfileError.reject(new Error('not-signed-in'));
await drain();
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(node('modal').classList.contains('hidden'), false);
ctx.renderTest.onKey('back');
// Repeated profile requests allow only the latest result to open the chooser.
const firstProfileRequest = pending(), secondProfileRequest = pending();
let profileRequestCount = 0;
ctx.API.source = { users: () => ++profileRequestCount === 1 ? firstProfileRequest.promise : secondProfileRequest.promise };
ctx.renderTest.showProfiles(); ctx.renderTest.showProfiles();
firstProfileRequest.resolve([{ id: '1', name: 'Vana', color: '#000' }]);
await drain(); assert.equal(ctx.renderTest.state.screen, 'main');
secondProfileRequest.resolve([{ id: '2', name: 'Uus', color: '#000' }]);
await drain(); assert.equal(ctx.renderTest.state.screen, 'profiles');

// Sidebar preview changes pages as focus moves, but does not change the held
// key context. A day transition within the guide does change it.
const contextFocusGet = ctx.FOCUS.get;
const sidebarContextFocus = { classList: { contains: name => name === 'menu-item' } };
const guideContextFocus = { classList: { contains: name => name === 'gp' } };
node('modal').classList.add('hidden');
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'channels';
ctx.FOCUS.get = () => sidebarContextFocus;
const sidebarContext = ctx.renderTest.remoteInputContext();
ctx.renderTest.state.page = 'guide'; ctx.renderTest.state.guideDay = 0;
assert.equal(ctx.renderTest.remoteInputContext(), sidebarContext);
ctx.FOCUS.get = () => guideContextFocus;
const dayContext = ctx.renderTest.remoteInputContext();
assert.notEqual(dayContext, sidebarContext);
ctx.renderTest.state.guideDay = 1;
assert.notEqual(ctx.renderTest.remoteInputContext(), dayContext);

const repeatedKeyListeners = {}, repeatedKeyActions = [];
const repeatedKeyContext = { document: { addEventListener: (name, fn) => { repeatedKeyListeners[name] = fn; } },
  setTimeout, clearTimeout, addEventListener() {} };
repeatedKeyContext.window = repeatedKeyContext;
vm.createContext(repeatedKeyContext);
vm.runInContext(source('keys.js'), repeatedKeyContext);
ctx.FOCUS.get = () => sidebarContextFocus;
ctx.renderTest.state.page = 'channels';
repeatedKeyContext.KEYS.listen(name => {
  repeatedKeyActions.push(name);
  if (repeatedKeyActions.length === 1) ctx.renderTest.state.page = 'guide';
}, () => false, () => ctx.renderTest.remoteInputContext());
const repeatedDown = repeat => ({ keyCode: 40, key: 'ArrowDown', target: {}, repeat, preventDefault() {} });
repeatedKeyListeners.keydown(repeatedDown(false));
repeatedKeyListeners.keydown(repeatedDown(true));
assert.deepEqual(repeatedKeyActions, ['down', 'down']); // Sidebar previews may repeat.
ctx.FOCUS.get = () => guideContextFocus;
repeatedKeyListeners.keydown(repeatedDown(true));
assert.deepEqual(repeatedKeyActions, ['down', 'down']); // Entering content suppresses the held press.
repeatedKeyListeners.keyup(repeatedDown(false));
repeatedKeyListeners.keydown(repeatedDown(false));
assert.deepEqual(repeatedKeyActions, ['down', 'down', 'down']);
ctx.FOCUS.get = contextFocusGet;
ctx.renderTest.state.screen = null; ctx.renderTest.state.page = 'channels'; ctx.renderTest.state.guideDay = 0;

// Opening a historical guide or a channel without a current programme should
// focus the programme nearest the displayed time, rather than midnight.
const guideTimeItem = (start, end) => ({ getAttribute: name => name === 'data-start' ? String(start) : name === 'data-end' ? String(end) : null });
const midnightItem = guideTimeItem(0, 100), eveningItem = guideTimeItem(200, 300), nextItem = guideTimeItem(400, 500);
assert.equal(ctx.renderTest.guideProgrammeNear([midnightItem, eveningItem, nextItem], 250), eveningItem);
assert.equal(ctx.renderTest.guideProgrammeNear([midnightItem, eveningItem, nextItem], 390), nextItem);
const adjacentItem = guideTimeItem(300, 400);
assert.equal(ctx.renderTest.guideProgrammeNear([eveningItem, adjacentItem], 300), adjacentItem);
assert.equal(ctx.renderTest.guideProgrammeNear([guideTimeItem(10, 10)], 20), null);

// The channel column covers the left edge of scrolled programmes. Keep the
// title inside the visible remainder and restore it when scrolling back.
const labelA = { style: {} }, labelB = { style: {} };
const programme = (left, width, label) => ({
  getAttribute: name => name === 'data-ui-left' ? String(left) : String(width),
  querySelector: selector => selector === '.gp-text' ? label : null
});
let guideScrollListener, scheduledGuideFrame, guideFrames = 0;
ctx.requestAnimationFrame = fn => { scheduledGuideFrame = fn; guideFrames++; };
const labelScroller = { scrollLeft: 100,
  querySelectorAll: () => [{ querySelectorAll: () => [programme(280, 400, labelA), programme(680, 160, labelB)] }],
  addEventListener: (type, fn) => { if (type === 'scroll') guideScrollListener = fn; } };
ctx.renderTest.keepGuideLabelsVisible(labelScroller);
assert.equal(labelA.style.marginLeft, '100px'); assert.equal(labelA.style.width, '260px');
labelScroller.scrollLeft = 430; guideScrollListener(); guideScrollListener();
assert.equal(guideFrames, 1);
// Restoring scroll during a rebuild updates labels before the queued frame.
labelScroller._updateGuideLabels();
assert.equal(labelA.style.marginLeft, '');
assert.equal(labelB.style.marginLeft, '30px'); assert.equal(labelB.style.width, '90px');
guideScrollListener(); assert.equal(guideFrames, 1); scheduledGuideFrame();
labelScroller.scrollLeft = 0; guideScrollListener(); scheduledGuideFrame();
assert.equal(labelB.style.marginLeft, ''); assert.equal(labelB.style.width, '');
const visibleLabel = { style: {} }, offscreenLabel = { style: {} };
let verticalGuideScroll;
const verticalScroller = { scrollLeft: 100, scrollTop: 0, clientHeight: 100,
  querySelectorAll: () => [
    { offsetTop: 0, offsetHeight: 96, querySelectorAll: () => [programme(280, 400, visibleLabel)] },
    { offsetTop: 300, offsetHeight: 96, querySelectorAll: () => [programme(280, 400, offscreenLabel)] }
  ], addEventListener: (type, fn) => { if (type === 'scroll') verticalGuideScroll = fn; } };
ctx.renderTest.keepGuideLabelsVisible(verticalScroller);
assert.equal(visibleLabel.style.marginLeft, '100px');
assert.equal(offscreenLabel.style.marginLeft, undefined);
verticalScroller.scrollTop = 300; verticalGuideScroll(); scheduledGuideFrame();
assert.equal(visibleLabel.style.marginLeft, '');
assert.equal(offscreenLabel.style.marginLeft, '100px');
delete ctx.requestAnimationFrame;

// Partial API results cache only the days actually received, so opening the
// missing day can issue another request instead of showing an empty guide.
const partial = { 1: [] };
Object.defineProperty(partial, '_coverage', { value: { ranges: [[10, 20], [30, 40]], partial: true } });
ctx.renderTest.state.channels = [{ id: 1, name: 'Kanal' }];
ctx.API.source = { guide: () => Promise.resolve(partial) };
ctx.renderTest.state.guideRanges = [];
await ctx.renderTest.loadGuide(10, 40);
assert.deepEqual(Array.from(ctx.renderTest.state.guideRanges, range => Array.from(range)), [[10, 20], [30, 40]]);
assert.match(node('toast').textContent, /Osa telekavast/);

// Category headings are not TV channels. They must not produce empty guide
// rows or reach the guide API, including when no playable channels remain.
let guideChannelIds;
ctx.renderTest.state.channels = [{ id: 90, type: 'abstract', name: 'Jaotise pealkiri' },
  { id: 1, type: 'channel', name: 'Kanal' }];
ctx.API.source = { guide: channels => { guideChannelIds = Array.from(channels, channel => channel.id); return Promise.resolve({ 1: [] }); } };
assert.equal(await ctx.renderTest.loadGuide(10, 20), true);
assert.deepEqual(guideChannelIds, [1]);
ctx.renderTest.render.guide(true);
assert.doesNotMatch(node('page-guide').innerHTML, /Jaotise pealkiri/);
assert.match(node('page-guide').innerHTML, /Kanal/);
ctx.renderTest.state.channels = [{ id: 90, type: 'abstract', name: 'Jaotise pealkiri' }];
guideChannelIds = null;
assert.equal(await ctx.renderTest.loadGuide(10, 20), false);
assert.equal(guideChannelIds, null);
ctx.renderTest.render.guide();
assert.match(node('page-guide').innerHTML, /Kanaleid ei ole praegu saadaval/);

// A slow guide must not block profile selection. When it arrives after the
// viewer has opened Home, update the existing focused channel tile in place.
const startupGuide = pending(), originalHomeQuery = node('page-home').querySelectorAll;
const originalFocusGet = ctx.FOCUS.get;
let startupGuideRange;
const startupTitle = { innerHTML: '' }, startupBar = { style: {} };
const startupTile = { getAttribute: () => '1', querySelector: selector =>
  selector === '.label' ? startupTitle : selector === '.bar' ? startupBar : null };
node('page-home').querySelectorAll = selector => selector === '.tile[data-kind="channel"]' ? [startupTile] : [];
ctx.FOCUS.get = () => startupTile;
ctx.renderTest.state.screen = 'pairing';
ctx.API.source = { availableChannels: () => Promise.resolve([{ id: 1, type: 'channel', number: 1, name: 'Kanal' }]),
  users: () => Promise.resolve([{ id: '1', name: 'Vaataja', color: '#000' }]),
  guide: (channels, from, to) => { startupGuideRange = [from, to]; return startupGuide.promise; } };
ctx.renderTest.startApp(); await drain();
assert.equal(ctx.renderTest.state.screen, 'profiles');
const startupToday = ctx.API.calendarDay(0, Date.now());
assert.deepEqual(startupGuideRange, [startupToday.start, startupToday.end]);
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'home';
const startupNow = Date.now();
startupGuide.resolve({ 1: [{ id: 5, channelId: 1, title: 'Uus saade', startAt: startupNow - 1000, endAt: startupNow + 60000 }] });
await drain();
assert.match(startupTitle.innerHTML, /Uus saade/);
assert.equal(node('hero-title').textContent, 'Uus saade');
assert.equal(ctx.FOCUS.get(), startupTile);
node('page-home').querySelectorAll = originalHomeQuery; ctx.FOCUS.get = originalFocusGet;
ctx.renderTest.goLogin();
const startupChannelGuide = pending(), originalChannelQuery = node('page-channels').querySelectorAll;
const currentInfo = { innerHTML: '', querySelectorAll: () => [] }, nextInfo = { innerHTML: '' };
const startupRow = { getAttribute: () => '1', querySelector: selector =>
  selector === '.chnow' ? currentInfo : selector === '.chnext' ? nextInfo : null };
node('page-channels').querySelectorAll = selector => selector === '.chrow-main[data-id]' ? [startupRow] : [];
ctx.FOCUS.get = () => startupRow;
ctx.renderTest.state.screen = 'pairing';
ctx.API.source = { availableChannels: () => Promise.resolve([{ id: 1, type: 'channel', number: 1, name: 'Kanal' }]),
  users: () => Promise.resolve([{ id: '1', name: 'Vaataja', color: '#000' }]), guide: () => startupChannelGuide.promise };
ctx.renderTest.startApp(); await drain();
assert.equal(ctx.renderTest.state.screen, 'profiles');
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'channels';
startupChannelGuide.resolve({ 1: [
  { id: 5, channelId: 1, title: 'Praegu', startAt: startupNow - 1000, endAt: startupNow + 60000 },
  { id: 6, channelId: 1, title: 'Järgmine', startAt: startupNow + 60000, endAt: startupNow + 120000 }] });
await drain();
assert.match(currentInfo.innerHTML, /Praegu/); assert.match(nextInfo.innerHTML, /Järgmine/);
assert.equal(ctx.FOCUS.get(), startupRow);
node('page-channels').querySelectorAll = originalChannelQuery; ctx.FOCUS.get = originalFocusGet;
ctx.renderTest.goLogin();
const cancelledStartupGuide = pending();
ctx.renderTest.state.screen = 'pairing';
ctx.API.source = { availableChannels: () => Promise.resolve([{ id: 1, type: 'channel', name: 'Kanal' }]),
  users: () => Promise.resolve([{ id: '1', name: 'Vaataja' }]), guide: () => cancelledStartupGuide.promise };
ctx.renderTest.startApp(); await drain();
ctx.renderTest.goLogin();
cancelledStartupGuide.resolve({ 1: [{ id: 7, title: 'Vana vastus', startAt: startupNow, endAt: startupNow + 60000 }] });
await drain();
assert.equal(ctx.renderTest.state.screen, 'login');
assert.equal(ctx.renderTest.state.guide[1], undefined);

// A successful guide segment replaces old airings that overlap it, including
// programmes crossing its boundary. Data in a failed segment is retained.
ctx.renderTest.state.channels = [{ id: 1, name: 'Kanal' }];
ctx.renderTest.state.guide = { 1: [
  { id: 1, title: 'Eemaldatud', startAt: 100, endAt: 180 },
  { id: 2, title: 'Üle piiri', startAt: 80, endAt: 110 },
  { id: 3, title: 'Laadimata osa', startAt: 300, endAt: 350 }
] };
const changedGuide = { 1: [{ id: 4, title: 'Uus saade', startAt: 130, endAt: 190 }] };
Object.defineProperty(changedGuide, '_coverage', { value: { ranges: [[100, 200]], partial: true } });
ctx.API.source = { guide: () => Promise.resolve(changedGuide) };
await ctx.renderTest.loadGuide(100, 400);
assert.deepEqual(Array.from(ctx.renderTest.state.guide[1], p => p.title), ['Uus saade', 'Laadimata osa']);

// Later successful guide requests protect only their covered interval from an
// older late response. Non-overlapping old data can still fill a missing part.
ctx.renderTest.state.guide = {}; ctx.renderTest.state.guideRanges = [];
let firstGuide = pending(), secondGuide = pending(), guideRequestCount = 0;
ctx.API.source = { guide: () => ++guideRequestCount === 1 ? firstGuide.promise : secondGuide.promise };
let firstGuideResult = ctx.renderTest.loadGuide(100, 300);
let secondGuideResult = ctx.renderTest.loadGuide(200, 300);
secondGuide.resolve({ 1: [{ id: 6, title: 'Uuem kava', startAt: 210, endAt: 260 }] });
assert.equal(await secondGuideResult, true);
firstGuide.resolve({ 1: [{ id: 7, title: 'Varasem osa', startAt: 110, endAt: 150 },
  { id: 8, title: 'Vananenud kava', startAt: 210, endAt: 260 }] });
assert.equal(await firstGuideResult, true);
assert.deepEqual(Array.from(ctx.renderTest.state.guide[1], p => p.title), ['Varasem osa', 'Uuem kava']);
assert.deepEqual(Array.from(ctx.renderTest.state.guideRanges, range => Array.from(range)), [[100, 300]]);

// An airing across the newer interval must come from the newer response, even
// if the older response named a different programme at that boundary.
ctx.renderTest.state.guide = {}; ctx.renderTest.state.guideRanges = [];
firstGuide = pending(); secondGuide = pending(); guideRequestCount = 0;
firstGuideResult = ctx.renderTest.loadGuide(100, 300);
secondGuideResult = ctx.renderTest.loadGuide(200, 300);
secondGuide.resolve({ 1: [{ id: 11, title: 'Uus üle piiri', startAt: 180, endAt: 250 }] });
assert.equal(await secondGuideResult, true);
firstGuide.resolve({ 1: [{ id: 12, title: 'Varasem saade', startAt: 110, endAt: 150 },
  { id: 13, title: 'Vana üle piiri', startAt: 150, endAt: 230 }] });
assert.equal(await firstGuideResult, true);
assert.deepEqual(Array.from(ctx.renderTest.state.guide[1], p => p.title), ['Varasem saade', 'Uus üle piiri']);

// A failed newer request must not suppress the older successful response.
ctx.renderTest.state.guide = {}; ctx.renderTest.state.guideRanges = [];
firstGuide = pending(); secondGuide = pending(); guideRequestCount = 0;
firstGuideResult = ctx.renderTest.loadGuide(100, 300);
secondGuideResult = ctx.renderTest.loadGuide(200, 300);
secondGuide.reject(new Error('offline')); assert.equal(await secondGuideResult, false);
firstGuide.resolve({ 1: [{ id: 9, title: 'Ainus vastus', startAt: 210, endAt: 260 }] });
assert.equal(await firstGuideResult, true);
assert.deepEqual(Array.from(ctx.renderTest.state.guide[1], p => p.title), ['Ainus vastus']);

// A subscription refresh can change the channel set while an old guide request
// is in flight. It must neither restore removed channels nor mark their dates
// as loaded for the new channel list.
ctx.renderTest.state.channels = [{ id: 1, name: 'Vana kanal' }];
const staleGuide = pending();
ctx.API.source = { channels: () => Promise.resolve([{ id: 2, name: 'Uus kanal' }]),
  guide: (channels, from) => channels[0].id === 1 ? staleGuide.promise : Promise.resolve({ 2: [
    { id: 2, channelId: 2, title: 'Uus kava', startAt: from + 300, endAt: from + 400 }] }) };
const oldGuideRequest = ctx.renderTest.loadGuide(100, 200);
assert.equal(await ctx.renderTest.loadAll(), true);
staleGuide.resolve({ 1: [{ id: 1, channelId: 1, title: 'Vana kava', startAt: 100, endAt: 200 }] });
await oldGuideRequest;
assert.equal(ctx.renderTest.state.guide[1], undefined);
assert.equal(ctx.renderTest.state.guide[2][0].title, 'Uus kava');
assert.ok(!ctx.renderTest.state.guideRanges.some(range => range[0] <= 100 && range[1] >= 200));

// A slower, earlier subscription refresh cannot overwrite a newer channel
// list, repopulate its guide, or show an obsolete error after it completes.
const olderChannels = pending(), newerChannels = pending();
let channelLoads = 0;
ctx.API.source = { availableChannels: () => ++channelLoads === 1 ? olderChannels.promise : newerChannels.promise,
  guide: channels => Promise.resolve({ [channels[0].id]: [] }) };
const olderRefresh = ctx.renderTest.loadAll();
const newerRefresh = ctx.renderTest.loadAll();
newerChannels.resolve([{ id: 3, type: 'channel', name: 'Viimane valik' }]);
assert.equal(await newerRefresh, true);
olderChannels.resolve([{ id: 4, type: 'channel', name: 'Vananenud valik' }]);
assert.equal(await olderRefresh, false);
assert.equal(ctx.renderTest.state.channels[0].id, 3);
assert.equal(ctx.renderTest.state.guide[4], undefined);
const obsoleteError = pending(), newestChannels = pending();
channelLoads = 0;
ctx.API.source = { availableChannels: () => ++channelLoads === 1 ? obsoleteError.promise : newestChannels.promise,
  guide: channels => Promise.resolve({ [channels[0].id]: [] }) };
ctx.renderTest.state.screen = 'main';
const errorRefresh = ctx.renderTest.loadAll(), successfulRefresh = ctx.renderTest.loadAll();
newestChannels.resolve([{ id: 5, type: 'channel', name: 'Kehtiv valik' }]);
assert.equal(await successfulRefresh, true);
obsoleteError.reject(new Error('not-signed-in'));
assert.equal(await errorRefresh, false);
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(ctx.renderTest.state.channels[0].id, 5);

// Opening pairing shows only a service-provided code. A cancelled or late
// response must not switch screens or revive a pairing operation.
const latePair = pending();
ctx.PAIRING = { begin: () => latePair.promise, check: () => Promise.resolve({ state: 'pending' }) };
ctx.renderTest.openPairing();
assert.equal(ctx.renderTest.state.screen, 'pairing');
ctx.renderTest.goLogin();
latePair.resolve({ code: 'AB12CD34', image: 'data:image/png;base64,YQ==', expiresAt: Date.now() + 60000 });
await drain();
assert.equal(ctx.renderTest.state.screen, 'login');
assert.notEqual(node('pairing-code').textContent, 'AB12CD34');
ctx.PAIRING.begin = () => Promise.resolve({ code: 'AB12CD34', image: 'data:image/png;base64,YQ==', expiresAt: Date.now() + 60000 });
ctx.renderTest.openPairing(); await drain();
assert.equal(node('pairing-code').textContent, 'AB12CD34');
assert.match(node('pairing-status').textContent, /Ootan sidumise/);
assert.equal(node('pairing-qr').classList.contains('hidden'), false);
assert.equal(node('pairing-help').classList.contains('hidden'), false);
ctx.renderTest.goLogin(); // clears both polling and refresh timers
ctx.PAIRING.begin = () => Promise.reject(new Error('device-id-unavailable'));
ctx.renderTest.openPairing(); await drain();
assert.match(node('pairing-status').textContent, /tunnust ei saanud turvaliselt/);
ctx.renderTest.goLogin();
ctx.PAIRING.begin = () => Promise.resolve({ code: 'AB12CD34', image: 'data:image/png;base64,YQ==', expiresAt: Date.now() + 60000 });
ctx.PAIRING.check = () => Promise.reject(new Error('device-id-unavailable'));
ctx.renderTest.openPairing(); await drain();
assert.match(node('pairing-status').textContent, /tunnust ei saanud turvaliselt lugeda/);
ctx.renderTest.goLogin();
let pushCallback, pushChecks = 0, pushStops = 0, pushFinalizedFlags = [];
ctx.PAIRING.begin = () => Promise.resolve({ code: 'AB12CD34', image: 'data:image/png;base64,YQ==',
  expiresAt: Date.now() + 60000, pushToken: 'synthetic-token' });
ctx.PAIRING.watchFinalization = (token, callback) => {
  assert.equal(token, 'synthetic-token'); pushCallback = callback; return () => { pushStops++; };
};
ctx.PAIRING.check = (product, user, finalized) => { pushChecks++; pushFinalizedFlags.push(finalized); return Promise.resolve({ state: 'pending' }); };
ctx.renderTest.openPairing(); await drain();
assert.equal(pushChecks, 1);
assert.deepEqual(pushFinalizedFlags, [false]);
pushCallback(); await drain();
assert.equal(pushStops, 1); assert.equal(pushChecks, 2);
assert.deepEqual(pushFinalizedFlags, [false, true]);
ctx.renderTest.goLogin(); pushCallback(); await drain();
assert.equal(pushChecks, 2);
const slowPairingCheck = pending();
pushChecks = 0; pushStops = 0;
ctx.PAIRING.check = () => ++pushChecks === 1 ? slowPairingCheck.promise : Promise.resolve({ state: 'pending' });
ctx.renderTest.openPairing(); await drain();
pushCallback(); assert.equal(pushChecks, 1); // Existing check is still in flight.
slowPairingCheck.resolve({ state: 'pending' }); await drain();
assert.equal(pushChecks, 2); // The finalization triggers a fresh check afterward.
assert.equal(pushStops, 1);
ctx.renderTest.goLogin();
pushChecks = 0;
ctx.PAIRING.watchFinalization = () => { throw new Error('push unavailable'); };
ctx.PAIRING.check = () => { pushChecks++; return Promise.resolve({ state: 'pending' }); };
ctx.renderTest.openPairing(); await drain();
assert.equal(pushChecks, 1);
assert.match(node('pairing-status').textContent, /Ootan sidumise/);
ctx.renderTest.goLogin();
// A finalization event may be followed by HTTP 202 with the wizard still set.
// The pairing module can then ask for a user, but the event alone is never
// treated as a validated session. Starting a new attempt clears that signal.
let finalizedCallback, finalizedRequests = [];
ctx.PAIRING.watchFinalization = (token, callback) => { finalizedCallback = callback; return () => {}; };
ctx.PAIRING.check = (product, user, finalized) => {
  finalizedRequests.push(finalized);
  return Promise.resolve(finalized ? { state: 'user-selection-needed', users: [{ id: 1, name: 'Vaataja' }] } : { state: 'pending' });
};
ctx.renderTest.openPairing(); await drain();
assert.equal(node('pairing-code').textContent, 'AB12CD34');
finalizedCallback(); await drain();
assert.equal(node('pairing-code').textContent, 'Vali kasutaja');
assert.equal(ctx.renderTest.state.screen, 'pairing');
ctx.renderTest.openPairing(); await drain();
assert.equal(node('pairing-code').textContent, 'AB12CD34');
assert.deepEqual(finalizedRequests, [false, true, false]);
ctx.renderTest.goLogin();
// If the viewer confirms on the phone but the push event is lost, an explicit
// confirmation requests user selection without treating the click as login.
let manualChecks = [], manualSelectedProvider = 0;
ctx.PAIRING.watchFinalization = () => () => {};
ctx.PAIRING.check = (product, user, confirmed) => {
  manualChecks.push(confirmed);
  return Promise.resolve(confirmed ? { state: 'user-selection-needed', users: [{ id: 1, name: 'Vaataja' }] } : { state: 'pending' });
};
const savedManualUseTelia = ctx.API.useTelia;
ctx.API.useTelia = () => { manualSelectedProvider++; };
ctx.renderTest.openPairing(); await drain();
assert.equal(node('btn-pair-confirm').classList.contains('hidden'), false);
ctx.renderTest.confirmPairing(); await drain();
assert.deepEqual(manualChecks, [false, true]);
assert.equal(node('pairing-code').textContent, 'Vali kasutaja');
assert.equal(manualSelectedProvider, 0);
assert.equal(node('btn-pair-confirm').classList.contains('hidden'), true);
ctx.renderTest.goLogin(); ctx.API.useTelia = savedManualUseTelia;
const manualPending = pending(); let manualPendingChecks = [];
ctx.PAIRING.check = (product, user, confirmed) => {
  manualPendingChecks.push(confirmed);
  return manualPendingChecks.length === 1 ? manualPending.promise : Promise.resolve({ state: 'pending' });
};
ctx.renderTest.openPairing(); await drain();
ctx.renderTest.confirmPairing();
assert.deepEqual(manualPendingChecks, [false]);
manualPending.resolve({ state: 'pending' }); await drain();
assert.deepEqual(manualPendingChecks, [false, true]);
ctx.renderTest.goLogin();
delete ctx.PAIRING.watchFinalization;
ctx.PAIRING.begin = () => Promise.resolve({ code: 'AB12CD34', image: 'data:image/png;base64,YQ==', expiresAt: Date.now() + 60000 });
let selectedProduct = null;
const productButton = { getAttribute: name => name === 'data-product' ? '0' : null };
node('pairing-products').querySelectorAll = selector => selector === '[data-product]' ? [productButton] : [];
ctx.PAIRING.check = product => {
  if (product) { selectedProduct = product; return Promise.resolve({ state: 'pending' }); }
  return Promise.resolve({ state: 'product-selection-needed', products: [
    { code: 'first', alias: '<Kodu>', limited: false }, { code: 'second', alias: 'Suvila', limited: true }] });
};
ctx.renderTest.openPairing(); await drain();
assert.match(node('pairing-products').innerHTML, /&lt;Kodu&gt;/);
assert.match(node('pairing-products').innerHTML, /disabled/);
assert.equal(node('pairing-code').textContent, 'Vali Telia teenus');
assert.equal(node('pairing-qr').classList.contains('hidden'), true);
assert.equal(node('pairing-help').classList.contains('hidden'), true);
productButton.onclick(); await drain();
assert.equal(selectedProduct, 'first');
ctx.renderTest.goLogin();
const pairingUserButton = { getAttribute: name => name === 'data-pair-user' ? '0' : null };
node('pairing-products').querySelectorAll = selector => selector === '[data-pair-user]' ? [pairingUserButton] : [];
let selectedPairingUser = null;
ctx.PAIRING.check = (product, user) => {
  if (user !== undefined) { selectedPairingUser = user; return Promise.resolve({ state: 'pending' }); }
  return Promise.resolve({ state: 'user-selection-needed', users: [{ id: 7, name: '<Vaataja>' }] });
};
ctx.renderTest.openPairing(); await drain();
assert.equal(node('pairing-code').textContent, 'Vali kasutaja');
assert.equal(node('pairing-qr').classList.contains('hidden'), true);
assert.equal(node('pairing-help').classList.contains('hidden'), true);
assert.match(node('pairing-products').innerHTML, /&lt;Vaataja&gt;/);
pairingUserButton.onclick(); await drain();
assert.equal(selectedPairingUser, 7);
assert.match(node('pairing-status').textContent, /valitud kasutaja/);
ctx.renderTest.goLogin();
ctx.PAIRING.check = () => Promise.resolve({ state: 'user-selection-needed', users: [{ id: 7, name: 'Vaataja' }] });
ctx.renderTest.openPairing(); await drain();
pairingUserButton.onclick(); await drain();
assert.match(node('pairing-status').textContent, /ei kinnitanud valitud kasutajat/);
assert.equal(ctx.renderTest.state.screen, 'pairing');
ctx.renderTest.goLogin();
// Cookie-only HTTP 200 must stay on the pairing screen until the trusted
// users request validates the exact selected profile.
const oldCookieActivate = ctx.API.Telia.activatePairedCookieSession, originalUseTelia = ctx.API.useTelia;
let cookieValidation = pending(), cookieUser = null, cookieLoginCalls = 0;
ctx.PAIRING.check = (product, user) => Promise.resolve(user === undefined ?
  { state: 'user-selection-needed', users: [{ id: 7, name: 'Vaataja' }] } : { state: 'needs-cookie-validation' });
ctx.API.Telia.activatePairedCookieSession = user => { cookieUser = user; return cookieValidation.promise; };
ctx.API.useTelia = function () { cookieLoginCalls++; this.source = { channels: () => new Promise(() => {}) }; };
ctx.renderTest.openPairing(); await drain();
pairingUserButton.onclick(); await drain();
assert.equal(cookieUser, 7); assert.equal(cookieLoginCalls, 0);
assert.match(node('pairing-status').textContent, /Kontrollin Telia seanssi/);
cookieValidation.reject(new Error('not-signed-in')); await drain();
assert.equal(cookieLoginCalls, 0);
assert.match(node('pairing-status').textContent, /ei saanud kinnitada/);
ctx.renderTest.goLogin();
cookieValidation = pending();
ctx.renderTest.openPairing(); await drain(); pairingUserButton.onclick(); await drain();
cookieValidation.resolve(true); await drain();
assert.equal(cookieLoginCalls, 1);
ctx.renderTest.goLogin();
// Reopening a previously paired cookie session uses the current user supplied
// by the connection response and still waits for real users validation.
const originalPairingBegin = ctx.PAIRING.begin;
cookieValidation = pending(); cookieUser = null;
ctx.PAIRING.begin = () => Promise.resolve({ state: 'needs-cookie-validation', userId: 7 });
ctx.renderTest.openPairing(); await drain();
assert.equal(cookieUser, 7); assert.equal(cookieLoginCalls, 1);
cookieValidation.resolve(true); await drain();
assert.equal(cookieLoginCalls, 2);
ctx.renderTest.goLogin(); ctx.PAIRING.begin = originalPairingBegin;
// A rejected stored cookie offers a fresh code when the user explicitly
// retries, rather than repeatedly validating the same expired session.
let retryWithFreshCode = false;
ctx.PAIRING.begin = force => {
  if (force === true) { retryWithFreshCode = true; return Promise.resolve({ code: 'TESTCODE', image: 'data:image/png;base64,YQ==', expiresAt: Date.now() + 60000 }); }
  return Promise.resolve({ state: 'needs-cookie-validation', userId: 7 });
};
ctx.API.Telia.activatePairedCookieSession = () => Promise.reject(new Error('not-signed-in'));
ctx.PAIRING.check = () => Promise.resolve({ state: 'pending' });
ctx.renderTest.openPairing(); await drain();
assert.match(node('pairing-status').textContent, /uus kood/);
ctx.renderTest.retryPairing(); await drain();
assert.equal(retryWithFreshCode, true); assert.equal(node('pairing-code').textContent, 'TESTCODE');
ctx.renderTest.goLogin(); ctx.PAIRING.begin = originalPairingBegin;
ctx.API.Telia.activatePairedCookieSession = oldCookieActivate; ctx.API.useTelia = originalUseTelia;
// The profile already selected during pairing is not asked for a second time.
// A missing profile is never silently replaced with another account profile.
let autoSelectedUsers = [{ id: '7', name: 'Valitud', color: '#123' }, { id: '8', name: 'Teine', color: '#456' }];
ctx.PAIRING.begin = () => Promise.resolve({ state: 'needs-cookie-validation', userId: 7 });
ctx.API.Telia.activatePairedCookieSession = () => Promise.resolve(true);
ctx.API.useTelia = function () { this.source = {
  channels: () => Promise.resolve([{ id: 1, name: 'Kanal' }]),
  users: () => Promise.resolve(autoSelectedUsers), guide: () => Promise.resolve({ 1: [] }),
  films: () => Promise.resolve([]), series: () => Promise.resolve([])
}; };
ctx.renderTest.state.page = 'home'; ctx.renderTest.openPairing();
for (let i = 0; i < 4; i++) await drain();
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(ctx.renderTest.state.user.id, '7');
ctx.renderTest.goLogin();
autoSelectedUsers = [{ id: '8', name: 'Teine', color: '#456' }];
ctx.renderTest.openPairing();
for (let i = 0; i < 4; i++) await drain();
assert.equal(ctx.renderTest.state.screen, 'profiles');
assert.equal(ctx.renderTest.state.user, null);
ctx.renderTest.goLogin();
// A resumed bearer with a confirmed user still validates the session first;
// after successful validation it opens that profile without a second prompt.
const resumedUserValidation = pending(), savedBearerActivation = ctx.API.Telia.activatePairedSession;
autoSelectedUsers = [{ id: '7', name: 'Valitud', color: '#123' }, { id: '8', name: 'Teine', color: '#456' }];
ctx.PAIRING.begin = () => Promise.resolve({ state: 'needs-validation', bearerToken: 'test-token', userId: 7 });
ctx.API.Telia.activatePairedSession = () => resumedUserValidation.promise;
ctx.renderTest.openPairing(); await drain();
assert.equal(ctx.renderTest.state.screen, 'pairing');
assert.equal(ctx.renderTest.state.user, null);
resumedUserValidation.resolve(true);
for (let i = 0; i < 4; i++) await drain();
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(ctx.renderTest.state.user.id, '7');
ctx.renderTest.goLogin(); ctx.API.Telia.activatePairedSession = savedBearerActivation;
// User ID zero and a temporary channel-load failure retain the chosen user on
// retry, without creating another pairing code or asking for a profile again.
let autoChannelsAttempts = 0;
const autoSavedStorage = ctx.localStorage, autoStorage = new Map();
ctx.localStorage = { getItem: key => autoStorage.get(key) || null,
  setItem: (key, value) => autoStorage.set(key, value) };
autoSelectedUsers = [{ id: '0', name: 'Null', color: '#123' }];
ctx.PAIRING.begin = () => Promise.resolve({ state: 'needs-cookie-validation', userId: 0 });
ctx.API.useTelia = function () { this.source = {
  channels: () => ++autoChannelsAttempts === 1 ? Promise.reject(new Error('offline')) : Promise.resolve([{ id: 1, name: 'Kanal' }]),
  users: () => Promise.resolve(autoSelectedUsers), guide: () => Promise.resolve({ 1: [] }),
  films: () => Promise.resolve([]), series: () => Promise.resolve([])
}; };
ctx.renderTest.openPairing();
for (let i = 0; i < 4; i++) await drain();
assert.match(node('pairing-status').textContent, /Kanalite laadimine ebaõnnestus/);
ctx.renderTest.retryPairing();
for (let i = 0; i < 4; i++) await drain();
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(ctx.renderTest.state.user.id, '0');
ctx.renderTest.goLogin(); ctx.localStorage = autoSavedStorage;
ctx.PAIRING.begin = originalPairingBegin;
ctx.API.Telia.activatePairedCookieSession = oldCookieActivate; ctx.API.useTelia = originalUseTelia;
node('pairing-products').querySelectorAll = selector => selector === '[data-product]' ? [productButton] : [];
let validatePairing = pending(), useTeliaCalls = 0;
const oldActivate = ctx.API.Telia.activatePairedSession, oldUseTelia = ctx.API.useTelia;
// A product choice followed by a user choice must validate the returned
// session before loading account data, including the valid user ID zero.
const selectionRequests = [];
ctx.PAIRING.check = (product, user) => {
  selectionRequests.push([product, user]);
  if (!product) return Promise.resolve({ state: 'product-selection-needed', products: [
    { code: 'first', alias: 'Kodu', limited: false }, { code: 'second', alias: 'Suvila', limited: false }] });
  if (user === undefined) return Promise.resolve({ state: 'user-selection-needed', users: [{ id: 0, name: 'Pere' }] });
  return Promise.resolve({ state: 'needs-validation', bearerToken: 'synthetic-token' });
};
ctx.API.Telia.activatePairedSession = token => { assert.equal(token, 'synthetic-token'); return validatePairing.promise; };
ctx.API.useTelia = function () { useTeliaCalls++; this.source = { channels: () => new Promise(() => {}) }; };
node('pairing-products').querySelectorAll = selector => selector === '[data-product]' ? [productButton] :
  (selector === '[data-pair-user]' ? [pairingUserButton] : []);
ctx.renderTest.openPairing(); await drain();
productButton.onclick(); await drain();
assert.equal(node('pairing-code').textContent, 'Vali kasutaja');
pairingUserButton.onclick(); await drain();
assert.deepEqual(selectionRequests, [[undefined, undefined], ['first', undefined], ['first', 0]]);
assert.equal(useTeliaCalls, 0);
validatePairing.resolve(true); await drain();
assert.equal(useTeliaCalls, 1);
ctx.renderTest.goLogin();
node('pairing-products').querySelectorAll = selector => selector === '[data-product]' ? [productButton] : [];
validatePairing = pending(); useTeliaCalls = 0;
ctx.PAIRING.check = () => Promise.resolve({ state: 'needs-validation', bearerToken: 'not-a-real-token' });
ctx.API.Telia.activatePairedSession = () => validatePairing.promise;
ctx.API.useTelia = function () { useTeliaCalls++; this.source = { channels: () => new Promise(() => {}) }; };
ctx.renderTest.openPairing(); await drain();
assert.equal(useTeliaCalls, 0);
assert.match(node('pairing-status').textContent, /Kontrollin Telia seanssi/);
validatePairing.reject(new Error('unauthorized')); await drain();
assert.equal(useTeliaCalls, 0);
assert.match(node('pairing-status').textContent, /ei saanud kinnitada/);
ctx.renderTest.goLogin();
validatePairing = pending();
ctx.renderTest.openPairing(); await drain();
validatePairing.resolve(true); await drain();
assert.equal(useTeliaCalls, 1);
ctx.renderTest.goLogin();
// A resumed connection can supply a bearer in the first response. Validate
// that exact in-memory result without another connection or an invented code.
validatePairing = pending(); let resumedChecks = 0, resumedBearer = null;
ctx.PAIRING.begin = () => Promise.resolve({ state: 'needs-validation', bearerToken: 'resumed-test-token' });
ctx.PAIRING.check = () => { resumedChecks++; return Promise.resolve({ state: 'pending' }); };
ctx.API.Telia.activatePairedSession = bearer => { resumedBearer = bearer; return validatePairing.promise; };
ctx.renderTest.openPairing(); await drain();
assert.equal(resumedChecks, 0);
assert.equal(resumedBearer, 'resumed-test-token');
assert.equal(useTeliaCalls, 1); // a token alone is not a signed-in session
ctx.renderTest.goLogin(); validatePairing.resolve(true); await drain();
assert.equal(useTeliaCalls, 1); // cancellation invalidates the pending validation
ctx.PAIRING.begin = () => Promise.resolve({ code: 'AB12CD34', image: 'data:image/png;base64,YQ==', expiresAt: Date.now() + 60000 });
ctx.API.Telia.activatePairedSession = oldActivate; ctx.API.useTelia = oldUseTelia;

// After a validated pairing, a temporary channel failure must allow retry
// using the existing session instead of clearing it or starting a new pair.
const savedStorage = ctx.localStorage, savedClearSession = ctx.API.Telia.clearPairedSession;
const savedBegin = ctx.PAIRING.begin, savedUse = ctx.API.useTelia, savedActivation = ctx.API.Telia.activatePairedSession;
const pairingStorage = new Map(); let clearCount = 0, begins = 0, channelAttempts = 0;
const retryChannelData = pending();
ctx.localStorage = { getItem: key => pairingStorage.get(key) || null,
  setItem: (key, value) => pairingStorage.set(key, value), removeItem: key => pairingStorage.delete(key) };
ctx.API.Telia.clearPairedSession = () => { clearCount++; };
ctx.PAIRING.begin = () => { begins++; return Promise.resolve({ state: 'needs-validation', bearerToken: 'test-token' }); };
ctx.API.Telia.activatePairedSession = () => Promise.resolve(true);
ctx.API.useTelia = function () { this.source = {
  availableChannels: () => ++channelAttempts === 1 ? Promise.reject(new Error('offline')) : retryChannelData.promise,
  users: () => new Promise(() => {})
}; };
ctx.renderTest.openPairing(); await drain();
assert.equal(ctx.renderTest.state.screen, 'pairing');
assert.match(node('pairing-status').textContent, /Kanalite laadimine ebaõnnestus/);
assert.equal(clearCount, 1); assert.equal(begins, 1);
ctx.renderTest.retryPairing(); ctx.renderTest.retryPairing();
assert.equal(channelAttempts, 2); assert.equal(begins, 1); assert.equal(clearCount, 1);
retryChannelData.resolve([]); await drain();
ctx.renderTest.goLogin();
ctx.localStorage = savedStorage; ctx.API.Telia.clearPairedSession = savedClearSession;
ctx.PAIRING.begin = savedBegin; ctx.API.useTelia = savedUse; ctx.API.Telia.activatePairedSession = savedActivation;

// Transient connection failures must keep polling; leaving the screen cancels
// the retry, and a delayed callback cannot restore a cancelled login.
const realSetTimeout = ctx.setTimeout, realClearTimeout = ctx.clearTimeout;
const pairingTimers = new Map(); let pairingTimerSequence = 0, checks = 0;
ctx.setTimeout = (fn, delay) => { pairingTimers.set(++pairingTimerSequence, { fn, delay }); return pairingTimerSequence; };
ctx.clearTimeout = id => pairingTimers.delete(id);
ctx.PAIRING.check = () => ++checks === 1 ? Promise.reject(new TypeError('offline')) : Promise.resolve({ state: 'pending' });
ctx.renderTest.openPairing(); await drain();
assert.match(node('pairing-status').textContent, /Proovin sidumist uuesti/);
let retry = [...pairingTimers.entries()].find(([, timer]) => timer.delay === 5000);
assert.ok(retry);
pairingTimers.delete(retry[0]); retry[1].fn(); await drain();
assert.equal(checks, 2);
assert.match(node('pairing-status').textContent, /Ootan sidumise/);
retry = [...pairingTimers.entries()].find(([, timer]) => timer.delay === 5000);
assert.ok(retry);
ctx.renderTest.goLogin();
retry[1].fn(); await drain();
assert.equal(checks, 2);
assert.equal(pairingTimers.size, 0);
const retriedProducts = [];
ctx.PAIRING.check = product => {
  retriedProducts.push(product);
  if (!product) return Promise.resolve({ state: 'product-selection-needed', products: [
    { code: 'first', alias: 'Kodu', limited: false }, { code: 'second', alias: 'Suvila', limited: false }] });
  return retriedProducts.length === 2 ? Promise.reject(Object.assign(new Error('unavailable'), { status: 503 })) :
    Promise.resolve({ state: 'pending' });
};
ctx.renderTest.openPairing(); await drain();
productButton.onclick(); await drain();
retry = [...pairingTimers.entries()].find(([, timer]) => timer.delay === 5000);
assert.ok(retry);
pairingTimers.delete(retry[0]); retry[1].fn(); await drain();
assert.deepEqual(retriedProducts, [undefined, 'first', 'first']);
ctx.renderTest.goLogin();
assert.equal(pairingTimers.size, 0);
const retriedUsers = [];
node('pairing-products').querySelectorAll = selector => selector === '[data-pair-user]' ? [pairingUserButton] : [];
ctx.PAIRING.check = (product, user) => {
  retriedUsers.push(user);
  if (user === undefined) return Promise.resolve({ state: 'user-selection-needed', users: [{ id: 7, name: 'Vaataja' }] });
  return retriedUsers.length === 2 ? Promise.reject(Object.assign(new Error('unavailable'), { status: 503 })) :
    Promise.resolve({ state: 'pending' });
};
ctx.renderTest.openPairing(); await drain();
pairingUserButton.onclick(); await drain();
retry = [...pairingTimers.entries()].find(([, timer]) => timer.delay === 5000);
assert.ok(retry);
pairingTimers.delete(retry[0]); retry[1].fn(); await drain();
assert.deepEqual(retriedUsers, [undefined, 7, 7]);
ctx.renderTest.goLogin();
node('pairing-products').querySelectorAll = selector => selector === '[data-product]' ? [productButton] : [];
// Code expiry cannot replace an in-flight connection check or a bearer that
// is being validated against the users API.
let expiryBegins = 0;
const expiryCheck = pending(), expiryValidation = pending();
const originalActivateAtExpiry = ctx.API.Telia.activatePairedSession;
ctx.PAIRING.begin = () => { expiryBegins++; return Promise.resolve({ code: 'AB12CD34',
  image: 'data:image/png;base64,YQ==', expiresAt: Date.now() + 60000 }); };
ctx.PAIRING.check = () => expiryCheck.promise;
ctx.API.Telia.activatePairedSession = () => expiryValidation.promise;
ctx.renderTest.openPairing(); await drain();
let expiryTimer = [...pairingTimers.entries()].find(([, timer]) => timer.delay > 5000);
assert.ok(expiryTimer);
pairingTimers.delete(expiryTimer[0]); expiryTimer[1].fn(); await drain();
assert.equal(expiryBegins, 1);
assert.equal(node('pairing-code').textContent, 'AB12CD34');
expiryTimer = [...pairingTimers.entries()].find(([, timer]) => timer.delay === 1000);
assert.ok(expiryTimer);
expiryCheck.resolve({ state: 'needs-validation', bearerToken: 'test-token' }); await drain();
assert.match(node('pairing-code').textContent, /Kontrollin sisselogimist/);
assert.equal(pairingTimers.has(expiryTimer[0]), false);
ctx.renderTest.goLogin(); expiryTimer[1].fn(); expiryValidation.resolve(true); await drain();
assert.equal(expiryBegins, 1);
assert.equal(ctx.renderTest.state.screen, 'login');
assert.equal(pairingTimers.size, 0);
// A suspended TV may delay timers. On becoming visible, replace an overdue
// code only after any active confirmation has finished; don't disturb a fresh
// code, a user selection, or a cancelled attempt.
const realDate = ctx.Date;
let pairingNow = Date.now(), foregroundBegins = 0;
ctx.Date = class extends Date { static now() { return pairingNow; } };
const foregroundCheck = pending();
ctx.PAIRING.begin = () => {
  foregroundBegins++;
  return Promise.resolve({ code: foregroundBegins === 1 ? 'FIRST' : 'SECOND',
    image: 'data:image/png;base64,YQ==', expiresAt: pairingNow + 60000 });
};
ctx.PAIRING.check = () => foregroundBegins === 1 ? foregroundCheck.promise : Promise.resolve({ state: 'pending' });
ctx.renderTest.openPairing(); await drain();
ctx.document.hidden = false; listeners.visibilitychange();
assert.equal(foregroundBegins, 1); // Fresh code.
pairingNow += 51000;
ctx.document.hidden = true; listeners.visibilitychange();
assert.equal(foregroundBegins, 1); // Hidden: no restart.
ctx.document.hidden = false; listeners.visibilitychange(); await drain();
assert.equal(foregroundBegins, 1); // Confirmation is in flight.
let foregroundRetry = [...pairingTimers.entries()].find(([, timer]) => timer.delay === 1000);
assert.ok(foregroundRetry);
foregroundCheck.resolve({ state: 'pending' }); await drain();
pairingTimers.delete(foregroundRetry[0]); foregroundRetry[1].fn(); await drain();
assert.equal(foregroundBegins, 2);
assert.equal(node('pairing-code').textContent, 'SECOND');
ctx.renderTest.goLogin();
assert.equal(pairingTimers.size, 0);
ctx.PAIRING.check = () => Promise.resolve({ state: 'user-selection-needed', users: [{ id: 7, name: 'Vaataja' }] });
ctx.renderTest.openPairing(); await drain();
assert.equal(node('pairing-code').textContent, 'Vali kasutaja');
const foregroundSelectionBegins = foregroundBegins;
pairingNow += 120000;
listeners.visibilitychange(); await drain();
assert.equal(foregroundBegins, foregroundSelectionBegins);
assert.equal(node('pairing-code').textContent, 'Vali kasutaja');
ctx.renderTest.goLogin();
listeners.visibilitychange(); await drain();
assert.equal(foregroundBegins, foregroundSelectionBegins);
ctx.Date = realDate;
// A finalization event arriving just before expiry belongs to this attempt.
// Even a queued expiry callback and a failed older check must not discard it.
let finalizedBegins = 0, finalizedChecks = [], expiryPush, expiryStopCount = 0;
const preFinalizationCheck = pending();
ctx.PAIRING.begin = () => { finalizedBegins++; return Promise.resolve({ code: 'FIRST',
  image: 'data:image/png;base64,YQ==', expiresAt: Date.now() + 60000, pushToken: 'synthetic-token' }); };
ctx.PAIRING.watchFinalization = (token, callback) => { expiryPush = callback; return () => expiryStopCount++; };
ctx.PAIRING.check = (product, user, finalized) => {
  finalizedChecks.push(finalized);
  return finalizedChecks.length === 1 ? preFinalizationCheck.promise : Promise.resolve({ state: 'pending' });
};
ctx.renderTest.openPairing(); await drain();
const staleExpiry = [...pairingTimers.values()].find(timer => timer.delay > 5000).fn;
expiryPush();
assert.equal(expiryStopCount, 1);
assert.equal(node('pairing-qr').classList.contains('hidden'), true);
staleExpiry();
preFinalizationCheck.reject(new Error('older check failed')); await drain();
assert.deepEqual(finalizedChecks, [false, true]);
assert.equal(finalizedBegins, 1);
assert.equal(ctx.renderTest.state.screen, 'pairing');
assert.match(node('pairing-code').textContent, /Kontrollin sidumist/);
ctx.renderTest.goLogin();
assert.equal(pairingTimers.size, 0);
// A synchronous watcher also has its cleanup called and does not install a
// refresh after it has delivered the event.
finalizedChecks = []; expiryStopCount = 0;
ctx.PAIRING.watchFinalization = (token, callback) => { callback(); return () => expiryStopCount++; };
ctx.PAIRING.check = (product, user, finalized) => { finalizedChecks.push(finalized); return Promise.resolve({ state: 'pending' }); };
ctx.renderTest.openPairing(); await drain();
assert.deepEqual(finalizedChecks, [true]);
assert.equal(expiryStopCount, 1);
assert.equal([...pairingTimers.values()].some(timer => timer.delay > 5000), false);
ctx.renderTest.goLogin();
delete ctx.PAIRING.watchFinalization;
// If validation temporarily fails and Telia subsequently reports pending,
// the hidden code is replaced instead of leaving the user on a dead screen.
let recoveryBegins = 0, recoveryChecks = 0;
ctx.PAIRING.begin = () => { recoveryBegins++; return Promise.resolve({ code: 'AB12CD34',
  image: 'data:image/png;base64,YQ==', expiresAt: Date.now() + 60000 }); };
ctx.PAIRING.check = () => Promise.resolve(++recoveryChecks === 1 ?
  { state: 'needs-validation', bearerToken: 'test-token' } : { state: 'pending' });
ctx.API.Telia.activatePairedSession = () => Promise.reject(new TypeError('offline'));
ctx.renderTest.openPairing(); await drain();
assert.match(node('pairing-status').textContent, /Proovin sidumist uuesti/);
retry = [...pairingTimers.entries()].find(([, timer]) => timer.delay === 5000);
assert.ok(retry); pairingTimers.delete(retry[0]); retry[1].fn(); await drain();
assert.equal(recoveryBegins, 2);
assert.equal(node('pairing-code').textContent, 'AB12CD34');
ctx.renderTest.goLogin();
assert.equal(pairingTimers.size, 0);
ctx.API.Telia.activatePairedSession = originalActivateAtExpiry;
ctx.PAIRING.begin = savedBegin;
ctx.setTimeout = realSetTimeout; ctx.clearTimeout = realClearTimeout;

// An unverified empty list must not issue an unscoped guide request.
const noVerifiedChannels = [];
Object.defineProperty(noVerifiedChannels, '_subscriptionsIncomplete', { value: true });
ctx.API.source = { availableChannels: () => Promise.resolve(noVerifiedChannels),
  guide: () => { throw new Error('Unscoped guide request'); } };
assert.equal(await ctx.renderTest.loadAll(), true);
ctx.renderTest.render.channels();
assert.match(node('page-channels').innerHTML, /Kontrollimata kanaleid ei kuvata/);

// The app consumes filtered channels and keeps a visible explanation if some
// subscriptions could not be checked.
const uncertainChannels = [{ id: 7, type: 'channel', name: 'Test', number: 1 }];
Object.defineProperty(uncertainChannels, '_subscriptionsIncomplete', { value: true });
ctx.API.source = { availableChannels: () => Promise.resolve(uncertainChannels),
  channels: () => { throw new Error('Unfiltered channel loader used'); }, guide: () => Promise.resolve({ 7: [] }) };
assert.equal(await ctx.renderTest.loadAll(), true);
ctx.renderTest.render.channels();
assert.match(node('page-channels').innerHTML, /tellimusi ei saanud kontrollida/);
assert.equal(ctx.renderTest.state.channels.length, 1);
const retryButton = { textContent: '' }, retryChannels = pending();
let retryLoads = 0;
node('page-channels').querySelector = selector => selector === '[data-action="refresh-subscriptions"]' ? retryButton : null;
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'channels';
ctx.API.source = { availableChannels: () => { retryLoads++; return retryChannels.promise; },
  guide: () => Promise.resolve({ 7: [] }) };
ctx.renderTest.render.channels();
assert.match(node('page-channels').innerHTML, /with-subscription-warning/);
retryButton.onclick(); retryButton.onclick();
assert.equal(retryLoads, 1);
assert.equal(retryButton.textContent, 'Kontrollin…');
retryChannels.resolve([{ id: 7, type: 'channel', name: 'Test', number: 1 }]);
await drain();
assert.equal(ctx.renderTest.state.subscriptionsIncomplete, false);
assert.doesNotMatch(node('page-channels').innerHTML, /tellimusi ei saanud kontrollida/);
ctx.renderTest.state.subscriptionsIncomplete = true;
ctx.API.source = { availableChannels: () => Promise.reject(new Error('offline')) };
ctx.renderTest.render.channels(); retryButton.onclick(); await drain();
assert.equal(retryButton.textContent, 'Kontrolli uuesti');
assert.equal(ctx.renderTest.state.screen, 'main');
node('page-channels').querySelector = () => null;
ctx.API.source = { availableChannels: () => Promise.reject(new Error('offline')) };
assert.equal(await ctx.renderTest.loadAll(), false);
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(ctx.renderTest.state.channels.length, 1);
assert.match(node('toast').textContent, /Kanalite laadimine ebaõnnestus/);

// A subscription refresh may finish while channel options are open. Closing
// the modal must restore its replacement row, not jump to the sidebar.
const pendingModalRefresh = pending(), modalRetryPage = node('page-channels');
const priorPageContains = modalRetryPage.contains, priorBodyContains = ctx.document.body.contains;
const priorGet = ctx.FOCUS.get, priorSet = ctx.FOCUS.set, priorFirst = ctx.FOCUS.first;
const previousMore = { getAttribute: name => name === 'data-id' ? '7' : null,
  classList: { contains: name => name === 'more-btn' } };
const replacementMore = { getAttribute: name => name === 'data-id' ? '7' : null,
  classList: { contains: name => name === 'more-btn' } };
const modalControl = { classList: { contains: () => false } };
let modalRefreshFocus = previousMore;
ctx.FOCUS.get = () => modalRefreshFocus; ctx.FOCUS.set = value => { modalRefreshFocus = value; };
ctx.FOCUS.first = () => { modalRefreshFocus = 'fallback'; };
modalRetryPage.contains = value => value === previousMore || value === replacementMore;
ctx.document.body.contains = value => value === replacementMore;
modalRetryPage.querySelector = selector => selector === '[data-action="refresh-subscriptions"]' ? retryButton : null;
modalRetryPage.querySelectorAll = selector => selector === '.focusable' ? [replacementMore] : [];
ctx.renderTest.state.subscriptionsIncomplete = true;
ctx.API.source = { availableChannels: () => pendingModalRefresh.promise, guide: () => Promise.resolve({ 7: [] }) };
ctx.renderTest.render.channels(); retryButton.onclick();
ctx.renderTest.modal('<h2>Valikud</h2>', previousMore);
modalRefreshFocus = modalControl;
pendingModalRefresh.resolve([{ id: 7, type: 'channel', name: 'Test', number: 1 }]);
await drain();
assert.equal(modalRefreshFocus, modalControl);
ctx.renderTest.onKey('back');
assert.equal(modalRefreshFocus, replacementMore);
// If the selected channel disappeared, the dialog still closes to a valid
// channel filter rather than to a detached button or an unrelated menu.
const removedChannelRefresh = pending(), channelFilterAfterRefresh = {};
ctx.renderTest.state.subscriptionsIncomplete = true;
ctx.API.source = { availableChannels: () => removedChannelRefresh.promise, guide: () => Promise.resolve({ 8: [] }) };
modalRetryPage.querySelector = selector => selector === '[data-action="refresh-subscriptions"]' ? retryButton :
  selector === '.chip[data-f="all"]' ? channelFilterAfterRefresh : null;
modalRetryPage.querySelectorAll = () => [];
ctx.renderTest.render.channels(); retryButton.onclick();
ctx.renderTest.modal('<h2>Valikud</h2>', previousMore);
modalRefreshFocus = modalControl;
removedChannelRefresh.resolve([{ id: 8, type: 'channel', name: 'Uus', number: 1 }]);
await drain();
assert.equal(modalRefreshFocus, modalControl);
ctx.document.body.contains = value => value === channelFilterAfterRefresh;
ctx.renderTest.onKey('back');
assert.equal(modalRefreshFocus, channelFilterAfterRefresh);
modalRetryPage.contains = priorPageContains; ctx.document.body.contains = priorBodyContains;
modalRetryPage.querySelector = () => null; modalRetryPage.querySelectorAll = () => [];
ctx.FOCUS.get = priorGet; ctx.FOCUS.set = priorSet; ctx.FOCUS.first = priorFirst;

// Modal horizontal moves are constrained to the focused action/PIN row; Up
// and Down retain normal geometric movement between rows.
const actionGroup = {}, oldFocusGet = ctx.FOCUS.get, oldFocusMove = ctx.FOCUS.move;
const modalMoves = [];
ctx.FOCUS.get = () => ({ closest: selector => selector === '.modal-actions, .pin-pad' ? actionGroup : null });
ctx.FOCUS.move = (...args) => { modalMoves.push(args); };
node('modal').classList.remove('hidden');
ctx.renderTest.onKey('right'); ctx.renderTest.onKey('up');
assert.equal(modalMoves[0][0], 'right'); assert.equal(modalMoves[0][1], actionGroup); assert.equal(modalMoves[0][2], true);
assert.deepEqual(modalMoves[1], ['up']);
node('modal').classList.add('hidden'); ctx.FOCUS.get = oldFocusGet; ctx.FOCUS.move = oldFocusMove;

// Updating channel preferences replaces the DOM. Focus must return to the
// replacement options button, or the favourites filter if that row vanished.
const optionChannel = { id: 7, type: 'channel', name: 'Test', number: 1 };
const oldOption = { getAttribute: () => '7' }, newOption = { getAttribute: () => '7' }, favFilter = {};
const favAction = { getAttribute: name => name === 'data-a' ? 'fav' : null };
const savedModalGet = ctx.FOCUS.get, savedModalSet = ctx.FOCUS.set, savedModalFirst = ctx.FOCUS.first;
let focusedOption = oldOption;
ctx.FOCUS.get = () => focusedOption; ctx.FOCUS.set = el => { focusedOption = el; }; ctx.FOCUS.first = () => {};
ctx.renderTest.state.channels = [optionChannel]; ctx.renderTest.state.channelFilter = 'all'; ctx.renderTest.state.favourites = [];
node('modal').classList.add('hidden');
node('modal-box').querySelectorAll = selector => selector === '[data-a]' ? [favAction] : [];
node('page-channels').querySelectorAll = selector => selector === '.more-btn' && ctx.renderTest.state.favourites.length ? [newOption] : [];
node('page-channels').querySelector = selector => selector === '.chip[data-f="fav"]' ? favFilter : null;
ctx.renderTest.channelOptions(optionChannel, oldOption); favAction.onclick();
assert.equal(focusedOption, newOption);
assert.deepEqual(Array.from(ctx.renderTest.state.favourites), [7]);
ctx.renderTest.state.channelFilter = 'fav';
ctx.renderTest.channelOptions(optionChannel, newOption); favAction.onclick();
assert.equal(focusedOption, favFilter);
assert.equal(ctx.renderTest.state.favourites.length, 0);
// Persisted IDs may be strings while refreshed channel IDs are numeric.
ctx.renderTest.state.favourites = ['7', '8']; ctx.renderTest.state.channelFilter = 'fav';
ctx.renderTest.render.channels();
assert.match(node('page-channels').innerHTML, /Test/);
assert.match(node('page-channels').innerHTML, /favmark/);
ctx.renderTest.channelOptions(optionChannel, newOption); favAction.onclick();
assert.deepEqual(Array.from(ctx.renderTest.state.favourites), ['8']);
ctx.renderTest.state.channelFilter = 'all';
// Options can remain open while a subscription refresh removes a channel.
// The old modal must not start a channel that is no longer available.
const staleWatchAction = { getAttribute: name => name === 'data-a' ? 'watch' : null };
node('modal-box').querySelectorAll = selector => selector === '[data-a]' ? [staleWatchAction] : [];
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.channels = [optionChannel];
ctx.renderTest.channelOptions(optionChannel, newOption);
ctx.renderTest.state.channels = [{ id: 8, type: 'channel', name: 'Teine', number: 1 }];
staleWatchAction.onclick();
assert.equal(ctx.renderTest.state.screen, 'main');
assert.match(node('toast').textContent, /kanal.*enam saadaval/i);
node('modal-box').querySelectorAll = () => [];
node('page-channels').querySelectorAll = () => [];
node('page-channels').querySelector = () => null;
ctx.FOCUS.get = savedModalGet; ctx.FOCUS.set = savedModalSet; ctx.FOCUS.first = savedModalFirst;

// Live channels are present before catalogue requests finish. Filling the
// recommendation rails must leave the existing page and focused channel intact.
const homeFilmWait = pending(), homeSeriesWait = pending(), homePage = node('page-home');
const oldHomeContains = homePage.contains, oldHomeGetFocus = ctx.FOCUS.get;
const liveHomeFocus = {}; homePage.contains = item => item === liveHomeFocus;
ctx.FOCUS.get = () => liveHomeFocus;
node('hero-title').textContent = 'Valitud kanal';
ctx.API.source = { films: () => homeFilmWait.promise, series: () => homeSeriesWait.promise };
ctx.renderTest.render.home();
const homeBeforeRecommendations = homePage.innerHTML;
assert.match(homeBeforeRecommendations, /Praegu eetris/);
assert.match(homeBeforeRecommendations, /data-kind="channel"/);
homeFilmWait.resolve([{ id: 10, title: 'Soovitus' }]); await drain();
assert.equal(homePage.innerHTML, homeBeforeRecommendations);
assert.equal(ctx.FOCUS.get(), liveHomeFocus);
assert.equal(node('hero-title').textContent, 'Valitud kanal');
homeSeriesWait.resolve([{ id: 11, title: 'Sari' }]); await drain();
assert.match(node('home-films').innerHTML, /Soovitus/);
assert.match(node('home-series').innerHTML, /Sari/);
assert.equal(node('home-recommendation-status').style.display, 'none');
homePage.contains = oldHomeContains; ctx.FOCUS.get = oldHomeGetFocus;

// A response from an earlier home render cannot overwrite the newer rails.
const oldHomeFilm = pending(), oldHomeSeries = pending();
ctx.API.source = { films: () => oldHomeFilm.promise, series: () => oldHomeSeries.promise };
ctx.renderTest.render.home(); await drain();
ctx.API.source = { films: () => Promise.resolve([{ id: 12, title: 'Uus soovitus' }]), series: () => Promise.resolve([]) };
ctx.renderTest.render.home(); await drain();
oldHomeFilm.resolve([{ id: 13, title: 'Vana soovitus' }]); oldHomeSeries.resolve([]); await drain();
assert.match(node('home-films').innerHTML, /Uus soovitus/);
assert.doesNotMatch(node('home-films').innerHTML, /Vana soovitus/);

// A catalogue outage must not hide the live channels or leave an endless loader.
ctx.API.source = { films: () => Promise.reject(Error('offline')), series: () => Promise.resolve([]) };
ctx.renderTest.render.home();
await drain();
assert.match(node('page-home').innerHTML, /Praegu eetris/);
assert.match(node('home-recommendation-status').textContent, /Osa soovitusi ei ole praegu saadaval/);
const oldHomeFocus = node('page-home')._homeFocusListener;
ctx.renderTest.render.home();
await drain();
assert.equal(node('page-home').eventHandlers.get('tvfocus').size, 1);
assert.notEqual(node('page-home')._homeFocusListener, oldHomeFocus);

// Late responses must not replace the current film tab.
const film = pending(), series = pending();
const railsOf = (...rails) => rails.map(([key, title, type]) => ({ key, id: key, title, type: type || 'portrait', params: {} }));
const subscribedPackets = { 447: { id: 447, isSubscribed: true, types: ['tv', 'vod'], title: 'TV-pakett' },
  458: { id: 458, isSubscribed: false, types: ['vod', 'movies'], title: 'Filmiriiul' } };
ctx.API.source = { catalogue: section => Promise.resolve(railsOf([section, section === 'films' ? 'Filmid' : 'Sarjad'])),
  catalogueItems: section => (section === 'films' ? film : series).promise };
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'films';
node('films-rails').id = 'films-rails';
ctx.renderTest.state.filmsTab = 'films'; ctx.renderTest.render.films(); await drain();
ctx.renderTest.state.filmsTab = 'series'; ctx.renderTest.render.films(); await drain();
assert.match(node('page-films').innerHTML, /data-t="rental"[^>]*>Videolaenutus/);
series.resolve({ items: [{ id: 2, type: 'series', title: 'Uus sari' }], hasMore: false }); await drain();
film.resolve({ items: [{ id: 1, type: 'vod', title: 'Vana film' }], hasMore: false }); await drain();
assert.match(node('films-rails').innerHTML, /Sarjad/);
assert.match(node('films-rails-track-0').innerHTML, /Uus sari/);
assert.doesNotMatch(node('films-rails-track-0').innerHTML, /Vana film/);
assert.equal(node('films-rails-rail-0').classList.contains('hidden'), false);
assert.equal(node('films-rails-status').classList.contains('hidden'), true);
// A synchronous service failure cannot interrupt sidebar navigation before
// the page is drawn, and is presented just like an asynchronous failure.
ctx.API.source = { catalogue: () => { throw new Error('offline'); } };
ctx.renderTest.state.filmsTab = 'films';
assert.doesNotThrow(() => ctx.renderTest.render.films());
assert.match(node('films-rails').innerHTML, /Laadin valikut/);
await drain();
assert.match(node('films-rails').innerHTML, /laadimine ebaõnnestus/);

// An empty category and an unavailable category cannot establish an empty catalogue.
const categoryChecks = [
  { first: [], offline: true, status: 'Valiku laadimine ebaõnnestus.' },
  { first: [], offline: false, status: 'Valik on tühi.' },
  { first: [{ id: 8, title: 'Nähtav film' }], offline: true, status: '' }
];
for (const check of categoryChecks) {
  ctx.API.source = {
    catalogue: () => Promise.resolve(railsOf(['a', 'Esimene'], ['b', 'Teine'])),
    catalogueItems: (section, rail) => rail.key === 'b' && check.offline
      ? Promise.reject(Error('offline')) : Promise.resolve({ items: rail.key === 'a' ? check.first : [] })
  };
  ctx.renderTest.render.films(); await drain();
  assert.equal(node('films-rails-status').textContent, check.status);
}

// Video rental: posters say what this account may watch. Only the first rails
// load at once; an empty rail stays hidden and the next one is requested.
const railRequests = [];
ctx.API.source = { name: 'telia',
  entitlements: () => Promise.resolve({ packets: subscribedPackets, orders: { 11: { assetId: 11 } } }),
  catalogue: () => Promise.resolve(railsOf(['a', 'Tühi'], ['b', 'Enim vaadatud'], ['c', 'Kolmas'], ['d', 'Neljas'],
    ['e', 'Viies'], ['f', 'Kuues'], ['k', 'Kanalid', 'channels'])),
  catalogueItems: (section, rail) => { railRequests.push(section + ':' + rail.key);
    return Promise.resolve({ hasMore: false, items: rail.key === 'a' ? [] : rail.key !== 'b' ? [{ id: 20, type: 'vod', title: 'Muu film' }] : [
      { id: 10, type: 'vod', title: 'Paketifilm', price: null, packetIds: [447] },
      { id: 11, type: 'vod', title: 'Laenutatud film', price: 3.1, packetIds: [] },
      { id: 12, type: 'vod', title: 'Laenutatav film', price: 3.1, packetIds: [] },
      { id: 13, type: 'vod', title: 'Lisapaketi film', price: null, packetIds: [458] }] }); } };
// The test document keeps one object per id; a real render creates new hidden rails.
node('films-rails-rail-0').classList.add('hidden');
ctx.renderTest.state.filmsTab = 'rental'; ctx.renderTest.render.films(); await drain(); await drain();
assert.deepEqual(railRequests, ['rental:a', 'rental:b', 'rental:c', 'rental:d', 'rental:e']);
assert.match(node('films-rails').innerHTML, /Laenutada saab Telia TV äpis/);
assert.doesNotMatch(node('films-rails').innerHTML, /Kanalid/);
assert.equal(node('films-rails-rail-0').classList.contains('hidden'), true);
const rentalTiles = node('films-rails-track-1').innerHTML;
assert.match(rentalTiles, /Paketifilm<span class="sub">Sinu paketis</);
assert.match(rentalTiles, /Laenutatud film<span class="sub">Laenutatud</);
assert.match(rentalTiles, /Laenutatav film<span class="sub">Laenutus 3,10 €</);
assert.match(rentalTiles, /Lisapaketi film<span class="sub">Vajab lisapaketti</);
// Moving the highlight down a rail requests the rails that follow it.
for (const handler of node('films-rails').eventHandlers.get('tvfocus')) {
  handler({ target: { closest: () => ({ getAttribute: () => '3' }) } });
}
await drain();
assert.deepEqual(railRequests.slice(5), ['rental:f']);
// Details: the play button exists only when the account's packets or rentals
// cover the film (or that could not be checked); a rental names its price.
const detailSource = (detail, orders) => ({ name: 'telia', assetDetail: () => Promise.resolve(detail),
  entitlements: () => Promise.resolve(orders === undefined ? { packets: subscribedPackets, orders: null } : { packets: subscribedPackets, orders }) });
const rentalFilm = { id: 12, type: 'vod', title: 'Laenutatav film', description: 'Kirjeldus', year: 2026, duration: 91, ageRating: 13,
  price: 3.1, packetIds: [], tags: ['Põnevik'] };
ctx.API.source = detailSource(rentalFilm, {});
ctx.renderTest.showAsset({ id: 12, type: 'vod', title: 'Laenutatav film' }); await drain();
assert.match(node('modal-box').innerHTML, /2026 · 91 min · 13\+ · Põnevik/);
assert.match(node('modal-box').innerHTML, /Laenutuse hind 3,10 €\. Laenuta Telia TV äpis/);
assert.doesNotMatch(node('modal-box').innerHTML, /data-a="play"/);
assert.match(node('modal-box').innerHTML, /data-a="recheck"/);
ctx.renderTest.onKey('back');
ctx.API.source = detailSource(rentalFilm, { 12: { assetId: 12 } });
ctx.renderTest.showAsset({ id: 12, type: 'vod', title: 'Laenutatav film' }); await drain();
assert.match(node('modal-box').innerHTML, /Laenutatud – saad vaadata/);
assert.match(node('modal-box').innerHTML, /data-a="play"/);
ctx.renderTest.onKey('back');
ctx.API.source = detailSource({ ...rentalFilm, price: null, packetIds: [447] }, {});
ctx.renderTest.showAsset({ id: 12, type: 'vod', title: 'Paketifilm' }); await drain();
assert.match(node('modal-box').innerHTML, /Kuulub sinu paketti/);
assert.match(node('modal-box').innerHTML, /data-a="play"/);
ctx.renderTest.onKey('back');
ctx.API.source = detailSource({ ...rentalFilm, price: null, packetIds: [458] }, {});
ctx.renderTest.showAsset({ id: 12, type: 'vod', title: 'Lisapaketi film' }); await drain();
assert.match(node('modal-box').innerHTML, /vaja lisapaketti: Filmiriiul/);
assert.doesNotMatch(node('modal-box').innerHTML, /data-a="play"/);
ctx.renderTest.onKey('back');
// Unknown rentals do not block a film the viewer may have rented; Telia decides.
ctx.API.source = detailSource(rentalFilm);
ctx.renderTest.showAsset({ id: 12, type: 'vod', title: 'Laenutatav film' }); await drain();
assert.match(node('modal-box').innerHTML, /Vaatamisõigust ei saanud kontrollida/);
assert.match(node('modal-box').innerHTML, /data-a="play"/);
ctx.renderTest.onKey('back');
// A series lists the first season's episodes in order with their access.
ctx.API.source = detailSource({ id: 28009, type: 'series', title: 'Matchbox', description: 'Sari', year: 2021, tags: [], seasons: [1, 2],
  episodes: [{ id: 3, type: 'vod', title: 'Osa 2', seriesTitle: 'Matchbox', season: 1, episode: 2, duration: 3, price: null, packetIds: [447] },
    { id: 4, type: 'vod', title: 'Osa 1', seriesTitle: 'Matchbox', season: 1, episode: 1, duration: 3, price: null, packetIds: [458] },
    { id: 5, type: 'vod', title: 'Teine hooaeg', seriesTitle: 'Matchbox', season: 2, episode: 1, duration: 3, price: null, packetIds: [447] }] }, {});
ctx.renderTest.showAsset({ id: 28009, type: 'series', title: 'Matchbox' }); await drain();
const seriesHtml = node('modal-box').innerHTML;
assert.match(seriesHtml, /2021 · 2 hooaega · 3 osa/);
assert.match(seriesHtml, /data-season="1">Hooaeg 1<.*data-season="2">Hooaeg 2</);
assert.ok(seriesHtml.indexOf('1. Osa 1') < seriesHtml.indexOf('2. Osa 2'));
assert.match(seriesHtml, /1\. Osa 1<\/span><span class="episode-meta">3 min · Vajab lisapaketti</);
assert.match(seriesHtml, /2\. Osa 2<\/span><span class="episode-meta">3 min · Sinu paketis</);
assert.doesNotMatch(seriesHtml, /Teine hooaeg/);
ctx.renderTest.onKey('back');
// A failed detail request offers a retry; a later dialog is not overwritten.
ctx.API.source = { name: 'telia', assetDetail: () => Promise.reject(new Error('offline')), entitlements: () => Promise.resolve(null) };
ctx.renderTest.showAsset({ id: 12, type: 'vod', title: 'Film' }); await drain();
assert.match(node('modal-box').innerHTML, /laadimine ebaõnnestus[\s\S]*data-a="retry"/);
ctx.renderTest.onKey('back');
const slowDetail = pending();
ctx.API.source = { name: 'telia', assetDetail: () => slowDetail.promise, entitlements: () => Promise.resolve(null) };
ctx.renderTest.showAsset({ id: 12, type: 'vod', title: 'Film' });
ctx.renderTest.modal('<h2>Teine aken</h2>', null);
slowDetail.resolve(rentalFilm); await drain();
assert.match(node('modal-box').innerHTML, /Teine aken/);
ctx.renderTest.onKey('back');
// Films are requested through the asset route and behave like an archive.
const playedAssets = [], oldPlayerForAsset = ctx.PLAYER;
Object.assign(ctx.PLAYER, { play() { return 'html'; }, progress: () => 0 });
ctx.API.source = { name: 'telia', stream: (channel, programme) => { playedAssets.push([channel.assetId, programme && programme.asset]);
  return Promise.resolve({ url: 'https://example.test/film.m3u8', type: 'hls', release: () => Promise.resolve() }); } };
ctx.API.isDemo = () => false;
ctx.renderTest.playAsset({ id: 12, type: 'vod', title: 'Laenutatud film' }); await drain();
assert.deepEqual(playedAssets, [[12, true]]);
assert.equal(ctx.renderTest.state.screen, 'player');
assert.equal(ctx.renderTest.state.playing.name, 'Laenutatud film');
assert.equal(node('ib-time').textContent, '');
assert.match(node('ib-vertical-label').textContent, /subtiitrid/);
{
  const box = node('modal-box'), query = box.querySelector, queryAll = box.querySelectorAll, setFocus = ctx.FOCUS.set;
  let focused, options = null;
  const choices = [], controls = new Map();
  function button(attr, value) {
    if (!controls.has(attr + value)) controls.set(attr + value, { getAttribute: key => key === attr ? value : null });
    return controls.get(attr + value);
  }
  box.querySelectorAll = selector => {
    if (selector !== '[data-a]' && selector !== '[data-subtitle]') return [];
    const attr = selector.slice(1, -1);
    return Array.from(box.innerHTML.matchAll(new RegExp(attr + '="([^"]+)"', 'g')), m => button(attr, m[1]));
  };
  box.querySelector = selector => selector === '[data-subtitle][aria-pressed="true"]' && options
    ? button('data-subtitle', String(options.findIndex(o => o.selected)))
    : selector === '[data-a="subtitles"]' ? button('data-a', 'subtitles') : null;
  ctx.FOCUS.set = el => { focused = el; };
  ctx.PLAYER.subtitleOptions = () => options;
  ctx.PLAYER.selectSubtitle = id => { const job = pending(); choices.push({ id, job }); return job.promise; };
  ctx.renderTest.onKey('down');
  button('data-a', 'subtitles').onclick();
  assert.match(box.innerHTML, /pole praegu saadaval/);
  options = [{ id: 'off', language: '', label: '', selected: false },
    { id: 'english', language: 'en', label: '', selected: true },
    { id: 'estonian', language: 'et', label: 'eraldi fail', selected: false }];
  button('data-a', 'retry').onclick();
  assert.match(box.innerHTML, /Väljas/);
  assert.match(box.innerHTML, /Inglise ✓/);
  assert.match(box.innerHTML, /Eesti · eraldi fail/);
  assert.equal(focused, button('data-subtitle', '1'));
  button('data-subtitle', '2').onclick();
  assert.equal(choices[0].id, 'estonian');
  choices[0].job.resolve(false); await drain();
  assert.equal(node('modal').classList.contains('hidden'), false);
  assert.match(node('subtitle-status').textContent, /ebaõnnestus/);
  button('data-subtitle', '2').onclick();
  ctx.renderTest.onKey('back');
  assert.match(box.innerHTML, /Vaatamise valikud/);
  assert.equal(focused, button('data-a', 'subtitles'));
  choices[1].job.resolve(true); await drain();
  assert.equal(node('modal').classList.contains('hidden'), false, 'late selection must leave the reopened menu alone');
  button('data-a', 'subtitles').onclick();
  button('data-subtitle', '0').onclick();
  assert.equal(choices[2].id, 'off');
  choices[2].job.resolve(true); await drain();
  assert.equal(node('modal').classList.contains('hidden'), true);
  assert.equal(ctx.renderTest.state.screen, 'player');
  assert.equal(playedAssets.length, 1, 'subtitles must not restart the episode');
  delete ctx.PLAYER.subtitleOptions; delete ctx.PLAYER.selectSubtitle;
  box.querySelectorAll = queryAll; box.querySelector = query; ctx.FOCUS.set = setFocus;
}
ctx.renderTest.onKey('down');
assert.match(node('modal-box').innerHTML, /Lõpetan vaatamise/);
assert.doesNotMatch(node('modal-box').innerHTML, /Otse-eetrisse|Telekava/);
ctx.renderTest.onKey('back'); ctx.renderTest.onKey('back');
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(ctx.renderTest.state.playing, null);

// Opt in via Settings and simulate a process restart after the license filter.
// The next session must show just the format and flags from the last film.
{
  const savedStorage = ctx.localStorage, savedPlayer = ctx.PLAYER, stored = new Map();
  ctx.localStorage = { getItem: key => stored.get(key) || null, setItem: (key, value) => stored.set(key, value) };
  const settings = node('page-settings'), toggle = { getAttribute: () => 'film-log' };
  const savedQuery = settings.querySelectorAll;
  settings.querySelectorAll = key => key === '.srow' ? [toggle] : [];
  ctx.renderTest.render.settings(); toggle.onclick();
  let lateStage;
  ctx.API.source = { name: 'telia', stream(ch, prog, options, current, selected) {
    selected('multiformat_dash', true);
    return Promise.resolve({ url: 'https://example.test/private-path', widevine: 'https://example.test/private-license' });
  } };
  const savedPlay = savedPlayer.play;
  savedPlayer.play = (els, stream) => {
    assert.equal(stream.preferEstonianSubtitles, true, 'catalogue playback requests Estonian subtitles');
    lateStage = stream.onShakaStage;
    lateStage('start'); lateStage('license'); lateStage('subtitle-manifest');
    return 'shaka';
  };
  ctx.renderTest.playAsset({ id: 912, title: 'Private title' }); await drain();
  const last = node('film-log').textContent;
  assert.match(last, /multiformat_dash.*aadress: jah.*litsentsipäring: nähtud/);
  assert.match(last, /Subtiitrid: eesti rada valitud voost/);
  assert.doesNotMatch(last, /private|912|https:/i);
  const restarted = vm.createContext({ ...ctx, document: { ...ctx.document, addEventListener() {} } });
  restarted.window = restarted;
  vm.runInContext(source('app.js').replace('  // ---------- start ----------',
    '  global.openSettings = RENDER.settings;\n  // ---------- start ----------'), restarted);
  restarted.openSettings();
  assert.ok(settings.innerHTML.includes(last), 'last film snapshot survives app restart');
  lateStage('subtitle-manual');
  assert.match(node('film-log').textContent, /Subtiitrid: rada valitud menüüst/);
  assert.doesNotMatch(node('film-log').textContent, /eesti rada/);
  lateStage('subtitle-off');
  assert.match(node('film-log').textContent, /Subtiitrid: väljas/);
  ctx.API.source.stream = () => Promise.reject(new Error('https://example.test/private-error'));
  ctx.renderTest.playAsset({ id: 913, title: 'Other title' }); await drain();
  lateStage('license'); lateStage('subtitle-file');
  assert.doesNotMatch(node('film-log').textContent, /valitud failist/);
  assert.match(node('film-log').textContent, /aadress: teadmata.*seni nägemata.*ebaõnnestus/);
  ctx.renderTest.onKey('back');
  ctx.renderTest.render.settings(); toggle.onclick();
  assert.equal(stored.get('tvclient.film-log-last'), 'null');
  settings.querySelectorAll = savedQuery;
  savedPlayer.play = savedPlay; ctx.localStorage = savedStorage;
}

// An expired session returns to sign-in instead of showing an empty catalogue.
ctx.API.source = { catalogue: () => Promise.reject(new Error('not-signed-in')), clearPairedSession() {} };
ctx.renderTest.render.films(); await drain();
assert.equal(ctx.renderTest.state.screen, 'login');
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.filmsTab = 'films';

// Switching the children's filter or returning to channels invalidates older
// catalogue responses; a real failure presents an error instead of a blank grid.
const oldKids = pending(), newKids = pending();
const kidsRails = () => Promise.resolve(railsOf(['multikad', 'Multikad', 'cartoons'], ['kids-channels', 'Lastekanalid', 'channels'],
  ['lastefilmid', 'Lastefilmid'], ['lastelavastused', 'Lastelavastused']));
const kidsRequests = [];
ctx.API.source = { catalogue: kidsRails, catalogueItems: (section, rail, offset) => {
  kidsRequests.push(section + ':' + rail.key + ':' + offset);
  return (rail.key === 'lastefilmid' ? oldKids : newKids).promise; } };
ctx.renderTest.state.kidsFilter = 'lastefilmid'; ctx.renderTest.render.kids(); await drain();
ctx.renderTest.state.kidsFilter = 'multikad'; ctx.renderTest.render.kids(); await drain();
newKids.resolve({ items: [{ id: 1, type: 'series', title: 'Uus multikas' }], hasMore: false }); await drain();
oldKids.resolve({ items: [{ id: 2, type: 'vod', title: 'Vana film' }], hasMore: false }); await drain();
assert.deepEqual(kidsRequests, ['kids:lastefilmid:0', 'kids:multikad:0']);
assert.match(node('kids-grid').innerHTML, /Uus multikas/);
assert.doesNotMatch(node('kids-grid').innerHTML, /Vana film/);
// Further pages follow while Telia reports more items, up to four pages.
const kidsPages = [];
ctx.API.source = { catalogue: kidsRails, entitlements: () => Promise.resolve({ packets: subscribedPackets, orders: {} }),
  catalogueItems: (section, rail, offset) => { kidsPages.push(offset);
    return Promise.resolve({ items: [{ id: 100 + offset, type: 'series', title: 'Multikas ' + offset, price: null, packetIds: [135] }], hasMore: true }); } };
ctx.renderTest.render.kids(); await drain(); await drain(); await drain(); await drain();
assert.deepEqual(kidsPages, [0, 24, 48, 72]);
assert.match(node('kids-grid').innerHTML, /Multikas 0<span class="sub">Vajab lisapaketti</);
assert.match(node('kids-grid').innerHTML, /Multikas 24/);
const kidsBeforeChannels = pending(); ctx.API.source = { catalogue: kidsRails, catalogueItems: () => kidsBeforeChannels.promise };
ctx.renderTest.state.kidsFilter = 'multikad'; ctx.renderTest.render.kids(); await drain();
ctx.renderTest.state.kidsFilter = 'kids-channels'; ctx.renderTest.render.kids();
kidsBeforeChannels.resolve({ items: [{ id: 3, type: 'series', title: 'Hilinenud multikas' }], hasMore: false }); await drain();
assert.doesNotMatch(node('kids-grid').innerHTML, /Hilinenud multikas/);
ctx.API.source = { catalogue: () => Promise.reject(Error('offline')) };
ctx.renderTest.state.kidsFilter = 'multikad'; ctx.renderTest.render.kids(); await drain();
assert.match(node('kids-grid').innerHTML, /laadimine ebaõnnestus/);
ctx.API.source = { catalogue: () => Promise.resolve(railsOf(['muu', 'Muu'])) };
ctx.renderTest.render.kids(); await drain();
assert.match(node('kids-grid').innerHTML, /Info puudub/);

// Only already-available channels bearing Telia's kids packet are shown.
// Unknown metadata must never substitute arbitrary channels as child-safe.
ctx.renderTest.state.channels = [
  { id: 11, name: 'Lastekanal', type: 'channel', packetIds: [123] },
  { id: 12, name: 'Muu kanal', type: 'channel', packetIds: [456] },
  { id: 13, name: 'Teadmata kanal', type: 'channel', packetIds: null },
  { id: 14, name: 'Pealkiri', type: 'abstract', packetIds: [123] }
];
const pendingKidsId = pending();
ctx.API.source = { kidsPacketId: () => pendingKidsId.promise };
ctx.renderTest.state.kidsFilter = 'kids-channels'; ctx.renderTest.render.kids(); await drain();
assert.match(node('kids-grid').innerHTML, /laadimine/);
pendingKidsId.resolve(123); await drain();
assert.match(node('kids-grid').innerHTML, /Lastekanal/);
assert.doesNotMatch(node('kids-grid').innerHTML, /Muu kanal|Teadmata kanal|Pealkiri/);
ctx.API.source = { kidsPacketId: () => Promise.reject(Error('offline')) };
ctx.renderTest.render.kids(); await drain();
assert.match(node('kids-grid').innerHTML, /laadimine ebaõnnestus/);
assert.doesNotMatch(node('kids-grid').innerHTML, /Muu kanal/);
ctx.API.source = { name: 'demo' };
ctx.renderTest.state.channels = [{ id: 15, name: 'Demo laps', kids: true }, { id: 16, name: 'Demo muu' }];
ctx.renderTest.render.kids();
assert.match(node('kids-grid').innerHTML, /Demo laps/);
assert.doesNotMatch(node('kids-grid').innerHTML, /Demo muu/);
const staleKidsId = pending();
ctx.API.source = { kidsPacketId: () => staleKidsId.promise, catalogue: kidsRails,
  catalogueItems: () => Promise.resolve({ items: [{ id: 17, type: 'vod', title: 'Valitud film' }], hasMore: false }) };
ctx.renderTest.render.kids(); await drain();
ctx.renderTest.state.kidsFilter = 'lastefilmid'; ctx.renderTest.render.kids(); await drain();
staleKidsId.resolve(123); await drain();
assert.match(node('kids-grid').innerHTML, /Valitud film/);

// A previous query cannot replace results for a newer query or a cleared field.
const old = pending(), fresh = pending(); let count = 0;
ctx.API.source = { search: () => ++count === 1 ? old.promise : fresh.promise };
ctx.renderTest.state.query = 'vana'; ctx.renderTest.search();
ctx.renderTest.state.query = 'uus'; ctx.renderTest.search();
fresh.resolve([{ id: 2, title: 'Uus tulemus' }]); await drain();
old.resolve([{ id: 1, title: 'Vana tulemus' }]); await drain();
assert.match(node('search-grid').innerHTML, /Uus tulemus/);
assert.doesNotMatch(node('search-grid').innerHTML, /Vana tulemus/);
const last = pending(); ctx.API.source.search = () => last.promise;
ctx.renderTest.state.query = 'film'; ctx.renderTest.search();
ctx.renderTest.state.query = ''; ctx.renderTest.search();
last.resolve([{ id: 3, title: 'Hilinenud' }]); await drain();
assert.match(node('search-grid').innerHTML, /Sisesta vähemalt kaks tähte/);

// Search loads missing historical days sequentially and updates results without
// discarding the user's focus. Leaving search stops after the in-flight day.
const searchTime = Date.now(), historyRequests = [];
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'search';
ctx.renderTest.state.channels = [{ id: 1, name: 'Kanal' }];
ctx.renderTest.state.guide = { 1: [] };
ctx.renderTest.state.guideRanges = [[ctx.API.calendarDay(-1, searchTime).start, ctx.API.calendarDay(3, searchTime).end]];
ctx.renderTest.state.guideFreshRanges = [[ctx.API.calendarDay(-1, searchTime).start, ctx.API.calendarDay(3, searchTime).end, searchTime]];
ctx.renderTest.state.query = 'haruldane';
ctx.API.source = { search: () => Promise.resolve([]), guide: (channels, from, to, options) => {
  const item = { from, to, options, ...pending() }; historyRequests.push(item); return item.promise;
} };
ctx.renderTest.render.search(); await drain();
assert.equal(historyRequests.length, 1);
assert.equal(historyRequests[0].from, ctx.API.calendarDay(-2, searchTime).start);
assert.match(node('search-progress').textContent, /Otsin varasematest/);
historyRequests[0].resolve({ 1: [{ id: 20, channelId: 1, title: 'Haruldane esimene',
  startAt: historyRequests[0].from + 1000, endAt: historyRequests[0].from + 2000 }] });
await drain();
assert.equal(historyRequests.length, 2);
assert.equal(historyRequests[0].options.segments, historyRequests[1].options.segments);
assert.match(node('search-grid').innerHTML, /Haruldane esimene/);
const focusedResult = {};
node('search-grid').contains = element => element === focusedResult;
ctx.FOCUS.get = () => focusedResult;
historyRequests[1].resolve({ 1: [{ id: 21, channelId: 1, title: 'Haruldane teine',
  startAt: historyRequests[1].from + 1000, endAt: historyRequests[1].from + 2000 }] });
await drain();
assert.equal(historyRequests.length, 3);
assert.doesNotMatch(node('search-grid').innerHTML, /Haruldane teine/);
ctx.FOCUS.get = () => null;
for (const handler of node('page-search').eventHandlers.get('tvfocus')) handler({ target: {} });
assert.match(node('search-grid').innerHTML, /Haruldane teine/);
ctx.renderTest.state.query = 'teine'; ctx.renderTest.search(); await drain();
ctx.renderTest.state.page = 'home';
historyRequests[2].resolve({ 1: [{ id: 22, channelId: 1, title: 'Haruldane kolmas',
  startAt: historyRequests[2].from + 1000, endAt: historyRequests[2].from + 2000 }] });
await drain();
assert.equal(historyRequests.length, 3);
delete node('search-grid').contains;

// One failed history day must not suppress the next older day's matches. The
// missing day remains retryable; two consecutive failures stop an outage loop.
const missedDay = ctx.API.calendarDay(-2, searchTime), nextOlderDay = ctx.API.calendarDay(-3, searchTime);
const earliestHistory = ctx.API.calendarDay(-14, searchTime), latestHistory = ctx.API.calendarDay(3, searchTime);
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'search';
ctx.renderTest.state.query = 'leitud'; ctx.renderTest.state.guide = { 1: [] };
ctx.renderTest.state.guideRanges = [[earliestHistory.start, nextOlderDay.start], [missedDay.end, latestHistory.end]];
ctx.renderTest.state.guideFreshRanges = [[missedDay.end, latestHistory.end, searchTime]];
let failedHistoryCalls = [], failOneDay = true;
ctx.API.source = { search: () => Promise.resolve([]), guide: (channels, from) => {
  failedHistoryCalls.push(from);
  if (from === missedDay.start && failOneDay) return Promise.reject(Error('one day failed'));
  return Promise.resolve({ 1: from === nextOlderDay.start ? [{ id: 40, channelId: 1, title: 'Leitud vanem saade',
    startAt: from + 1000, endAt: from + 2000 }] : [] });
} };
ctx.renderTest.render.search(); await drain();
assert.deepEqual(failedHistoryCalls, [missedDay.start, nextOlderDay.start]);
assert.match(node('search-grid').innerHTML, /Leitud vanem saade/);
assert.equal(node('search-retry').classList.contains('hidden'), false);
failOneDay = false; node('search-retry').onclick(); await drain();
assert.deepEqual(failedHistoryCalls, [missedDay.start, nextOlderDay.start, missedDay.start]);
assert.equal(node('search-retry').classList.contains('hidden'), true);
ctx.renderTest.state.guideRanges = []; ctx.renderTest.state.guideFreshRanges = [];
let outageCalls = 0;
ctx.API.source = { search: () => Promise.resolve([]), guide: () => { outageCalls++; return Promise.reject(Error('offline')); } };
ctx.renderTest.render.search(); await drain();
assert.equal(outageCalls, 2);
assert.equal(node('search-retry').classList.contains('hidden'), false);

// A partial UTC segment must not be presented as a complete historical
// search. The retry control reloads missing coverage and keeps focus usable.
const searchDay = ctx.API.calendarDay(-2, searchTime);
const earliestSearchDay = ctx.API.calendarDay(-14, searchTime);
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'search';
ctx.renderTest.state.query = 'osaline'; ctx.renderTest.state.guide = { 1: [] };
ctx.renderTest.state.guideRanges = [[earliestSearchDay.start, searchDay.start], [searchDay.end, ctx.API.calendarDay(3, searchTime).end]];
ctx.renderTest.state.guideFreshRanges = [[searchDay.end, ctx.API.calendarDay(3, searchTime).end, searchTime]];
const retryKey = {};
node('page-search').querySelector = selector => selector === '.keyboard .key' ? retryKey : null;
let searchRetryCalls = 0, searchRetryFocus = null;
ctx.FOCUS.set = item => { searchRetryFocus = item; };
ctx.API.source = { search: () => Promise.resolve([]), guide: () => {
  searchRetryCalls++;
  const result = { 1: [] };
  if (searchRetryCalls === 1) Object.defineProperty(result, '_coverage', { value: {
    ranges: [[searchDay.start, searchDay.start + 3600000]], partial: true } });
  return Promise.resolve(result);
} };
ctx.renderTest.render.search(); await drain();
assert.equal(searchRetryCalls, 1);
assert.match(node('search-progress').textContent, /jäi laadimata/);
assert.equal(node('search-retry').classList.contains('hidden'), false);
node('search-retry').onclick(); await drain();
assert.equal(searchRetryFocus, retryKey);
assert.equal(searchRetryCalls, 2);
assert.equal(node('search-retry').classList.contains('hidden'), true);
assert.equal(node('search-progress').textContent, '');
node('page-search').querySelector = () => null;

// Search refreshes an expired current-day schedule even if that day is cached.
// A partial response remains retryable; already loaded history is not fetched.
const todaySearch = ctx.API.calendarDay(0, searchTime);
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'search';
ctx.renderTest.state.query = 'päevasaade';
ctx.renderTest.state.guide = { 1: [{ id: 30, channelId: 1, title: 'Päevasaade vana',
  startAt: todaySearch.end - 7200000, endAt: todaySearch.end - 3600000 }] };
ctx.renderTest.state.guideRanges = [[earliestSearchDay.start, todaySearch.end]];
ctx.renderTest.state.guideFreshRanges = [[earliestSearchDay.start, todaySearch.end, searchTime - 31 * 60 * 1000]];
let todayCalls = 0;
ctx.API.source = { search: () => Promise.resolve([]), guide: (channels, from, to) => {
  todayCalls++;
  assert.equal(from, todaySearch.start); assert.equal(to, todaySearch.end);
  const result = { 1: [] };
  if (todayCalls === 1) Object.defineProperty(result, '_coverage', { value: {
    ranges: [[todaySearch.start, todaySearch.start + 3600000]], partial: true } });
  else result[1].push({ id: 31, channelId: 1, title: 'Päevasaade uus',
    startAt: todaySearch.end - 7200000, endAt: todaySearch.end - 3600000 });
  return Promise.resolve(result);
} };
ctx.renderTest.render.search(); await drain();
assert.equal(todayCalls, 1);
assert.match(node('search-grid').innerHTML, /Päevasaade vana/);
assert.equal(node('search-retry').classList.contains('hidden'), false);
assert.match(node('search-progress').textContent, /aegunud/);
node('search-retry').onclick(); await drain();
assert.equal(todayCalls, 2);
assert.match(node('search-grid').innerHTML, /Päevasaade uus/);
assert.doesNotMatch(node('search-grid').innerHTML, /Päevasaade vana/);
assert.equal(node('search-retry').classList.contains('hidden'), true);

// Guide airings found by search open programme details, even when catalogue
// search fails; repeated programme IDs on different days keep separate targets.
const searchNow = Date.now();
ctx.renderTest.state.channels = [{ id: 1, name: 'Kanal' }];
ctx.renderTest.state.guide = { 1: [
  { id: 9, channelId: 1, title: 'Minu pere', startAt: searchNow - 7200000, endAt: searchNow - 3600000 },
  { id: 9, channelId: 1, title: 'Minu pere', startAt: searchNow - 172800000, endAt: searchNow - 169200000 }
] };
const programmeTile = { getAttribute: name => name === 'data-kind' ? 'programme' : name === 'data-id' ? 'programme-0' : null };
node('search-grid').querySelectorAll = selector => selector === '.tile' ? [programmeTile] : [];
ctx.API.source = { search: () => Promise.reject(Error('offline')) };
ctx.renderTest.state.query = 'pere'; ctx.renderTest.search(); await drain();
assert.match(node('search-grid').innerHTML, /data-kind="programme"/);
assert.match(node('search-grid').innerHTML, /data-id="programme-1"/);
assert.match(node('search-grid').innerHTML, /Muud otsingutulemused/);
programmeTile.onclick();
assert.match(node('modal-box').innerHTML, /Minu pere/);
assert.match(node('modal-box').innerHTML, /Vaatan järele/);
ctx.renderTest.onKey('back');
node('search-grid').querySelectorAll = () => [];

// A programme details dialog can outlive its live slot or a guide refresh.
// Reopen the correct actions instead of starting a different current show.
const oldModalActionsQuery = node('modal-box').querySelectorAll, realProgrammeDate = ctx.Date;
const oldProgrammeProgress = ctx.PLAYER.progress;
ctx.PLAYER.progress = () => 0;
let programmeClock = Date.now(), selectedProgrammeAction = 'watch', programmeStreams = [];
ctx.Date = class extends Date { static now() { return programmeClock; } };
const programmeAction = { getAttribute: () => selectedProgrammeAction };
node('modal-box').querySelectorAll = selector => selector === '[data-a]' ? [programmeAction] : [];
const boundaryProgramme = { id: 77, channelId: 1, title: 'Valitud saade', startAt: programmeClock - 60000, endAt: programmeClock + 1000 };
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'guide';
ctx.renderTest.state.channels = [{ id: 1, type: 'channel', name: 'Kanal' }];
ctx.renderTest.state.guide = { 1: [boundaryProgramme] };
ctx.API.source = { stream: (ch, programme) => { programmeStreams.push({ ch, programme }); return new Promise(() => {}); } };
// A live programme opened from the guide offers both live and from-start.
ctx.renderTest.showProgramme(boundaryProgramme, null, true);
assert.match(node('modal-box').innerHTML, /Vaata otse/);
assert.match(node('modal-box').innerHTML, /Vaata algusest/);
selectedProgrammeAction = 'catchup'; programmeAction.onclick(); await drain();
assert.equal(programmeStreams.length, 1);
assert.equal(programmeStreams[0].programme.id, 77);
ctx.renderTest.goLogin();
programmeStreams = []; selectedProgrammeAction = 'watch';
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'guide';
ctx.renderTest.state.channels = [{ id: 1, type: 'channel', name: 'Kanal' }];
ctx.renderTest.state.guide = { 1: [boundaryProgramme] };
ctx.renderTest.showProgramme(boundaryProgramme, null);
assert.match(node('modal-box').innerHTML, /data-a="watch"/);
programmeClock += 2000;
programmeAction.onclick();
assert.equal(programmeStreams.length, 0);
assert.match(node('modal-box').innerHTML, /Vaatan järele/);
selectedProgrammeAction = 'catchup'; programmeAction.onclick(); await drain();
assert.equal(programmeStreams.length, 1);
assert.equal(programmeStreams[0].programme.id, 77);
ctx.renderTest.goLogin();
// A later airing with the same programme ID is not the originally selected one.
programmeStreams = []; programmeClock -= 2000; selectedProgrammeAction = 'watch';
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'guide';
ctx.renderTest.state.guide = { 1: [boundaryProgramme] };
ctx.renderTest.showProgramme(boundaryProgramme, null);
ctx.renderTest.state.guide = { 1: [{ ...boundaryProgramme, startAt: boundaryProgramme.startAt + 3600000 }] };
programmeAction.onclick(); await drain();
assert.equal(programmeStreams.length, 0);
assert.match(node('toast').textContent, /kavas muutunud/);
// Selecting a finished guide programme starts it directly, without opening a
// details dialog. A future programme keeps its reminder/details dialog.
ctx.renderTest.goLogin(); programmeStreams = [];
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'guide';
ctx.renderTest.state.channels = [{ id: 1, type: 'channel', name: 'Kanal' }];
const directPast = { id: 78, channelId: 1, title: 'Lõppenud', startAt: programmeClock - 120000, endAt: programmeClock - 60000 };
const directFuture = { id: 79, channelId: 1, title: 'Tulevane', startAt: programmeClock + 60000, endAt: programmeClock + 120000 };
const guideSelectionPage = node('page-guide');
let guideSelection = directPast;
const guideCard = { getAttribute: name => name === 'data-ch' ? '1' : name === 'data-start' ? String(guideSelection.startAt) :
  name === 'data-end' ? String(guideSelection.endAt) : null, classList: { contains: name => name === 'gp' } };
const previousGuideQuery = guideSelectionPage.querySelector, previousGuideQueryAll = guideSelectionPage.querySelectorAll;
guideSelectionPage.querySelector = selector => selector === '.gp' ? guideCard : null;
guideSelectionPage.querySelectorAll = selector => selector === '.gp' ? [guideCard] : [];
ctx.renderTest.state.guide = { 1: [directPast, directFuture] };
ctx.renderTest.render.guide(true); guideCard.onclick(); await drain();
assert.equal(programmeStreams.length, 1);
assert.equal(programmeStreams[0].programme.id, 78);
assert.equal(node('modal').classList.contains('hidden'), true);
ctx.renderTest.goLogin(); programmeStreams = []; guideSelection = directFuture;
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'guide';
ctx.renderTest.state.channels = [{ id: 1, type: 'channel', name: 'Kanal' }];
ctx.renderTest.state.guide = { 1: [directFuture] };
ctx.renderTest.render.guide(true); guideCard.onclick(); await drain();
assert.equal(programmeStreams.length, 0);
assert.match(node('modal-box').innerHTML, /data-a="remind"/);
ctx.renderTest.onKey('back');
guideSelectionPage.querySelector = previousGuideQuery; guideSelectionPage.querySelectorAll = previousGuideQueryAll;
ctx.Date = realProgrammeDate; node('modal-box').querySelectorAll = oldModalActionsQuery;
ctx.PLAYER.progress = oldProgrammeProgress;

// Loading must cover every displayed day, including its last evening.
const future = ctx.API.calendarDay(3, Date.now());
let requested, guideCalls = 0;
ctx.API.source = {
  channels: () => Promise.resolve([{ id: 1, number: 1, name: 'Test', color: '#123456' }]),
  guide: (channels, from, to) => {
    guideCalls++;
    requested = { from, to };
    return Promise.resolve({ 1: [{ id: 42, channelId: 1, title: 'Viimase päeva saade',
      startAt: future.start + 18 * 3600000, endAt: future.start + 19 * 3600000 }] });
  }
};
assert.equal(await ctx.renderTest.loadAll(), true);
assert.ok(requested.from <= ctx.API.calendarDay(-1, Date.now()).start);
assert.ok(requested.to >= future.end);
ctx.renderTest.state.guideDay = 3;
ctx.renderTest.render.guide();
assert.match(node('page-guide').innerHTML, /Viimase päeva saade/);
assert.match(node('page-guide').innerHTML, /data-day="-14"/);
assert.match(node('page-guide').innerHTML, /data-day="3"/);
assert.match(node('page-guide').innerHTML, /class="datebar" data-scroll="x"/);
assert.equal((node('page-guide').innerHTML.match(/data-day="/g) || []).length, 18);

// Telia can provide an airing without programme metadata. It must remain
// selectable and have a clear label instead of an empty guide cell/dialog.
const untitledProgramme = { id: 43, channelId: 1, title: '',
  startAt: future.start + 19 * 3600000, endAt: future.start + 20 * 3600000 };
ctx.renderTest.state.guide[1].push(untitledProgramme);
ctx.renderTest.render.guide(true);
assert.match(node('page-guide').innerHTML, /<div class="t">Saateinfo puudub<\/div>/);
assert.match(node('page-guide').innerHTML, /Viimase päeva saade/);
ctx.renderTest.showProgramme(untitledProgramme, null);
assert.match(node('modal-box').innerHTML, /<h2>Saateinfo puudub<\/h2>/);
ctx.renderTest.onKey('back');
assert.equal(untitledProgramme.title, ''); // Do not invent a searchable programme title.
untitledProgramme.title = '  ';
ctx.renderTest.render.guide(true);
assert.match(node('page-guide').innerHTML, /<div class="t">Saateinfo puudub<\/div>/);
const savedInfoChannel = ctx.renderTest.state.playing, savedInfoProgramme = ctx.renderTest.state.playingProgramme;
const savedInfoProgress = ctx.PLAYER.progress;
ctx.renderTest.state.playing = ctx.renderTest.state.channels[0];
ctx.renderTest.state.playingProgramme = untitledProgramme;
ctx.PLAYER.progress = () => 0;
ctx.renderTest.showInfo();
assert.equal(node('ib-title').textContent, 'Saateinfo puudub');
ctx.renderTest.state.playing = savedInfoChannel; ctx.renderTest.state.playingProgramme = savedInfoProgramme;
ctx.PLAYER.progress = savedInfoProgress;
ctx.renderTest.state.guide[1].pop();

// A long-running session can have gaps between cached ranges; opening an
// uncached day fetches it without declaring the intervening days loaded.
ctx.renderTest.state.guideRanges = [[future.start - 10 * 86400000, future.start - 9 * 86400000],
  [future.end + 9 * 86400000, future.end + 10 * 86400000]];
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'guide';
ctx.renderTest.render.guide();
await drain();
assert.equal(guideCalls, 2);
assert.equal(requested.from, future.start);
assert.equal(requested.to, future.end);
assert.equal(ctx.renderTest.state.guideRanges.length, 3);
assert.equal(node('page-guide').eventHandlers.get('tvfocus').size, 1);

// Older catch-up dates load on demand and the selected date is brought into
// the scrollable bar when a guide is first opened.
const olderDay = ctx.API.calendarDay(-14, Date.now());
ctx.renderTest.state.guideDay = -14;
ctx.renderTest.render.guide(); await drain();
assert.equal(guideCalls, 3);
assert.equal(requested.from, olderDay.start);
assert.equal(requested.to, olderDay.end);
const datebar = { offsetLeft: 60, clientWidth: 600, scrollLeft: 0 };
const selected = { offsetLeft: 1400, offsetWidth: 100 };
node('page-guide').querySelector = selector => selector === '.datebar' ? datebar :
  selector === '.datebar .chip[data-day="-14"]' ? selected : null;
ctx.renderTest.render.guide();
assert.equal(datebar.scrollLeft, 1090);
node('page-guide').querySelector = () => null;

// Opening a guide for channel 2 must focus channel 2, including when its
// current-day guide arrives asynchronously after the page is first shown.
const targetPage = node('page-guide'), savedGuideSource = ctx.API.source;
const savedFocusGet = ctx.FOCUS.get, savedFocusSet = ctx.FOCUS.set, savedFocusFirst = ctx.FOCUS.first;
let guideFocused = null, targetReady = false;
const guideWait = pending();
const guideFallback = { getAttribute: name => name === 'data-day' ? '0' : null };
const targetShow = channel => ({ getAttribute: name => name === 'data-ch' ? String(channel) : null,
  classList: { contains: name => name === 'live' } });
const firstTargetShow = targetShow(1), secondTargetShow = targetShow(2);
targetPage.contains = el => [guideFallback, firstTargetShow, secondTargetShow].includes(el);
targetPage.querySelectorAll = selector => selector === '.gp' && targetReady ? [firstTargetShow, secondTargetShow] : [];
targetPage.querySelector = selector => targetReady && (selector === '.gp.live' || selector === '.gp') ? firstTargetShow : null;
ctx.FOCUS.get = () => guideFocused;
ctx.FOCUS.set = el => { guideFocused = el; };
ctx.FOCUS.first = () => { guideFocused = guideFallback; };
ctx.renderTest.state.screen = 'main';
ctx.renderTest.state.channels = [{ id: 1, name: 'Esimene' }, { id: 2, name: 'Teine' }];
ctx.renderTest.state.guideRanges = [];
ctx.API.source = { guide: () => guideWait.promise };
ctx.renderTest.openGuideForChannel(2);
assert.match(targetPage.innerHTML, /Laadin telekava/);
assert.equal(guideFocused, guideFallback);
targetReady = true;
guideWait.resolve({ 1: [], 2: [] }); await drain();
assert.equal(guideFocused, secondTargetShow);
targetPage.querySelectorAll = () => [];
targetPage.querySelector = () => null;
ctx.FOCUS.get = savedFocusGet; ctx.FOCUS.set = savedFocusSet; ctx.FOCUS.first = savedFocusFirst;
ctx.API.source = savedGuideSource;

// Crossing midnight keeps the channel selected, skips an overnight programme
// already selected on the other day, and moves the active date in both directions.
const edgeDay = ctx.API.calendarDay(0, Date.now()), edgeNext = ctx.API.calendarDay(1, Date.now());
const edgeRow = {};
function edgeShow(start, end) {
  return { getAttribute: name => name === 'data-ch' ? '2' : name === 'data-start' ? String(start) : name === 'data-end' ? String(end) : null,
    classList: { contains: name => name === 'gp' }, closest: selector => selector === '.grow' ? edgeRow : null };
}
const edgeOvernight = edgeShow(edgeDay.end - 3600000, edgeDay.end + 1800000);
const edgeNextShow = edgeShow(edgeDay.end + 1800000, edgeDay.end + 3600000);
const edgeOther = edgeShow(edgeDay.end - 7200000, edgeDay.end - 3600000);
const edgeChip = day => ({ offsetLeft: 0, offsetWidth: 100, getAttribute: name => name === 'data-day' ? String(day) : null,
  classList: { contains: name => name === 'chip' } });
const edgeDate0 = edgeChip(0), edgeDate1 = edgeChip(1);
let edgeFocused = edgeOvernight;
const oldEdgeMove = ctx.FOCUS.move, oldEdgeContains = targetPage.contains;
ctx.FOCUS.get = () => edgeFocused; ctx.FOCUS.set = item => { edgeFocused = item; };
ctx.FOCUS.move = () => false;
targetPage.contains = item => [edgeOvernight, edgeNextShow, edgeOther, edgeDate0, edgeDate1].includes(item);
targetPage.querySelectorAll = selector => selector === '.gp' ?
  (ctx.renderTest.state.guideDay === 0 ? [edgeOther, edgeOvernight] : [edgeOvernight, edgeNextShow]) : [];
targetPage.querySelector = selector => selector === '.gp' ?
  (ctx.renderTest.state.guideDay === 0 ? edgeOther : edgeOvernight) :
  selector === '.datebar .chip[data-day="0"]' ? edgeDate0 :
  selector === '.datebar .chip[data-day="1"]' ? edgeDate1 : null;
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'guide'; ctx.renderTest.state.guideDay = 0;
ctx.renderTest.state.channels = [{ id: 2, name: 'Kanal' }];
ctx.renderTest.state.guide = { 2: [] };
ctx.renderTest.state.guideRanges = [[edgeDay.start, edgeNext.end]];
ctx.renderTest.state.guideFreshRanges = [[edgeDay.start, edgeNext.end, Date.now()]];
ctx.renderTest.onKey('right');
assert.equal(ctx.renderTest.state.guideDay, 1);
assert.equal(edgeFocused, edgeNextShow);
assert.match(targetPage.innerHTML, /class="chip focusable on" data-day="1"/);
ctx.renderTest.onKey('left');
assert.equal(ctx.renderTest.state.guideDay, 0);
assert.equal(edgeFocused, edgeOvernight);
assert.match(targetPage.innerHTML, /class="chip focusable on" data-day="0"/);
ctx.renderTest.state.guideDay = 3; edgeFocused = edgeNextShow;
ctx.renderTest.onKey('right');
assert.equal(ctx.renderTest.state.guideDay, 3);
assert.equal(edgeFocused, edgeNextShow);

// If the next day is not cached, wait on that channel's placeholder, not on
// the date strip. Repeated arrows cannot change the day while it loads.
for (const moveAway of [false, true]) {
  const edgeWait = pending(); let nextReady = false;
  const edgePlaceholder = {
    getAttribute: name => name === 'data-ch' ? '2' : name === 'data-start' ? String(edgeNext.start) :
      name === 'data-end' ? String(edgeNext.start + 1800000) : name === 'data-waiting' ? 'true' : null,
    classList: { contains: name => name === 'gp' || name === 'gp-placeholder' },
    closest: selector => selector === '.grow' ? edgeRow : null
  };
  targetPage.contains = item => [edgeOvernight, edgeNextShow, edgeOther, edgeDate0, edgeDate1, edgePlaceholder].includes(item);
  targetPage.querySelector = selector => selector === '.gp-placeholder' && !nextReady ? edgePlaceholder :
    selector === '.gp' ? (nextReady ? edgeOvernight : edgePlaceholder) :
    selector === '.datebar .chip[data-day="0"]' ? edgeDate0 :
    selector === '.datebar .chip[data-day="1"]' ? edgeDate1 : null;
  ctx.renderTest.state.guideDay = 0; edgeFocused = edgeOvernight;
  ctx.renderTest.state.guideRanges = [[edgeDay.start, edgeDay.end]];
  ctx.renderTest.state.guideFreshRanges = [[edgeDay.start, edgeDay.end, Date.now()]];
  ctx.API.source = { guide: () => edgeWait.promise };
  targetPage.querySelectorAll = selector => selector === '.gp' ?
    (nextReady ? [edgeOvernight, edgeNextShow] : [edgeOvernight, edgePlaceholder]) :
    selector === '.datebar .chip' ? [edgeDate0, edgeDate1] : [];
  ctx.renderTest.onKey('right');
  assert.equal(ctx.renderTest.state.guideDay, 1);
  assert.equal(edgeFocused, edgePlaceholder);
  ctx.renderTest.onKey('right');
  assert.equal(ctx.renderTest.state.guideDay, 1);
  assert.equal(edgeFocused, edgePlaceholder);
  if (moveAway) edgeFocused = edgeDate0;
  nextReady = true; edgeWait.resolve({ 2: [] }); await drain();
  assert.equal(edgeFocused, moveAway ? edgeDate0 : edgeNextShow);
}
targetPage.querySelectorAll = () => []; targetPage.querySelector = () => null;
targetPage.contains = oldEdgeContains;
ctx.FOCUS.get = savedFocusGet; ctx.FOCUS.set = savedFocusSet; ctx.FOCUS.move = oldEdgeMove;
ctx.API.source = savedGuideSource;

// Loading a day must not reset the position of a user who has already
// scrolled the guide or its date strip while waiting for the response.
const positionWait = pending();
const positionChip = { getAttribute: name => name === 'data-day' ? '-6' : null };
const positionBar = { offsetLeft: 0, clientWidth: 400, scrollLeft: 0 };
const oldPositionContains = targetPage.contains;
targetPage.contains = item => item === positionChip;
targetPage.querySelector = selector => selector === '.datebar' ? positionBar :
  selector === '.datebar .chip[data-day="-6"]' ? { offsetLeft: 500, offsetWidth: 100 } : null;
targetPage.querySelectorAll = selector => selector === '.datebar .chip' ? [positionChip] : [];
let positionedFocus = positionChip;
ctx.FOCUS.get = () => positionedFocus; ctx.FOCUS.set = item => { positionedFocus = item; };
ctx.renderTest.state.guideDay = -6; ctx.renderTest.state.guideRanges = [];
ctx.renderTest.state.channels = [{ id: 1, name: 'Kanal' }];
ctx.API.source = { guide: () => positionWait.promise };
ctx.renderTest.render.guide();
node('guide-scroll').scrollLeft = 1234; node('guide-scroll').scrollTop = 456; positionBar.scrollLeft = 777;
positionWait.resolve({ 1: [] }); await drain();
assert.equal(node('guide-scroll').scrollLeft, 1234);
assert.equal(node('guide-scroll').scrollTop, 456);
assert.equal(positionBar.scrollLeft, 777);
assert.equal(positionedFocus, positionChip);
targetPage.contains = oldPositionContains;
targetPage.querySelector = () => null; targetPage.querySelectorAll = () => [];
ctx.FOCUS.get = savedFocusGet; ctx.FOCUS.set = savedFocusSet;
ctx.API.source = savedGuideSource;

// A guide response may arrive while programme details are open. It must not
// move focus inside the dialog, and closing it returns to the replacement
// programme rather than a detached element or the sidebar.
const modalGuideWait = pending(), modalGuideOld = { getAttribute: name => name === 'data-ch' ? '1' : name === 'data-start' ? '123' : null };
const modalGuideNew = { getAttribute: name => name === 'data-ch' ? '1' : name === 'data-start' ? '123' : null };
const modalGuideControl = {};
const oldModalGuideContains = targetPage.contains, oldBodyContains = ctx.document.body.contains;
targetPage.contains = item => item === modalGuideOld || item === modalGuideNew;
targetPage.querySelector = selector => selector === '.gp.live' || selector === '.gp' ? modalGuideNew : null;
targetPage.querySelectorAll = selector => selector === '.gp' ? [modalGuideNew] : [];
ctx.document.body.contains = item => item === modalGuideNew;
let modalGuideFocus = modalGuideOld;
ctx.FOCUS.get = () => modalGuideFocus; ctx.FOCUS.set = item => { modalGuideFocus = item; };
ctx.FOCUS.first = () => { modalGuideFocus = modalGuideControl; };
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'guide'; ctx.renderTest.state.guideDay = -5;
ctx.renderTest.state.channels = [{ id: 1, name: 'Kanal' }];
ctx.renderTest.state.guideRanges = []; ctx.renderTest.state.guideFreshRanges = [];
ctx.API.source = { guide: () => modalGuideWait.promise };
ctx.renderTest.render.guide();
ctx.renderTest.modal('<p>Saateinfo</p>', modalGuideOld);
assert.equal(modalGuideFocus, modalGuideControl);
modalGuideWait.resolve({ 1: [] }); await drain();
assert.equal(modalGuideFocus, modalGuideControl);
ctx.renderTest.onKey('back');
assert.equal(modalGuideFocus, modalGuideNew);
const modalGuideWaitMissing = pending(), modalGuideDate = { getAttribute: name => name === 'data-day' ? '-5' : null };
const modalGuideOther = { getAttribute: name => name === 'data-ch' ? '2' : name === 'data-start' ? '456' : null };
targetPage.querySelector = selector => selector === '.gp.live' || selector === '.gp' ? modalGuideOther :
  selector === '.datebar .chip[data-day="-5"]' ? modalGuideDate : null;
targetPage.querySelectorAll = selector => selector === '.gp' ? [modalGuideOther] : [];
ctx.document.body.contains = item => item === modalGuideDate;
ctx.renderTest.state.guideRanges = []; ctx.renderTest.state.guideFreshRanges = [];
ctx.API.source = { guide: () => modalGuideWaitMissing.promise };
modalGuideFocus = modalGuideOld; ctx.renderTest.render.guide(); ctx.renderTest.modal('<p>Saateinfo</p>', modalGuideOld);
modalGuideWaitMissing.resolve({ 1: [] }); await drain();
ctx.renderTest.onKey('back');
assert.equal(modalGuideFocus, modalGuideDate);
targetPage.contains = oldModalGuideContains; ctx.document.body.contains = oldBodyContains;
targetPage.querySelector = () => null; targetPage.querySelectorAll = () => [];
ctx.FOCUS.get = savedFocusGet; ctx.FOCUS.set = savedFocusSet; ctx.FOCUS.first = savedFocusFirst;
ctx.API.source = savedGuideSource;

// A partial response must update the visible guide without causing an
// automatic request loop; selecting the day again retries the missing data.
const partialDay = ctx.API.calendarDay(-7, Date.now());
const retryDate = { getAttribute: name => name === 'data-day' ? '-7' : null };
let partialCalls = 0;
targetPage.querySelectorAll = selector => selector === '.datebar .chip' ? [retryDate] : [];
targetPage.querySelector = selector => selector === '.chip[data-day="-7"]' ? retryDate : null;
ctx.renderTest.state.channels = [{ id: 1, name: 'Kanal' }];
ctx.renderTest.state.guide = {}; ctx.renderTest.state.guideRanges = [];
ctx.renderTest.state.guideDay = -7;
ctx.API.source = { guide: () => {
  partialCalls++;
  const result = { 1: [{ id: 7, channelId: 1, title: 'Saabunud saade',
    startAt: partialDay.start + 3600000, endAt: partialDay.start + 7200000 }] };
  if (partialCalls === 1) Object.defineProperty(result, '_coverage', { value: {
    ranges: [[partialDay.start, partialDay.start + 7200000]], partial: true } });
  return Promise.resolve(result);
} };
ctx.renderTest.render.guide(); await drain();
assert.equal(partialCalls, 1);
assert.match(targetPage.innerHTML, /Saabunud saade/);
assert.match(targetPage.innerHTML, /Telekava pole täielik/);
retryDate.onclick(); await drain();
assert.equal(partialCalls, 2);
assert.ok(ctx.renderTest.state.guideRanges.some(range => range[0] <= partialDay.start && range[1] >= partialDay.end));
assert.match(targetPage.innerHTML, /Vali saade, et näha infot/);
// A failed request exits the loading state and remains retryable without an
// automatic loop. An empty successfully loaded day is described separately.
ctx.renderTest.state.guideRanges = []; ctx.renderTest.state.guide = {};
ctx.API.source = { guide: () => Promise.reject(new Error('offline')) };
ctx.renderTest.render.guide(); await drain();
assert.match(targetPage.innerHTML, /Telekava pole täielik/);
assert.doesNotMatch(targetPage.innerHTML, /Laadin telekava/);
ctx.API.source = { guide: () => Promise.resolve({ 1: [] }) };
retryDate.onclick(); await drain();
assert.match(targetPage.innerHTML, /Selle päeva saatekava puudub/);
// If a previously focused show disappears on refresh, return to the selected
// day, not the first (oldest) date in the strip.
const vanishedShow = { getAttribute: name => name === 'data-ch' ? '1' : name === 'data-start' ? '10' : null };
const savedGuideContains = targetPage.contains;
targetPage.contains = item => item === vanishedShow;
targetPage.querySelector = selector => selector === '.datebar .chip[data-day="-7"]' || selector === '.chip[data-day="-7"]' ? retryDate : null;
let fallbackFocus = vanishedShow;
ctx.FOCUS.get = () => fallbackFocus; ctx.FOCUS.set = item => { fallbackFocus = item; };
ctx.renderTest.state.guideRanges = [];
ctx.API.source = { guide: () => Promise.reject(new Error('offline')) };
ctx.renderTest.render.guide(); await drain();
assert.equal(fallbackFocus, retryDate);
targetPage.contains = savedGuideContains;
ctx.FOCUS.get = savedFocusGet; ctx.FOCUS.set = savedFocusSet;
targetPage.querySelectorAll = () => [];
targetPage.querySelector = () => null;
ctx.API.source = savedGuideSource;

// An old, successfully loaded day stays visible while it is refreshed.
// Failure leaves it stale and retryable, and repeated renders do not duplicate
// an in-flight refresh. Only a successful response replaces its programmes.
let guideClock = Date.parse('2026-11-11T10:00:00Z');
ctx.Date = class extends Date { constructor(...args) { super(...(args.length ? args : [guideClock])); } static now() { return guideClock; } };
const freshnessDay = ctx.API.calendarDay(-7, guideClock);
const freshnessDate = { getAttribute: name => name === 'data-day' ? '-7' : null };
targetPage.querySelectorAll = selector => selector === '.datebar .chip' ? [freshnessDate] : [];
targetPage.querySelector = selector => selector === '.chip[data-day="-7"]' ? freshnessDate : null;
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'guide';
ctx.renderTest.state.channels = [{ id: 1, name: 'Kanal' }];
ctx.renderTest.state.guideDay = -7; ctx.renderTest.state.guide = {};
ctx.renderTest.state.guideRanges = []; ctx.renderTest.state.guideFreshRanges = [];
const guideItem = title => ({ id: 99, channelId: 1, title,
  startAt: freshnessDay.start + 3600000, endAt: freshnessDay.start + 7200000 });
ctx.API.source = { guide: () => Promise.resolve({ 1: [guideItem('Vana kava')] }) };
await ctx.renderTest.loadGuide(freshnessDay.start, freshnessDay.end);
let refreshCalls = 0, refreshWait = pending();
ctx.API.source = { guide: () => { refreshCalls++; return refreshWait.promise; } };
ctx.renderTest.render.guide();
assert.equal(refreshCalls, 0);
guideClock += 31 * 60 * 1000;
ctx.renderTest.render.guide(); ctx.renderTest.render.guide();
assert.equal(refreshCalls, 1);
assert.match(targetPage.innerHTML, /Vana kava/);
assert.match(targetPage.innerHTML, /Uuendan telekava/);
refreshWait.reject(new Error('offline')); await drain();
assert.match(targetPage.innerHTML, /Vana kava/);
assert.match(targetPage.innerHTML, /Telekava võib olla aegunud/);
refreshWait = pending(); freshnessDate.onclick();
assert.equal(refreshCalls, 2);
refreshWait.resolve({ 1: [guideItem('Uuendatud kava')] }); await drain();
assert.match(targetPage.innerHTML, /Uuendatud kava/);
assert.doesNotMatch(targetPage.innerHTML, /Vana kava|Telekava võib olla aegunud/);
// A guide left open refreshes after the cache expires, avoids duplicate calls,
// backs off after a failure, and does no work while the app is hidden.
const freshnessScroller = node('guide-scroll'), oldGuideDateGetter = freshnessScroller.getAttribute;
freshnessScroller.getAttribute = name => name === 'data-guide-date' ? freshnessDay.date : null;
guideClock += 31 * 60 * 1000;
refreshWait = pending(); ctx.document.hidden = true;
ctx.renderTest.tick(); assert.equal(refreshCalls, 2);
ctx.document.hidden = false; ctx.renderTest.tick(); ctx.renderTest.tick();
assert.equal(refreshCalls, 3);
refreshWait.reject(new Error('offline')); await drain();
ctx.renderTest.tick(); assert.equal(refreshCalls, 3);
guideClock += 5 * 60 * 1000;
refreshWait = pending(); ctx.renderTest.tick(); assert.equal(refreshCalls, 4);
refreshWait.resolve({ 1: [guideItem('Taustal uuendatud')] }); await drain();
assert.match(targetPage.innerHTML, /Taustal uuendatud/);
ctx.renderTest.tick(); assert.equal(refreshCalls, 4);
freshnessScroller.getAttribute = oldGuideDateGetter;
delete ctx.document.hidden;
ctx.Date = Date;
targetPage.querySelectorAll = () => []; targetPage.querySelector = () => null;
ctx.API.source = savedGuideSource;

// The rendered timeline itself must have 23/25 hours, not only its API query.
for (const [instant, width, repeated] of [
  ['2026-03-29T12:00:00Z', 11320, 0], ['2026-10-25T12:00:00Z', 12280, 2]
]) {
  const fixed = Date.parse(instant);
  ctx.Date = class extends Date { constructor(...args) { super(...(args.length ? args : [fixed])); } static now() { return fixed; } };
  const day = ctx.API.calendarDay(0, fixed);
  ctx.renderTest.state.guideDay = 0;
  ctx.renderTest.state.guideRanges = [[day.start, day.end]];
  ctx.renderTest.state.guideFreshRanges = [[day.start, day.end, fixed]];
  ctx.renderTest.render.guide();
  assert.match(node('page-guide').innerHTML, new RegExp('data-ui-width="' + width + '"'));
  if (repeated) assert.equal((node('page-guide').innerHTML.match(/>03:00<\/span>/g) || []).length, repeated);
}
// Moving between sidebar items previews their pages without moving focus out.
const menuItems = ['home', 'channels', 'guide'].map(page => ({
  classList: { contains: name => name === 'menu-item', toggle() {} },
  getAttribute: name => name === 'data-page' ? page : null,
  click() { ctx.renderTest.onKey('right'); }
}));
let focused = menuItems[0], contentEntered = false, rendered = [];
ctx.document.querySelectorAll = selector => selector === '.menu-item' ? menuItems : [];
ctx.FOCUS.get = () => focused;
ctx.FOCUS.move = (direction, boundary) => {
  assert.equal(boundary, node('menu'));
  focused = menuItems[menuItems.indexOf(focused) + (direction === 'down' ? 1 : -1)];
  listeners.tvfocus({ target: focused });
  return true;
};
ctx.FOCUS.first = () => { contentEntered = true; focused = null; };
for (const page of ['channels', 'guide']) {
  const original = ctx.renderTest.render[page];
  ctx.renderTest.render[page] = () => { rendered.push(page); original(); };
}
node('modal').classList.add('hidden');
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'home';
ctx.renderTest.onKey('down');
assert.equal(ctx.renderTest.state.page, 'channels');
assert.equal(focused, menuItems[1]);
assert.equal(contentEntered, false);
assert.equal(node('main').classList.contains('menu-open'), true);
ctx.renderTest.onKey('down');
assert.equal(ctx.renderTest.state.page, 'guide');
assert.equal(focused, menuItems[2]);
assert.deepEqual(rendered, ['channels', 'guide']);
ctx.renderTest.onKey('right');
assert.equal(contentEntered, true);
assert.equal(node('main').classList.contains('menu-open'), false);

// A home rail's first tile must go to the sidebar on Left, even if another
// row has a slightly offset tile that the geometric picker could otherwise use.
const homeRail = {};
const homeTile = { classList: { contains: name => name === 'tile' }, closest: selector => selector === '.rail-track' ? homeRail : null };
focused = homeTile;
ctx.renderTest.state.page = 'home';
node('page-home').contains = element => element === homeTile;
ctx.document.querySelector = selector => selector === '.menu-item[data-page="home"]' ? menuItems[0] : null;
ctx.FOCUS.set = element => { focused = element; };
ctx.FOCUS.move = (direction, boundary) => { assert.equal(direction, 'left'); assert.equal(boundary, homeRail); return false; };
ctx.renderTest.onKey('left');
assert.equal(focused, menuItems[0]);
assert.equal(node('main').classList.contains('menu-open'), true);

// Right at a search-keyboard row edge must never jump to a different key row;
// if results exist it enters the result list, otherwise it stays on the key.
const searchKeyboard = {}, searchKey = { classList: { contains: () => false },
  closest: selector => selector === '.keyboard' ? searchKeyboard : null };
const searchResult = {}, oldSearchFirst = ctx.FOCUS.first;
let hasSearchResult = false, firstSearchCalls = 0;
focused = searchKey; ctx.renderTest.state.page = 'search';
node('page-search').contains = element => element === searchKey;
ctx.FOCUS.move = (direction, boundary, sameRow) => {
  assert.equal(boundary, searchKeyboard); assert.equal(sameRow, direction === 'left' || direction === 'right'); return false;
};
ctx.FOCUS.first = root => { firstSearchCalls++; assert.equal(root, node('search-grid'));
  if (hasSearchResult) { focused = searchResult; return searchResult; } return null; };
ctx.renderTest.onKey('right');
assert.equal(focused, searchKey); assert.equal(firstSearchCalls, 1);
ctx.renderTest.onKey('down');
assert.equal(focused, searchKey); assert.equal(firstSearchCalls, 1);
hasSearchResult = true; ctx.renderTest.onKey('right');
assert.equal(focused, searchResult); assert.equal(ctx.renderTest.state.pageFocus.search, searchResult);
focused = searchKey; hasSearchResult = false;
node('search-retry').classList.remove('hidden'); ctx.renderTest.onKey('right');
assert.equal(focused, node('search-retry'));
node('search-retry').classList.add('hidden');
ctx.FOCUS.first = oldSearchFirst;

// The first guide date must not jump into a programme below when moving left.
const datesRow = {};
const firstDate = { classList: { contains: name => name === 'chip' },
  closest: selector => selector === '.datebar' ? datesRow : null };
focused = firstDate;
ctx.renderTest.state.page = 'guide';
node('page-guide').contains = element => element === firstDate;
ctx.document.querySelector = selector => selector === '.menu-item[data-page="guide"]' ? menuItems[2] : null;
ctx.FOCUS.move = (direction, boundary) => { assert.equal(direction, 'left'); assert.equal(boundary, datesRow); return false; };
ctx.renderTest.onKey('left');
assert.equal(focused, menuItems[2]);
assert.equal(node('main').classList.contains('menu-open'), true);

// Channel row Left goes to the sidebar, while Right may only reach that row's
// own options. It must not jump diagonally to a filter button or another row.
const channelRow = {};
const channelItem = { classList: { contains: () => false }, closest: selector => selector === '.chrow' ? channelRow : null };
focused = channelItem;
ctx.renderTest.state.page = 'channels';
node('page-channels').contains = element => element === channelItem;
ctx.document.querySelector = selector => selector === '.menu-item[data-page="channels"]' ? menuItems[1] : null;
ctx.FOCUS.move = (direction, boundary) => { assert.equal(direction, 'left'); assert.equal(boundary, channelRow); return false; };
ctx.renderTest.onKey('left');
assert.equal(focused, menuItems[1]);
assert.equal(node('main').classList.contains('menu-open'), true);
ctx.renderTest.state.pageFocus.channels = null;

// Playback shortcuts leave the player once and focus the requested screen.
let stopped = 0;
ctx.PLAYER.stop = () => { stopped++; };
for (const [key, destination] of [['left', 'channels'], ['right', 'guide'],
  ['channellist', 'channels'], ['guide', 'guide']]) {
  ctx.renderTest.state.screen = 'player';
  ctx.renderTest.state.playing = { id: 1, name: 'Test' };
  ctx.renderTest.state.playingProgramme = null;
  ctx.renderTest.state.guideDay = -14;
  ctx.renderTest.state.returnFocus = null;
  contentEntered = false;
  ctx.renderTest.onKey(key);
  assert.equal(ctx.renderTest.state.screen, 'main');
  assert.equal(ctx.renderTest.state.page, destination);
  assert.equal(ctx.renderTest.state.guideDay, destination === 'guide' ? 0 : -14);
  assert.equal(ctx.renderTest.state.playing, null);
  assert.equal(contentEntered, true);
}
assert.equal(stopped, 4);
// Back from a list opened with the live player's arrows returns to that
// channel, but selecting a different sidebar page cancels the return target.
const originalBackSource = ctx.API.source;
ctx.API.source = { stream: () => new Promise(() => {}) };
ctx.renderTest.state.channels = [{ id: 1, name: 'Test', type: 'channel' }];
for (const key of ['left', 'right']) {
  ctx.renderTest.state.screen = 'player';
  ctx.renderTest.state.playing = ctx.renderTest.state.channels[0];
  ctx.renderTest.state.playingProgramme = null;
  ctx.renderTest.onKey(key);
  ctx.renderTest.onKey('back');
  assert.equal(ctx.renderTest.state.screen, 'player');
  assert.equal(ctx.renderTest.state.playing.id, 1);
  assert.equal(ctx.renderTest.state.playingProgramme, null);
}
ctx.renderTest.state.screen = 'player';
ctx.renderTest.state.playing = ctx.renderTest.state.channels[0];
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.onKey('left');
ctx.renderTest.onKey('guide');
ctx.renderTest.onKey('back');
assert.equal(ctx.renderTest.state.screen, 'main');
ctx.API.source = originalBackSource;

// A short OK on live television opens the main navigation, while catch-up
// retains its own OK pause/resume behavior tested below.
const oldMainQuery = ctx.document.querySelector, oldMainFocusSet = ctx.FOCUS.set;
const activeMenuItem = { classList: { contains: name => name === 'menu-item' } };
let mainMenuFocus = null;
ctx.document.querySelector = selector => selector === '.menu-item[data-page="channels"]' ? activeMenuItem : null;
ctx.FOCUS.set = element => { mainMenuFocus = element; };
ctx.renderTest.state.page = 'channels';
ctx.renderTest.state.screen = 'player';
ctx.renderTest.state.playing = ctx.renderTest.state.channels[0];
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.showInfo();
assert.equal(node('ib-ok-label').textContent, 'peamenüü');
ctx.renderTest.onKey('ok');
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(node('main').classList.contains('menu-open'), true);
assert.equal(mainMenuFocus, activeMenuItem);
assert.equal(node('modal').classList.contains('hidden'), true);
ctx.document.querySelector = oldMainQuery; ctx.FOCUS.set = oldMainFocusSet;
stopped = 4;
// The archive player must identify the selected programme, not the live one.
ctx.renderTest.state.playing = { id: 1, number: 1, name: 'Test' };
ctx.renderTest.state.playingProgramme = { id: 42, title: 'Eelmine saade', startAt: 1000, endAt: 2000 };
node('video').currentTime = 25; node('video').duration = 100;
ctx.PLAYER.progress = () => node('video').currentTime / node('video').duration;
ctx.renderTest.showInfo();
assert.equal(node('ib-title').textContent, 'Eelmine saade');
assert.equal(node('ib-next').textContent, 'Järelvaatamine');
assert.equal(node('ib-progress').style.width, '25%');
assert.equal(node('ib-left-label').textContent, '10 s tagasi');
assert.equal(node('ib-right-label').textContent, '10 s edasi');
assert.equal(node('ib-vertical-key').textContent, '▼');
assert.equal(node('ib-vertical-label').textContent, 'valikud');
// Channel Up/Down and the Up shortcut cannot leave archive playback; the
// Down arrow is separately tested below as the catch-up action panel.
const archiveChannelsBefore = ctx.renderTest.state.channels;
const archiveChannel = ctx.renderTest.state.playing, archiveProgramme = ctx.renderTest.state.playingProgramme;
ctx.renderTest.state.channels = [archiveChannel, { id: 2, number: 2, name: 'Teine' }];
ctx.renderTest.state.screen = 'player';
ctx.renderTest.onKey('up'); ctx.renderTest.onKey('chup'); ctx.renderTest.onKey('chdown');
ctx.renderTest.onKey('guide'); ctx.renderTest.onKey('channellist');
assert.equal(ctx.renderTest.state.playing, archiveChannel);
assert.equal(ctx.renderTest.state.playingProgramme, archiveProgramme);
assert.equal(ctx.renderTest.state.screen, 'player');
ctx.renderTest.state.channels = archiveChannelsBefore;
const seekCalls = [];
ctx.PLAYER.seekBy = (els, seconds, done) => { seekCalls.push(seconds); done(); return true; };
ctx.renderTest.state.screen = 'player';
ctx.renderTest.onKey('left'); ctx.renderTest.onKey('right');
ctx.renderTest.onKey('rewind'); ctx.renderTest.onKey('forward');
assert.deepEqual(seekCalls, [-10, 10, -10, 10]);
ctx.PLAYER.seekBy = (els, seconds, done, fail) => { fail(); return true; };
ctx.renderTest.onKey('left');
assert.match(node('toast').textContent, /ei saa praegu kerida/);
assert.equal(ctx.renderTest.state.screen, 'player');
assert.equal(stopped, 4); // Seeking never closes playback.
let pauseToggles = 0;
ctx.PLAYER.togglePause = () => { pauseToggles++; };
const pauseCommands = [];
ctx.PLAYER.setPaused = (els, paused) => { pauseCommands.push(paused); };
ctx.renderTest.onKey('pause'); ctx.renderTest.onKey('pause');
ctx.renderTest.onKey('play'); ctx.renderTest.onKey('play'); ctx.renderTest.onKey('playpause');
assert.deepEqual(pauseCommands, [true, true, false, false]);
assert.equal(pauseToggles, 1);
ctx.renderTest.onKey('okhold');
assert.equal(node('modal').classList.contains('hidden'), true);
assert.equal(pauseToggles, 1); // Long OK is reserved for entering catch-up from live.
// An unavailable operation or rejected HTML resume must be visible without
// leaving the current player or switching menus.
const priorSetPaused = ctx.PLAYER.setPaused, priorTogglePause = ctx.PLAYER.togglePause;
ctx.PLAYER.setPaused = () => 'unavailable';
ctx.renderTest.onKey('play');
assert.match(node('toast').textContent, /jätkamine ebaõnnestus/);
ctx.PLAYER.togglePause = (els, onError) => { onError(); return 'playing'; };
ctx.renderTest.onKey('playpause');
assert.match(node('toast').textContent, /jätkamine ebaõnnestus/);
assert.equal(ctx.renderTest.state.screen, 'player');
ctx.PLAYER.setPaused = priorSetPaused; ctx.PLAYER.togglePause = priorTogglePause;
ctx.renderTest.onKey('ok');
assert.equal(node('modal').classList.contains('hidden'), true);
assert.equal(pauseToggles, 2); // Short OK toggles archive pause, like Play/Pause.
ctx.renderTest.onKey('down');
assert.equal(node('modal').classList.contains('hidden'), false);
assert.match(node('modal-box').innerHTML, /Vaatamise valikud/);
assert.equal(node('modal').classList.contains('player-actions'), true);
ctx.renderTest.onKey('back');
assert.equal(node('modal').classList.contains('hidden'), true);
assert.equal(node('modal').classList.contains('player-actions'), false);
assert.equal(ctx.renderTest.state.screen, 'player');
// Long OK on a live show requests its programme recording and pauses it when
// the media engine starts. It stays in the player with archive navigation.
const liveNow = ctx.Date.now();
const liveProgramme = { id: 43, channelId: 1, title: 'Otse', startAt: liveNow - 10000, endAt: liveNow + 10000 };
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.state.guide = { 1: [liveProgramme] };
let streamArguments, playedStream, playbackCompletion, playbackError;
ctx.API.source = { stream: (channel, programme, options) => {
  streamArguments = { channel, programme, options }; return Promise.resolve({ url: 'https://example.test/live.m3u8', startPaused: true });
} };
ctx.PLAYER.play = (els, stream, label, color, onError, sampleData, onEnded, onStarted) => {
  playedStream = stream; playbackCompletion = onEnded; playbackError = onError;
  if (onStarted) onStarted();
  return 'hls.js';
};
ctx.renderTest.onKey('okhold'); await drain();
assert.equal(streamArguments.programme.id, 43);
assert.equal(streamArguments.options.livePause, true);
assert.equal(playedStream.startPaused, true);
assert.equal(ctx.renderTest.state.playingProgramme.id, 43);
// Native completion provides a way to replay instead of leaving a black screen.
const oldPlaybackCompletion = playbackCompletion;
playbackCompletion();
assert.match(node('player-msg').textContent, /Video lõppes/);
const restartButton = { getAttribute: () => 'restart' };
const modalQuery = node('modal-box').querySelectorAll;
node('modal-box').querySelectorAll = selector => selector === '[data-a]' ? [restartButton] : [];
ctx.renderTest.onKey('ok');
assert.match(node('modal-box').innerHTML, /Vaata uuesti/);
restartButton.onclick(); await drain();
assert.equal(streamArguments.programme.id, 43);
assert.equal(node('player-msg').style.display, 'none');
oldPlaybackCompletion();
assert.equal(node('player-msg').style.display, 'none'); // A stale completion cannot affect the restart.
const continueButton = { getAttribute: () => 'continue' };
node('modal-box').querySelectorAll = selector => selector === '[data-a]' ? [continueButton] : [];
ctx.renderTest.onKey('down');
playbackCompletion(); // Completion while the menu was already open.
continueButton.onclick(); await drain();
assert.equal(node('player-msg').style.display, 'none');
assert.equal(streamArguments.programme.id, 43);
// Return to the same channel's live stream directly from an archive, keeping
// left/right available for seeking while the archive is open.
const liveButton = { getAttribute: () => 'live' };
node('modal-box').querySelectorAll = selector => selector === '[data-a]' ? [liveButton] : [];
ctx.renderTest.onKey('down');
assert.match(node('modal-box').innerHTML, /Otse-eetrisse/);
liveButton.onclick(); await drain();
assert.equal(streamArguments.channel.id, 1);
assert.equal(streamArguments.programme, undefined);
assert.equal(ctx.renderTest.state.playingProgramme, null);
node('modal-box').querySelectorAll = modalQuery;
// A failed live-pause request can be retried from the player without losing
// its live-pause semantics; an old player error cannot affect that retry.
const previousPlaybackError = playbackError, playbackAttempts = [];
ctx.API.source = { stream: (channel, programme, options) => {
  playbackAttempts.push({ channel, programme, options });
  return playbackAttempts.length === 1 ? Promise.reject(new Error('temporary failure')) :
    Promise.resolve({ url: 'https://example.test/archive.m3u8' });
} };
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.onKey('okhold'); await drain();
assert.match(node('player-msg').textContent, /Vajuta OK/);
const retryPlaybackButton = { getAttribute: () => 'restart' };
node('modal-box').querySelectorAll = selector => selector === '[data-a]' ? [retryPlaybackButton] : [];
ctx.renderTest.onKey('ok');
assert.match(node('modal-box').innerHTML, /Proovi uuesti/);
retryPlaybackButton.onclick(); await drain();
assert.equal(playbackAttempts.length, 2);
assert.equal(playbackAttempts[1].programme.id, 43);
assert.equal(playbackAttempts[1].options.livePause, true);
assert.equal(playedStream.startPaused, true);
assert.equal(node('player-msg').style.display, 'none');
previousPlaybackError('stale error');
assert.equal(node('player-msg').style.display, 'none');
playbackError('player error');
assert.match(node('player-msg').textContent, /player error/);
ctx.renderTest.onKey('ok');
assert.match(node('modal-box').innerHTML, /Proovi uuesti/);
retryPlaybackButton.onclick(); await drain();
assert.equal(playbackAttempts.length, 3);
assert.equal(playbackAttempts[2].options.livePause, true);
assert.equal(node('player-msg').style.display, 'none');
node('modal-box').querySelectorAll = modalQuery;
// A synchronous play-request failure is presented in the same recoverable
// player state as a rejected request, even if it throws no Error object.
let syncPlaybackAttempts = 0;
ctx.API.source = { stream: () => {
  if (++syncPlaybackAttempts === 1) throw null;
  return Promise.resolve({ url: 'https://example.test/archive.m3u8' });
} };
ctx.renderTest.state.playingProgramme = null;
assert.doesNotThrow(() => ctx.renderTest.onKey('okhold')); await drain();
assert.match(node('player-msg').textContent, /Videovoo laadimine ebaõnnestus/);
node('modal-box').querySelectorAll = selector => selector === '[data-a]' ? [retryPlaybackButton] : [];
ctx.renderTest.onKey('ok');
assert.match(node('modal-box').innerHTML, /Proovi uuesti/);
retryPlaybackButton.onclick(); await drain();
assert.equal(syncPlaybackAttempts, 2);
assert.equal(playedStream.startPaused, true);
assert.equal(node('player-msg').style.display, 'none');
node('modal-box').querySelectorAll = modalQuery;
// User commands received while the recording request is pending must govern
// the eventual player start, including long-OK toggles and repeated keys.
let waitingStream = pending();
ctx.API.source = { stream: () => waitingStream.promise };
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.onKey('okhold');
ctx.renderTest.onKey('play');
waitingStream.resolve({ url: 'https://example.test/archive.m3u8', startPaused: true });
await drain();
assert.equal(playedStream.startPaused, false);
waitingStream = pending();
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.onKey('okhold');
ctx.renderTest.onKey('okhold');
ctx.renderTest.onKey('pause'); ctx.renderTest.onKey('pause');
waitingStream.resolve({ url: 'https://example.test/archive.m3u8', startPaused: true });
await drain();
assert.equal(playedStream.startPaused, true);
waitingStream = pending();
let pendingSeek = null;
const savedSeekBeforeLoading = ctx.PLAYER.seekBy;
ctx.PLAYER.seekBy = (els, seconds) => { pendingSeek = seconds; return true; };
ctx.API.source = { stream: () => waitingStream.promise };
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.onKey('okhold');
ctx.renderTest.onKey('left'); ctx.renderTest.onKey('left'); ctx.renderTest.onKey('right');
waitingStream.resolve({ url: 'https://example.test/archive.m3u8', startPaused: true });
await drain();
assert.equal(pendingSeek, -10);
assert.equal(playedStream.startPaused, true);
ctx.PLAYER.seekBy = savedSeekBeforeLoading;
// Leaving the player invalidates a request that has not reached the API yet;
// a response that had already started must instead release its stream.
waitingStream = pending();
let requestStillWanted, lateReleased = 0;
ctx.API.source = { stream: (channel, programme, options, isCurrent) => {
  requestStillWanted = isCurrent; return waitingStream.promise;
} };
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.onKey('okhold');
assert.equal(requestStillWanted(), true);
ctx.renderTest.onKey('back');
assert.equal(requestStillWanted(), false);
waitingStream.resolve({ release: () => { lateReleased++; return Promise.resolve(); } });
await drain(); assert.equal(lateReleased, 1);

// Exercise the actual app-to-player path for long OK, HLS startup, pause,
// directional seeking and resume with controlled synthetic media events.
const stubPlayer = ctx.PLAYER, savedPlayerMethods = { ...ctx.PLAYER }, originalHls = ctx.Hls, oldDocumentElement = ctx.document.documentElement;
const video = node('video'), canvas = node('testpic');
ctx.document.documentElement = { classList: { add() {}, remove() {} } };
Object.assign(video, { paused: true, currentTime: 150, duration: Infinity,
  seekable: { length: 1, start: () => 0, end: () => 200 },
  play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; },
  load() {}, getAttribute: () => null, removeAttribute() {} });
let integrationHls;
ctx.Hls = class {
  static isSupported() { return true; }
  static Events = { MANIFEST_PARSED: 'manifest', ERROR: 'error' };
  constructor(config) { this.config = config; this.events = {}; integrationHls = this; }
  on(name, fn) { this.events[name] = fn; }
  loadSource() {} attachMedia() {} destroy() {}
};
vm.runInContext(source('player.js'), ctx);
Object.assign(stubPlayer, ctx.PLAYER); // app.js captured this object at initialization
ctx.API.source = { stream: () => Promise.resolve({ type: 'hls', url: 'https://example.test/live.m3u8',
  livePause: true, startPaused: true }) };
ctx.renderTest.state.screen = 'player';
ctx.renderTest.state.playing = { id: 1, name: 'Test' };
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.state.guide = { 1: [liveProgramme] };
ctx.renderTest.onKey('okhold'); await drain();
assert.ok(integrationHls, 'HLS player did not start: ' + node('player-msg').textContent);
assert.equal(integrationHls.config.startPosition, -1);
integrationHls.events.manifest(); video.onplaying();
assert.equal(video.paused, true);
ctx.renderTest.onKey('right');
assert.equal(video.currentTime, 160); assert.equal(ctx.renderTest.state.screen, 'player');
ctx.renderTest.onKey('left'); assert.equal(video.currentTime, 150);
ctx.renderTest.onKey('ok'); assert.equal(video.paused, false);
ctx.renderTest.onKey('ok'); assert.equal(video.paused, true);
ctx.PLAYER.stop({ video, canvas });
// Cross both asynchronous boundaries: two seeks while Telia's play request is
// pending and one opposite seek while the actual HLS player is preparing.
const delayedArchive = pending();
ctx.API.source = { stream: () => delayedArchive.promise };
ctx.renderTest.state.playingProgramme = null;
video.currentTime = 150;
ctx.renderTest.onKey('okhold');
ctx.renderTest.onKey('left'); ctx.renderTest.onKey('left');
delayedArchive.resolve({ type: 'hls', url: 'https://example.test/live.m3u8', livePause: true, startPaused: true });
await drain();
ctx.renderTest.onKey('right');
assert.equal(video.currentTime, 150); // No seek before media readiness.
integrationHls.events.manifest(); video.onplaying();
assert.equal(video.currentTime, 140);
assert.equal(video.paused, true);
assert.equal(ctx.renderTest.state.screen, 'player');
ctx.PLAYER.stop({ video, canvas });
Object.assign(stubPlayer, savedPlayerMethods);
ctx.PLAYER = stubPlayer; ctx.Hls = originalHls; ctx.document.documentElement = oldDocumentElement;

// Up from the top programme row must return to the selected day even when the
// geometric focus algorithm initially picks another date.
const guidePage = node('page-guide');
const showItem = { classList: { contains: name => name === 'gp' } };
const wrongDate = { classList: { contains: name => name === 'chip' } };
const selectedDate = { classList: { contains: name => name === 'chip' } };
guidePage.contains = item => item === showItem;
guidePage.querySelector = selector => selector === '.datebar .chip[data-day="0"]' ? selectedDate : null;
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'guide';
ctx.renderTest.state.guideDay = 0; focused = showItem;
ctx.FOCUS.get = () => focused;
ctx.FOCUS.set = value => { focused = value; };
ctx.FOCUS.move = (direction, boundary) => {
  assert.equal(direction, 'up'); assert.equal(boundary, guidePage);
  focused = wrongDate; return true;
};
ctx.renderTest.onKey('up');
assert.equal(focused, selectedDate);
// Horizontal guide moves stay on the current channel, even when a card on a
// neighbouring channel is geometrically closer than the next long programme.
const currentRow = {}, nextShow = { classList: { contains: name => name === 'gp' } };
showItem.closest = selector => selector === '.grow' ? currentRow : null;
for (const direction of ['left', 'right']) {
  focused = showItem;
  ctx.FOCUS.move = (pressed, boundary) => {
    assert.equal(pressed, direction); assert.equal(boundary, currentRow);
    focused = nextShow; return true;
  };
  ctx.renderTest.onKey(direction);
  assert.equal(focused, nextShow);
}
// Vertical moves preserve the same time across programmes of different
// lengths and return to the same show when changing direction.
const anchorNow = ctx.Date.now();
function guideButton(channel, startAt, endAt) {
  const programme = { channelId: channel, startAt, endAt, title: channel };
  if (!ctx.renderTest.state.guide[channel]) ctx.renderTest.state.guide[channel] = [];
  ctx.renderTest.state.guide[channel].push(programme);
  return { classList: { contains: name => name === 'gp' },
    getAttribute: name => name === 'data-ch' ? channel : name === 'data-start' ? String(startAt) : null };
}
ctx.renderTest.state.guide = {};
const firstShow = guideButton('a', anchorNow - 7200000, anchorNow + 7200000);
const earlierShow = guideButton('b', anchorNow - 3600000, anchorNow);
const currentShow = guideButton('b', anchorNow, anchorNow + 1200000);
const lastShow = guideButton('c', anchorNow - 3600000, anchorNow + 3600000);
const channelRows = [[firstShow], [earlierShow, currentShow], [lastShow]].map(items => ({ querySelectorAll: () => items }));
channelRows.forEach(row => row.querySelectorAll().forEach(button => { button.closest = selector => selector === '.grow' ? row : null; }));
guidePage.querySelectorAll = selector => selector === '.grow' ? channelRows : [];
guidePage.contains = () => true;
ctx.FOCUS.move = () => { throw new Error('Guide should use channel rows'); };
focused = firstShow;
ctx.renderTest.onKey('down'); assert.equal(focused, currentShow);
ctx.renderTest.onKey('down'); assert.equal(focused, lastShow);
ctx.renderTest.onKey('up'); assert.equal(focused, currentShow);
ctx.renderTest.onKey('up'); assert.equal(focused, firstShow);
ctx.renderTest.onKey('up'); assert.equal(focused, selectedDate);

// A subscription refresh replaces channel objects. Changing channel must use
// the current ID and order, not fall back to an unrelated first-row position.
ctx.API.source = { stream: () => new Promise(() => {}) };
ctx.renderTest.state.channels = [
  { id: 1, name: 'Üks' }, { id: 2, name: 'Kaks' }, { id: 3, name: 'Kolm' }
];
node('modal').classList.add('hidden');
for (const [id, key, expected] of [['2', 'up', 3], ['2', 'down', 1], [99, 'up', 1], [99, 'down', 3]]) {
  ctx.renderTest.state.screen = 'player';
  ctx.renderTest.state.playing = { id, name: 'Vana kanaliobjekt' };
  ctx.renderTest.state.playingProgramme = null;
  ctx.renderTest.onKey(key);
  assert.equal(ctx.renderTest.state.playing.id, expected);
}
// While playback continues, a refreshed channel's name and number must be
// reflected in the info bar without discarding the selected recording.
const refreshedChannels = [{ id: 2, number: 12, name: 'Uus nimi' }];
const recordingBeforeRefresh = { id: 42, title: 'Salvestus', startAt: 1000, endAt: 2000 };
ctx.renderTest.state.screen = 'player';
ctx.renderTest.state.playing = { id: '2', number: 2, name: 'Vana nimi' };
ctx.renderTest.state.playingProgramme = recordingBeforeRefresh;
ctx.API.source = { availableChannels: () => Promise.resolve(refreshedChannels), guide: () => Promise.resolve({ 2: [] }) };
assert.equal(await ctx.renderTest.loadAll(), true);
assert.equal(ctx.renderTest.state.playing, refreshedChannels[0]);
assert.equal(ctx.renderTest.state.playingProgramme, recordingBeforeRefresh);
ctx.renderTest.showInfo();
assert.equal(node('ib-name').textContent, 'Uus nimi');
assert.equal(node('ib-num').textContent, 12);
ctx.renderTest.state.locked = ['2'];
ctx.API.source = { availableChannels: () => Promise.resolve([{ id: 2, number: 12, name: 'Uus nimi' }]),
  guide: () => Promise.resolve({ 2: [] }) };
assert.equal(await ctx.renderTest.loadAll(), true);
assert.equal(ctx.renderTest.state.channels[0].locked, true);
ctx.renderTest.state.locked = [];

// Leaving live TV for the channel list highlights the playing channel. Keep a
// favourites filter when it contains that channel; otherwise show all channels.
const playerCurrentChannelRow = { getAttribute: name => name === 'data-id' ? '2' : null };
const pageChannelsForPlayer = node('page-channels');
const savedPlayerPageQueryAll = pageChannelsForPlayer.querySelectorAll;
pageChannelsForPlayer.querySelectorAll = selector => selector === '.chrow-main' ? [playerCurrentChannelRow] : [];
const savedPlayerFocusGet = ctx.FOCUS.get, savedPlayerFocusSet = ctx.FOCUS.set, savedPlayerFocusFirst = ctx.FOCUS.first;
let playerListFocus = null;
ctx.FOCUS.get = () => playerListFocus; ctx.FOCUS.set = element => { playerListFocus = element; };
ctx.FOCUS.first = () => { playerListFocus = null; };
for (const favourites of [['2'], ['7']]) {
  ctx.renderTest.state.screen = 'player'; ctx.renderTest.state.playing = { id: 2, name: 'Kanal' };
  ctx.renderTest.state.playingProgramme = null; ctx.renderTest.state.favourites = favourites;
  ctx.renderTest.state.channelFilter = 'fav'; ctx.renderTest.state.pageFocus.channels = null;
  ctx.renderTest.onKey('left');
  assert.equal(ctx.renderTest.state.page, 'channels'); assert.equal(playerListFocus, playerCurrentChannelRow);
  assert.equal(ctx.renderTest.state.channelFilter, favourites[0] === '2' ? 'fav' : 'all');
}
pageChannelsForPlayer.querySelectorAll = savedPlayerPageQueryAll;
ctx.FOCUS.get = savedPlayerFocusGet; ctx.FOCUS.set = savedPlayerFocusSet; ctx.FOCUS.first = savedPlayerFocusFirst;
ctx.renderTest.state.favourites = []; ctx.renderTest.state.channelFilter = 'all';

// A pending channel-number timeout must not reopen playback after a menu or
// screen change, and an older digit timer must not complete a newer number.
const savedNumberSetTimeout = ctx.setTimeout, savedNumberClearTimeout = ctx.clearTimeout;
const numberTimers = new Map(); let numberTimerId = 0;
ctx.setTimeout = (fn, delay) => { const id = ++numberTimerId; numberTimers.set(id, { fn, delay }); return id; };
ctx.clearTimeout = id => numberTimers.delete(id);
ctx.API.source = { stream: () => new Promise(() => {}) };
ctx.renderTest.state.channels = [{ id: 1, number: 1, name: 'Üks' }, { id: 12, number: 12, name: 'Kaksteist' }];
ctx.renderTest.state.screen = 'player';
ctx.renderTest.state.playing = { id: 1, number: 1, name: 'Üks' };
ctx.renderTest.state.playingProgramme = null;
node('modal').classList.add('hidden');
ctx.renderTest.onKey('digit1');
const obsoleteDigitTimer = [...numberTimers.values()].find(timer => timer.delay === 2000).fn;
ctx.renderTest.onKey('digit2');
const completeNumberTimer = [...numberTimers.values()].find(timer => timer.delay === 2000).fn;
obsoleteDigitTimer(); assert.equal(ctx.renderTest.state.playing.id, 1);
completeNumberTimer(); assert.equal(ctx.renderTest.state.playing.id, 12);
assert.equal(node('numinput').style.display, 'none');
ctx.renderTest.state.playing = { id: 1, number: 1, name: 'Üks' };
ctx.renderTest.onKey('digit1');
const menuNumberTimer = [...numberTimers.values()].find(timer => timer.delay === 2000).fn;
ctx.renderTest.state.playingProgramme = { id: 42, title: 'Saade', startAt: 1000, endAt: 2000 };
ctx.renderTest.onKey('down'); assert.equal(node('modal').classList.contains('hidden'), false);
menuNumberTimer(); assert.equal(ctx.renderTest.state.playing.id, 1);
ctx.renderTest.onKey('back');
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.onKey('digit1');
const exitedNumberTimer = [...numberTimers.values()].find(timer => timer.delay === 2000).fn;
ctx.renderTest.goLogin(); exitedNumberTimer();
assert.equal(ctx.renderTest.state.screen, 'login');
assert.equal(ctx.renderTest.state.playing, null);
ctx.renderTest.state.screen = 'player';
ctx.renderTest.state.playing = { id: 1, number: 1, name: 'Üks' };
ctx.renderTest.onKey('digit1');
const hiddenNumberTimer = [...numberTimers.values()].find(timer => timer.delay === 2000).fn;
ctx.document.hidden = true; listeners.visibilitychange();
assert.equal(node('numinput').style.display, 'none');
hiddenNumberTimer();
assert.equal(ctx.renderTest.state.playing.id, 1);
ctx.document.hidden = false;
ctx.renderTest.onKey('digit1');
const missedVisibilityTimer = [...numberTimers.values()].find(timer => timer.delay === 2000).fn;
ctx.document.hidden = true; missedVisibilityTimer();
assert.equal(ctx.renderTest.state.playing.id, 1);
assert.equal(node('numinput').style.display, 'none');
ctx.document.hidden = false;
ctx.setTimeout = savedNumberSetTimeout; ctx.clearTimeout = savedNumberClearTimeout;

// Refresh an expired live schedule without interrupting playback, duplicate
// requests or recurring error toasts. A failed attempt is retried after a
// bounded delay; hidden and archive playback make no background request.
let liveClock = Date.now();
ctx.Date = class extends Date { constructor(...args) { super(...(args.length ? args : [liveClock])); } static now() { return liveClock; } };
ctx.renderTest.state.screen = 'player';
ctx.renderTest.state.channels = [{ id: 1, name: 'Üks' }];
ctx.renderTest.state.playing = { id: 1, name: 'Üks' };
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.state.guide = { 1: [] }; ctx.renderTest.state.guideRanges = []; ctx.renderTest.state.guideFreshRanges = [];
let liveRefreshCalls = 0, liveWait = pending();
ctx.API.source = { guide: () => { liveRefreshCalls++; return liveWait.promise; } };
ctx.document.hidden = true; ctx.renderTest.refreshLiveGuide(); await drain(); assert.equal(liveRefreshCalls, 0);
ctx.document.hidden = false;
ctx.renderTest.state.playingProgramme = { id: 4 }; ctx.renderTest.refreshLiveGuide(); await drain(); assert.equal(liveRefreshCalls, 0);
ctx.renderTest.state.playingProgramme = null;
ctx.renderTest.refreshLiveGuide(); ctx.renderTest.refreshLiveGuide(); await drain(); assert.equal(liveRefreshCalls, 1);
liveWait.resolve({ 1: [{ id: 5, channelId: 1, title: 'Värske otsekava', startAt: liveClock - 60000, endAt: liveClock + 60000 }] });
await drain();
assert.equal(ctx.renderTest.state.screen, 'player'); assert.equal(ctx.renderTest.state.playing.id, 1);
assert.equal(ctx.renderTest.state.guide[1][0].title, 'Värske otsekava');
ctx.renderTest.refreshLiveGuide(); await drain(); assert.equal(liveRefreshCalls, 1);
liveClock += 31 * 60 * 1000; liveWait = pending();
const previousToast = node('toast').textContent;
ctx.renderTest.refreshLiveGuide(); await drain(); assert.equal(liveRefreshCalls, 2);
liveWait.reject(new Error('offline')); await drain();
assert.equal(node('toast').textContent, previousToast);
ctx.renderTest.refreshLiveGuide(); await drain(); assert.equal(liveRefreshCalls, 2);
liveClock += 5 * 60 * 1000; liveWait = pending();
ctx.renderTest.refreshLiveGuide(); await drain(); assert.equal(liveRefreshCalls, 3);
liveWait.resolve({ 1: [] }); await drain();
liveClock += 31 * 60 * 1000;
ctx.renderTest.refreshLiveGuide(); ctx.document.hidden = true; await drain();
assert.equal(liveRefreshCalls, 3);
ctx.document.hidden = false; liveWait = pending();
ctx.renderTest.refreshLiveGuide(); await drain(); assert.equal(liveRefreshCalls, 4);
liveWait.resolve({ 1: [] }); await drain();
ctx.Date = Date;

// A guide left open follows the clock without rebuilding the page or moving
// focus. After midnight, do not place a new-day line on the previous day.
let timelineClock = Date.parse('2026-11-11T10:00:00Z');
ctx.Date = class extends Date { constructor(...args) { super(...(args.length ? args : [timelineClock])); } static now() { return timelineClock; } };
const timelineDay = ctx.API.calendarDay(0, timelineClock), timelineScroller = node('guide-scroll');
timelineScroller.getAttribute = name => name === 'data-guide-date' ? timelineDay.date : null;
const timelineCard = (start, end) => {
  const flags = new Set();
  return { flags, getAttribute: name => name === 'data-start' ? String(start) : String(end),
    classList: { toggle: (name, enabled) => enabled ? flags.add(name) : flags.delete(name) } };
};
const endingCard = timelineCard(timelineClock - 30000, timelineClock + 30000);
const startingCard = timelineCard(timelineClock + 30000, timelineClock + 120000);
let timelineScans = 0;
timelineScroller.querySelectorAll = selector => { if (selector === '.gp') { timelineScans++; return [endingCard, startingCard]; } return []; };
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'guide'; ctx.renderTest.state.guideDay = 0;
ctx.renderTest.tick();
const initialLineLeft = parseFloat(node('guide-nowline').style.left);
assert.equal(endingCard.flags.has('live'), true);
assert.equal(startingCard.flags.has('live'), false);
ctx.renderTest.tick(); assert.equal(timelineScans, 1);
timelineClock += 60000; ctx.renderTest.tick();
assert.equal(parseFloat(node('guide-nowline').style.left), initialLineLeft + 8);
assert.equal(endingCard.flags.has('past'), true); assert.equal(endingCard.flags.has('live'), false);
assert.equal(startingCard.flags.has('live'), true);
node('modal').classList.remove('hidden');
timelineClock = timelineDay.end + 60000; ctx.renderTest.tick();
assert.equal(parseFloat(node('guide-nowline').style.left), initialLineLeft + 8);
assert.match(node('guide-preview').textContent, /Kuupäev on muutunud/);

// When the dialog closes, midnight rollover preserves the selected channel
// and vertical scroll rather than throwing focus to another menu.
const nextTimelineDay = ctx.API.calendarDay(0, timelineClock);
const rolloverOld = { classList: { contains: name => name === 'gp' }, getAttribute: name => name === 'data-ch' ? '1' : null };
const rolloverNew = { classList: { contains: name => name === 'live' }, getAttribute: name => name === 'data-ch' ? '1' : null };
const rolloverChip = { classList: { contains: name => name === 'chip' }, getAttribute: name => name === 'data-day' ? '0' : null };
let rolloverFocus = rolloverOld;
const oldRolloverGet = ctx.FOCUS.get, oldRolloverSet = ctx.FOCUS.set;
ctx.FOCUS.get = () => rolloverFocus; ctx.FOCUS.set = item => { rolloverFocus = item; };
const rolloverPage = node('page-guide');
rolloverPage.contains = item => item === rolloverOld || item === rolloverNew || item === rolloverChip;
rolloverPage.querySelector = selector => selector === '.gp.live' || selector === '.gp' ? rolloverNew :
  selector === '.datebar .chip[data-day="0"]' ? rolloverChip : null;
rolloverPage.querySelectorAll = selector => selector === '.gp' ? [rolloverNew] : [];
ctx.renderTest.state.channels = [{ id: 1, name: 'Kanal' }];
ctx.renderTest.state.guide = { 1: [{ id: 1, channelId: 1, title: 'Uus päev', startAt: timelineClock - 30000, endAt: timelineClock + 30000 }] };
ctx.renderTest.state.guideRanges = [[nextTimelineDay.start, nextTimelineDay.end]];
ctx.renderTest.state.guideFreshRanges = [[nextTimelineDay.start, nextTimelineDay.end, timelineClock]];
timelineScroller.scrollTop = 312;
node('modal').classList.add('hidden'); ctx.renderTest.tick();
assert.match(rolloverPage.innerHTML, new RegExp('data-guide-date="' + nextTimelineDay.date + '"'));
assert.equal(rolloverFocus, rolloverNew);
assert.equal(timelineScroller.scrollTop, 312);

// If the new day's data is still loading, the Today chip is a safe temporary
// focus and the selected channel is restored only after its data arrives.
const rolloverWait = pending(); let rolloverReady = false;
rolloverPage.querySelector = selector => (selector === '.gp.live' || selector === '.gp') && rolloverReady ? rolloverNew :
  selector === '.datebar .chip[data-day="0"]' ? rolloverChip : null;
rolloverPage.querySelectorAll = selector => selector === '.gp' && rolloverReady ? [rolloverNew] :
  selector === '.datebar .chip' ? [rolloverChip] : [];
ctx.API.source = { guide: () => rolloverWait.promise };
ctx.renderTest.state.guideRanges = []; ctx.renderTest.state.guideFreshRanges = [];
rolloverFocus = rolloverOld; ctx.renderTest.tick();
assert.equal(rolloverFocus, rolloverChip);
rolloverReady = true;
rolloverWait.resolve({ 1: [{ id: 1, channelId: 1, title: 'Uus päev', startAt: timelineClock - 30000, endAt: timelineClock + 30000 }] });
await drain();
assert.equal(rolloverFocus, rolloverNew);
const rolloverWaitAfterMove = pending(), sidebarFocus = {};
rolloverReady = false; rolloverFocus = rolloverOld;
ctx.API.source = { guide: () => rolloverWaitAfterMove.promise };
ctx.renderTest.state.guideRanges = []; ctx.renderTest.state.guideFreshRanges = [];
ctx.renderTest.tick(); assert.equal(rolloverFocus, rolloverChip);
rolloverFocus = sidebarFocus; rolloverReady = true;
rolloverWaitAfterMove.resolve({ 1: [{ id: 1, channelId: 1, title: 'Uus päev', startAt: timelineClock - 30000, endAt: timelineClock + 30000 }] });
await drain();
assert.equal(rolloverFocus, sidebarFocus);

// A historical day is an absolute date, not a permanently fixed relative
// offset. Keep the date, selected airing and horizontal position at midnight.
const keptDay = ctx.API.calendarDay(-2, timelineClock);
const historicalStart = keptDay.start + 9 * 3600000;
const historicalOld = { classList: { contains: name => name === 'gp' },
  getAttribute: name => name === 'data-ch' ? '1' : name === 'data-start' ? String(historicalStart) : null };
const historicalNew = { classList: { contains: () => false },
  getAttribute: name => name === 'data-ch' ? '1' : name === 'data-start' ? String(historicalStart) : null };
const historicalChip = { classList: { contains: name => name === 'chip' },
  getAttribute: name => name === 'data-day' ? '-2' : null };
rolloverPage.contains = item => item === historicalOld || item === historicalNew || item === historicalChip;
rolloverPage.querySelector = selector => selector === '.gp' ? historicalNew :
  selector === '.datebar .chip[data-day="-2"]' ? historicalChip : null;
rolloverPage.querySelectorAll = selector => selector === '.gp' ? [historicalNew] : [];
timelineScroller.getAttribute = name => name === 'data-guide-date' ? keptDay.date : null;
ctx.renderTest.state.guideDay = -1; rolloverFocus = historicalOld;
ctx.renderTest.state.guide = { 1: [{ id: 5, channelId: 1, title: 'Valitud saade', startAt: historicalStart, endAt: historicalStart + 3600000 }] };
ctx.renderTest.state.guideRanges = [[keptDay.start, keptDay.end]];
ctx.renderTest.state.guideFreshRanges = [[keptDay.start, keptDay.end, timelineClock]];
timelineScroller.scrollLeft = 437; timelineScroller.scrollTop = 245;
node('modal').classList.remove('hidden'); ctx.renderTest.tick();
assert.equal(ctx.renderTest.state.guideDay, -1);
assert.match(node('guide-preview').textContent, /Kuupäev on muutunud/);
node('modal').classList.add('hidden'); ctx.renderTest.tick();
assert.equal(ctx.renderTest.state.guideDay, -2);
assert.match(rolloverPage.innerHTML, new RegExp('data-guide-date="' + keptDay.date + '"'));
assert.equal(rolloverFocus, historicalNew);
assert.equal(timelineScroller.scrollLeft, 437);
assert.equal(timelineScroller.scrollTop, 245);
// The oldest available day ages out; clamp it without stealing sidebar focus.
const oldestDay = ctx.API.calendarDay(-14, timelineClock), agedOutDay = ctx.API.calendarDay(-15, timelineClock);
timelineScroller.getAttribute = name => name === 'data-guide-date' ? agedOutDay.date : null;
ctx.renderTest.state.guideDay = -14; rolloverFocus = sidebarFocus;
ctx.renderTest.state.guideRanges = [[oldestDay.start, oldestDay.end]];
ctx.renderTest.state.guideFreshRanges = [[oldestDay.start, oldestDay.end, timelineClock]];
ctx.renderTest.tick();
assert.equal(ctx.renderTest.state.guideDay, -14);
assert.match(rolloverPage.innerHTML, new RegExp('data-guide-date="' + oldestDay.date + '"'));
assert.equal(rolloverFocus, sidebarFocus);
ctx.FOCUS.get = oldRolloverGet; ctx.FOCUS.set = oldRolloverSet;
ctx.Date = Date;

// Entering an empty/loading guide starts at its selected date, not at the
// first date in the strip, which is two weeks older than today's schedule.
const selectedGuideDate = { offsetLeft: 0, offsetWidth: 100, getAttribute: name => name === 'data-day' ? '0' : null };
rolloverPage.querySelector = selector => selector === '.datebar .chip[data-day="0"]' ? selectedGuideDate : null;
rolloverPage.querySelectorAll = () => [];
ctx.renderTest.state.guideDay = 0; ctx.renderTest.state.guide = {};
ctx.renderTest.render.guide(true);
assert.equal(ctx.renderTest.state.pageFocus.guide, selectedGuideDate);
// Startup resumes only a still-available last channel and persists a new one
// after playback actually starts. A stale previous player's callback is ignored.
const startupStorage = new Map([['tvclient.last-channel', JSON.stringify(2)]]);
ctx.localStorage = { getItem: key => startupStorage.get(key) || null, setItem: (key, value) => startupStorage.set(key, value) };
ctx.renderTest.state.user = { name: 'Test', color: '#123' };
ctx.renderTest.state.continueWatching = [];
ctx.renderTest.state.channels = [{ id: 1, name: 'Üks' }, { id: 2, name: 'Kaks' }];
let startupStreamChannel, startupStarted;
ctx.API.source = { stream: ch => { startupStreamChannel = ch.id; return Promise.resolve({ url: 'https://example.test/live.m3u8' }); } };
ctx.PLAYER.play = (els, stream, name, color, error, sample, ended, started) => { startupStarted = started; return 'html5'; };
ctx.renderTest.openInitialView(); await drain();
assert.equal(ctx.renderTest.state.screen, 'player');
assert.equal(startupStreamChannel, 2);
startupStorage.set('tvclient.last-channel', JSON.stringify(1));
startupStarted();
assert.equal(JSON.parse(startupStorage.get('tvclient.last-channel')), 2);
ctx.renderTest.onKey('back');
startupStorage.set('tvclient.last-channel', JSON.stringify(1));
startupStarted();
assert.equal(JSON.parse(startupStorage.get('tvclient.last-channel')), 1);
startupStorage.set('tvclient.last-channel', JSON.stringify(99));
ctx.renderTest.openInitialView(); await drain();
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(ctx.renderTest.state.page, 'channels');

// Show loading until the player actually starts, not just until the stream URL
// arrives; a stale start callback must not erase a newer playback error.
const delayedPlayback = pending(); let playbackStarted;
ctx.API.source = { stream: () => delayedPlayback.promise };
ctx.PLAYER.play = (els, stream, name, color, error, sample, ended, started) => { playbackStarted = started; return 'hls.js'; };
ctx.renderTest.playChannel(ctx.renderTest.state.channels[0]);
assert.equal(node('player-msg').style.display, 'block');
assert.match(node('player-msg').textContent, /Laadin videot/);
delayedPlayback.resolve({ url: 'https://example.test/live.m3u8' }); await drain();
assert.equal(node('player-msg').style.display, 'block');
playbackStarted();
assert.equal(node('player-msg').style.display, 'none');
ctx.API.source = { stream: () => Promise.reject(new Error('Voo laadimine ebaõnnestus')) };
ctx.renderTest.playChannel(ctx.renderTest.state.channels[0]); await drain();
assert.match(node('player-msg').textContent, /ebaõnnestus/);
playbackStarted();
assert.equal(node('player-msg').style.display, 'block');
assert.match(node('player-msg').textContent, /ebaõnnestus/);

// Samsung's raw error constant is not a useful viewer-facing instruction.
// Protected and unprotected failures both retain an explicit retry action.
let actualPlayerError;
ctx.API.source = { stream: () => Promise.resolve({ url: 'https://example.test/protected.mpd', playready: 'https://example.test/license' }) };
ctx.PLAYER.play = (els, stream, name, color, error) => { actualPlayerError = error; return 'avplay'; };
ctx.renderTest.playChannel(ctx.renderTest.state.channels[0]); await drain();
actualPlayerError('PLAYER_ERROR_INVALID_OPERATION');
assert.match(node('player-msg').textContent, /Kaitstud videot/);
assert.match(node('player-msg').textContent, /Vajuta OK/);
assert.doesNotMatch(node('player-msg').textContent, /PLAYER_ERROR/);
ctx.API.source = { stream: () => Promise.resolve({ url: 'https://example.test/clear.m3u8' }) };
ctx.renderTest.playChannel(ctx.renderTest.state.channels[0]); await drain();
actualPlayerError('PLAYER_ERROR_INVALID_OPERATION');
assert.match(node('player-msg').textContent, /Videot ei õnnestunud/);
assert.match(node('player-msg').textContent, /Vajuta OK/);
assert.doesNotMatch(node('player-msg').textContent, /Kaitstud|PLAYER_ERROR/);

// A paired-account profile change must be sent to Telia and validated before
// the UI adopts the new user and reloads that user's channels.
ctx.renderTest.goLogin();
startupStorage.set('tvclient.mode', JSON.stringify('telia-pair'));
startupStorage.set('tvclient.last-channel', JSON.stringify(99));
const switchUsers = [{ id: '7', name: 'Esimene', color: '#111' }, { id: '8', name: 'Teine', color: '#222' }];
const oldProfileButton = { getAttribute: () => '0' }, newProfileButton = { getAttribute: () => '1' };
node('profile-row').children = [oldProfileButton, newProfileButton];
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'settings'; ctx.renderTest.state.user = switchUsers[0];
const switchConnection = pending(), switchValidation = pending();
let selectedUserRequest, validatedSwitchUser, switchedChannelLoads = 0, switchCheckCount = 0, strictSwitchCheck;
const switchSource = {
  users: () => Promise.resolve(switchUsers),
  availableChannels: () => { switchedChannelLoads++; return Promise.resolve([{ id: 1, type: 'channel', name: 'Test', number: 1 }]); },
  guide: () => Promise.resolve({ 1: [] })
};
ctx.API.source = switchSource;
ctx.PAIRING = { check: (product, user, finalized, strict) => { switchCheckCount++; selectedUserRequest = user; strictSwitchCheck = strict; return switchConnection.promise; } };
ctx.API.Telia.activatePairedCookieSession = user => { validatedSwitchUser = user; return switchValidation.promise; };
ctx.API.useTelia = () => { ctx.API.source = switchSource; };
ctx.renderTest.showProfiles(); await drain();
assert.equal(ctx.renderTest.state.screen, 'profiles');
newProfileButton.onclick(); await drain();
assert.equal(selectedUserRequest, 8);
assert.equal(strictSwitchCheck, true);
assert.equal(ctx.renderTest.state.user.id, '7');
assert.equal(switchedChannelLoads, 0);
switchConnection.resolve({ state: 'needs-cookie-validation', userId: 8 }); await drain();
assert.equal(validatedSwitchUser, 8);
assert.equal(ctx.renderTest.state.user.id, '7');
switchValidation.resolve(true); await drain();
assert.equal(ctx.renderTest.state.user.id, '8');
assert.equal(ctx.renderTest.state.screen, 'main');
assert.equal(switchedChannelLoads, 1);
ctx.renderTest.showProfiles(); await drain();
newProfileButton.onclick(); await drain();
assert.equal(switchCheckCount, 1); // The active profile does not need a second switch.
assert.equal(ctx.renderTest.state.screen, 'main');

// Back while a switch is in flight must discard its late success.
const cancelledSwitch = pending(); let cancelledValidationCalls = 0;
ctx.renderTest.state.user = switchUsers[0]; ctx.API.source = switchSource;
ctx.PAIRING.check = () => cancelledSwitch.promise;
ctx.API.Telia.activatePairedCookieSession = () => { cancelledValidationCalls++; return Promise.resolve(true); };
ctx.renderTest.showProfiles(); await drain(); newProfileButton.onclick(); await drain();
ctx.renderTest.onKey('back');
cancelledSwitch.resolve({ state: 'needs-cookie-validation', userId: 8 }); await drain();
assert.equal(ctx.renderTest.state.screen, 'login');
assert.equal(cancelledValidationCalls, 0);

// Failed session validation must not adopt the requested user or load channels.
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'settings'; ctx.renderTest.state.user = switchUsers[0];
ctx.API.source = switchSource;
ctx.PAIRING.check = () => Promise.resolve({ state: 'needs-cookie-validation', userId: 8 });
ctx.API.Telia.activatePairedCookieSession = () => Promise.reject(new Error('not-signed-in'));
const loadsBeforeFailedSwitch = switchedChannelLoads;
ctx.renderTest.showProfiles(); await drain(); newProfileButton.onclick(); await drain();
assert.equal(ctx.renderTest.state.user.id, '7');
assert.equal(switchedChannelLoads, loadsBeforeFailedSwitch);
assert.match(node('pairing-status').textContent, /Seanssi ei saanud kinnitada/);

// When Telia returns a bearer without identifying the selected user, do not
// accept it or generate a new pairing code; retry the same user explicitly.
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'settings'; ctx.renderTest.state.user = switchUsers[0];
ctx.API.source = switchSource;
let unconfirmedAttempts = 0, unconfirmedActivations = 0;
ctx.PAIRING.check = (product, user, finalized, strict) => {
  assert.equal(user, 8); assert.equal(strict, true); unconfirmedAttempts++;
  return Promise.resolve(unconfirmedAttempts === 1 ? { state: 'user-unconfirmed' } : { state: 'needs-cookie-validation', userId: 8 });
};
ctx.API.Telia.activatePairedCookieSession = () => { unconfirmedActivations++; return Promise.resolve(true); };
ctx.renderTest.showProfiles(); await drain(); newProfileButton.onclick(); await drain();
assert.equal(ctx.renderTest.state.user.id, '7');
assert.equal(unconfirmedActivations, 0);
assert.match(node('pairing-status').textContent, /ei kinnitanud valitud kasutajat/);
ctx.renderTest.retryPairing(); await drain();
assert.equal(unconfirmedAttempts, 2);
assert.equal(unconfirmedActivations, 1);
assert.equal(ctx.renderTest.state.user.id, '8');

// If the service requires a product choice during the switch, retain both the
// product and the desired user when the confirmation is retried.
ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'settings'; ctx.renderTest.state.user = switchUsers[0];
ctx.API.source = switchSource;
const productSwitchButton = { getAttribute: name => name === 'data-product' ? '0' : null };
node('pairing-products').querySelectorAll = selector => selector === '[data-product]' ? [productSwitchButton] : [];
let productSwitchCalls = [];
ctx.PAIRING.check = (product, user, finalized, strict) => {
  productSwitchCalls.push({ product, user, strict });
  if (!product) return Promise.resolve({ state: 'product-selection-needed', products: [{ code: 'service', alias: 'Kodu', limited: false }] });
  return Promise.resolve(productSwitchCalls.length === 2 ? { state: 'user-unconfirmed' } : { state: 'needs-cookie-validation', userId: 8 });
};
ctx.PAIRING.begin = () => { throw new Error('A profile retry must not start new pairing.'); };
ctx.renderTest.showProfiles(); await drain(); newProfileButton.onclick(); await drain();
assert.match(node('pairing-code').textContent, /Vali Telia teenus/);
productSwitchButton.onclick(); await drain();
assert.match(node('pairing-status').textContent, /ei kinnitanud valitud kasutajat/);
assert.equal(node('pairing-products').innerHTML, '');
ctx.renderTest.retryPairing(); await drain();
assert.deepEqual(productSwitchCalls, [
  { product: undefined, user: 8, strict: true },
  { product: 'service', user: 8, strict: true },
  { product: 'service', user: 8, strict: true }
]);
assert.equal(ctx.renderTest.state.user.id, '8');
// Changing content language invalidates cached guide days immediately and
// prevents an older in-flight response from restoring the previous language.
const savedLanguage = ctx.CONFIG.language, languageChannelLoad = pending(), oldLanguageGuide = pending();
const languageButton = { getAttribute: name => name === 'data-a' ? 'lang' : null };
const settingsPage = node('page-settings');
settingsPage.querySelectorAll = selector => selector === '.srow' ? [languageButton] : [];
settingsPage.querySelector = selector => selector === '[data-a="lang"]' ? languageButton : null;
ctx.CONFIG.language = 'et'; ctx.renderTest.state.screen = 'main'; ctx.renderTest.state.page = 'settings';
ctx.renderTest.state.channels = [{ id: 1, name: 'Kanal' }];
ctx.renderTest.state.guide = { 1: [{ id: 1, startAt: 100, endAt: 200, title: 'Vana keel' }] };
ctx.renderTest.state.guideRanges = [[100, 200]]; ctx.renderTest.state.guideFreshRanges = [[100, 200, Date.now()]];
let languageGuideCalls = 0;
ctx.API.source = { channels: () => languageChannelLoad.promise, guide: (channels, from) => ++languageGuideCalls === 1 ?
  oldLanguageGuide.promise : Promise.resolve({ 1: [{ id: 2, startAt: from + 100, endAt: from + 200, title: 'New language' }] }) };
const oldLanguageRequest = ctx.renderTest.loadGuide(100, 200);
ctx.renderTest.render.settings(); languageButton.onclick();
assert.equal(ctx.CONFIG.language, 'en');
assert.equal(ctx.renderTest.state.guide[1], undefined);
assert.equal(ctx.renderTest.state.guideRanges.length, 0);
oldLanguageGuide.resolve({ 1: [{ id: 1, startAt: 100, endAt: 200, title: 'Vana keel' }] });
await oldLanguageRequest;
assert.equal(ctx.renderTest.state.guide[1], undefined);
languageChannelLoad.resolve([{ id: 1, name: 'Kanal' }]); await drain();
assert.equal(ctx.renderTest.state.guide[1][0].title, 'New language');
ctx.CONFIG.language = savedLanguage;
console.log('PASS: catalogue/search races, guide dates, navigation and archive labels');
