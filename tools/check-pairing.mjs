// Pairing bootstrap checks do not contact Telia or create a user session.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const memory = new Map(), calls = [];
let behavior = async path => path.endsWith('/authentication/connection') ?
  { status: 202, body: { bearerToken: null } } :
  { status: 200, body: { token: 'https://tere.teliatv.ee/AB12CD34', image: 'data:image/png;base64,YQ==', expires: 2000000000 } };
const ctx = { Promise, Uint8Array, setTimeout, clearTimeout, CONFIG: { language: 'et', requestTimeoutMs: 1000 },
  crypto: { getRandomValues(bytes) { bytes.forEach((_, index) => { bytes[index] = index; }); return bytes; } },
  localStorage: { getItem: key => memory.get(key) || null, setItem: (key, value) => memory.set(key, value) },
  fetch: async (url, options) => {
    calls.push({ url, options });
    const r = await behavior(url, options);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
  } };
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../js/pairing.js', import.meta.url), 'utf8'), ctx);
const first = await ctx.PAIRING.begin();
assert.equal(first.code, 'AB12CD34');
assert.equal(first.expiresAt, 2000000000000);
assert.equal(calls.length, 2);
const [connection, pairing] = calls.map(call => new URLSearchParams(call.options.body));
assert.match(connection.get('serial'), /^[0-9a-f-]{36}$/);
assert.equal(pairing.get('serial'), connection.get('serial'));
assert.equal(pairing.get('pairingType'), 'app2stb');
assert.equal(connection.get('model'), 'tizen');
assert.equal(connection.get('rememberMe'), 'true');
assert.equal(calls[0].options.credentials, 'include');
assert.equal(calls[1].options.credentials, 'omit');
assert.equal(memory.size, 1); // only the random device ID, no QR/code/token
await ctx.PAIRING.begin();
assert.equal(new URLSearchParams(calls[2].options.body).get('serial'), connection.get('serial'));
// Missing secure randomness or blocked storage must fail before any network
// request, never substituting a weak or non-persistent device identifier.
const savedRandom = ctx.crypto, savedLocalStorage = ctx.localStorage, callsBeforeDeviceFailure = calls.length;
ctx.localStorage = { getItem: () => null, setItem() {} }; ctx.crypto = undefined;
await assert.rejects(ctx.PAIRING.begin(), /device-id-unavailable/);
ctx.crypto = savedRandom;
ctx.localStorage = { getItem: () => { throw new Error('storage denied'); }, setItem() {} };
await assert.rejects(ctx.PAIRING.begin(), /device-id-unavailable/);
ctx.localStorage = { getItem: () => null, setItem: () => { throw new Error('storage full'); } };
await assert.rejects(ctx.PAIRING.begin(), /device-id-unavailable/);
assert.equal(calls.length, callsBeforeDeviceFailure);
ctx.localStorage = savedLocalStorage;
behavior = async path => path.endsWith('/authentication/connection') ?
  { status: 202, body: { pushToken: 'synthetic-token' } } :
  { status: 200, body: { token: 'https://tere.teliatv.ee/AB12CD34', image: 'data:image/png;base64,YQ==', expires: 2000000000 } };
assert.equal((await ctx.PAIRING.begin()).pushToken, 'synthetic-token');
assert.equal(memory.size, 1); // The push token is not persisted.
behavior = async () => ({ status: 500, body: {} });
await assert.rejects(ctx.PAIRING.begin(), error => error.message === 'pairing-http-error' && error.status === 500);
behavior = async path => path.endsWith('/authentication/connection') ?
  { status: 200, body: { bearerToken: 'private' } } : { status: 200, body: {} };
const callsBeforeResume = calls.length;
assert.equal((await ctx.PAIRING.begin()).state, 'needs-validation');
assert.equal(calls.length, callsBeforeResume + 1); // no second connection or QR request
assert.equal(memory.size, 1); // no bearer persisted
// An authenticated resume may identify the current user. Carry it forward
// only if it belongs to the selected product and the wizard isn't active.
behavior = async () => ({ status: 200, body: { bearerToken: 'private', currentUserId: 7,
  products: [{ code: 'first', users: [{ id: 7, name: 'Vaataja' }] }] } });
assert.equal((await ctx.PAIRING.begin()).userId, 7);
behavior = async () => ({ status: 200, body: { bearerToken: 'private', currentUserId: 8,
  products: [{ code: 'first', users: [{ id: 7, name: 'Vaataja' }] }] } });
assert.equal((await ctx.PAIRING.begin()).userId, undefined);
behavior = async () => ({ status: 200, body: { bearerToken: 'private', currentUserId: 7, showDeviceBootWizard: true,
  products: [{ code: 'first', users: [{ id: 7, name: 'Vaataja' }] }] } });
assert.equal((await ctx.PAIRING.begin()).userId, undefined);
behavior = async () => ({ status: 200, body: { bearerToken: 'private', currentUserId: 0,
  products: [{ code: 'first', users: [{ id: 0, name: 'Null' }] }] } });
assert.equal((await ctx.PAIRING.begin()).userId, 0);
behavior = async () => ({ status: 202, body: { bearerToken: 'private', currentUserId: 7,
  products: [{ code: 'first', users: [{ id: 7, name: 'Vaataja' }] }] } });
assert.equal((await ctx.PAIRING.begin()).userId, undefined);
behavior = async path => path.endsWith('/authentication/connection') ?
  { status: 202, body: {} } : { status: 200, body: { token: 'https://example/abc', image: 'data:text/html;base64,YQ==', expires: 1 } };
await assert.rejects(ctx.PAIRING.begin(), /pairing-invalid-response/);
behavior = async () => ({ status: 202, body: { showDeviceBootWizard: true, bearerToken: null } });
assert.equal((await ctx.PAIRING.check()).state, 'pending');
// An unpaired boot wizard can also return 202 and product users. Keep waiting
// unless the wizard finished or the push service reported finalization.
behavior = async () => ({ status: 202, body: { showDeviceBootWizard: true, products: [
  { code: 'first', users: [{ id: 7, name: 'Vaataja' }] }] } });
assert.equal((await ctx.PAIRING.check()).state, 'pending');
assert.equal((await ctx.PAIRING.check(undefined, undefined, false)).state, 'pending');
const afterPushUsers = await ctx.PAIRING.check(undefined, undefined, true);
assert.equal(afterPushUsers.state, 'user-selection-needed');
assert.equal(afterPushUsers.users[0].id, 7);
behavior = async () => ({ status: 202, body: { products: [
  { code: 'first', users: [{ id: 7, name: 'Vaataja' }] }] } });
assert.equal((await ctx.PAIRING.check(undefined, undefined, true)).state, 'pending');
behavior = async () => ({ status: 202, body: { showDeviceBootWizard: false, products: [
  { code: 'first', users: [{ id: 7, name: 'Vaataja' }] }] } });
const selectableUsers = await ctx.PAIRING.check();
assert.equal(selectableUsers.state, 'user-selection-needed');
assert.equal(selectableUsers.users[0].name, 'Vaataja');
// A 202 with users and no credential can still follow a submitted user choice;
// it must not be interpreted as an authenticated session.
assert.equal((await ctx.PAIRING.check('first', 7)).state, 'user-selection-needed');
// A successful user choice can be authenticated by an HTTP-only cookie, but
// HTTP 200 alone is never proof: the caller must validate the users endpoint.
behavior = async () => ({ status: 200, body: { showDeviceBootWizard: false, currentUserId: 7, products: [
  { code: 'first', users: [{ id: 7, name: 'Vaataja' }] }] } });
const cookieCandidate = await ctx.PAIRING.check('first', 7);
assert.equal(cookieCandidate.state, 'needs-cookie-validation');
assert.equal(cookieCandidate.userId, 7);
const resumedCookie = await ctx.PAIRING.begin();
assert.equal(resumedCookie.state, 'needs-cookie-validation');
assert.equal(resumedCookie.userId, 7);
// After an invalid saved cookie, a deliberate retry can request a new code
// without suppressing bearer or product selection responses.
behavior = async path => path.endsWith('/authentication/connection') ?
  { status: 200, body: { currentUserId: 7, products: [{ code: 'first', users: [{ id: 7, name: 'Vaataja' }] }] } } :
  { status: 200, body: { token: 'https://tere.teliatv.ee/AB12CD34', image: 'data:image/png;base64,YQ==', expires: 2000000000 } };
assert.equal((await ctx.PAIRING.begin(true)).code, 'AB12CD34');
behavior = async () => ({ status: 200, body: { bearerToken: 'synthetic-bearer' } });
assert.equal((await ctx.PAIRING.begin(true)).state, 'needs-validation');
behavior = async () => ({ status: 202, body: { products: [
  { code: 'first', alias: 'Kodu' }, { code: 'second', alias: 'Muu' }] } });
assert.equal((await ctx.PAIRING.begin(true)).state, 'product-selection-needed');
behavior = async () => ({ status: 200, body: { currentUserId: 7, products: [
  { code: 'first', users: [{ id: 7, name: 'Vaataja' }] }] } });
assert.equal((await ctx.PAIRING.check('first', 7)).state, 'needs-cookie-validation');
behavior = async () => ({ status: 200, body: { showDeviceBootWizard: false, currentUserId: 8, products: [
  { code: 'first', users: [{ id: 7, name: 'Vaataja' }, { id: 8, name: 'Teine' }] }] } });
assert.equal((await ctx.PAIRING.check('first', 7)).state, 'user-selection-needed');
// A bearer must not override an explicit server response identifying a
// different current user from the one that was just selected.
behavior = async () => ({ status: 200, body: { bearerToken: 'private', showDeviceBootWizard: false, currentUserId: 8, products: [
  { code: 'first', users: [{ id: 7, name: 'Vaataja' }, { id: 8, name: 'Teine' }] }] } });
assert.equal((await ctx.PAIRING.check('first', 7)).state, 'user-selection-needed');
behavior = async () => ({ status: 200, body: { bearerToken: 'private', currentUserId: 8 } });
assert.equal((await ctx.PAIRING.check(undefined, 7)).state, 'pending');
assert.equal((await ctx.PAIRING.check(undefined, 7, false, true)).state, 'user-unconfirmed');
// A profile switch needs an explicit current-user confirmation; an otherwise
// valid bearer proves authentication but not which profile was selected.
behavior = async () => ({ status: 200, body: { bearerToken: 'private' } });
assert.equal((await ctx.PAIRING.check(undefined, 7, false, true)).state, 'user-unconfirmed');
behavior = async () => ({ status: 200, body: {} });
assert.equal((await ctx.PAIRING.check(undefined, 7, false, true)).state, 'user-unconfirmed');
behavior = async () => ({ status: 200, body: { bearerToken: 'private', currentUserId: 7 } });
assert.equal((await ctx.PAIRING.check(undefined, 7, false, true)).state, 'needs-validation');
behavior = async () => ({ status: 200, body: { showDeviceBootWizard: true, currentUserId: 7, products: [
  { code: 'first', users: [{ id: 7, name: 'Vaataja' }] }] } });
assert.equal((await ctx.PAIRING.check('first', 7)).state, 'pending');
behavior = async (path, options) => {
  const form = new URLSearchParams(options.body);
  assert.equal(form.get('useProduct'), 'first'); assert.equal(form.get('useUser'), '7');
  return { status: 200, body: { bearerToken: 'private' } };
};
assert.equal((await ctx.PAIRING.check('first', 7)).state, 'needs-validation');
await assert.rejects(ctx.PAIRING.check(undefined, -1), /pairing-invalid-user/);
behavior = async () => ({ status: 200, body: { bearerToken: null, products: [
  { code: 'first', alias: 'Kodu' }, { code: 'second', alias: 'Suvila', limitType: 'device' }] } });
const products = await ctx.PAIRING.check();
assert.equal(products.state, 'product-selection-needed');
assert.equal(products.products[0].alias, 'Kodu');
assert.equal(products.products[1].limited, true);
// The server may return the full service list after a service was chosen.
// Continue with the selected service instead of reopening the picker.
behavior = async () => ({ status: 202, body: { showDeviceBootWizard: false, products: [
  { code: 'first', users: [{ id: 7, name: 'Vaataja' }] }, { code: 'second', users: [{ id: 8, name: 'Muu' }] }] } });
const selectedServiceUsers = await ctx.PAIRING.check('first');
assert.equal(selectedServiceUsers.state, 'user-selection-needed');
assert.equal(selectedServiceUsers.users[0].id, 7);
behavior = async () => ({ status: 200, body: { bearerToken: 'private', products: [
  { code: 'first' }, { code: 'second' }] } });
assert.equal((await ctx.PAIRING.check('first', 7)).state, 'needs-validation');
behavior = async () => ({ status: 423, body: { products: [
  { code: 'first', limitType: 'device' }, { code: 'second' }] } });
assert.equal((await ctx.PAIRING.check('first')).state, 'limited');
behavior = async (path, options) => {
  assert.equal(new URLSearchParams(options.body).get('useProduct'), 'first');
  return { status: 202, body: { bearerToken: 'private', products: [{}] } };
};
assert.equal((await ctx.PAIRING.check('first')).state, 'needs-validation');
behavior = async () => ({ status: 423, body: { products: [
  { code: 'first', alias: 'Kodu' }, { code: 'second', alias: 'Suvila' }] } });
assert.equal((await ctx.PAIRING.check()).state, 'product-selection-needed');
assert.equal((await ctx.PAIRING.begin()).state, 'product-selection-needed');
behavior = async () => ({ status: 423, body: { products: [{ code: 'first', limitType: 'device' }] } });
assert.equal((await ctx.PAIRING.check()).state, 'limited');
assert.equal((await ctx.PAIRING.begin()).state, 'limited');
behavior = async () => ({ status: 200, body: { bearerToken: 'private', products: [{}] } });
assert.equal((await ctx.PAIRING.check()).state, 'needs-validation');
assert.equal((await ctx.PAIRING.check()).bearerToken, 'private');

// Push is optional and never sends a token to an untrusted or plaintext host.
// A notification only requests another connection check; it is not login proof.
const sockets = [], pushRequests = [], pushTimers = new Map(), pushIntervals = new Map();
let pushTimerId = 0, pushEvents = 0, pushConfig = { push: { websocketsUrl: 'ws://inet-push1.mw.elion.ee/ws/' } };
let resolvePushConfig = null;
class FakeSocket {
  constructor(address) { this.address = address; this.readyState = 1; this.sent = []; sockets.push(this); }
  send(value) { this.sent.push(value); }
  close() { this.readyState = 3; if (this.onclose) this.onclose(); }
}
const pc = { Promise, Uint8Array, CONFIG: { language: 'et', requestTimeoutMs: 1000 }, WebSocket: FakeSocket,
  setTimeout: (fn, delay) => { const id = ++pushTimerId; pushTimers.set(id, { fn, delay }); return id; },
  clearTimeout: id => pushTimers.delete(id),
  setInterval: (fn, delay) => { const id = ++pushTimerId; pushIntervals.set(id, { fn, delay }); return id; },
  clearInterval: id => pushIntervals.delete(id),
  fetch: (address, options) => {
    pushRequests.push({ address, options });
    return resolvePushConfig ? new Promise(resolve => { resolvePushConfig.resolve = resolve; }) :
      Promise.resolve({ ok: true, json: () => Promise.resolve(pushConfig) });
  } };
pc.window = pc; vm.createContext(pc);
vm.runInContext(readFileSync(new URL('../js/pairing.js', import.meta.url), 'utf8'), pc);
const drainPush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
let stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; });
await drainPush();
assert.equal(pushRequests[0].options.credentials, 'omit');
assert.match(pushRequests[0].address, /\/3\.1\/et\/constants\?ui=dtv-frontend$/);
assert.equal(sockets[0].address, 'wss://inet-push1.mw.elion.ee/ws/synthetic-token');
sockets[0].onopen();
assert.equal([...pushIntervals.values()][0].delay, 120000);
[...pushIntervals.values()][0].fn();
assert.deepEqual(JSON.parse(sockets[0].sent[0]), { type: 'heartbeat', token: 'synthetic-token' });
sockets[0].onmessage({ data: '{bad' });
sockets[0].onmessage({ data: JSON.stringify({ version: '3.0', event: 'unrelated' }) });
assert.equal(pushEvents, 0);
sockets[0].onmessage({ data: JSON.stringify({ version: '3.0', event: 'pairing.finalized' }) });
assert.equal(pushEvents, 1);
sockets[0].onmessage({ data: JSON.stringify([{ handler: 'unrelated' }, { handler: 'pairing.finalized', data: {} }]) });
assert.equal(pushEvents, 2);
sockets[0].close();
const reconnect = [...pushTimers.entries()].find(([, timer]) => timer.delay === 5000);
assert.ok(reconnect); pushTimers.delete(reconnect[0]); reconnect[1].fn();
assert.equal(sockets.length, 2);
sockets[1].onopen(); sockets[1].close();
const secondReconnect = [...pushTimers.entries()].find(([, timer]) => timer.delay === 10000);
assert.ok(secondReconnect); pushTimers.delete(secondReconnect[0]); secondReconnect[1].fn();
assert.equal(sockets.length, 3);
stopPush(); assert.equal(sockets[2].readyState, 3); assert.equal(pushIntervals.size, 0);
sockets[2].onmessage({ data: JSON.stringify({ version: '3.0', event: 'pairing.finalized' }) });
assert.equal(pushEvents, 2);
const beforeRejected = sockets.length;
pushConfig = { push: { websocketsUrl: 'ws://attacker.example/ws/' } };
stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; }); await drainPush();
assert.equal(sockets.length, beforeRejected); stopPush();
const beforeInvalid = pushRequests.length;
stopPush = pc.PAIRING.watchFinalization('invalid/token', () => { pushEvents++; }); await drainPush();
assert.equal(pushRequests.length, beforeInvalid); stopPush();
pushConfig = { push: { websocketsUrl: 'ws://inet-push1.mw.elion.ee/ws/' } };
resolvePushConfig = {};
stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; }); await drainPush();
const configTimeout = [...pushTimers.entries()].find(([, timer]) => timer.delay === 1000);
assert.ok(configTimeout); pushTimers.delete(configTimeout[0]); configTimeout[1].fn();
resolvePushConfig.resolve({ ok: true, json: () => Promise.resolve(pushConfig) }); await drainPush();
assert.equal(sockets.length, beforeRejected); stopPush();
resolvePushConfig = {};
stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; }); await drainPush();
stopPush(); resolvePushConfig.resolve({ ok: true, json: () => Promise.resolve(pushConfig) }); await drainPush();
assert.equal(sockets.length, beforeRejected);

// Transient constants failures must not disable pairing notifications for
// the remainder of the attempt. Retry with backoff and stop cleanly.
const originalPushFetch = pc.fetch;
resolvePushConfig = null;
let configAttempts = 0;
pc.fetch = () => {
  configAttempts++;
  if (configAttempts === 1) return Promise.reject(new TypeError('offline'));
  if (configAttempts === 2) return Promise.resolve({ ok: false });
  return Promise.resolve({ ok: true, json: () => Promise.resolve(pushConfig) });
};
stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; }); await drainPush();
let configRetry = [...pushTimers.entries()].find(([, timer]) => timer.delay === 5000);
assert.ok(configRetry); pushTimers.delete(configRetry[0]); configRetry[1].fn(); await drainPush();
configRetry = [...pushTimers.entries()].find(([, timer]) => timer.delay === 10000);
assert.ok(configRetry); pushTimers.delete(configRetry[0]); configRetry[1].fn(); await drainPush();
assert.equal(configAttempts, 3); assert.equal(sockets.length, beforeRejected + 1);
stopPush();
// A timeout schedules a retry even without AbortController. The late response
// of the timed-out request cannot open a second connection.
let resolveOldConfig, timeoutAttempts = 0;
pc.fetch = () => ++timeoutAttempts === 1 ? new Promise(resolve => { resolveOldConfig = resolve; }) :
  Promise.resolve({ ok: true, json: () => Promise.resolve(pushConfig) });
const beforeTimeoutRetry = sockets.length;
stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; }); await drainPush();
let timedConfig = [...pushTimers.entries()].find(([, timer]) => timer.delay === 1000);
assert.ok(timedConfig); pushTimers.delete(timedConfig[0]); timedConfig[1].fn();
configRetry = [...pushTimers.entries()].find(([, timer]) => timer.delay === 5000);
assert.ok(configRetry); pushTimers.delete(configRetry[0]); configRetry[1].fn(); await drainPush();
assert.equal(sockets.length, beforeTimeoutRetry + 1);
resolveOldConfig({ ok: true, json: () => Promise.resolve(pushConfig) }); await drainPush();
assert.equal(sockets.length, beforeTimeoutRetry + 1);
stopPush();
pc.fetch = () => Promise.reject(new TypeError('offline'));
stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; }); await drainPush();
assert.ok([...pushTimers.values()].some(timer => timer.delay === 5000));
stopPush(); assert.equal(pushTimers.size, 0);
pc.fetch = originalPushFetch;

// If secure WebSocket is unavailable, use only the service-advertised Telia
// long-poll endpoint over HTTPS. Reconnect to WebSocket and abort the fallback
// once it opens; neither stale responses nor cancellation may trigger login.
resolvePushConfig = null;
const longPolls = [];
class FakeLongPoll {
  constructor() { this.aborted = false; longPolls.push(this); }
  open(method, address) { this.method = method; this.address = address; }
  send() { this.sent = true; }
  abort() { this.aborted = true; if (this.onerror) this.onerror(); }
}
pc.XMLHttpRequest = FakeLongPoll;
pushConfig = { push: { websocketsUrl: 'ws://inet-push1.mw.elion.ee/ws/', longPollingUrl: 'http://inet-push1.mw.elion.ee/lp/' } };
const firstFallbackSocket = sockets.length, firstFallbackEvent = pushEvents;
stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; }); await drainPush();
const lostSocket = sockets[firstFallbackSocket]; lostSocket.onerror();
assert.equal(longPolls.length, 1);
assert.equal(longPolls[0].method, 'GET');
assert.equal(longPolls[0].address, 'https://inet-push1.mw.elion.ee/lp/synthetic-token');
assert.equal(longPolls[0].withCredentials, false); assert.equal(longPolls[0].timeout, 65000);
longPolls[0].status = 200; longPolls[0].responseText = JSON.stringify({ version: '3.0', event: 'pairing.finalized' });
longPolls[0].onload(); assert.equal(pushEvents, firstFallbackEvent + 1);
let nextLongPoll = [...pushTimers.entries()].find(([, timer]) => timer.delay === 1000);
assert.ok(nextLongPoll); pushTimers.delete(nextLongPoll[0]); nextLongPoll[1].fn();
assert.equal(longPolls.length, 2);
const socketRetry = [...pushTimers.entries()].find(([, timer]) => timer.delay === 5000);
assert.ok(socketRetry); pushTimers.delete(socketRetry[0]); socketRetry[1].fn();
const recoveredSocket = sockets.at(-1); recoveredSocket.onopen();
assert.equal(longPolls[1].aborted, true);
longPolls[1].status = 200; longPolls[1].responseText = JSON.stringify({ version: '3.0', event: 'pairing.finalized' });
longPolls[1].onload(); assert.equal(pushEvents, firstFallbackEvent + 1);
stopPush();

// A heartbeat can fail without an onclose event. Close that socket, enable
// the HTTPS fallback and schedule reconnect instead of waiting forever.
const heartbeatSocketIndex = sockets.length, heartbeatPollCount = longPolls.length;
stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; }); await drainPush();
const failedHeartbeat = sockets[heartbeatSocketIndex]; failedHeartbeat.onopen();
failedHeartbeat.send = () => { throw new Error('connection failed'); };
const heartbeatTick = [...pushIntervals.values()][0]; heartbeatTick.fn();
assert.equal(failedHeartbeat.readyState, 3);
assert.equal(longPolls.length, heartbeatPollCount + 1);
assert.ok([...pushTimers.values()].some(timer => timer.delay === 5000));
stopPush(); assert.equal(longPolls.at(-1).aborted, true);

// A WebSocket stuck connecting must not suppress the fallback forever, even
// if the older browser throws while closing the incomplete connection.
const stuckSocketIndex = sockets.length, beforeStuckPolls = longPolls.length;
stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; }); await drainPush();
const stuckSocket = sockets[stuckSocketIndex]; stuckSocket.readyState = 0;
stuckSocket.close = () => { throw new Error('not yet open'); };
const connectTimeout = [...pushTimers.entries()].find(([, timer]) => timer.delay === 15000);
assert.ok(connectTimeout); pushTimers.delete(connectTimeout[0]); connectTimeout[1].fn();
assert.equal(longPolls.length, beforeStuckPolls + 1);
assert.ok([...pushTimers.values()].some(timer => timer.delay === 5000));
stopPush(); assert.equal(longPolls.at(-1).aborted, true);

// The fallback also works without a WebSocket API and backs off on failures.
pc.WebSocket = undefined;
const noSocketFirst = longPolls.length;
stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; }); await drainPush();
assert.equal(longPolls.length, noSocketFirst + 1);
longPolls.at(-1).onerror();
nextLongPoll = [...pushTimers.entries()].find(([, timer]) => timer.delay === 5000);
assert.ok(nextLongPoll); pushTimers.delete(nextLongPoll[0]); nextLongPoll[1].fn();
assert.equal(longPolls.length, noSocketFirst + 2);
longPolls.at(-1).status = 200; longPolls.at(-1).responseText = JSON.stringify([{ handler: 'pairing.finalized' }]);
longPolls.at(-1).onload(); assert.equal(pushEvents, firstFallbackEvent + 2);
stopPush();
pushConfig = { push: { longPollingUrl: 'http://attacker.example/lp/' } };
const beforeBadLongPoll = longPolls.length;
stopPush = pc.PAIRING.watchFinalization('synthetic-token', () => { pushEvents++; }); await drainPush();
assert.equal(longPolls.length, beforeBadLongPoll); stopPush();

// A bearer only becomes active after the users endpoint validates it. It must
// never be sent to a configured non-Telia API or survive a cancelled login.
const apiCalls = [];
let apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
const ac = { Promise, Date, Intl, setTimeout, clearTimeout,
  CONFIG: { apiBase: 'https://api.teliatv.ee/dtv-api/', language: 'et', assetUi: 'tv-web',
    requestTimeoutMs: 1000, pinWrongCode: 'E_WRONG_PIN', pinLockedCode: 'E_PIN_LOCKED',
    versions: { users: '3.1', pin: '3.1' } },
  fetch: async (url, options) => { apiCalls.push({ url, options }); const r = await apiAnswer(url, options);
    return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.body }; } };
ac.window = ac; vm.createContext(ac);
vm.runInContext(readFileSync(new URL('../js/api.js', import.meta.url), 'utf8'), ac);
// Cookie-only pairing is accepted only after a credentialed request to the
// trusted paired API validates the selected user; stale validations cannot
// reactivate a session after cancellation.
assert.equal(await ac.API.Telia.activatePairedCookieSession(1), true);
assert.match(apiCalls.at(-1).url, /^https:\/\/inet-publicapi\.mw\.elion\.ee\/dtv-api\//);
assert.equal(apiCalls.at(-1).options.credentials, 'include');
assert.equal(apiCalls.at(-1).options.headers.Authorization, undefined);
await ac.API.Telia.users();
assert.match(apiCalls.at(-1).url, /^https:\/\/inet-publicapi\.mw\.elion\.ee\/dtv-api\//);
ac.API.Telia.clearPairedSession();
apiAnswer = async () => ({ status: 401, body: {} });
await assert.rejects(ac.API.Telia.activatePairedCookieSession(1), /not-signed-in/);
apiAnswer = async () => ({ status: 200, body: [{ id: 2, name: 'Muu' }] });
await assert.rejects(ac.API.Telia.activatePairedCookieSession(1), /pairing-user-mismatch/);
let finishCookieValidation;
apiAnswer = () => new Promise(resolve => { finishCookieValidation = resolve; });
const pendingCookieValidation = ac.API.Telia.activatePairedCookieSession(1);
for (let i = 0; i < 4 && !finishCookieValidation; i++) await Promise.resolve();
ac.API.Telia.clearPairedSession();
finishCookieValidation({ status: 200, body: [{ id: 1, name: 'Test' }] });
await assert.rejects(pendingCookieValidation, /pairing-cancelled/);
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.activatePairedCookieSession(1);
let finishOldCookieRequest;
apiAnswer = () => new Promise(resolve => { finishOldCookieRequest = resolve; });
const oldCookieRequest = ac.API.Telia.users();
for (let i = 0; i < 4 && !finishOldCookieRequest; i++) await Promise.resolve();
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.activatePairedCookieSession(1);
finishOldCookieRequest({ status: 401, body: {} });
await assert.rejects(oldCookieRequest, /not-signed-in/);
await ac.API.Telia.users();
assert.match(apiCalls.at(-1).url, /^https:\/\/inet-publicapi\.mw\.elion\.ee\/dtv-api\//);
apiAnswer = async () => ({ status: 403, body: {} });
await assert.rejects(ac.API.Telia.packets(), /http-403/);
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.users();
assert.match(apiCalls.at(-1).url, /^https:\/\/inet-publicapi\.mw\.elion\.ee\/dtv-api\//);
apiAnswer = async () => ({ status: 401, body: {} });
await assert.rejects(ac.API.Telia.users(), /not-signed-in/);
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.users();
assert.match(apiCalls.at(-1).url, /^https:\/\/api\.teliatv\.ee\/dtv-api\//);
assert.equal(await ac.API.Telia.activatePairedSession('secret'), true);
assert.equal(apiCalls.at(-1).options.headers.Authorization, 'Bearer secret');
await ac.API.Telia.users();
assert.equal(apiCalls.at(-1).options.headers.Authorization, 'Bearer secret');
assert.match(apiCalls.at(-1).url, /^https:\/\/inet-publicapi\.mw\.elion\.ee\/dtv-api\//);
ac.CONFIG.apiBase = 'https://example.com/dtv-api/';
await ac.API.Telia.users();
assert.match(apiCalls.at(-1).url, /^https:\/\/inet-publicapi\.mw\.elion\.ee\/dtv-api\//);
apiAnswer = async () => ({ status: 204 });
assert.equal((await ac.API.Telia.validatePin('1234')).ok, true);
assert.equal(apiCalls.at(-1).options.headers.Authorization, 'Bearer secret');
assert.equal(new URLSearchParams(apiCalls.at(-1).options.body).get('pin'), '1234');
assert.match(apiCalls.at(-1).url, /^https:\/\/inet-publicapi\.mw\.elion\.ee\/dtv-api\//);
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
ac.API.Telia.clearPairedSession();
await ac.API.Telia.validatePin('1234');
assert.equal(apiCalls.at(-1).options.headers.Authorization, undefined);
await ac.API.Telia.users();
assert.equal(apiCalls.at(-1).options.headers.Authorization, undefined);
assert.match(apiCalls.at(-1).url, /^https:\/\/example\.com\/dtv-api\//);
ac.CONFIG.apiBase = 'https://api.teliatv.ee/dtv-api/';
apiAnswer = async () => ({ status: 401, body: {} });
await assert.rejects(ac.API.Telia.activatePairedSession('secret'), /not-signed-in/);
apiAnswer = async () => ({ status: 200, body: [] });
await assert.rejects(ac.API.Telia.activatePairedSession('secret'), /pairing-no-users/);
let finishRequest;
apiAnswer = () => new Promise(resolve => { finishRequest = resolve; });
const waiting = ac.API.Telia.activatePairedSession('secret');
for (let i = 0; i < 4 && !finishRequest; i++) await Promise.resolve();
ac.API.Telia.clearPairedSession();
finishRequest({ status: 200, body: [{ id: 1, name: 'Test' }] });
await assert.rejects(waiting, /pairing-cancelled/);
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.users();
assert.equal(apiCalls.at(-1).options.headers.Authorization, undefined);
await ac.API.Telia.activatePairedSession('secret');
apiAnswer = async () => ({ status: 401, body: {} });
assert.equal((await ac.API.Telia.validatePin('1234')).failed, true);
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.users();
assert.equal(apiCalls.at(-1).options.headers.Authorization, undefined);
// A forbidden packet, PIN or video request can mean missing permission. It
// must not silently destroy an otherwise valid paired session.
await ac.API.Telia.activatePairedSession('secret');
apiAnswer = async () => ({ status: 403, body: {} });
await assert.rejects(ac.API.Telia.packets(), /http-403/);
assert.equal((await ac.API.Telia.validatePin('1234')).failed, true);
ac.CONFIG.versions.playback = '3.0';
await assert.rejects(ac.API.Telia.stream({ id: 7 }), /http-403/);
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.users();
assert.equal(apiCalls.at(-1).options.headers.Authorization, 'Bearer secret');

// A timed-out request can still finish on an older TV without AbortController.
// Its late 401 must not silently clear an otherwise active paired session.
const savedRequestTimeout = ac.CONFIG.requestTimeoutMs;
ac.CONFIG.requestTimeoutMs = 20;
let finishTimedOutUsers;
apiAnswer = () => new Promise(resolve => { finishTimedOutUsers = resolve; });
const timedOutUsers = ac.API.Telia.users();
await assert.rejects(timedOutUsers, /request-timeout/);
finishTimedOutUsers({ status: 401, body: {} });
for (let i = 0; i < 12; i++) await Promise.resolve();
ac.CONFIG.requestTimeoutMs = savedRequestTimeout;
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.users();
assert.equal(apiCalls.at(-1).options.headers.Authorization, 'Bearer secret');
ac.CONFIG.requestTimeoutMs = 20;
let finishTimedOutPin;
apiAnswer = () => new Promise(resolve => { finishTimedOutPin = resolve; });
assert.equal((await ac.API.Telia.validatePin('1234')).failed, true);
finishTimedOutPin({ status: 401, body: {} });
for (let i = 0; i < 12; i++) await Promise.resolve();
ac.CONFIG.requestTimeoutMs = savedRequestTimeout;
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.users();
assert.equal(apiCalls.at(-1).options.headers.Authorization, 'Bearer secret');

// A delayed 401 from a previous session cannot clear a newly validated
// session, even if Telia returned the same bearer string again.
let finishOldUsers;
apiAnswer = () => new Promise(resolve => { finishOldUsers = resolve; });
const oldUsers = ac.API.Telia.users();
const oldUsersResult = assert.rejects(oldUsers, /not-signed-in/);
for (let i = 0; i < 10 && !finishOldUsers; i++) await Promise.resolve();
ac.API.Telia.clearPairedSession();
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.activatePairedSession('secret');
finishOldUsers({ status: 401, body: {} }); await oldUsersResult;
await ac.API.Telia.users();
assert.equal(apiCalls.at(-1).options.headers.Authorization, 'Bearer secret');

let finishBeforeReactivation;
apiAnswer = () => new Promise(resolve => { finishBeforeReactivation = resolve; });
const beforeReactivation = ac.API.Telia.users();
const beforeReactivationResult = assert.rejects(beforeReactivation, /not-signed-in/);
for (let i = 0; i < 10 && !finishBeforeReactivation; i++) await Promise.resolve();
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.activatePairedSession('secret');
finishBeforeReactivation({ status: 401, body: {} }); await beforeReactivationResult;
await ac.API.Telia.users();
assert.equal(apiCalls.at(-1).options.headers.Authorization, 'Bearer secret');

// PIN validation uses a separate request path and needs the same protection.
let finishOldPin;
apiAnswer = () => new Promise(resolve => { finishOldPin = resolve; });
const oldPin = ac.API.Telia.validatePin('1234');
for (let i = 0; i < 10 && !finishOldPin; i++) await Promise.resolve();
ac.API.Telia.clearPairedSession();
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.activatePairedSession('secret');
finishOldPin({ status: 401, body: {} });
assert.equal((await oldPin).failed, true);
await ac.API.Telia.users();
assert.equal(apiCalls.at(-1).options.headers.Authorization, 'Bearer secret');

// A queued or in-flight playback from an older account must not issue play or
// stop requests using the newly activated account's bearer.
ac.CONFIG.streamPreference = ['hls'];
let finishOldPlay;
const accountChangeStart = apiCalls.length;
apiAnswer = url => url.endsWith('/play') ? new Promise(resolve => { finishOldPlay = resolve; }) :
  Promise.resolve({ status: 200, body: [{ id: 1, name: 'Test' }] });
const firstOldPlay = ac.API.Telia.stream({ id: 7 });
const firstOldPlayResult = assert.rejects(firstOldPlay, /playback-cancelled/);
for (let i = 0; i < 20 && !finishOldPlay; i++) await Promise.resolve();
const queuedOldPlay = ac.API.Telia.stream({ id: 8 });
const queuedOldPlayResult = assert.rejects(queuedOldPlay, /playback-cancelled/);
ac.API.Telia.clearPairedSession();
apiAnswer = async url => url.endsWith('/stop') ? { status: 204 } : url.endsWith('/play') ?
  { status: 200, body: { playable: { streams: [{ type: 'hls', sources: ['https://example.test/live.m3u8'] }] } } } :
  { status: 200, body: [{ id: 1, name: 'Test' }] };
await ac.API.Telia.activatePairedSession('new-secret');
finishOldPlay({ status: 200, body: { playable: { streams: [{ type: 'hls', sources: ['https://example.test/old.m3u8'] }] } } });
await firstOldPlayResult; await queuedOldPlayResult;
const accountChangeCalls = apiCalls.slice(accountChangeStart);
assert.equal(accountChangeCalls.filter(call => call.url.endsWith('/play')).length, 1);
assert.equal(accountChangeCalls.filter(call => call.url.endsWith('/stop')).length, 0);
const currentAccountStream = await ac.API.Telia.stream({ id: 7 });
await currentAccountStream.release();
assert.equal(apiCalls.at(-1).options.headers.Authorization, 'Bearer new-secret');
assert.ok(apiCalls.at(-1).url.endsWith('/stop'));

const priorAccountStream = await ac.API.Telia.stream({ id: 9 });
let finishQueueBlocker;
apiAnswer = url => url.endsWith('/play') ? new Promise(resolve => { finishQueueBlocker = resolve; }) :
  Promise.resolve({ status: 200, body: [{ id: 1, name: 'Test' }] });
const queueBlocker = ac.API.Telia.stream({ id: 10 });
const queueBlockerResult = assert.rejects(queueBlocker, /playback-cancelled/);
for (let i = 0; i < 20 && !finishQueueBlocker; i++) await Promise.resolve();
const stopCallsBeforeSwitch = apiCalls.filter(call => call.url.endsWith('/stop')).length;
const queuedOldStop = priorAccountStream.release();
ac.API.Telia.clearPairedSession();
apiAnswer = async () => ({ status: 200, body: [{ id: 1, name: 'Test' }] });
await ac.API.Telia.activatePairedSession('third-secret');
finishQueueBlocker({ status: 200, body: { playable: { streams: [{ type: 'hls', sources: ['https://example.test/old.m3u8'] }] } } });
await queueBlockerResult; await queuedOldStop;
assert.equal(apiCalls.filter(call => call.url.endsWith('/stop')).length, stopCallsBeforeSwitch);
console.log('PASS: pairing bootstrap, identity, pending state and bearer validation');
