import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../js/player.js', import.meta.url), 'utf8');
let finishDestroy, hlsStarts = 0, releases = 0, started = 0, videoPlayCalls = 0, instance;
const timers = new Map(); let timerId = 0;
const video = { style: {}, paused: false, currentTime: 20, duration: 100, seekable: { length: 0 },
  pause() { this.paused = true; }, load() {}, removeAttribute() {}, getAttribute() { return null; },
  play() { videoPlayCalls++; this.paused = false; return Promise.resolve(); } };
const els = { video, canvas: { style: {} } };
class Hls {
  static isSupported() { return true; }
  static Events = { MANIFEST_PARSED: 'manifest', ERROR: 'error' };
  constructor() { hlsStarts++; }
  on() {} loadSource() {} attachMedia() {} destroy() {}
}
class Shaka {
  static isBrowserSupported() { return true; }
  constructor() {
    instance = this;
    this.config = {};
    this.tracks = [];
    this.files = [];
    this.selections = [];
    this.visible = false;
  }
  addEventListener(name, callback) { this[name] = callback; }
  attach(element) { assert.equal(element, video); return Promise.resolve(); }
  configure(config) { Object.assign(this.config, config); }
  getNetworkingEngine() { return { registerRequestFilter: fn => { this.filter = fn; } }; }
  load(url, start) { this.url = url; this.start = start; return this.loadGate || Promise.resolve(); }
  getTextTracks() { return this.tracks.map(t => this.activeId === t.id ? { ...t, active: true } : { ...t }); }
  selectTextTrack(track) {
    if (!this.tracks.some(t => t.id === track.id)) return;
    this.selections.push(track); this.activeId = track.id;
  }
  isTextTrackVisible() { return this.visible; }
  setTextTrackVisibility(visible) {
    this.visible = visible;
    if (!visible) this.activeId = undefined;
    else if (this.activeId === undefined && this.tracks[0]) this.activeId = this.tracks[0].id;
  }
  addTextTrackAsync(url, language, kind, mimeType) {
    this.files.push({ url, language, kind, mimeType });
    return new Promise((resolve, reject) => {
      this.finishFile = track => { this.tracks = this.tracks.concat(track); resolve(track); };
      this.failFile = reject;
    });
  }
  destroy() { return new Promise(resolve => { finishDestroy = resolve; }); }
}
const shaka = { Player: Shaka, config: { AutoShowText: { NEVER: 0 } }, polyfill: { installAll() {} }, net: { NetworkingEngine: { RequestType: { LICENSE: 1 } } } };
const win = { Hls, shaka, webapis: { avplay: {} } };
const ctx = vm.createContext({ window: win, Promise, setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => timers.delete(id),
  setInterval: () => 1, clearInterval() {}, document: { documentElement: { classList: { remove() {}, add() {} } } } });
vm.runInContext(source, ctx);
const stages = [];
const stream = { url: 'https://example.test/a.mpd', widevine: 'https://example.test/license', startPositionMs: 5000,
  onShakaStage: stage => stages.push(stage) };
assert.equal(win.PLAYER.play(els, stream, '', '', null, false, null, () => started++), 'shaka');
for (let i = 0; i < 12; i++) await Promise.resolve();
assert.equal(instance.url, stream.url);
assert.equal(instance.start, 5);
assert.equal(instance.config.drm.servers['com.widevine.alpha'], stream.widevine);
let request = {}; instance.filter(1, request); assert.equal(request.allowCrossSiteCredentials, true);
request = {}; instance.filter(2, request); assert.equal(request.allowCrossSiteCredentials, undefined);
assert.deepEqual(stages, ['start', 'license']);
assert.equal(instance.config.preferredTextLanguage, undefined);
assert.deepEqual(instance.selections, []);
assert.deepEqual(instance.files, []);
video.onplaying(); assert.equal(started, 1);
video.duration = Infinity; video.currentTime = 150;
video.seekable = { length: 1, start: () => 100, end: () => 300 };
assert.equal(win.PLAYER.progress(els), 0.25, 'protected catch-up must show progress for an unbounded seekable stream');
assert.equal(win.PLAYER.seekBy(els, 50), true);
assert.equal(win.PLAYER.progress(els), 0.5);
video.duration = 100; video.currentTime = 20; video.seekable = { length: 0 };
assert.equal(win.PLAYER.togglePause(els), 'paused');
assert.equal(video.paused, true);
const next = { url: 'https://example.test/b.m3u8', type: 'hls', release: () => { releases++; } };
assert.equal(win.PLAYER.play(els, next), 'pending');
instance.filter(1, {});
assert.deepEqual(stages, ['start', 'license'], 'late license filters must not report another request');
assert.equal(hlsStarts, 0, 'new playback must await old player teardown');
win.PLAYER.stop(els);
finishDestroy();
for (let i = 0; i < 12; i++) await Promise.resolve();
assert.equal(hlsStarts, 0, 'cancelled pending playback must not start');
assert.equal(releases, 1, 'cancelled stream must be released');

// A normal channel change starts only after destruction, preserving a pause
// requested while the new channel was waiting to start.
assert.equal(win.PLAYER.play(els, stream), 'shaka');
for (let i = 0; i < 12; i++) await Promise.resolve();
video.onplaying();
assert.equal(win.PLAYER.play(els, { url: 'https://example.test/c.m3u8', type: 'hls' }), 'pending');
assert.equal(win.PLAYER.setPaused(els, true), 'paused');
assert.equal(hlsStarts, 0);
finishDestroy();
for (let i = 0; i < 20; i++) await Promise.resolve();
assert.equal(hlsStarts, 1, 'new playback must start after teardown');
video.onplaying();
assert.equal(video.paused, true, 'queued pause must survive the channel change');
console.log('PASS: Widevine setup, archive start, pause and asynchronous cancellation');

const drain = () => new Promise(resolve => setImmediate(resolve));
const english = { id: 1, language: 'en', kind: 'subtitles' };
const estonian = { id: 2, originalLanguage: 'est', language: 'und', kind: 'subtitles' };
const captions = { id: 3, language: 'et-EE', kind: 'captions', roles: ['caption'] };
const file = { url: 'https://example.test/subs.srt', mimeType: 'text/srt', language: 'et' };
async function startFilm(tracks, files) {
  const events = [], errors = [];
  const vod = { ...stream, preferEstonianSubtitles: true, subtitleTracks: files, onShakaStage: stage => events.push(stage) };
  const before = videoPlayCalls;
  assert.equal(win.PLAYER.play(els, vod, '', '', error => errors.push(error)), 'shaka');
  const engine = instance;
  let finishLoad;
  engine.loadGate = new Promise(resolve => { finishLoad = resolve; });
  engine.tracks = tracks;
  await drain();
  assert.equal(engine.config.drm.servers['com.widevine.alpha'], vod.widevine);
  assert.equal(engine.config.preferredTextLanguage, 'et');
  assert.equal(engine.config.autoShowText, 0);
  assert.equal(engine.config.streaming.ignoreTextStreamFailures, true);
  assert.deepEqual(events, ['start']);
  assert.deepEqual(engine.files, [], 'external subtitles must wait for the manifest');
  assert.equal(win.PLAYER.subtitleOptions(), null, 'options are only available after load');
  assert.deepEqual(engine.selections, []);
  finishLoad();
  await drain();
  assert.equal(videoPlayCalls, before + 1, 'video starts independently of optional subtitles');
  assert.deepEqual(errors, []);
  return { engine, events, errors };
}
async function stopFilm() {
  win.PLAYER.stop(els);
  finishDestroy();
  await drain();
}

let film = await startFilm([english, captions, estonian], [file]);
assert.deepEqual(film.engine.selections, [estonian]);
assert.equal(film.engine.visible, true);
assert.deepEqual(film.engine.files, [], 'prefer the equivalent manifest track over sideloading it');
assert.deepEqual(film.events, ['start', 'subtitle-manifest']);
await stopFilm();

film = await startFilm([english, captions], [file]);
assert.deepEqual(film.engine.files, [{ url: file.url, language: 'et', kind: 'subtitles', mimeType: 'text/srt' }]);
assert.deepEqual(film.events, ['start']);
const added = { ...estonian, id: 4 };
film.engine.finishFile(added);
await drain();
assert.deepEqual(film.engine.selections, [added]);
assert.equal(film.engine.visible, true);
assert.deepEqual(film.events, ['start', 'subtitle-file']);
await stopFilm();

film = await startFilm([english, captions], []);
assert.deepEqual(film.engine.selections, [captions]);
assert.equal(film.engine.visible, true);
await stopFilm();

film = await startFilm([english], []);
assert.deepEqual(film.events, ['start', 'subtitle-none']);
assert.deepEqual(film.engine.selections, []);
assert.equal(film.engine.visible, false);
await stopFilm();

film = await startFilm([], [file]);
film.engine.failFile(Error('subtitle failed'));
await drain();
assert.deepEqual(film.events, ['start', 'subtitle-error']);
assert.deepEqual(film.errors, []);
assert.equal(video.paused, false);
await stopFilm();

film = await startFilm([], [file]);
assert.equal(win.PLAYER.play(els, next), 'pending');
film.engine.finishFile(added);
await drain();
assert.deepEqual(film.engine.selections, []);
assert.deepEqual(film.events, ['start'], 'an old subtitle request must not update the next channel');
assert.equal(film.engine.visible, false);
finishDestroy();
await drain();
console.log('PASS: VOD subtitle selection, optional sidecar failure and late-result cancellation');

const options = () => Array.from(win.PLAYER.subtitleOptions());
const selected = () => options().filter(o => o.selected).map(o => o.id);
film = await startFilm([english, captions, estonian], [file]);
const en = options().find(o => o.language === 'en').id;
assert.deepEqual(selected(), [options().find(o => o.language === 'et' && !o.label).id]);
assert.equal(await win.PLAYER.selectSubtitle(en), true);
assert.deepEqual(selected(), [en]);
assert.equal(film.engine.activeId, english.id);
assert.equal(film.events.at(-1), 'subtitle-manual');
assert.equal(await win.PLAYER.selectSubtitle('off'), true);
assert.deepEqual(selected(), ['off']);
assert.equal(film.events.at(-1), 'subtitle-off');
film.engine.activeId = captions.id; film.engine.visible = true;
assert.equal(options().find(o => o.selected).language, 'et-ee', 'selected reflects the actual player, including external changes');
assert.equal(await win.PLAYER.selectSubtitle('unknown-id'), false);
await stopFilm();
assert.equal(win.PLAYER.subtitleOptions(), null);
assert.equal(await win.PLAYER.selectSubtitle(en), false);

// Two requests for a file in flight share an import. A newer manual
// choice wins even when Shaka registers the earlier file after the click.
film = await startFilm([english], [file, { ...file }]);
const fileId = options().find(o => o.label === 'eraldi fail').id;
assert.equal(options().length, 3, 'identical file metadata has one option');
const pending = win.PLAYER.selectSubtitle(fileId);
assert.equal(film.engine.files.length, 1);
assert.equal(await win.PLAYER.selectSubtitle('off'), true);
film.engine.finishFile(added);
assert.equal(await pending, false);
await drain();
assert.deepEqual(selected(), ['off']);
assert.deepEqual(film.events, ['start', 'subtitle-off']);
assert.equal(options().length, 3, 'an imported sidecar has one stable option');
assert.equal(await win.PLAYER.selectSubtitle(fileId), true);
assert.deepEqual(selected(), [fileId]);
assert.equal(film.engine.files.length, 1);
await stopFilm();

const mislabeled = { ...estonian, language: 'et', label: 'English' };
const qhi = { id: 5, language: 'qhi', kind: 'subtitles' };
film = await startFilm([mislabeled, qhi], []);
assert.equal(film.engine.activeId, qhi.id, 'do not auto-select conflicting English metadata; qhi is Estonian SDH');
assert.equal(options().find(o => o.selected).language, 'et');
assert.match(options().find(o => o.selected).label, /vaegkuuljatele/);
assert.ok(options().some(o => o.label === 'English'), 'retain conflicting track for explicit choice');
assert.equal(await win.PLAYER.selectSubtitle(fileId), false, 'stale ids cannot select a track in the next episode');
await stopFilm();

film = await startFilm([english, { ...english, id: 6, label: 'https://private.test/sub' }], []);
assert.deepEqual(selected(), ['off']);
assert.doesNotMatch(JSON.stringify(options()), /private|https:/);
assert.equal(new Set(options().filter(o => o.language === 'en').map(o => o.label)).size, 2);
const nextEnglish = options().filter(o => o.language === 'en')[1];
assert.equal(await win.PLAYER.selectSubtitle(nextEnglish.id), true);
assert.equal(film.engine.activeId, 6);
await stopFilm();
console.log('PASS: manual subtitle language, visibility, track identity and concurrent sidecar choices');
