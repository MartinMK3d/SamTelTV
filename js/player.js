/* Video playback. On a Samsung TV the TV's own player (AVPlay) plays Telia's
   stream and gets the PlayReady licence from the address Telia gives
   (DrmLinks.playready). Nothing is decrypted by this app. In a browser, or with
   the sample data, a moving test picture is shown instead. */
(function (global) {
  'use strict';

  var avplay = null;
  var testTimer = null;
  var testFrame = null;
  var generation = 0;
  var pauseCommandSerial = 0;
  var releaseStream = null;
  var hlsPlayer = null;
  var shakaPlayer = null;
  var filmSubtitles = null;
  var shakaCleanup = Promise.resolve();
  var shakaCleanupPending = false;
  var shakaCleanupFailed = false;
  var startupTimer = null;
  var pauseOnStartup = false;
  var startupSeek = null;
  var nativeSeek = null;
  var nativeLive = false;
  var htmlLive = false;
  var nativeOperation = null, nativeClosePending = null, deferredNativeStart = null;

  function closeNative(player) {
    try { if (/^(READY|PLAYING|PAUSED)$/.test(player.getState())) player.stop(); } catch (e) { /* close still needed */ }
    try { player.close(); } catch (e) { /* already closed */ }
  }

  // A cancelled seek must finish before AVPlay can be closed or reused.
  function nativeSeekTo(player, target, onSuccess, onError) {
    var operation = { player: player };
    nativeOperation = operation;
    function finish(callback, error) {
      if (nativeOperation !== operation) return;
      nativeOperation = null;
      if (nativeClosePending === player) {
        nativeClosePending = null;
        closeNative(player);
        var start = deferredNativeStart; deferredNativeStart = null;
        if (start) start();
      } else callback(error);
    }
    try {
      player.seekTo(target, function () { finish(onSuccess); }, function (error) { finish(onError, error); });
    } catch (e) {
      if (nativeOperation === operation) nativeOperation = null;
      throw e;
    }
  }

  function finishNativeSeek(job, failed) {
    if (job !== nativeSeek || job.run !== generation) return;
    nativeSeek = null;
    // Samsung disallows other AVPlay API calls during seekTo. Apply the last
    // requested playback state only after its callback has returned control.
    if (job.pauseRequested && Player.setPaused(job.els, job.paused, job.pauseError) === 'unavailable' && job.pauseError) {
      job.pauseError();
    }
    if (job.run !== generation) return;
    if (failed) { if (job.onError) job.onError(); }
    else if (job.onDone) job.onDone();
  }

  // AVPlay seeks complete asynchronously. Keep one in flight and combine
  // repeated remote presses against the requested position, not stale time.
  function runNativeSeek(job) {
    var target = job.target;
    nativeSeekTo(job.player, target, function () {
      if (job !== nativeSeek || job.run !== generation) return;
      if (job.target !== target) {
        // A live DVR window can slide while AVPlay is seeking. Only query it
        // after the previous seek callback and clamp the queued target again.
        var latest = job.live && nativeLiveRange(job.player);
        if (latest) {
          job.start = latest.start; job.end = latest.end;
          job.min = latest.start + 1; job.max = latest.end - 1;
          job.target = Math.max(job.min, Math.min(job.max, job.target));
        }
        if (job.target === target) { finishNativeSeek(job, false); return; }
        try { runNativeSeek(job); }
        catch (e) { finishNativeSeek(job, true); }
      } else finishNativeSeek(job, false);
    }, function () {
      finishNativeSeek(job, true);
    });
  }

  function clearStartupTimer() {
    if (startupTimer !== null) { clearTimeout(startupTimer); startupTimer = null; }
  }
  function applyStartupSeek(els) {
    var pending = startupSeek; startupSeek = null;
    if (!pending) return;
    if (!pending.seconds) { if (pending.onDone) pending.onDone(); return; }
    if (!Player.seekBy(els, pending.seconds, pending.onDone, pending.onError) && pending.onError) pending.onError();
  }

  function hasAvPlay() {
    return !!(global.webapis && global.webapis.avplay);
  }

  function selectEstonianTranslation(engine) {
    // A visible HLS subtitle track may already be chosen by the stream.
    // Otherwise prefer the Estonian translation, not the accessibility track.
    if (engine.subtitleTrack >= 0) return;
    var tracks = engine.subtitleTracks || [], chosen = -1;
    tracks.forEach(function (track, index) {
      var attrs = track.attrs || {}, language = track.lang || track.language || attrs.LANGUAGE || '';
      var description = [track.name || '', attrs.CHARACTERISTICS || ''].join(' ');
      var accessibility = /transcribes-spoken-dialog|describes-music-and-sound|hearing|vaegkuul|sdh/i.test(description);
      if (/^(et|est|et-ee)$/i.test(language) && !accessibility && chosen < 0) chosen = index;
    });
    if (chosen >= 0) { engine.subtitleTrack = chosen; engine.subtitleDisplay = true; }
  }

  // Shaka returns fresh track objects on each call. A sideloaded file also
  // appears in getTextTracks(); identify it by its Shaka ID after adding it.
  function selectFilmSubtitles(engine, stream, run) {
    var files = [];
    (stream.subtitleTracks || []).forEach(function (source) {
      var duplicate = files.some(function (entry) {
        var previous = entry.source;
        return previous.url === source.url && previous.language === source.language &&
          previous.accessibility === source.accessibility && previous.label === source.label;
      });
      if (!duplicate) files.push({ source: source });
    });
    var revision = 0;
    function report(stage) {
      if (run === generation && stream.onShakaStage) stream.onShakaStage(stage);
    }
    function language(code) {
      if (!code || !/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i.test(code)) return 'und';
      return code.toLowerCase().replace(/^(est|qhi)(?=-|$)/, 'et');
    }
    function describe(id, info, track, file, visible) {
      var original = language(info.originalLanguage), lang = language(info.language);
      if (lang === 'und') lang = original;
      var label = typeof info.label === 'string' ? info.label.trim() : '';
      if (/[\\/:@?=#\x00-\x1f]/.test(label) || label.length > 70) label = '';
      var accessible = info.accessibility || info.accessibilityPurpose || info.kind === 'captions' ||
        /^qhi$/i.test(info.language) || /^qhi$/i.test(info.originalLanguage) ||
        /caption|hearing|vaegkuul|sdh/i.test([label, (info.roles || []).join(' ')].join(' '));
      var details = [label];
      if (accessible) details.push('vaegkuuljatele');
      if (info.forced) details.push('sundsubtiitrid');
      if (file) details.push('eraldi fail');
      // Do not silently choose a track when the service's labels disagree.
      var et = /^et(?:-|$)/.test(lang) && (original === 'und' || /^et(?:-|$)/.test(original)) &&
        !/\b(english|inglise|en|eng|russian|vene|ru|rus|finnish|soome|fi|fin)\b|русский/i.test(label);
      return { id: id, language: lang, label: details.filter(Boolean).join(' · '),
        selected: !!(visible && track && track.active), track: track, file: file, estonian: et, regular: !accessible && !info.forced };
    }
    function choices() {
      var tracks = engine.getTextTracks(), visible = engine.isTextTrackVisible();
      var options = tracks.filter(function (track) {
        return !files.some(function (file) { return file.trackId === track.id; });
      }).map(function (track) { return describe('m' + run + '-' + track.id, track, track, null, visible); });
      files.forEach(function (file, i) {
        var added = tracks.find(function (track) { return track.id === file.trackId; });
        options.push(describe('f' + run + '-' + i, file.source, added, file, visible));
      });
      return options;
    }
    function options() {
      var available = choices(), names = {};
      var result = available.map(function (item) {
        var key = item.language + '|' + item.label;
        names[key] = (names[key] || 0) + 1;
        var label = item.label;
        if (names[key] > 1) label = (label ? label + ' · ' : '') + 'rada ' + names[key];
        return { id: item.id, language: item.language, label: label, selected: item.selected };
      });
      result.unshift({ id: 'off', language: '', label: 'Väljas', selected: !engine.isTextTrackVisible() });
      return result;
    }
    async function select(id, automatic) {
      var request;
      function current() { return run === generation && request === revision; }
      try {
        var item = id === 'off' ? null : choices().find(function (candidate) { return candidate.id === id; });
        if (!item && id !== 'off') return false;
        request = ++revision;
        if (id === 'off') {
          engine.setTextTrackVisibility(false);
          if (engine.isTextTrackVisible()) return false;
          report(automatic ? 'subtitle-none' : 'subtitle-off');
          return true;
        }
        var track = item.track;
        if (!track) {
          var file = item.file, source = file.source;
          if (!file.loading) {
            file.loading = engine.addTextTrackAsync(source.url, item.language, source.accessibility ? 'captions' : 'subtitles', source.mimeType)
              .then(function (added) { file.trackId = added.id; return added; })
              .catch(function (error) { file.loading = null; throw error; });
          }
          track = await file.loading;
          if (!current()) return false;
        }
        // Turning visibility on without an active track can select a default.
        // Set the exact stream first, then verify what Shaka actually activated.
        engine.selectTextTrack(track);
        engine.setTextTrackVisibility(true);
        var active = engine.isTextTrackVisible() && engine.getTextTracks().some(function (t) { return t.id === track.id && t.active; });
        report(active ? (automatic ? (item.file ? 'subtitle-file' : 'subtitle-manifest') : 'subtitle-manual') : 'subtitle-error');
        return !!active;
      } catch (e) {
        if (current()) report('subtitle-error');
        return false;
      }
    }
    filmSubtitles = { options: options, select: select };
    try {
      var eligible = choices().filter(function (item) { return item.estonian; });
      var preferred = eligible.find(function (item) { return item.regular; }) || eligible[0];
      select(preferred ? preferred.id : 'off', true);
    } catch (e) { report('subtitle-error'); }
  }

  function hlsFilmSubtitles(engine, stream, run) {
    var known = [], manual = false, disabled = false;
    function languageOf(track) {
      return track.lang || track.language || (track.attrs && track.attrs.LANGUAGE) || 'und';
    }
    function tracks() {
      return engine.allSubtitleTracks && engine.allSubtitleTracks.length ? engine.allSubtitleTracks : engine.subtitleTracks || [];
    }
    function idFor(track) {
      if (known.indexOf(track) < 0) known.push(track);
      return 'hls-' + run + '-' + known.indexOf(track);
    }
    return {
      options: function () {
        var active = engine.subtitleDisplay && (engine.subtitleTracks || [])[engine.subtitleTrack];
        return [{ id: 'off', language: '', label: '', selected: !active }].concat(tracks().map(function (track) {
          var language = languageOf(track);
          var label = track.name || '';
          if (typeof label !== 'string' || /:\/\//.test(label)) label = '';
          if (/^qhi$/i.test(language)) { language = 'et'; label = 'Vaegkuuljatele'; }
          return { id: idFor(track), language: language, label: label, selected: active === track };
        }));
      },
      select: function (id) {
        if (run !== generation) return Promise.resolve(false);
        var off = id === 'off';
        if (off) { engine.subtitleDisplay = false; engine.subtitleTrack = -1; }
        else {
          var track = tracks().find(function (item) { return idFor(item) === id; });
          if (!track) return Promise.resolve(false);
          if (!engine.setSubtitleOption(track)) return Promise.resolve(false);
          engine.subtitleDisplay = true;
        }
        manual = true; disabled = off;
        if (stream.onShakaStage) stream.onShakaStage(off ? 'subtitle-off' : 'subtitle-manual');
        return Promise.resolve(true);
      },
      updated: function () {
        if (manual) {
          if (disabled && engine.subtitleTrack >= 0) engine.subtitleTrack = -1;
          return;
        }
        var group = engine.subtitleTracks || [];
        var estonian = group.filter(function (track) { return /^(et|est)(-|$)|^qhi$/i.test(languageOf(track)); });
        var choice = estonian.find(function (track) {
          return !/^qhi$/i.test(languageOf(track)) && !/transcribes-spoken-dialog|describes-music-and-sound|hearing|vaegkuul|sdh/i.test(
            [track.name, track.attrs && track.attrs.CHARACTERISTICS].join(' '));
        }) || estonian[0];
        var index = choice ? group.indexOf(choice) : -1;
        if (engine.subtitleTrack !== index) engine.subtitleTrack = index;
        engine.subtitleDisplay = !!choice;
      }
    };
  }

  function nativeLiveRange(player) {
    try {
      var value = player.getStreamingProperty('GET_LIVE_DURATION');
      var parts = typeof value === 'string' ? value.split('|') : [];
      if (parts.length === 2 && /^\d+(?:\.\d+)?$/.test(parts[0]) && /^\d+(?:\.\d+)?$/.test(parts[1])) {
        var start = Math.ceil(Number(parts[0])), end = Math.floor(Number(parts[1]));
        if (isFinite(start) && isFinite(end) && end - start > 2) return { start: start, end: end };
      }
    } catch (e) { /* Some recording streams expose no live DVR range. */ }
    return null;
  }

  function nativeLivePosition(player, stream) {
    var range = nativeLiveRange(player);
    if (range) return Math.max(range.start + 1, range.end - 1000);
    var max = stream.liveMaxPositionMs;
    return typeof max === 'number' && isFinite(max) && max > 0 ? Math.max(1, max - 1000) : null;
  }

  function stopTest() {
    if (testTimer) { clearInterval(testTimer); testTimer = null; }
  }

  function drawTest(canvas, label, color) {
    var ctx = canvas.getContext('2d');
    var w = canvas.width, h = canvas.height, t = 0;
    stopTest();
    function frame() {
      t += 1;
      var g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#1B012C');
      g.addColorStop(0.5 + 0.4 * Math.sin(t / 40), color || '#5E0092');
      g.addColorStop(1, '#0B0012');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      for (var i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.fillStyle = 'rgba(255,255,255,' + (0.04 + i * 0.01) + ')';
        var r = 120 + i * 90 + 30 * Math.sin((t + i * 20) / 30);
        ctx.arc(w * 0.7, h * 0.45, r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = 'rgba(251,240,255,0.9)';
      ctx.font = '600 72px sans-serif';
      ctx.fillText(label || '', 120, h * 0.45);
      ctx.font = '36px sans-serif';
      ctx.fillStyle = 'rgba(251,240,255,0.6)';
      ctx.fillText('Näidispilt — päris pilt tuleb Telia teenusest', 120, h * 0.45 + 70);
    }
    frame();
    testFrame = frame;
    testTimer = setInterval(frame, 50);
  }

  function playAvPlay(els, stream, onError, onEnded, onStarted) {
    var p = global.webapis.avplay;
    var run = generation;
    function fail(e) {
      if (run !== generation) return;
      Player.stop(els);
      onError && onError((e && e.message) || String(e));
    }
    try {
      p.open(stream.url);
      // Own the player before preparation so Back can close a pending stream.
      avplay = p;
      document.documentElement.classList.add('native-video');
      p.setDisplayRect(0, 0, 1920, 1080);
      p.setListener({
        onerror: fail,
        oncurrentplaytime: function () {
          if (run !== generation) return;
          clearStartupTimer();
          if (pauseOnStartup) {
            pauseOnStartup = false;
            try { p.pause(); } catch (e) { fail(e); return; }
          }
          applyStartupSeek(els);
          if (onStarted) onStarted();
        },
        ondrmevent: function (type, data) {
          if (data && data.name === 'DrmError') fail(new Error('Telia videolitsentsi ei õnnestunud saada.'));
        },
        onstreamcompleted: function () {
          if (run !== generation) return;
          Player.stop(els);
          if (onEnded) onEnded();
        }
      });
      if (run !== generation) return;
      // Register DRM callbacks before configuring DRM, so an event emitted
      // during setup cannot be lost. AVPlay is still in IDLE after open().
      if (stream.playready) {
        p.setDrm('PLAYREADY', 'SetProperties', JSON.stringify({
          LicenseServer: stream.playready, DeleteLicenseAfterUse: true
        }));
      }
      if (run !== generation) return;
      p.prepareAsync(function () {
        if (run !== generation) return;
        try {
          var startPosition = stream.livePause ? nativeLivePosition(p, stream) : stream.startPositionMs;
          if (startPosition > 0) {
            nativeSeekTo(p, startPosition, function () {
              if (run === generation) { try { p.play(); } catch (e) { fail(e); } }
            }, fail);
          } else p.play();
        } catch (e) { fail(e); }
      }, fail);
    } catch (e) {
      fail(e);
    }
  }

  var Player = {
    subtitleOptions: function () {
      try { return filmSubtitles ? filmSubtitles.options() : null; }
      catch (e) { return null; }
    },
    selectSubtitle: async function (id) {
      try { return filmSubtitles ? await filmSubtitles.select(id) : false; }
      catch (e) { return false; }
    },
    // stream: {url, playready} from Telia, or null for the test picture.
    play: function (els, stream, label, color, onError, sampleData, onEnded, onStarted) {
      Player.stop(els);
      // Shaka detaches media asynchronously. Do not attach a new source to
      // the shared video element until the previous player has finished.
      if (shakaCleanupPending) {
        var deferredRun = generation;
        releaseStream = stream && stream.release;
        pauseOnStartup = !!(stream && stream.startPaused);
        startupTimer = setTimeout(function () {
          if (deferredRun !== generation) return;
          Player.stop(els);
          if (onError) onError('Eelmise video sulgemine võttis liiga kaua aega.');
        }, 15000);
        shakaCleanup.then(function () {
          if (deferredRun !== generation) return;
          var queuedPause = pauseOnStartup, queuedSeek = startupSeek;
          clearStartupTimer();
          if (shakaCleanupFailed) {
            Player.stop(els);
            if (onError) onError('Eelmise video sulgemine ebaõnnestus. Taaskäivita rakendus.');
            return;
          }
          releaseStream = null; // Ownership passes to the new play call.
          if (stream) stream.startPaused = queuedPause;
          Player.play(els, stream, label, color, onError, sampleData, onEnded, onStarted);
          if (queuedSeek && queuedSeek.seconds && !Player.seekBy(els, queuedSeek.seconds, queuedSeek.onDone, queuedSeek.onError) && queuedSeek.onError) queuedSeek.onError();
        });
        return 'pending';
      }
      if (shakaCleanupFailed) {
        if (stream && stream.release) { try { Promise.resolve(stream.release()).catch(function () {}); } catch (e) {} }
        if (onError) onError('Eelmise video sulgemine ebaõnnestus. Taaskäivita rakendus.');
        return 'unavailable';
      }
      var reportedStarted = false;
      function reportStarted() {
        if (reportedStarted) return;
        reportedStarted = true;
        if (onStarted) onStarted();
      }
      releaseStream = stream && stream.release;
      pauseOnStartup = !!(stream && stream.startPaused);
      els.canvas.style.display = 'none';
      els.video.style.display = 'none';
      // On Tizen 5.5 the monitor's AVPlay crashes on some Telia DASH
      // manifests. MSE/EME with Widevine plays these streams on that device.
      if (stream && stream.url && hasAvPlay() &&
          (stream.widevine || (!stream.playready && stream.type === 'multiformat_dash'))) {
        var shakaRun = generation, shaka = global.shaka;
        if (stream.onShakaStage) stream.onShakaStage('start');
        htmlLive = !!stream.livePause;
        els.video.style.display = 'block';
        function failShaka() {
          if (shakaRun !== generation) return;
          Player.stop(els);
          if (onError) onError('Video esitamine ebaõnnestus. Proovi uuesti.');
        }
        startupTimer = setTimeout(failShaka, 30000);
        els.video.onplaying = function () {
          if (shakaRun !== generation) return;
          clearStartupTimer();
          if (pauseOnStartup) { pauseOnStartup = false; try { els.video.pause(); } catch (e) { failShaka(); return; } }
          applyStartupSeek(els);
          reportStarted();
        };
        els.video.onended = function () {
          if (shakaRun !== generation || !els.video.ended) return;
          Player.stop(els); if (onEnded) onEnded();
        };
        try {
          if (!shaka) throw new Error('player unavailable');
          shaka.polyfill.installAll();
          if (!shaka.Player.isBrowserSupported()) throw new Error('unsupported');
          var engine = new shaka.Player(); shakaPlayer = engine;
          engine.addEventListener('error', function (event) {
            if (event.detail && event.detail.severity === 2) failShaka();
          });
          Promise.resolve(engine.attach(els.video)).then(function () {
            if (shakaRun !== generation) return;
            if (stream.preferEstonianSubtitles) engine.configure({ preferredTextLanguage: 'et',
              autoShowText: shaka.config.AutoShowText.NEVER, streaming: { ignoreTextStreamFailures: true } });
            if (stream.widevine) engine.configure({ drm: { servers: { 'com.widevine.alpha': stream.widevine } } });
            engine.getNetworkingEngine().registerRequestFilter(function (type, request) {
              if (type === shaka.net.NetworkingEngine.RequestType.LICENSE) {
                request.allowCrossSiteCredentials = true;
                if (shakaRun === generation && stream.onShakaStage) stream.onShakaStage('license');
              }
            });
            var position = stream.startPositionMs;
            return engine.load(stream.url, typeof position === 'number' && isFinite(position) && position > 0 ? position / 1000 : null);
          }).then(function () {
            if (shakaRun !== generation) return;
            var started = els.video.play();
            if (started && started.catch) started.catch(failShaka);
            if (stream.preferEstonianSubtitles) selectFilmSubtitles(engine, stream, shakaRun);
          }).catch(failShaka);
        } catch (e) { failShaka(); return 'unavailable'; }
        return 'shaka';
      }
      // Protected streams require the television's native DRM player.
      if (stream && (stream.playready || stream.widevine) && !hasAvPlay()) {
        Player.stop(els);
        onError && onError('Kaitstud video vaatamiseks ava rakendus Samsungi teleris.');
        return 'unavailable';
      }
      if (stream && stream.url && hasAvPlay() && (stream.playready || stream.widevine || stream.type !== 'hls')) {
        if (stream.widevine && !stream.playready) {
          Player.stop(els);
          onError && onError('Selle voo PlayReady litsents pole saadaval.');
          return 'unavailable';
        }
        nativeLive = !!stream.livePause;
        var nativeRun = generation;
        startupTimer = setTimeout(function () {
          if (nativeRun !== generation) return;
          Player.stop(els);
          onError && onError('Video käivitamine võttis liiga kaua aega. Proovi uuesti.');
        }, 30000);
        if (nativeClosePending) {
          deferredNativeStart = function () { if (nativeRun === generation) playAvPlay(els, stream, onError, onEnded, reportStarted); };
        } else playAvPlay(els, stream, onError, onEnded, reportStarted);
        return 'avplay';
      }
      if (stream && stream.url) {
        // Clear HLS through MSE avoids the TV's direct-HLS playback path.
        htmlLive = !!stream.livePause;
        els.video.style.display = 'block';
        var run = generation;
        function failVideo(message) {
          if (run !== generation) return;
          Player.stop(els);
          onError && onError(message);
        }
        els.video.onerror = function () {
          // A queued error from the previous resource can reach this new
          // handler after load() has cleared the element's error state.
          if (!els.video.error) return;
          failVideo('Video esitamine ebaõnnestus.');
        };
        els.video.onended = function () {
          // The same video element is reused. A queued event from the previous
          // source can be delivered to the new handler after a channel change.
          if (run !== generation || !els.video.ended) return;
          Player.stop(els);
          if (onEnded) onEnded();
        };
        els.video.onplaying = function () {
          if (run !== generation) return;
          clearStartupTimer();
          if (pauseOnStartup) {
            pauseOnStartup = false;
            try { els.video.pause(); } catch (e) { failVideo('Video peatamine ebaõnnestus.'); return; }
          }
          applyStartupSeek(els);
          reportStarted();
        };
        startupTimer = setTimeout(function () {
          failVideo('Video käivitamine võttis liiga kaua aega. Proovi uuesti.');
        }, 30000);
        var subtitles;
        function startVideo() {
          if (run !== generation) return;
          if (subtitles) filmSubtitles = subtitles;
          try {
            var started = els.video.play();
            if (started && started.catch) started.catch(function () {
              failVideo('Video käivitamine ebaõnnestus.');
            });
          } catch (e) { failVideo('Video käivitamine ebaõnnestus.'); }
        }
        if (stream.type === 'hls' && global.Hls && global.Hls.isSupported()) {
          try {
            var engine = new global.Hls({ enableWorker: false, lowLatencyMode: false,
              backBufferLength: 30, maxBufferLength: 30, maxMaxBufferLength: 60,
              liveSyncDurationCount: 3, maxLiveSyncPlaybackRate: 1,
              startPosition: stream.startPositionMs == null ? -1 : stream.startPositionMs / 1000 });
            hlsPlayer = engine;
            if (stream.preferEstonianSubtitles) subtitles = hlsFilmSubtitles(engine, stream, run);
            if (global.Hls.Events.SUBTITLE_TRACKS_UPDATED) {
              engine.on(global.Hls.Events.SUBTITLE_TRACKS_UPDATED, function () {
                // HLS.js can clear the track during the update itself; choose
                // after it has finished changing the active subtitle group.
                setTimeout(function () {
                  if (run !== generation || hlsPlayer !== engine) return;
                  try {
                    if (subtitles) subtitles.updated(); else selectEstonianTranslation(engine);
                  } catch (e) { /* video still plays */ }
                }, 0);
              });
            }
            engine.on(global.Hls.Events.MANIFEST_PARSED, startVideo);
            engine.on(global.Hls.Events.ERROR, function (event, data) {
              if (data && data.fatal) failVideo('HLS video laadimine ebaõnnestus.');
            });
            engine.loadSource(stream.url);
            engine.attachMedia(els.video);
            return 'hls.js';
          } catch (e) { failVideo('HLS mängija käivitamine ebaõnnestus.'); return 'unavailable'; }
        }
        if (stream.startPositionMs > 0) {
          els.video.onloadedmetadata = function () {
            els.video.onloadedmetadata = null;
            if (run !== generation) return;
            try { els.video.currentTime = stream.startPositionMs / 1000; startVideo(); }
            catch (e) { failVideo('Saate algusesse liikumine ebaõnnestus.'); }
          };
          els.video.src = stream.url;
        } else { els.video.src = stream.url; startVideo(); }
        return 'html5';
      }
      if (!sampleData) return 'unavailable';
      els.video.style.display = 'none';
      els.canvas.style.display = 'block';
      drawTest(els.canvas, label, color);
      reportStarted();
      return 'test';
    },
    stop: function (els) {
      generation++;
      filmSubtitles = null;
      if (shakaPlayer) {
        var oldShaka = shakaPlayer; shakaPlayer = null; shakaCleanupPending = true;
        try { shakaCleanup = Promise.resolve(oldShaka.destroy()); }
        catch (e) { shakaCleanup = Promise.reject(e); }
        shakaCleanup = shakaCleanup.then(function () { shakaCleanupPending = false; }, function () {
          shakaCleanupPending = false; shakaCleanupFailed = true;
        });
      }
      pauseCommandSerial++;
      nativeSeek = null;
      nativeLive = false;
      htmlLive = false;
      deferredNativeStart = null;
      clearStartupTimer();
      pauseOnStartup = false;
      startupSeek = null;
      if (hlsPlayer) {
        var engine = hlsPlayer; hlsPlayer = null;
        try { engine.destroy(); } catch (e) { /* continue local/native cleanup */ }
      }
      if (releaseStream) {
        var release = releaseStream; releaseStream = null;
        try { Promise.resolve(release()).catch(function () {}); } catch (e) { /* local player still closes */ }
      }
      stopTest();
      testFrame = null;
      document.documentElement.classList.remove('native-video');
      if (avplay) {
        var p = avplay; avplay = null;
        if (nativeOperation && nativeOperation.player === p) nativeClosePending = p;
        else closeNative(p);
      }
      if (els && els.video) {
        els.video.onerror = null;
        els.video.onended = null;
        els.video.onplaying = null;
        els.video.onloadedmetadata = null;
        try { els.video.pause(); els.video.removeAttribute('src'); els.video.load(); } catch (e) { /* ignore */ }
      }
    },
    setPaused: function (els, paused, onError) {
      var command = ++pauseCommandSerial;
      // Keep the latest command while preparation is pending. The player must
      // start normally so startup errors remain observable, then pause once.
      if (startupTimer !== null) {
        pauseOnStartup = paused;
        return paused ? 'paused' : 'playing';
      }
      if (nativeSeek) {
        nativeSeek.paused = paused; nativeSeek.pauseRequested = true;
        nativeSeek.pauseError = onError;
        return paused ? 'paused' : 'playing';
      }
      if (avplay) {
        try {
          var state = avplay.getState();
          if (paused && state === 'PLAYING') avplay.pause();
          else if (!paused && state === 'PAUSED') avplay.play();
          return paused ? 'paused' : 'playing';
        } catch (e) { return 'unavailable'; }
      }
      var video = els && els.video;
      if (video && (shakaPlayer || hlsPlayer || video.getAttribute('src') || video.srcObject)) {
        try {
          if (paused && !video.paused) video.pause();
          else if (!paused && video.paused) {
            var run = generation;
            var started = video.play();
            if (started && started.catch) started.catch(function () {
              if (run === generation && command === pauseCommandSerial && onError) onError();
            });
          }
          return paused ? 'paused' : 'playing';
        } catch (e) { return 'unavailable'; }
      }
      if (testFrame) {
        if (paused && testTimer) stopTest();
        else if (!paused && !testTimer) testTimer = setInterval(testFrame, 50);
        return paused ? 'paused' : 'playing';
      }
      return 'unavailable';
    },
    togglePause: function (els, onError) {
      if (startupTimer !== null) return Player.setPaused(els, !pauseOnStartup, onError);
      if (nativeSeek) return Player.setPaused(els, !nativeSeek.paused, onError);
      if (avplay) {
        try { return Player.setPaused(els, avplay.getState() === 'PLAYING', onError); }
        catch (e) { return 'unavailable'; }
      }
      var video = els && els.video;
      if (video && (shakaPlayer || hlsPlayer || video.getAttribute('src') || video.srcObject)) return Player.setPaused(els, !video.paused, onError);
      return Player.setPaused(els, !!testTimer, onError);
    },
    seekBy: function (els, seconds, onDone, onError) {
      if (!isFinite(seconds) || !seconds) return false;
      // During preparation even AVPlay's getState/getDuration are unsafe.
      // Remember the total requested movement and apply it once playback starts.
      if (startupTimer !== null) {
        if (!startupSeek) startupSeek = { seconds: 0 };
        startupSeek.seconds = Math.max(-86400, Math.min(86400, startupSeek.seconds + seconds));
        startupSeek.onDone = onDone; startupSeek.onError = onError;
        return true;
      }
      if (avplay) {
        try {
          if (nativeSeek) {
            nativeSeek.target = Math.max(nativeSeek.min, Math.min(nativeSeek.max, nativeSeek.target + seconds * 1000));
            nativeSeek.onDone = onDone; nativeSeek.onError = onError;
            return true;
          }
          var state = avplay.getState(), range = nativeLive && nativeLiveRange(avplay);
          var duration = range ? range.end - range.start : avplay.getDuration(), current = avplay.getCurrentTime();
          if (!/^(PLAYING|PAUSED)$/.test(state) || !isFinite(duration) || duration <= 2 || !isFinite(current)) return false;
          // AVPlay does not accept exactly the start or end boundary.
          var start = range ? range.start : 0, end = range ? range.end : duration;
          nativeSeek = { player: avplay, els: els, run: generation, start: start, end: end,
            min: start + 1, max: end - 1,
            live: nativeLive,
            paused: state === 'PAUSED', pauseRequested: false,
            target: Math.max(start + 1, Math.min(end - 1, current + seconds * 1000)), onDone: onDone, onError: onError };
          try { runNativeSeek(nativeSeek); } catch (e) { nativeSeek = null; return false; }
          return true;
        } catch (e) { return false; }
      }
      var video = els && els.video;
      if (!video || !isFinite(video.currentTime)) return false;
      try {
        var ranges = video.seekable, start, end;
        if (ranges && ranges.length) {
          start = ranges.start(0); end = ranges.end(ranges.length - 1);
        } else if (isFinite(video.duration) && video.duration > 0) {
          start = 0; end = video.duration;
        } else return false;
        if (!isFinite(start) || !isFinite(end) || end <= start) return false;
        var target = Math.max(start, Math.min(end, video.currentTime + seconds));
        if (ranges && ranges.length > 1) {
          // TimeRanges can have gaps; never ask the player to seek into one.
          for (var i = 0; i < ranges.length - 1; i++) {
            var gapStart = ranges.end(i), gapEnd = ranges.start(i + 1);
            if (target > gapStart && target < gapEnd) {
              target = seconds > 0 ? gapEnd : gapStart;
              break;
            }
          }
        }
        video.currentTime = target;
        if (onDone) onDone();
        return true;
      } catch (e) { return false; }
    },
    progress: function (els) {
      try {
        if (nativeSeek) return Math.max(0, Math.min(1, (nativeSeek.target - nativeSeek.start) / (nativeSeek.end - nativeSeek.start)));
        if (avplay && startupTimer !== null) return 0;
        var range = avplay && nativeLive && nativeLiveRange(avplay);
        if (range) {
          var liveCurrent = avplay.getCurrentTime();
          return isFinite(liveCurrent) ? Math.max(0, Math.min(1, (liveCurrent - range.start) / (range.end - range.start))) : 0;
        }
        // Catch-up streams can expose an unbounded duration just like live DVR.
        // Use the actual seekable window when duration cannot describe it or
        // the window starts at a nonzero media time.
        if (!avplay && els.video.seekable && els.video.seekable.length &&
            (htmlLive || !isFinite(els.video.duration) || els.video.duration <= 0 || els.video.seekable.start(0) > 0)) {
          var liveStart = els.video.seekable.start(0), liveEnd = els.video.seekable.end(els.video.seekable.length - 1);
          var htmlCurrent = els.video.currentTime;
          if (isFinite(liveStart) && isFinite(liveEnd) && liveEnd > liveStart && isFinite(htmlCurrent)) {
            return Math.max(0, Math.min(1, (htmlCurrent - liveStart) / (liveEnd - liveStart)));
          }
        }
        var duration = avplay ? avplay.getDuration() : els.video.duration;
        var current = avplay ? avplay.getCurrentTime() : els.video.currentTime;
        return isFinite(duration) && duration > 0 && isFinite(current) ? Math.max(0, Math.min(1, current / duration)) : 0;
      } catch (e) { return 0; }
    }
  };

  global.PLAYER = Player;
})(window);
