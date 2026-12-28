/* The TV app: screens, remote handling and the sign-in flow. */
(function (global) {
  'use strict';
  var C = global.CONFIG, API = global.API, FOCUS = global.FOCUS, PLAYER = global.PLAYER, RULES = global.MECHANICS;

  // ---------- small helpers ----------
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function hhmm(ms) { return API.formatTime(ms); }
  function programmeTitle(programme) {
    return programme && typeof programme.title === 'string' && programme.title.trim() ? programme.title : 'Saateinfo puudub';
  }
  function initials(name) { return String(name).split(/\s+/).map(function (w) { return w[0]; }).join('').slice(0, 3).toUpperCase(); }
  function channelLabel(ch) { return (ch.number == null ? '' : ch.number + ' ') + ch.name; }
  function playableChannels() { return S.channels.filter(function (ch) { return ch.type !== 'abstract'; }); }
  function channelPreferenceIndex(list, id) {
    for (var i = 0; i < list.length; i++) if (String(list[i]) === String(id)) return i;
    return -1;
  }
  function numberedChannel(number) {
    return playableChannels().filter(function (ch) { return ch.number != null && +ch.number === number; })[0];
  }
  function store(key, val) {
    try {
      if (val === undefined) return JSON.parse(localStorage.getItem('tvclient.' + key) || 'null');
      localStorage.setItem('tvclient.' + key, JSON.stringify(val));
    } catch (e) { return null; }
    return val;
  }
  function art(hue, seed) {
    var number = Number(seed);
    if (!isFinite(number)) {
      number = 0;
      String(seed).split('').forEach(function (c) { number = (number * 31 + c.charCodeAt(0)) % 997; });
    }
    hue = Number(hue);
    if (!isFinite(hue)) hue = 280;
    return 'data-ui-art-hue="' + ((hue % 360 + 360) % 360) + '" data-ui-art-seed="' + Math.abs(number) + '"';
  }
  function imageUrl(value) {
    try {
      var address = new URL(String(value), global.location.href);
      return /^https?:$/.test(address.protocol) ? address.href : '';
    } catch (e) { return ''; }
  }
  function present(root) {
    // Set only these typed properties through DOM APIs. No HTML style attributes
    // or changes to Tizen's content security policy are needed.
    Array.prototype.forEach.call(root.querySelectorAll('[data-ui-color], [data-ui-art-hue], [data-ui-image], [data-ui-progress], [data-ui-left], [data-ui-width]'), function (el) {
      var color = el.getAttribute('data-ui-color');
      if (/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(color || '')) el.style.backgroundColor = color;
      if (el.hasAttribute('data-ui-art-hue')) {
        var hue = Number(el.getAttribute('data-ui-art-hue')), seed = Number(el.getAttribute('data-ui-art-seed'));
        if (isFinite(hue) && isFinite(seed)) {
          el.style.backgroundImage = 'radial-gradient(circle at ' + (30 + (seed * 17) % 50) + '% ' + (20 + (seed * 29) % 50) +
            '%, hsla(' + ((hue + 50) % 360) + ',80%,65%,0.55), transparent 55%), linear-gradient(135deg, hsl(' + hue + ',60%,32%), hsl(' + ((hue + 280) % 360) + ',55%,12%))';
        }
      }
      if (el.hasAttribute('data-ui-image')) {
        var image = imageUrl(el.getAttribute('data-ui-image'));
        if (image) el.style.backgroundImage = 'url(' + JSON.stringify(image) + ')';
      }
      if (el.hasAttribute('data-ui-progress')) {
        var progress = Number(el.getAttribute('data-ui-progress'));
        if (isFinite(progress)) el.style.width = Math.max(0, Math.min(100, progress)) + '%';
      }
      ['left', 'width'].forEach(function (property) {
        var attribute = 'data-ui-' + property;
        if (!el.hasAttribute(attribute)) return;
        var pixels = Number(el.getAttribute(attribute));
        if (isFinite(pixels) && pixels >= 0 && pixels <= 100000) el.style[property] = pixels + 'px';
      });
    });
  }
  function logoHtml(ch, cls) {
    var image = ch.logo && imageUrl(ch.logo);
    if (image) return '<span class="chlogo logo-image ' + (cls || '') + '"><img src="' + esc(image) + '" alt=""></span>';
    return '<span class="chlogo ' + (cls || '') + '" data-ui-color="' + esc(ch.color || '#5E0092') + '">' + esc(initials(ch.name)) + '</span>';
  }

  var toastTimer = null;
  function toast(text, ms) {
    var t = $('toast'); t.textContent = text; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, ms || 3500);
  }

  // ---------- state ----------
  var S = {
    screen: null,
    page: 'channels',
    user: null,
    channels: [],
    subscriptionsIncomplete: false,
    guide: {},          // channelId -> programmes
    guideRanges: [],
    guideFreshRanges: [],
    favourites: store('favourites') || [],
    locked: store('locked') || [],
    reminders: store('reminders') || [],
    continueWatching: store('continue') || [],
    channelFilter: 'all',
    guideDay: 0,
    filmsTab: 'films',
    kidsFilter: 'kids-channels',
    query: '',
    playing: null,       // channel being watched
    playingProgramme: null, // selected archive programme, or null for live
    returnFocus: null,
    pageFocus: {},
    pin: { attempts: C.pinAttempts, lockedUntil: 0 },
    pinUnlocked: {}
  };
  var loginVersion = 0, guideGeneration = 0, channelLoadVersion = 0, guideTarget = null, signinTimer = null, checkingSignin = false;
  var returnToLive = null;
  var pairingTimer = null, pairingRefreshTimer = null, pairingChecking = false;
  var pairingRefreshAt = 0, pairingRefreshOnReturn = null;
  var pairingPushStop = null, pairingPushQueued = false, pairingPushFinalized = false;
  var pairingManualConfirmed = false, pairingConfirmAvailable = false;
  var pairingDataRetry = false, pairingDataLoading = false;
  var pairingSelectedUserId = null;
  var pairingSwitchUserId = null, pairingSwitchProductCode = undefined;
  var pairingCodeHiddenForValidation = false, pairingNewCodeOnRetry = false;
  var signinWindow = null, signinDeadline = 0;
  var signinMode = 'web', signinUrl = C.webUrl;
  var pointerNavigation = false, pointerX = null, pointerY = null;
  var profilesRequest = 0;

  // ---------- screen switching ----------
  function show(name) {
    // A pending profile list belongs to the screen that requested it.
    profilesRequest++;
    if (numBuf && S.screen !== name) cancelNumberEntry();
    Array.prototype.forEach.call(document.querySelectorAll('.screen'), function (el) {
      el.classList.toggle('active', el.getAttribute('data-screen') === name);
    });
    S.screen = name;
  }

  // ---------- fitting 1920x1080 into any window (TV is already 1920x1080) ----------
  function fit() {
    var s = Math.min(global.innerWidth / 1920, global.innerHeight / 1080);
    if (!isFinite(s) || s <= 0) s = 1;
    var st = $('stage');
    st.style.transform = 'scale(' + s + ')';
    st.style.left = Math.max(0, (global.innerWidth - 1920 * s) / 2) + 'px';
    st.style.top = Math.max(0, (global.innerHeight - 1080 * s) / 2) + 'px';
  }

  // ---------- data ----------
  function nowProgramme(chId, at) {
    var list = S.guide[chId] || [], t = at == null ? Date.now() : at;
    for (var i = 0; i < list.length; i++) {
      if (RULES.isNow(list[i], t)) return { now: list[i], next: list[i + 1] || null };
      if (list[i].startAt >= t) return { now: null, next: list[i] };
    }
    return { now: null, next: null };
  }
  var guideRequestSerial = 0, guideInflight = [], guideApplied = [];
  var GUIDE_FRESH_MS = 30 * 60 * 1000;
  function subtractGuideRanges(ranges, protectedRanges) {
    var result = ranges.map(function (range) { return range.slice(); });
    protectedRanges.forEach(function (block) {
      var next = [];
      result.forEach(function (range) {
        if (block[1] <= range[0] || block[0] >= range[1]) { next.push(range); return; }
        if (range[0] < block[0]) next.push([range[0], block[0]]);
        if (range[1] > block[1]) next.push([block[1], range[1]]);
      });
      result = next;
    });
    return result;
  }
  function guideRangeFresh(start, end, now) {
    var ranges = S.guideFreshRanges.filter(function (range) {
      return range[2] <= now && range[2] > now - GUIDE_FRESH_MS;
    });
    return subtractGuideRanges([[start, end]], ranges).length === 0;
  }
  function guideOverlaps(programme, ranges) {
    return ranges.some(function (range) { return programme.startAt < range[1] && programme.endAt > range[0]; });
  }
  function finishGuideRequest(request) {
    var index = guideInflight.indexOf(request);
    if (index >= 0) guideInflight.splice(index, 1);
    // Completed revisions are only needed while an older overlapping request
    // could still arrive. Release them once no such request remains.
    guideApplied = guideApplied.filter(function (applied) {
      return guideInflight.some(function (pending) {
        return pending.version === applied.version && pending.generation === applied.generation && pending.serial < applied.serial;
      });
    });
  }
  function loadGuide(fromMs, toMs, options) {
    var version = loginVersion, generation = guideGeneration, channels = playableChannels();
    // Category headers have no programmes and must never become channel IDs
    // in the service request. Avoid an unscoped request when there are none.
    if (!channels.length) return Promise.resolve(false);
    var request = { version: version, generation: generation, serial: ++guideRequestSerial, startedAt: Date.now() };
    guideInflight.push(request);
    return API.source.guide(channels, fromMs, toMs, options).then(function (g) {
      if (version !== loginVersion || generation !== guideGeneration) return;
      var coverage = g._coverage;
      var loaded = coverage ? coverage.ranges : [[fromMs, toMs]];
      var protectedRanges = [];
      guideApplied.forEach(function (applied) {
        if (applied.version === version && applied.generation === generation && applied.serial > request.serial) {
          protectedRanges = protectedRanges.concat(applied.ranges);
        }
      });
      var effective = subtractGuideRanges(loaded, protectedRanges);
      Object.keys(g).forEach(function (k) {
        // Replace data only where a request succeeded. This removes shows
        // cancelled or rescheduled by the service while preserving old data
        // for segments that failed to load.
        var old = (S.guide[k] || []).filter(function (programme) {
          return !guideOverlaps(programme, effective) || guideOverlaps(programme, protectedRanges);
        }), seen = {};
        var incoming = g[k].filter(function (p) { return guideOverlaps(p, effective) && !guideOverlaps(p, protectedRanges); });
        old.concat(incoming).forEach(function (p) { seen[p.startAt] = p; });
        S.guide[k] = Object.keys(seen).map(function (x) { return seen[x]; }).sort(function (a, b) { return a.startAt - b.startAt; });
      });
      // Keep separate intervals: after a long-running session, newly loaded
      // days must not make intervening unloaded days appear cached.
      var ranges = S.guideRanges.concat(effective)
        .sort(function (a, b) { return a[0] - b[0]; });
      S.guideRanges = [];
      ranges.forEach(function (range) {
        var last = S.guideRanges[S.guideRanges.length - 1];
        if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
        else S.guideRanges.push(range.slice());
      });
      // Retain the cached programmes when they age, but refresh each interval
      // when it is next opened. A failed refresh must not make stale data fresh.
      var freshCutoff = Date.now() - GUIDE_FRESH_MS;
      S.guideFreshRanges = S.guideFreshRanges.filter(function (range) { return range[2] >= freshCutoff; });
      effective.forEach(function (range) { S.guideFreshRanges.push([range[0], range[1], request.startedAt]); });
      if (effective.length) guideApplied.push({ version: version, generation: generation, serial: request.serial, ranges: effective });
      if (coverage && coverage.partial && !(options && options.quiet)) toast('Osa telekavast jäi laadimata. Ava päev uuesti.');
      return true;
    }).catch(function (e) {
      if (version !== loginVersion || generation !== guideGeneration) return;
      if (e && e.message === 'not-signed-in') throw e;
      if (!(options && options.quiet)) toast('Telekava laadimine ebaõnnestus.');
      return false;
    }).then(function (result) {
      finishGuideRequest(request); return result;
    }, function (error) {
      finishGuideRequest(request); throw error;
    });
  }
  function loadAll(onChannelsReady) {
    var version = loginVersion, loadVersion = ++channelLoadVersion;
    var loadChannels = API.source.availableChannels || API.source.channels;
    return loadChannels().then(function (chs) {
      if (version !== loginVersion || loadVersion !== channelLoadVersion) return false;
      S.subscriptionsIncomplete = !!chs._subscriptionsIncomplete;
      if (S.subscriptionsIncomplete) toast('Kõigi kanalite tellimusi ei saanud kontrollida.');
      // The service's own channel order is kept.
      var changed = chs.length !== S.channels.length || chs.some(function (channel, index) {
        return !S.channels[index] || String(channel.id) !== String(S.channels[index].id);
      });
      if (changed) { guideGeneration++; S.guide = {}; S.guideRanges = []; S.guideFreshRanges = []; }
      S.channels = chs.slice();
      S.channels.forEach(function (c) { if (channelPreferenceIndex(S.locked, c.id) >= 0) c.locked = true; });
      if (S.screen === 'player' && S.playing) {
        var updatedPlaying = playableChannels().filter(function (c) { return String(c.id) === String(S.playing.id); })[0];
        if (updatedPlaying) S.playing = updatedPlaying;
      }
      // Profiles do not depend on the multi-day guide. Let startup proceed as
      // soon as the verified channel list is available.
      if (onChannelsReady) onChannelsReady();
      if (!playableChannels().length) return true;
      // Startup needs today's live information first. The guide and search
      // load other days on demand, avoiding a burst of multi-day requests.
      var now = Date.now(), first = API.calendarDay(onChannelsReady ? 0 : -1, now),
        last = API.calendarDay(onChannelsReady ? 0 : 3, now);
      return loadGuide(first.start, last.end).then(function (loaded) {
        if (version !== loginVersion || loadVersion !== channelLoadVersion) return false;
        if (onChannelsReady && loaded) refreshGuideViews();
        return true;
      });
    }).catch(function (e) {
      if (version !== loginVersion || loadVersion !== channelLoadVersion) return false;
      if (e && e.message === 'not-signed-in') goLogin('Seanss on aegunud. Logi uuesti sisse.');
      else dataLoadFailed('Kanalite laadimine ebaõnnestus. Kontrolli ühendust ja proovi uuesti.');
      return false;
    });
  }

  // ---------- login ----------
  function stopPairingPush() {
    if (pairingPushStop) { pairingPushStop(); pairingPushStop = null; }
  }
  function cancelPairingRefresh() {
    clearTimeout(pairingRefreshTimer); pairingRefreshTimer = null;
    pairingRefreshAt = 0; pairingRefreshOnReturn = null;
  }
  function refreshPairingOnReturn() {
    if (document.hidden || S.screen !== 'pairing' || !pairingRefreshOnReturn || Date.now() < pairingRefreshAt) return;
    clearTimeout(pairingRefreshTimer); pairingRefreshTimer = null;
    pairingRefreshOnReturn();
  }
  function stopSignin() {
    clearTimeout(signinTimer); signinTimer = null;
    clearTimeout(pairingTimer); pairingTimer = null;
    cancelPairingRefresh();
    stopPairingPush();
    pairingPushQueued = false;
    pairingPushFinalized = false;
    pairingManualConfirmed = false; pairingConfirmAvailable = false;
    $('btn-pair-confirm').classList.add('hidden');
    pairingChecking = false;
    pairingDataRetry = false; pairingDataLoading = false;
    pairingSelectedUserId = null;
    pairingSwitchUserId = null; pairingSwitchProductCode = undefined;
    pairingCodeHiddenForValidation = false;
    pairingNewCodeOnRetry = false;
    if (signinWindow) {
      try { signinWindow.close(); } catch (e) { /* window may already be gone */ }
      signinWindow = null;
    }
    $('signin-status').classList.add('hidden');
    checkingSignin = false;
  }

  function goLogin(message) {
    loginVersion++;
    returnToLive = null;
    guideTarget = null;
    stopSignin();
    API.Telia.clearPairedSession();
    playbackRequest++;
    PLAYER.stop(playerEls());
    S.playing = null;
    S.playingProgramme = null;
    // A session can expire while a PIN or programme dialog is open. Do not
    // leave that dialog above the login screen or let its delayed action run.
    $('modal').classList.add('hidden');
    $('modal-box').innerHTML = '';
    modalState = null;
    show('login');
    $('login-status').textContent = message || '';
    FOCUS.scope($('login'));
    FOCUS.set($('btn-signin-code'));
  }

  function openSignin(mode) {
    loginVersion++;
    stopSignin();
    API.Telia.clearPairedSession();
    show('signin');
    FOCUS.scope($('signin'));
    signinDeadline = Date.now() + C.signinWaitMs;
    signinMode = mode === 'tv' ? 'tv' : 'web';
    signinUrl = signinMode === 'tv' ? C.tvSigninUrl : C.webUrl;
    $('signin-title').textContent = signinMode === 'tv' ? 'Seo teler telefonis' : 'Logi sisse Telia aknas';
    $('signin-help').textContent = signinMode === 'tv' ?
      'Kui Telia kuvab sidumiskoodi, ava telefonis tere.teliatv.ee, logi sisse ja sisesta teleris näidatud kood. Koodi annab Telia.' :
      'Logi avanenud Telia veebilehel sisse. Kui oled lõpetanud, tule siia tagasi.';
    // SSO forbids embedding. Open synchronously from the user's click, in the
    // same browser profile, without replacing the app or inspecting credentials.
    try { signinWindow = global.open(signinUrl, '_blank', 'popup,width=1920,height=1080'); }
    catch (e) { signinWindow = null; }
    signinStatus(signinWindow ? 'Logi avanenud Telia aknas sisse. Ootan Telia seanssi…' :
      'Sisselogimisakent ei saanud avada. Luba hüpikaken ja vali „Ava Telia uuesti“ või vali „Ava samas aknas“.');
    if (signinWindow) scheduleSigninCheck(loginVersion);
    FOCUS.set($('btn-signin-done'));
  }

  function openPairing(forceNewCode) {
    loginVersion++;
    stopSignin();
    API.Telia.clearPairedSession();
    var version = loginVersion;
    show('pairing');
    FOCUS.scope($('pairing'));
    FOCUS.set($('btn-pair-retry'));
    $('pairing-code').textContent = 'Laadin koodi…';
    $('pairing-image').removeAttribute('src');
    $('pairing-qr').classList.add('hidden');
    $('pairing-help').classList.remove('hidden');
    $('pairing-products').innerHTML = '';
    $('pairing-status').textContent = 'Ootan ühendust Teliaga…';
    global.PAIRING.begin(forceNewCode === true).then(function (pair) {
      if (version !== loginVersion || S.screen !== 'pairing') return;
      if (pair && pair.state) { checkPairing(version, undefined, pair); return; }
      $('pairing-code').textContent = pair.code;
      $('pairing-image').src = pair.image;
      $('pairing-qr').classList.remove('hidden');
      $('pairing-status').textContent = 'Ootan sidumise kinnitamist…';
      pairingConfirmAvailable = true;
      $('btn-pair-confirm').classList.remove('hidden');
      if (FOCUS.get() === $('btn-pair-retry')) FOCUS.set($('btn-pair-confirm'));
      var refreshDelay = Math.max(5000, Math.min(3600000, pair.expiresAt - Date.now() - 10000));
      function refreshPairing() {
        if (version !== loginVersion || S.screen !== 'pairing' || pairingRefreshOnReturn !== refreshPairing) return;
        // Do not replace a code while its confirmation or validation is in
        // flight; that would cancel a potentially successful connection.
        if (pairingChecking) { pairingRefreshTimer = setTimeout(refreshPairing, 1000); return; }
        openPairing();
      }
      pairingRefreshAt = Date.now() + refreshDelay;
      pairingRefreshOnReturn = refreshPairing;
      pairingRefreshTimer = setTimeout(refreshPairing, refreshDelay);
      if (pair.pushToken && global.PAIRING.watchFinalization) {
        try {
          pairingPushStop = global.PAIRING.watchFinalization(pair.pushToken, function () {
            if (version !== loginVersion || S.screen !== 'pairing') return;
            pairingPushFinalized = true;
            pairingConfirmAvailable = false;
            $('btn-pair-confirm').classList.add('hidden');
            if (FOCUS.get() === $('btn-pair-confirm')) FOCUS.set($('btn-pair-retry'));
            // A finalization event refers to this attempt. Replacing its code
            // while waiting for Telia to expose the account would discard it.
            cancelPairingRefresh();
            $('pairing-code').textContent = 'Kontrollin sidumist…';
            $('pairing-image').removeAttribute('src');
            $('pairing-qr').classList.add('hidden');
            $('pairing-help').classList.add('hidden');
            stopPairingPush();
            if (pairingChecking) { pairingPushQueued = true; return; }
            checkPairing(version);
          });
          // Also handle a watcher that delivered its event synchronously.
          if (pairingPushFinalized) stopPairingPush();
        } catch (e) { pairingPushStop = null; /* Regular polling remains available. */ }
      }
      checkPairing(version);
    }).catch(function (error) {
      if (version !== loginVersion || S.screen !== 'pairing') return;
      $('pairing-code').textContent = 'Koodi ei saanud laadida';
      $('pairing-status').textContent = error && error.message === 'device-id-unavailable' ?
        'Seadme tunnust ei saanud turvaliselt luua või salvestada. Kontrolli seadme salvestusruumi ja proovi uuesti.' :
        'Kontrolli ühendust ja proovi uuesti.';
    });
  }

  function retryPairing() {
    if (pairingDataLoading) return;
    if (pairingDataRetry) startApp(pairingSelectedUserId);
    else if (pairingSwitchUserId !== null) {
      $('pairing-status').textContent = 'Kontrollin valitud Telia kasutajat…';
      checkPairing(loginVersion, pairingSwitchProductCode, undefined, pairingSwitchUserId);
    } else openPairing(pairingNewCodeOnRetry);
  }

  // The person's assertion requests another server check; it is never treated
  // as an authenticated session. Actual account validation remains required.
  function confirmPairing() {
    if (S.screen !== 'pairing' || !pairingConfirmAvailable) return;
    pairingManualConfirmed = true; pairingConfirmAvailable = false;
    $('btn-pair-confirm').classList.add('hidden');
    if (FOCUS.get() === $('btn-pair-confirm')) FOCUS.set($('btn-pair-retry'));
    cancelPairingRefresh();
    $('pairing-code').textContent = 'Kontrollin sidumist…';
    $('pairing-image').removeAttribute('src');
    $('pairing-qr').classList.add('hidden');
    $('pairing-help').classList.add('hidden');
    $('pairing-status').textContent = 'Kontrollin Telia vastust…';
    if (pairingChecking) { pairingPushQueued = true; return; }
    checkPairing(loginVersion);
  }

  function dataLoadFailed(message) {
    if (S.screen === 'pairing' && store('mode') === 'telia-pair') {
      pairingDataLoading = false; pairingDataRetry = true;
      $('pairing-code').textContent = 'Ühendus Teliaga loodud';
      $('pairing-image').removeAttribute('src');
      $('pairing-status').textContent = message;
      FOCUS.set($('btn-pair-retry'));
    } else if (S.screen === 'main') toast(message);
    else goLogin(message);
  }

  function checkPairing(version, productCode, initialResult, userId) {
    if (version !== loginVersion || S.screen !== 'pairing' || pairingChecking) return;
    clearTimeout(pairingTimer); pairingTimer = null;
    var validatingCookie = false;
    pairingChecking = true;
    (initialResult ? Promise.resolve(initialResult) : global.PAIRING.check(productCode, userId,
      pairingPushFinalized || pairingManualConfirmed, pairingSwitchUserId !== null)).then(function (result) {
      if (version !== loginVersion || S.screen !== 'pairing') return;
      if (result.state === 'product-selection-needed') {
        pairingConfirmAvailable = false; $('btn-pair-confirm').classList.add('hidden');
        stopPairingPush();
        pairingChecking = false;
        cancelPairingRefresh();
        $('pairing-code').textContent = 'Vali Telia teenus';
        $('pairing-image').removeAttribute('src');
        $('pairing-qr').classList.add('hidden');
        $('pairing-help').classList.add('hidden');
        $('pairing-status').textContent = 'Vali teenus, mida soovid sellel teleril kasutada.';
        var list = $('pairing-products');
        list.innerHTML = result.products.map(function (product, index) {
          var label = (product.alias || 'Telia TV') + ' · ' + product.code + (product.limited ? ' · Ei ole saadaval' : '');
          return '<button class="btn focusable" data-product="' + index + '"' + (product.limited ? ' disabled' : '') + '>' + esc(label) + '</button>';
        }).join('');
        Array.prototype.forEach.call(list.querySelectorAll('[data-product]'), function (button) {
          button.onclick = function () {
            var selected = result.products[+button.getAttribute('data-product')];
            if (!selected || selected.limited) return;
            $('pairing-status').textContent = 'Kontrollin valitud teenust…';
            if (pairingSwitchUserId !== null) pairingSwitchProductCode = selected.code;
            checkPairing(version, selected.code, undefined, pairingSwitchUserId === null ? undefined : pairingSwitchUserId);
          };
        });
        FOCUS.first(list);
        return;
      }
      if (result.state === 'limited') {
        pairingConfirmAvailable = false; $('btn-pair-confirm').classList.add('hidden');
        stopPairingPush();
        pairingChecking = false;
        cancelPairingRefresh();
        $('pairing-code').textContent = 'Teenust ei saa kasutada';
        $('pairing-image').removeAttribute('src');
        $('pairing-qr').classList.add('hidden');
        $('pairing-help').classList.add('hidden');
        $('pairing-status').textContent = 'Seda teenust ei saa praegu sellel teleril kasutada.';
        return;
      }
      if (result.state === 'user-selection-needed') {
        pairingConfirmAvailable = false; $('btn-pair-confirm').classList.add('hidden');
        stopPairingPush();
        pairingChecking = false;
        cancelPairingRefresh();
        $('pairing-code').textContent = 'Vali kasutaja';
        $('pairing-image').removeAttribute('src');
        $('pairing-qr').classList.add('hidden');
        $('pairing-help').classList.add('hidden');
        $('pairing-status').textContent = userId !== undefined ?
          'Telia ei kinnitanud valitud kasutajat. Vali kasutaja uuesti.' :
          'Vali kasutaja, kellega soovid teleris jätkata.';
        var userList = $('pairing-products');
        userList.innerHTML = result.users.map(function (user, index) {
          return '<button class="btn focusable" data-pair-user="' + index + '">' + esc(user.name) + '</button>';
        }).join('');
        Array.prototype.forEach.call(userList.querySelectorAll('[data-pair-user]'), function (button) {
          button.onclick = function () {
            var selected = result.users[+button.getAttribute('data-pair-user')];
            if (!selected) return;
            $('pairing-status').textContent = 'Kontrollin valitud kasutajat…';
            if (pairingSwitchUserId !== null) pairingSwitchUserId = selected.id;
            checkPairing(version, productCode, undefined, selected.id);
          };
        });
        FOCUS.first(userList);
        return;
      }
      if (result.state === 'user-unconfirmed') {
        pairingChecking = false;
        $('pairing-products').innerHTML = '';
        $('pairing-code').textContent = 'Kasutajat ei kinnitatud';
        $('pairing-status').textContent = 'Telia ei kinnitanud valitud kasutajat. Vali „Proovi uuesti“ või „Tagasi“.';
        FOCUS.set($('btn-pair-retry'));
        return;
      }
      if (result.state !== 'needs-validation' && result.state !== 'needs-cookie-validation') {
        pairingChecking = false;
        if (pairingPushQueued) {
          pairingPushQueued = false;
          checkPairing(version, productCode, undefined, userId);
          return;
        }
        // If a transient validation error was followed by an unpaired state,
        // obtain a new code rather than waiting indefinitely with no code.
        if (pairingCodeHiddenForValidation && !productCode) { openPairing(); return; }
        $('pairing-status').textContent = userId !== undefined ? 'Ootan valitud kasutaja kinnitamist…' :
          (productCode ? 'Ootan valitud teenuse kinnitamist…' : 'Ootan sidumise kinnitamist…');
        pairingTimer = setTimeout(function () { checkPairing(version, productCode, undefined, userId); }, 5000);
        return;
      }
      cancelPairingRefresh();
      stopPairingPush();
      pairingConfirmAvailable = false; $('btn-pair-confirm').classList.add('hidden');
      pairingCodeHiddenForValidation = true;
      $('pairing-code').textContent = 'Kontrollin sisselogimist…';
      $('pairing-image').removeAttribute('src');
      $('pairing-qr').classList.add('hidden');
      $('pairing-help').classList.add('hidden');
      $('pairing-status').textContent = 'Kontrollin Telia seanssi…';
      validatingCookie = result.state === 'needs-cookie-validation';
      var selectedUserId = result.userId !== undefined ? result.userId : userId;
      var activation = validatingCookie ?
        API.Telia.activatePairedCookieSession(selectedUserId) :
        API.Telia.activatePairedSession(result.bearerToken);
      return activation.then(function () {
        if (version !== loginVersion || S.screen !== 'pairing') return;
        loginVersion++;
        stopSignin();
        pairingSelectedUserId = selectedUserId === undefined ? null : selectedUserId;
        store('mode', 'telia-pair');
        API.useTelia();
        $('pairing-status').textContent = 'Laadin Telia andmeid…';
        startApp(pairingSelectedUserId);
      });
    }).catch(function (error) {
      if (version !== loginVersion || S.screen !== 'pairing') return;
      pairingChecking = false;
      // A finalization received during this request makes its old failure
      // inconclusive. Check the current connection state once before showing it.
      if (pairingPushQueued) {
        pairingPushQueued = false;
        checkPairing(version, productCode, undefined, userId);
        return;
      }
      var temporary = error && (error.name === 'TypeError' || error.message === 'pairing-timeout' ||
        error.message === 'request-timeout' || error.status === 429 || error.status >= 500);
      if (temporary) {
        $('pairing-status').textContent = 'Ühendus katkes. Proovin sidumist uuesti kontrollida…';
        pairingTimer = setTimeout(function () { checkPairing(version, productCode, undefined, userId); }, 5000);
      } else if (validatingCookie && error &&
          (error.message === 'not-signed-in' || error.message === 'pairing-user-mismatch')) {
        pairingNewCodeOnRetry = true;
        $('pairing-status').textContent = 'Seanssi ei saanud kinnitada. Vali „Proovi uuesti“, et saada uus kood.';
      } else if (error && error.message === 'device-id-unavailable') {
        $('pairing-status').textContent = 'Seadme tunnust ei saanud turvaliselt lugeda või salvestada. Kontrolli seadme salvestusruumi ja proovi uuesti.';
      } else {
        $('pairing-status').textContent = 'Sidumist ei saanud kinnitada. Kontrolli ühendust ja proovi uuesti.';
      }
    });
  }

  function signinStatus(message) {
    var el = $(S.screen === 'signin' ? 'signin-status' : 'login-status');
    el.textContent = message;
    el.classList.remove('hidden');
  }

  function scheduleSigninCheck(version) {
    clearTimeout(signinTimer); signinTimer = null;
    if (version !== loginVersion || S.screen !== 'signin' || !signinWindow) return;
    if (Date.now() >= signinDeadline) {
      signinStatus('Automaatne kontroll peatus. Kui oled Telia aknas sisse loginud, vali „Kontrolli sisselogimist“.');
      return;
    }
    try { if (signinWindow.closed) return; } catch (e) { /* check the session on return */ }
    signinTimer = setTimeout(function () {
      if (version !== loginVersion || S.screen !== 'signin') return;
      signinTimer = null;
      finishSignin(true);
    }, C.signinPollMs);
  }

  function finishSignin(automatic) {
    if (checkingSignin) return;
    if (S.screen !== 'signin') goLogin();
    clearTimeout(signinTimer); signinTimer = null;
    if (automatic !== true) signinStatus('Kontrollin Telia seanssi…');
    checkingSignin = true;
    var version = loginVersion;
    API.Telia.checkSession().then(function (ok) {
      if (version !== loginVersion) return;
      checkingSignin = false;
      if (ok) {
        // Only the authenticated users API can complete login. A popup closing,
        // navigation, message or a page load is never proof of authentication.
        goLogin('Laadin Telia andmeid…');
        store('mode', 'telia');
        API.useTelia();
        startApp();
      } else {
        signinStatus(automatic === true ? 'Ootan sisselogimist Telia aknas…' :
          'Telia seanssi ei leitud. Lõpeta sisselogimine Telia aknas ja kontrolli uuesti. Kui oled juba sisse loginud, ei pruugi brauser seanssi rakendusega jagada.');
        scheduleSigninCheck(version);
      }
    }).catch(function (e) {
      if (version !== loginVersion) return;
      checkingSignin = false;
      signinStatus(e && e.message === 'request-timeout' ?
        'Telia ei vastanud õigel ajal. Kontrolli ühendust ja proovi uuesti.' :
        'Telia seanssi ei saanud kontrollida. Ühendus või brauseri küpsisepiirang võib seansi jagamist takistada. Proovi uuesti.');
      scheduleSigninCheck(version);
    });
  }

  function startDemo() {
    loginVersion++;
    stopSignin();
    store('mode', 'demo');
    API.useDemo();
    startApp();
  }

  function startApp(selectedUserId) {
    var version = loginVersion;
    returnToLive = null;
    if (S.screen === 'pairing') {
      pairingDataRetry = false; pairingDataLoading = true;
      $('pairing-status').textContent = 'Laadin Telia andmeid…';
    }
    guideGeneration++;
    S.user = null; S.channels = []; S.subscriptionsIncomplete = false; S.guide = {}; S.guideRanges = []; S.guideFreshRanges = []; S.pinUnlocked = {};
    $('mode-badge').textContent = API.isDemo() ? 'Näidisandmed' : '';
    $('login-status').textContent = 'Laadin kanaleid ja telekava…';
    loadAll(function () { if (version === loginVersion) showProfiles(selectedUserId); });
  }

  function switchPairedProfile(user) {
    var id = Number(user.id);
    if (!isFinite(id) || Math.floor(id) !== id || id < 0) {
      toast('Kasutaja tunnust ei saanud kontrollida.'); return;
    }
    // Reuse the verified connection flow so the Telia session changes before
    // channel permissions and guide data are loaded for the selected profile.
    loginVersion++;
    stopSignin();
    pairingSwitchUserId = id;
    show('pairing');
    $('pairing-code').textContent = 'Vahetan kasutajat…';
    $('pairing-status').textContent = 'Kontrollin valitud Telia kasutajat…';
    $('pairing-image').removeAttribute('src');
    $('pairing-qr').classList.add('hidden');
    $('pairing-help').classList.add('hidden');
    $('pairing-products').innerHTML = '';
    FOCUS.scope($('pairing'));
    FOCUS.set($('btn-pair-retry'));
    checkPairing(loginVersion, undefined, undefined, id);
  }

  // ---------- profiles ("Kes vaatab?") ----------
  function showProfiles(selectedUserId) {
    var version = loginVersion, request = ++profilesRequest;
    API.source.users().then(function (users) {
      if (version !== loginVersion || request !== profilesRequest) return;
      pairingDataLoading = false;
      if (!users || !users.length) { goLogin('Telia kasutajaid ei leitud. Kontrolli sisselogimist Telia lehel.'); return; }
      // ?page=guide (for trying a page straight away) picks the first profile.
      var want = (/[?&]page=(\w+)/.exec(global.location.search || '') || [])[1];
      var selected = selectedUserId === undefined || selectedUserId === null ? null : users.filter(function (user) {
        return String(user.id) === String(selectedUserId);
      })[0];
      if (selected) {
        S.pinUnlocked = {}; S.user = selected;
        if (want === 'player') { openMain('channels'); return playChannel(playableChannels()[0]); }
        if (want && RENDER[want]) return openMain(want);
        return openInitialView();
      }
      if (want && RENDER[want] && !S.user) { S.user = users[0]; return openMain(want); }
      if (want === 'player' && !S.user) { S.user = users[0]; openMain('channels'); return playChannel(playableChannels()[0]); }
      var row = $('profile-row');
      row.innerHTML = users.map(function (u, i) {
        return '<button class="profile focusable" data-i="' + i + '"><span class="avatar" data-ui-color="' + esc(u.color) + '">' +
          esc(initials(u.name).slice(0, 1)) + '</span>' + esc(u.name) + '</button>';
      }).join('');
      present(row);
      Array.prototype.forEach.call(row.children, function (el) {
        el.onclick = function () {
          var user = users[+el.getAttribute('data-i')];
          if (!user) return;
          if (!API.isDemo() && store('mode') === 'telia-pair' && (!S.user || String(S.user.id) !== String(user.id))) {
            switchPairedProfile(user); return;
          }
          S.pinUnlocked = {}; S.user = user; openInitialView();
        };
      });
      show('profiles');
      FOCUS.scope($('profiles'));
      FOCUS.set(row.children[0]);
    }).catch(function (e) {
      if (version !== loginVersion || request !== profilesRequest) return;
      if (e && e.message === 'not-signed-in') goLogin('Seanss on aegunud. Logi uuesti sisse.');
      else dataLoadFailed('Kasutajate laadimine ebaõnnestus. Kontrolli ühendust ja proovi uuesti.');
    });
  }

  // ---------- main ----------
  function openInitialView() {
    openMain('channels');
    var lastId = store('last-channel');
    // Earlier versions only stored the continue-watching list.
    if (lastId === null && Array.isArray(S.continueWatching) && S.continueWatching.length && S.continueWatching[0]) {
      lastId = S.continueWatching[0].channelId;
    }
    var channel = playableChannels().filter(function (item) {
      return lastId !== null && lastId !== undefined && String(item.id) === String(lastId);
    })[0];
    if (channel) playChannel(channel);
  }
  function openMain(page) {
    show('main');
    FOCUS.scope($('main'));
    var mu = $('menu-user');
    mu.textContent = initials(S.user.name).slice(0, 1);
    mu.style.background = S.user.color;
    openPage(page || S.page || 'channels', true);
  }

  var RENDER = {};
  function openPage(name, focusContent) {
    // The viewer chose a page; late user-list responses must not replace it.
    profilesRequest++;
    if (numBuf) cancelNumberEntry();
    if (returnToLive && name !== returnToLive.page) returnToLive = null;
    if (name !== 'guide') guideTarget = null;
    S.page = name;
    Array.prototype.forEach.call(document.querySelectorAll('.page'), function (p) { p.classList.toggle('active', p.id === 'page-' + name); });
    Array.prototype.forEach.call(document.querySelectorAll('.menu-item'), function (m) { m.classList.toggle('current', m.getAttribute('data-page') === name); });
    RENDER[name]();
    if (focusContent) focusPage();
  }
  function focusPage() {
    var page = $('page-' + S.page);
    var remembered = S.pageFocus[S.page];
    if (remembered && page.contains(remembered) && document.body.contains(remembered)) FOCUS.set(remembered);
    else FOCUS.first(page);
    $('main').classList.remove('menu-open');
  }
  function menuFocused() { var f = FOCUS.get(); return f && f.classList.contains('menu-item'); }
  function remoteInputContext() {
    var context = S.screen + ':' + ($('modal').classList.contains('hidden') ? 'screen' : 'modal:' + modalRevision);
    // Sidebar focus previews a new page on every move; those previews are not
    // separate input contexts and should not suppress held Up/Down repeats.
    // Crossing between sidebar and content, or between guide days, is a real
    // boundary so the same held arrow cannot act again on the next screen.
    if (S.screen === 'main') {
      if (menuFocused()) context += ':menu';
      else context += ':content:' + S.page + (S.page === 'guide' ? ':' + S.guideDay : '');
    }
    return context;
  }

  // ---------- tiles ----------
  function tileHtml(item, opts) {
    opts = opts || {};
    var cls = 'tile focusable' + (opts.poster ? ' poster' : '');
    var artwork = item.image ? 'data-ui-image="' + esc(item.image) + '"' : art(item.hue || 280, item.id || 1);
    var sub = opts.sub || (item.year ? item.year + (item.duration ? ' · ' + item.duration + ' min' : '') : (item.seasons ? item.seasons + ' hooaega' : ''));
    return '<button class="' + cls + '" data-kind="' + (opts.kind || 'asset') + '" data-id="' + esc(opts.id == null ? item.id : opts.id) + '">' +
      '<span class="art" ' + artwork + '></span>' +
      '<span class="label">' + esc(item.title) + (sub ? '<span class="sub">' + esc(sub) + '</span>' : '') + '</span>' +
      (opts.progress != null ? '<span class="bar" data-ui-progress="' + Math.round(opts.progress * 100) + '"></span>' : '') +
      '</button>';
  }
  function channelTileHtml(ch) {
    var np = nowProgramme(ch.id).now;
    var pct = np ? (Date.now() - np.startAt) / (np.endAt - np.startAt) : 0;
    return '<button class="tile focusable" data-kind="channel" data-id="' + esc(ch.id) + '">' +
      '<span class="art" ' + art(parseInt((ch.color || '#5E0092').slice(1, 3), 16) * 1.4, ch.id) + '></span>' +
      '<span class="tile-logo">' + logoHtml(ch) + '</span>' +
      '<span class="label">' + esc(np ? programmeTitle(np) : ch.name) + '<span class="sub">' + esc(channelLabel(ch) + (np ? ' · ' + hhmm(np.startAt) + '–' + hhmm(np.endAt) : '')) + '</span></span>' +
      '<span class="bar" data-ui-progress="' + Math.round(pct * 100) + '"></span></button>';
  }
  function wireTiles(root, lookup) {
    present(root);
    Array.prototype.forEach.call(root.querySelectorAll('.tile'), function (el) {
      el.onclick = function () {
        var kind = el.getAttribute('data-kind'), id = el.getAttribute('data-id');
        if (kind === 'channel') playChannel(channelById(id));
        else if (kind === 'programme') showProgramme(lookup && lookup(id, kind), el);
        else showAsset(lookup && lookup(id));
      };
    });
  }
  function channelById(id) { for (var i = 0; i < S.channels.length; i++) if (String(S.channels[i].id) === String(id)) return S.channels[i]; return null; }

  // Populate programme details when the initial guide arrives without replacing
  // channel buttons or moving the focus that the viewer is already using.
  function refreshGuideViews() {
    if (S.screen !== 'main') return;
    if (S.page === 'home') {
      var page = $('page-home'), focused = FOCUS.get();
      Array.prototype.forEach.call(page.querySelectorAll('.tile[data-kind="channel"]'), function (tile) {
        var ch = channelById(tile.getAttribute('data-id')); if (!ch) return;
        var now = nowProgramme(ch.id).now, label = tile.querySelector('.label'), bar = tile.querySelector('.bar');
        if (label) label.innerHTML = esc(now ? programmeTitle(now) : ch.name) + '<span class="sub">' +
          esc(channelLabel(ch) + (now ? ' · ' + hhmm(now.startAt) + '–' + hhmm(now.endAt) : '')) + '</span>';
        if (bar) bar.style.width = (now ? Math.max(0, Math.min(100, (Date.now() - now.startAt) / (now.endAt - now.startAt) * 100)) : 0) + '%';
        if (tile === focused && !modalState) {
          $('hero-title').textContent = now ? programmeTitle(now) : ch.name;
          $('hero-desc').textContent = channelLabel(ch) + (now ? ' · ' + hhmm(now.startAt) + '–' + hhmm(now.endAt) : '');
        }
      });
    } else if (S.page === 'channels') {
      Array.prototype.forEach.call($('page-channels').querySelectorAll('.chrow-main[data-id]'), function (row) {
        var ch = channelById(row.getAttribute('data-id')); if (!ch) return;
        var np = nowProgramme(ch.id), now = np.now, next = np.next;
        var current = row.querySelector('.chnow'), following = row.querySelector('.chnext');
        if (current) {
          var pct = now ? Math.max(0, Math.min(100, (Date.now() - now.startAt) / (now.endAt - now.startAt) * 100)) : 0;
          current.innerHTML = '<div class="t">' + esc(now ? programmeTitle(now) : 'Info puudub') + '</div>' +
            (now ? '<div class="muted">' + hhmm(now.startAt) + '–' + hhmm(now.endAt) + '</div><div class="progress"><i data-ui-progress="' + pct + '"></i></div>' : '');
          present(current);
        }
        if (following) following.innerHTML = next ? 'Järgmisena ' + hhmm(next.startAt) + '<br>' + esc(programmeTitle(next)) : '';
      });
    } else if (S.page === 'search' && searchRefresh) searchRefresh();
  }

  // ---------- Home ----------
  var homeRequest = 0;
  RENDER.home = function () {
    var page = $('page-home'), request = ++homeRequest, version = loginVersion, source = API.source;
    var films = [], series = [];
    var lookup = function (id) {
      var all = films.concat(series);
      for (var i = 0; i < all.length; i++) if (String(all[i].id) === String(id)) return all[i];
      return null;
    };
    var rows = '';
    if (S.continueWatching.length) {
      rows += '<div class="rail"><h3>Jätkan vaatamist</h3><div class="rail-track" data-scroll="x">' +
        S.continueWatching.map(function (c) { var ch = channelById(c.channelId); return ch ? channelTileHtml(ch) : ''; }).join('') + '</div></div>';
    }
    rows += '<div class="rail"><h3>Praegu eetris</h3><div class="rail-track" data-scroll="x">' + playableChannels().slice(0, 10).map(channelTileHtml).join('') + '</div></div>';
    rows += '<p class="muted empty-state" id="home-recommendation-status">Laadin soovitusi…</p>';
    rows += '<div class="rail"><h3>Hetkel populaarsed</h3><div class="rail-track" id="home-films" data-scroll="x"></div></div>';
    rows += '<div class="rail"><h3>Sarjad</h3><div class="rail-track" id="home-series" data-scroll="x"></div></div>';
    page.innerHTML = '<div class="hero"><span class="art" ' + art(280, 1) + '></span><span class="shade"></span>' +
      '<div class="info"><div class="kicker">Soovitame</div><h2 id="hero-title">Telia TV</h2><p id="hero-desc"></p></div></div>' +
      '<div class="rows" data-scroll="y">' + rows + '</div>';
    wireTiles(page, lookup);
    if (page._homeFocusListener) page.removeEventListener('tvfocus', page._homeFocusListener);
    page._homeFocusListener = function (ev) {
      var el = ev.target; if (!el.classList.contains('tile')) return;
      var kind = el.getAttribute('data-kind'), id = el.getAttribute('data-id');
      var t = $('hero-title'), d = $('hero-desc'); if (!t) return;
      if (kind === 'channel') { var ch = channelById(id), np = ch && nowProgramme(ch.id).now; t.textContent = np ? programmeTitle(np) : (ch ? ch.name : ''); d.textContent = ch ? channelLabel(ch) + (np ? ' · ' + hhmm(np.startAt) + '–' + hhmm(np.endAt) : '') : ''; }
      else { var a = lookup(id); if (a) { t.textContent = a.title; d.textContent = a.description || ''; } }
    };
    page.addEventListener('tvfocus', page._homeFocusListener);
    function loadRecommendations(kind) {
      return Promise.resolve().then(function () { return kind === 'films' ? source.films() : source.series(); })
        .then(function (items) { return Array.isArray(items) ? items : null; }, function () { return null; });
    }
    Promise.all([loadRecommendations('films'), loadRecommendations('series')]).then(function (results) {
      if (request !== homeRequest || version !== loginVersion) return;
      films = results[0] || []; series = results[1] || [];
      [['home-films', films], ['home-series', series]].forEach(function (entry) {
        var rail = $(entry[0]);
        if (rail) { rail.innerHTML = entry[1].map(function (item) { return tileHtml(item); }).join(''); wireTiles(rail, lookup); }
      });
      var focus = FOCUS.get();
      if (films.length && (!focus || !page.contains(focus))) {
        $('hero-title').textContent = films[0].title; $('hero-desc').textContent = films[0].description || '';
      }
      var status = $('home-recommendation-status'), failed = !results[0] || !results[1];
      status.textContent = failed ? 'Osa soovitusi ei ole praegu saadaval.' : '';
      status.style.display = failed ? '' : 'none';
    });
  };

  // ---------- Channels ----------
  var subscriptionsRetrying = false;
  RENDER.channels = function () {
    var page = $('page-channels');
    var list = S.channels.filter(function (c) { return S.channelFilter === 'all' || channelPreferenceIndex(S.favourites, c.id) >= 0; });
    var rows = list.map(function (ch) {
      if (ch.type === 'abstract') return '<div class="chrow"><div class="chrow-main"><span class="chnum"></span>' +
        '<span class="chname"><span class="chname-text">' + esc(ch.name) + '</span></span></div></div>';
      var np = nowProgramme(ch.id), now = np.now, next = np.next;
      var pct = now ? Math.max(0, Math.min(1, (Date.now() - now.startAt) / (now.endAt - now.startAt))) : 0;
      return '<div class="chrow"><button class="chrow-main focusable" data-id="' + esc(ch.id) + '">' +
        '<span class="chnum">' + esc(ch.number) + '</span>' + logoHtml(ch) +
        '<span class="chname"><span class="chname-text">' + esc(ch.name) + '</span>' + (channelPreferenceIndex(S.favourites, ch.id) >= 0 ? '<span class="favmark">★</span>' : '') +
        (ch.locked ? '<span class="lockmark">Lukus</span>' : '') + '</span>' +
        '<span class="chnow"><div class="t">' + esc(now ? programmeTitle(now) : 'Info puudub') + '</div>' +
        (now ? '<div class="muted">' + hhmm(now.startAt) + '–' + hhmm(now.endAt) + '</div><div class="progress"><i data-ui-progress="' + Math.round(pct * 100) + '"></i></div>' : '') + '</span>' +
        '<span class="chnext muted">' + (next ? 'Järgmisena ' + hhmm(next.startAt) + '<br>' + esc(programmeTitle(next)) : '') + '</span>' +
        '</button><button class="more-btn focusable" data-id="' + esc(ch.id) + '" aria-label="Kanali valikud">⋯</button></div>';
    }).join('');
    page.innerHTML = '<h1 class="page-title">Kanalid</h1>' +
      (S.subscriptionsIncomplete ? '<p class="muted subscriptions-warning">Osa kanalite tellimusi ei saanud kontrollida. Proovi uuesti.</p>' : '') +
      '<div class="toggle-row"><button class="chip focusable' + (S.channelFilter === 'all' ? ' on' : '') + '" data-f="all">Kõik kanalid</button>' +
      '<button class="chip focusable' + (S.channelFilter === 'fav' ? ' on' : '') + '" data-f="fav">Lemmikud</button>' +
      (S.subscriptionsIncomplete ? '<button class="chip focusable" data-action="refresh-subscriptions">Kontrolli uuesti</button>' : '') + '</div>' +
      '<div class="chlist' + (S.subscriptionsIncomplete ? ' with-subscription-warning' : '') + '" data-scroll="y">' + (rows || '<p class="muted empty-state">' +
        (S.subscriptionsIncomplete ? 'Kontrollimata kanaleid ei kuvata.' :
          S.channelFilter === 'fav' ? 'Lisa mõni kanal lemmikuks.' : 'Kanalite loend on tühi.') + '</p>') + '</div>';
    present(page);
    Array.prototype.forEach.call(page.querySelectorAll('.chip[data-f]'), function (el) {
      el.onclick = function () { S.channelFilter = el.getAttribute('data-f'); RENDER.channels(); FOCUS.set(page.querySelector('.chip[data-f="' + S.channelFilter + '"]')); };
    });
    var retry = page.querySelector('[data-action="refresh-subscriptions"]');
    if (retry) retry.onclick = function () {
      if (subscriptionsRetrying) return;
      subscriptionsRetrying = true;
      var version = loginVersion;
      retry.textContent = 'Kontrollin…';
      loadAll().then(function (loaded) {
        subscriptionsRetrying = false;
        if (version !== loginVersion || S.screen !== 'main' || S.page !== 'channels') return;
        if (!loaded) { retry.textContent = 'Kontrolli uuesti'; return; }
        // A modal can be open while the request completes. Restore its return
        // target to the replacement element without moving focus out of it.
        var modalBack = modalState && modalState.back && page.contains(modalState.back) ? modalState : null;
        var before = modalBack ? modalBack.back : FOCUS.get(), focusedRetry = before === retry;
        var inPage = before && page.contains(before);
        var beforeId = inPage && before.getAttribute('data-id');
        var beforeFilter = inPage && before.getAttribute('data-f');
        var beforeMore = inPage && before.classList.contains('more-btn');
        RENDER.channels();
        var target = null;
        if (focusedRetry) target = page.querySelector(S.subscriptionsIncomplete ?
          '[data-action="refresh-subscriptions"]' : '.chip[data-f="' + S.channelFilter + '"]');
        else if (inPage) {
          target = Array.prototype.filter.call(page.querySelectorAll('.focusable'), function (candidate) {
            return beforeId !== null ? candidate.getAttribute('data-id') === beforeId &&
              candidate.classList.contains('more-btn') === beforeMore :
              beforeFilter !== null && candidate.getAttribute('data-f') === beforeFilter;
          })[0];
          target = target || page.querySelector('.chip[data-f="' + S.channelFilter + '"]');
        }
        if (target) { if (modalBack) modalBack.back = target; else FOCUS.set(target); }
        if (!S.subscriptionsIncomplete) toast('Kanalite tellimused on kontrollitud.');
      });
    };
    Array.prototype.forEach.call(page.querySelectorAll('.chrow-main'), function (el) {
      el.onclick = function () { playChannel(channelById(el.getAttribute('data-id'))); };
    });
    Array.prototype.forEach.call(page.querySelectorAll('.more-btn'), function (el) {
      el.onclick = function () { channelOptions(channelById(el.getAttribute('data-id')), el); };
    });
  };

  function rerenderChannelOptions(ch) {
    var page = $('page-channels');
    RENDER.channels();
    var target = Array.prototype.filter.call(page.querySelectorAll('.more-btn'), function (el) {
      return el.getAttribute('data-id') === String(ch.id);
    })[0] || page.querySelector('.chip[data-f="' + S.channelFilter + '"]');
    if (target) { S.pageFocus.channels = target; FOCUS.set(target); }
    else FOCUS.first(page);
  }
  function channelOptions(ch, back) {
    var fav = channelPreferenceIndex(S.favourites, ch.id) >= 0;
    modal('<h2>Kanali valikud</h2><div class="meta">' + esc(channelLabel(ch)) + '</div>' +
      '<div class="modal-actions">' +
      '<button class="btn primary focusable" data-a="watch">Vaatan</button>' +
      '<button class="btn focusable" data-a="fav">' + (fav ? 'Eemalda lemmikutest' : 'Lisa kanal lemmikuks') + '</button>' +
      '<button class="btn focusable" data-a="lock">' + (ch.locked ? 'Eemalda lukustus' : 'Lukusta kanal') + '</button>' +
      '<button class="btn focusable" data-a="epg">Ava telekava</button></div>', back, function (a) {
      // Subscription refresh can replace or remove this channel while its
      // options are open. Never act on a stale, no-longer-visible channel.
      ch = channelById(ch.id);
      if (!ch || ch.type === 'abstract') { toast('See kanal ei ole enam saadaval.'); return; }
      fav = channelPreferenceIndex(S.favourites, ch.id) >= 0;
      if (a === 'watch') playChannel(ch);
      if (a === 'fav') {
        if (fav) S.favourites.splice(channelPreferenceIndex(S.favourites, ch.id), 1); else S.favourites.push(ch.id);
        store('favourites', S.favourites); toast(fav ? 'Kanal lemmikutest eemaldatud' : 'Kanal lisatud lemmikuks'); rerenderChannelOptions(ch);
      }
      if (a === 'lock') {
        var expectedLocked = !!ch.locked;
        var doLock = function () {
          ch = channelById(ch.id);
          if (!ch || ch.type === 'abstract') { toast('See kanal ei ole enam saadaval.'); return; }
          if (!!ch.locked !== expectedLocked) { toast('Kanali lukustus muutus. Ava valikud uuesti.'); return; }
          ch.locked = !ch.locked;
          var lockIndex = channelPreferenceIndex(S.locked, ch.id);
          if (ch.locked && lockIndex < 0) S.locked.push(ch.id);
          else if (!ch.locked && lockIndex >= 0) S.locked.splice(lockIndex, 1);
          store('locked', S.locked); rerenderChannelOptions(ch);
        };
        if (ch.locked) askPin(doLock); else doLock();
      }
      if (a === 'epg') openGuideForChannel(ch.id);
    });
  }

  // ---------- Guide ----------
  var PX_PER_MIN = 8;
  var guideLoading = Object.create(null);
  function keepGuideLabelsVisible(scroller) {
    var rows = Array.prototype.map.call(scroller.querySelectorAll('.grow'), function (row) {
      return { top: row.offsetTop, bottom: row.offsetTop + row.offsetHeight,
        programmes: Array.prototype.map.call(row.querySelectorAll('.gp'), function (programme) {
        return { left: Number(programme.getAttribute('data-ui-left')),
          width: Number(programme.getAttribute('data-ui-width')), text: programme.querySelector('.gp-text') };
      }), shifted: null };
    });
    var framePending = false;
    function clear(item) {
      if (item) { item.style.marginLeft = ''; item.style.width = ''; }
    }
    function update() {
      var boundary = scroller.scrollLeft + 280;
      var viewTop = scroller.scrollTop, viewBottom = viewTop + scroller.clientHeight;
      rows.forEach(function (row) {
        // Only visible rows need label movement. The guide may contain many
        // channels, while a television displays only a handful at a time.
        if (isFinite(viewTop) && scroller.clientHeight > 0 && isFinite(row.top) && isFinite(row.bottom) &&
            (row.bottom <= viewTop || row.top >= viewBottom)) {
          clear(row.shifted); row.shifted = null; return;
        }
        var crossing = null, shift = 0, width = 0;
        for (var i = 0; i < row.programmes.length; i++) {
          var programme = row.programmes[i];
          var left = programme.left, size = programme.width;
          if (left < boundary && left + size > boundary) {
            crossing = programme.text;
            shift = boundary - left; width = size; break;
          }
        }
        if (row.shifted !== crossing) clear(row.shifted);
        row.shifted = crossing;
        if (crossing) {
          crossing.style.marginLeft = shift + 'px';
          crossing.style.width = Math.max(0, width - shift - 40) + 'px';
        }
      });
    }
    scroller.addEventListener('scroll', function () {
      if (framePending) return;
      framePending = true;
      function updateFrame() { framePending = false; update(); }
      if (global.requestAnimationFrame) global.requestAnimationFrame(updateFrame);
      else setTimeout(updateFrame, 16);
    });
    // Render/refresh code can restore scroll positions synchronously. Update
    // labels before that frame is painted, without waiting for a scroll event.
    scroller._updateGuideLabels = update;
    update();
  }
  function openGuideForChannel(channelId) {
    S.guideDay = 0;
    guideTarget = { id: String(channelId), fallback: null };
    openPage('guide', true);
    if (guideTarget) guideTarget.fallback = FOCUS.get();
  }
  // Select a programme near the part of the timeline shown on entry. Falling
  // back to the first item can scroll a historical day back to midnight.
  function guideProgrammeNear(items, time) {
    var best = null, distance = Infinity, bestContains = false;
    Array.prototype.forEach.call(items, function (el) {
      var rawStart = el.getAttribute('data-start'), rawEnd = el.getAttribute('data-end');
      if (rawStart === null || rawEnd === null) return;
      var start = Number(rawStart), end = Number(rawEnd);
      if (!isFinite(start) || !isFinite(end) || end <= start) return;
      var contains = start <= time && time < end;
      var d = time < start ? start - time : (time >= end ? time - end : 0);
      if ((contains && !bestContains) || (contains === bestContains && d < distance)) {
        best = el; distance = d; bestContains = contains;
      }
    });
    return best;
  }
  function updateVisibleGuideAfterLoad(loaded, selectedDate, loadVersion, loadGeneration) {
    var page = $('page-guide');
    if (typeof loaded === 'boolean' && loadVersion === loginVersion && loadGeneration === guideGeneration && S.screen === 'main' && S.page === 'guide' && API.calendarDay(S.guideDay, Date.now()).date === selectedDate) {
      // If a programme dialog is open, its return target can be in the
      // guide even though current focus is inside the dialog itself.
      var modalBack = modalState && modalState.back && page.contains(modalState.back) ? modalState : null;
      var previous = modalBack ? modalBack.back : FOCUS.get(), wasInGuide = previous && page.contains(previous);
      var followTarget = guideTarget && previous === guideTarget.fallback;
      var oldDay = wasInGuide && previous.getAttribute('data-day');
      var oldChannel = wasInGuide && previous.getAttribute('data-ch');
      var oldStart = wasInGuide && previous.getAttribute('data-start');
      var oldEnd = wasInGuide && previous.getAttribute('data-end');
      var oldTime = oldStart === null ? NaN : Number(oldStart);
      var oldEndTime = oldEnd === null ? NaN : Number(oldEnd);
      if (isFinite(oldTime) && isFinite(oldEndTime) && oldEndTime > oldTime) oldTime += (oldEndTime - oldTime) / 2;
      var oldScroll = $('guide-scroll'), oldDates = page.querySelector('.datebar');
      var scrollLeft = oldScroll && oldScroll.scrollLeft, scrollTop = oldScroll && oldScroll.scrollTop;
      var datesLeft = oldDates && oldDates.scrollLeft;
      // A partial response may still leave this day uncovered. Display
      // what arrived without immediately starting the same request again;
      // selecting the day explicitly remains an available retry.
      RENDER.guide(true, oldDay === null && oldChannel !== null && isFinite(oldTime) ? { id: oldChannel, time: oldTime } : null);
      var newScroll = $('guide-scroll'), newDates = page.querySelector('.datebar');
      if (newScroll && oldScroll) {
        newScroll.scrollLeft = scrollLeft; newScroll.scrollTop = scrollTop;
        if (newScroll._updateGuideLabels) newScroll._updateGuideLabels();
      }
      if (newDates && oldDates) newDates.scrollLeft = datesLeft;
      if (wasInGuide) {
        if (followTarget && S.pageFocus.guide) {
          if (guideTarget) guideTarget.fallback = S.pageFocus.guide;
          if (modalBack) modalBack.back = S.pageFocus.guide; else FOCUS.set(S.pageFocus.guide);
          return;
        }
        var candidates = page.querySelectorAll(oldDay !== null ? '.datebar .chip' : '.gp');
        var restored = Array.prototype.filter.call(candidates, function (el) {
          return oldDay !== null ? el.getAttribute('data-day') === oldDay :
            el.getAttribute('data-ch') === oldChannel && el.getAttribute('data-start') === oldStart;
        })[0];
        if (!restored && oldDay === null && oldChannel !== null && oldStart !== null) {
          // A broadcaster can move or replace the selected programme while a
          // refresh is pending. Keep navigation on the same channel row.
          var sameChannel = Array.prototype.filter.call(candidates, function (el) {
            return el.getAttribute('data-ch') === oldChannel && !el.classList.contains('gp-placeholder');
          });
          restored = guideProgrammeNear(sameChannel, oldTime);
          if (!restored) restored = Array.prototype.filter.call(candidates, function (el) {
            return el.getAttribute('data-ch') === oldChannel && el.classList.contains('gp-placeholder');
          })[0];
        }
        var focusTarget = restored || page.querySelector('.datebar .chip[data-day="' + S.guideDay + '"]') || S.pageFocus.guide || page.querySelector('.datebar .chip');
        if (modalBack) modalBack.back = focusTarget; else FOCUS.set(focusTarget);
      }
    }
  }
  function requestGuideDay(day, quiet) {
    var version = loginVersion, generation = guideGeneration;
    var key = version + ':' + generation + ':' + day.date;
    if (guideLoading[key]) return;
    guideLoading[key] = true;
    loadGuide(day.start, day.end, quiet ? { quiet: true } : undefined).then(function (loaded) {
      delete guideLoading[key];
      updateVisibleGuideAfterLoad(loaded, day.date, version, generation);
    }).catch(function (e) {
      delete guideLoading[key];
      if (version === loginVersion && generation === guideGeneration && e && e.message === 'not-signed-in') {
        goLogin('Seanss on aegunud. Logi uuesti sisse.');
      }
    });
  }
  var guidePrefetchTimer = null;
  function scheduleGuidePrefetch(dayOffset) {
    clearTimeout(guidePrefetchTimer);
    var version = loginVersion, generation = guideGeneration;
    var currentDay = typeof dayOffset === 'number' ? dayOffset : S.guideDay;
    guidePrefetchTimer = setTimeout(function () {
      guidePrefetchTimer = null;
      var sameView = (S.screen === 'player' && currentDay === 0) ||
        (S.screen === 'main' && S.page === 'guide' && S.guideDay === currentDay);
      if (version !== loginVersion || generation !== guideGeneration || document.hidden ||
          !sameView || !playableChannels().length) return;
      var now = Date.now();
      [currentDay - 1, currentDay + 1].forEach(function (offset) {
        if (offset < -14 || offset > 3) return;
        var day;
        try { day = API.calendarDay(offset, now); } catch (e) { return; }
        if (!guideRangeFresh(day.start, day.end, now)) requestGuideDay(day, true);
      });
    }, 750);
  }
  RENDER.guide = function (skipLoad, missingFocus) {
    var page = $('page-guide');
    var guideChannels = playableChannels();
    var now = Date.now(), selected;
    try { selected = API.calendarDay(S.guideDay, now); }
    catch (e) { page.innerHTML = '<h1 class="page-title">Telekava</h1><p class="muted empty-state">Telekava vajab Europe/Tallinn ajavööndi tuge.</p>'; return; }
    var dayStart = selected.start, dayEnd = selected.end;
    var loadedDay = S.guideRanges.some(function (range) { return range[0] <= dayStart && range[1] >= dayEnd; });
    var freshDay = loadedDay && guideRangeFresh(dayStart, dayEnd, now);
    var loadKey = loginVersion + ':' + guideGeneration + ':' + selected.date;
    if (!skipLoad && !freshDay && guideChannels.length) {
      requestGuideDay(selected, false);
    }
    if (!skipLoad) scheduleGuidePrefetch();
    var names = { '-1': 'Eile', '0': 'Täna', '1': 'Homme' };
    var wd = ['P', 'E', 'T', 'K', 'N', 'R', 'L'];
    var dates = '';
    // Telia can offer up to 14 days of catch-up. Older days load on demand,
    // avoiding a large burst of guide requests on app startup.
    for (var d = -14; d <= 3; d++) {
      var dt = API.calendarDay(d, now);
      var label = names[d] || (wd[dt.weekday] + ' ' + dt.day + '.' + dt.month);
      dates += '<button class="chip focusable' + (d === S.guideDay ? ' on' : '') + '" data-day="' + d + '">' + label + '</button>';
    }
    var width = (dayEnd - dayStart) / 60000 * PX_PER_MIN;
    var times = '';
    for (var time = dayStart; time < dayEnd; time += 1800000) times += '<span data-ui-left="' + (280 + (time - dayStart) / 60000 * PX_PER_MIN) + '">' + hhmm(time) + '</span>';
    var hasProgrammes = false;
    var rows = guideChannels.map(function (ch) {
      var progs = (S.guide[ch.id] || []).filter(function (p) { return p.endAt > dayStart && p.startAt < dayEnd; });
      if (progs.length) hasProgrammes = true;
      var waitingForChannel = guideTarget && guideTarget.edge && String(ch.id) === guideTarget.id &&
        !progs.some(function (p) { return String(p.startAt) !== guideTarget.excludeStart; });
      var missingFocusedChannel = missingFocus && String(ch.id) === String(missingFocus.id) && !progs.length;
      var placeholderStart = guideTarget && guideTarget.direction === 'left' ? dayEnd - 1800000 : dayStart;
      if (missingFocusedChannel && !waitingForChannel) placeholderStart = Math.max(dayStart, Math.min(dayEnd - 1800000, missingFocus.time - 900000));
      var placeholder = waitingForChannel || missingFocusedChannel ? '<button class="gp gp-placeholder focusable" data-ch="' + esc(ch.id) +
        '" data-start="' + placeholderStart + '" data-end="' + (placeholderStart + 1800000) + '" data-waiting="' +
        (!!guideLoading[loadKey]) + '" data-retry="' + (!freshDay) + '" data-ui-left="' + (280 + (placeholderStart - dayStart) / 60000 * PX_PER_MIN) +
        '" data-ui-width="' + (30 * PX_PER_MIN) + '"><div class="gp-text"><div class="t">' +
        (guideLoading[loadKey] ? 'Laadin…' : 'Saateinfo puudub') + '</div></div></button>' : '';
      return '<div class="grow" data-ui-width="' + (280 + width) + '"><div class="gch">' + logoHtml(ch) + '<span>' + esc(channelLabel(ch)) + '</span></div>' +
        progs.map(function (p) {
          var s = Math.max(p.startAt, dayStart), e = Math.min(p.endAt, dayEnd);
          var left = 280 + (s - dayStart) / 60000 * PX_PER_MIN, w = (e - s) / 60000 * PX_PER_MIN;
          var cls = 'gp focusable' + (RULES.isNow(p, now) ? ' live' : (p.endAt < now ? ' past' : ''));
          return '<button class="' + cls + '" data-ch="' + esc(ch.id) + '" data-start="' + p.startAt + '" data-end="' + p.endAt + '" data-ui-left="' + left + '" data-ui-width="' + w + '">' +
            '<div class="gp-text"><div class="t">' + esc(programmeTitle(p)) + '</div><div class="muted">' + hhmm(p.startAt) + '–' + hhmm(p.endAt) + '</div></div></button>';
        }).join('') + placeholder + '</div>';
    }).join('');
    var nowLine = (S.guideDay === 0) ? '<div class="nowline" id="guide-nowline" data-ui-left="' + (280 + (now - dayStart) / 60000 * PX_PER_MIN) + '"></div>' : '';
    var guideHint = !guideChannels.length ? 'Kanaleid ei ole praegu saadaval.' :
      (guideLoading[loadKey] ? (loadedDay ? 'Uuendan telekava…' : 'Laadin telekava…') :
        (!loadedDay ? 'Telekava pole täielik. Vali kuupäev uuesti, et proovida.' :
          (!freshDay ? 'Telekava võib olla aegunud. Vali kuupäev uuesti, et uuendada.' :
            (!hasProgrammes ? 'Selle päeva saatekava puudub.' : 'Vali saade, et näha infot.'))));
    page.innerHTML = '<h1 class="page-title">Telekava</h1><div class="datebar" data-scroll="x">' + dates + '</div>' +
      '<div class="guide-preview" id="guide-preview">' + guideHint + '</div>' +
      '<div class="guide" id="guide-scroll" data-guide-date="' + selected.date + '" data-scroll="xy" data-pad-left="300"><div class="guide-inner" data-ui-width="' + (280 + width) + '">' +
      '<div class="timeline" data-ui-width="' + (280 + width) + '"><div class="tl-cover"></div>' + times + '</div>' + nowLine + rows + '</div></div>';
    present(page);
    var datebar = page.querySelector('.datebar');
    var activeDate = page.querySelector('.datebar .chip[data-day="' + S.guideDay + '"]');
    if (datebar && activeDate) {
      datebar.scrollLeft = Math.max(0, activeDate.offsetLeft - datebar.offsetLeft -
        (datebar.clientWidth - activeDate.offsetWidth) / 2);
    }
    var gs = $('guide-scroll');
    var anchor = S.guideDay === 0 ? now - 30 * 60000 : dayStart + 18 * 3600000;
    gs.scrollLeft = Math.max(0, (anchor - dayStart) / 60000 * PX_PER_MIN);
    keepGuideLabelsVisible(gs);
    Array.prototype.forEach.call(page.querySelectorAll('.datebar .chip'), function (el) {
      el.onclick = function () { guideTarget = null; S.guideDay = +el.getAttribute('data-day'); RENDER.guide(); FOCUS.set(page.querySelector('.chip[data-day="' + S.guideDay + '"]')); };
    });
    Array.prototype.forEach.call(page.querySelectorAll('.gp'), function (el) {
      el.onclick = function () {
        if (el.classList.contains('gp-placeholder')) {
          if (!guideLoading[loadKey] && el.getAttribute('data-retry') === 'true') {
            RENDER.guide();
            if (S.pageFocus.guide) FOCUS.set(S.pageFocus.guide);
            if (guideTarget) guideTarget.fallback = FOCUS.get();
          }
          return;
        }
        var selectedProgramme = findProg(el);
        var selectedChannel = selectedProgramme && channelById(selectedProgramme.channelId);
        if (RULES.isRecordingAvailable(selectedProgramme, selectedChannel, Date.now())) {
          playChannel(selectedChannel, selectedProgramme);
        } else showProgramme(selectedProgramme, el, true);
      };
    });
    if (page._guideFocusListener) page.removeEventListener('tvfocus', page._guideFocusListener);
    page._guideFocusListener = function (ev) {
      if (!ev.target.classList.contains('gp')) return;
      if (ev.target.classList.contains('gp-placeholder')) {
        var placeholderPreview = $('guide-preview');
        if (placeholderPreview) placeholderPreview.textContent = ev.target.getAttribute('data-waiting') === 'true' ?
          'Laadin selle kanali telekava…' : (ev.target.getAttribute('data-retry') === 'true' ?
            'Selle kanali telekava jäi laadimata. Vajuta OK, et proovida uuesti.' : 'Selle päeva saateinfo puudub.');
        return;
      }
      var p = findProg(ev.target), ch = channelById(ev.target.getAttribute('data-ch'));
      var pv = $('guide-preview'); if (pv && p) pv.innerHTML = '<b>' + esc(programmeTitle(p)) + '</b>' + esc(ch ? ch.name : '') + ' · ' + hhmm(p.startAt) + '–' + hhmm(p.endAt);
    };
    page.addEventListener('tvfocus', page._guideFocusListener);
    // If programmes are still loading, focus the selected date rather than the
    // first (oldest) date. Otherwise entering the guide scrolls away from today.
    var firstProgramme = page.querySelector('.gp');
    var defaultItems = firstProgramme ? Array.prototype.filter.call(page.querySelectorAll('.gp'), function (el) {
      return el.getAttribute('data-ch') === firstProgramme.getAttribute('data-ch');
    }) : [];
    var focusTime = S.guideDay === 0 ? now : anchor;
    S.pageFocus.guide = page.querySelector('.gp.live') || guideProgrammeNear(defaultItems, focusTime) || firstProgramme || activeDate;
    if (guideTarget) {
      var targetItems = Array.prototype.filter.call(page.querySelectorAll('.gp'), function (el) {
        return !el.classList.contains('gp-placeholder') && el.getAttribute('data-ch') === guideTarget.id &&
          (guideTarget.excludeStart === undefined || el.getAttribute('data-start') !== guideTarget.excludeStart);
      });
      if (targetItems.length) {
        S.pageFocus.guide = (guideTarget.edge ? null : targetItems.filter(function (el) { return el.classList.contains('live'); })[0]) ||
          guideProgrammeNear(targetItems, guideTarget.edge ? guideTarget.time : focusTime) || targetItems[0];
        guideTarget = null;
      } else if (guideTarget.edge) {
        // Keep focus on the same channel row even while that day's data is
        // loading or unavailable; never redirect held arrows to the date bar.
        S.pageFocus.guide = page.querySelector('.gp-placeholder') || activeDate;
      }
    }
  };
  function findProg(el) {
    var list = S.guide[el.getAttribute('data-ch')] || [], st = +el.getAttribute('data-start');
    for (var i = 0; i < list.length; i++) if (list[i].startAt === st) return list[i];
    return null;
  }

  function moveGuideDay(page, programme, direction) {
    var nextDay = S.guideDay + (direction === 'right' ? 1 : -1);
    if (nextDay < -14 || nextDay > 3) {
      toast('Rohkemate päevade telekava pole saadaval.');
      return;
    }
    var channelId = programme.getAttribute('data-ch');
    var start = programme.getAttribute('data-start'), end = programme.getAttribute('data-end');
    var boundary = direction === 'right' ? Number(end) : Number(start) - 1;
    if (channelId === null || start === null || end === null || !isFinite(boundary)) return;
    S.guideDay = nextDay;
    guideTarget = { id: String(channelId), edge: true, direction: direction, time: boundary, excludeStart: start, fallback: null };
    RENDER.guide();
    var target = S.pageFocus.guide || page.querySelector('.datebar .chip[data-day="' + S.guideDay + '"]');
    if (target) FOCUS.set(target);
    if (guideTarget) guideTarget.fallback = FOCUS.get();
  }

  // Keep the same time while moving through channel rows. Geometric nearest
  // neighbours can drift by hours when a long programme overlaps shorter ones.
  var guideAnchorTime = null, guideAnchorElement = null;
  function guideItemBounds(el) {
    var programme = findProg(el);
    if (programme || !el.classList.contains('gp-placeholder')) return programme;
    var start = el.getAttribute('data-start'), end = el.getAttribute('data-end');
    if (start === null || end === null) return null;
    return { startAt: Number(start), endAt: Number(end) };
  }
  function moveGuideVertical(page, before, direction) {
    var row = before.closest && before.closest('.grow');
    if (!row) return false;
    var rows = Array.prototype.slice.call(page.querySelectorAll('.grow'));
    var index = rows.indexOf(row), current = guideItemBounds(before);
    if (index < 0 || !current) return false;
    if (guideAnchorElement !== before || !isFinite(guideAnchorTime)) {
      var now = Date.now(), day = API.calendarDay(S.guideDay, now);
      var start = Math.max(day.start, current.startAt), end = Math.min(day.end, current.endAt);
      if (!isFinite(start) || !isFinite(end) || end <= start) return false;
      guideAnchorTime = S.guideDay === 0 && now >= start && now < end ? now : start + (end - start) / 2;
    }
    var step = direction === 'up' ? -1 : 1;
    for (var i = index + step; i >= 0 && i < rows.length; i += step) {
      var best = null, distance = Infinity, bestContains = false;
      Array.prototype.forEach.call(rows[i].querySelectorAll('.gp'), function (candidate) {
        var p = guideItemBounds(candidate);
        if (!p || !isFinite(p.startAt) || !isFinite(p.endAt) || p.endAt <= p.startAt) return;
        var contains = p.startAt <= guideAnchorTime && guideAnchorTime < p.endAt;
        var d = guideAnchorTime < p.startAt ? p.startAt - guideAnchorTime :
          (guideAnchorTime >= p.endAt ? guideAnchorTime - p.endAt : 0);
        if ((contains && !bestContains) || (contains === bestContains && d < distance)) {
          distance = d; best = candidate; bestContains = contains;
        }
      });
      if (best) { guideAnchorElement = best; FOCUS.set(best); return true; }
    }
    if (direction === 'up') {
      var selectedDay = page.querySelector('.datebar .chip[data-day="' + S.guideDay + '"]');
      if (!selectedDay) return false;
      guideAnchorElement = null;
      FOCUS.set(selectedDay);
    }
    return true;
  }
  function showProgramme(p, back, allowLiveRestart) {
    if (!p) return;
    var ch = channelById(p.channelId), now = Date.now();
    var live = RULES.isNow(p, now), future = RULES.isFuture(p, now), past = p.endAt < now;
    var catchup = RULES.isRecordingAvailable(p, ch, now), duration = RULES.formattedDuration(p);
    var reminded = S.reminders.some(function (r) { return r.id === p.id; });
    var actions = '';
    if (live) {
      actions += '<button class="btn primary focusable" data-a="watch">' + (allowLiveRestart ? 'Vaata otse' : 'Vaatan') + '</button>';
      if (allowLiveRestart && ch) actions += '<button class="btn focusable" data-a="catchup">Vaata algusest</button>';
    }
    else if (catchup) actions += '<button class="btn primary focusable" data-a="catchup">Vaatan järele</button>';
    else if (future) actions += '<button class="btn primary focusable" data-a="remind">' + (reminded ? 'Eemalda meelespea' : 'Lisa meelespea') + '</button>';
    actions += '<button class="btn focusable hidden" data-a="more">Loe pikemalt</button>';
    actions += '<button class="btn focusable" data-a="close">Sulgen</button>';
    modal('<div class="programme-details"><h2>' + esc(programmeTitle(p)) + '</h2><div class="meta">' + esc(ch ? channelLabel(ch) : '') + ' · ' + hhmm(p.startAt) + '–' + hhmm(p.endAt) +
      (duration ? ' · ' + esc(duration) : '') +
      (live ? ' · Eetris' : (future ? ' · Saade on tulekul' : (past ? '' : ' · Saate olek uueneb'))) + '</div><p>' + esc(p.description || 'Info puudub') + '</p><div class="modal-actions">' + actions + '</div></div>',
      back, function (a) {
        if (a === 'more') { showProgrammeFull(p, detailsState && detailsState.back, allowLiveRestart); return; }
        if (a !== 'watch' && a !== 'catchup' && a !== 'remind') return;
        // The guide can refresh or cross a programme boundary while this
        // dialog is open. Never start a different live show from stale data.
        var currentChannel = channelById(p.channelId), currentProgramme = (S.guide[p.channelId] || []).filter(function (item) {
          return String(item.id) === String(p.id) && item.startAt === p.startAt;
        })[0];
        if (!currentChannel || !currentProgramme) { toast('Saade on kavas muutunud. Ava saade uuesti.'); return; }
        var currentTime = Date.now();
        if ((a === 'watch' && !RULES.isNow(currentProgramme, currentTime)) ||
            (a === 'catchup' && !RULES.isRecordingAvailable(currentProgramme, currentChannel, currentTime) &&
              !(allowLiveRestart && RULES.isNow(currentProgramme, currentTime))) ||
            (a === 'remind' && !RULES.isFuture(currentProgramme, currentTime))) {
          toast('Saate olek muutus. Vali soovitud tegevus uuesti.');
          showProgramme(currentProgramme, FOCUS.get(), allowLiveRestart);
          return;
        }
        if (a === 'watch' || a === 'catchup') playChannel(currentChannel, a === 'catchup' ? currentProgramme : null);
        if (a === 'remind') {
          var currentReminder = S.reminders.some(function (r) { return r.id === currentProgramme.id; });
          if (currentReminder) { S.reminders = S.reminders.filter(function (r) { return r.id !== currentProgramme.id; }); toast('Meelespea eemaldatud'); }
          else { S.reminders.push({ id: currentProgramme.id, title: currentProgramme.title, startAt: currentProgramme.startAt, channelId: currentProgramme.channelId }); toast('Meelespea lisatud'); }
          store('reminders', S.reminders);
        }
      });
    var detailsState = modalState;
    var details = $('modal-box').querySelector('.programme-details');
    if (details) {
      var more = details.querySelector('[data-a="more"]');
      var truncated = Array.prototype.some.call(details.querySelectorAll('h2, .meta, p'), function (el) {
        // Glyphs can extend a couple of pixels beyond their line box without
        // being truncated. Avoid offering a redundant full-details action.
        return el.scrollHeight > el.clientHeight + 4 || el.scrollWidth > el.clientWidth + 4;
      });
      if (more && truncated) more.classList.remove('hidden');
    }
  }
  function showProgrammeFull(p, back, allowLiveRestart) {
    var ch = channelById(p.channelId);
    modal('<div class="programme-full"><h2>Saateinfo</h2><div class="programme-full-text focusable" data-scroll="y" tabindex="0">' +
      '<h3>' + esc(programmeTitle(p)) + '</h3><div class="meta">' + esc(ch ? channelLabel(ch) : '') + ' · ' +
      hhmm(p.startAt) + '–' + hhmm(p.endAt) + '</div><p>' + esc(p.description || 'Info puudub') +
      '</p></div><div class="modal-actions"><button class="btn focusable" data-a="return">Tagasi</button></div></div>',
      back, function (a) { if (a === 'return') showProgramme(p, fullState && fullState.back, allowLiveRestart); });
    var fullState = modalState;
    fullState.onBack = function () { showProgramme(p, fullState.back, allowLiveRestart); };
  }

  // ---------- Catalogue: films, series, video rental, kids corner ----------
  function sessionOptional(promise) {
    return Promise.resolve().then(function () { return promise(); }).catch(function (error) {
      if (error && error.message === 'not-signed-in') throw error;
      return null;
    });
  }
  function loadEntitlements(source, refresh) {
    return sessionOptional(function () {
      return typeof source.entitlements === 'function' ? source.entitlements(refresh) : null;
    });
  }
  function catalogueFailed(error) {
    if (error && error.message === 'not-signed-in') { goLogin('Seanss on aegunud. Logi uuesti sisse.'); return true; }
    return false;
  }
  function accessOf(item, ent) {
    return ent ? RULES.vodAccess(item, ent.packets, ent.orders) : null;
  }
  // Short badge under a poster: what the account may watch, never a promise.
  function accessLabel(item, ent) {
    var access = accessOf(item, ent);
    if (access === 'included') return 'Sinu paketis';
    if (access === 'rented') return 'Laenutatud';
    if (access === 'rental') return 'Laenutus ' + RULES.formatPrice(item.price);
    if (access === 'package' && Array.isArray(item.packetIds) && item.packetIds.length) return 'Vajab lisapaketti';
    if (access === 'unknown' && item.price != null) return RULES.formatPrice(item.price);
    return '';
  }
  function itemLookup(items) {
    return function (id) { for (var k = 0; k < items.length; k++) if (String(items[k].id) === String(id)) return items[k]; return null; };
  }
  // Horizontal rails, one per Telia category. Rails load a few at a time as
  // the highlight moves down, so an old TV never requests the whole catalogue.
  function loadCatalogueRails(host, section, isCurrent, note) {
    var source = API.source, prefix = host.id;
    host.innerHTML = '<p class="muted empty-state">Laadin valikut…</p>';
    // The service call may throw synchronously; the page is already drawn.
    Promise.resolve().then(function () {
      return Promise.all([source.catalogue(section), loadEntitlements(source)]);
    }).then(function (result) {
      if (!isCurrent() || !document.body.contains(host)) return;
      var rails = result[0].filter(function (rail) { return rail.type !== 'channels'; }), ent = result[1];
      var state = rails.map(function () { return 0; }), shown = 0, pending = 0;
      var noItemsMessage = 'Valik on tühi.';
      host.innerHTML = (note ? '<p class="muted catalogue-note">' + esc(note) + '</p>' : '') + rails.map(function (rail, n) {
        return '<div class="rail hidden" id="' + prefix + '-rail-' + n + '" data-rail="' + n + '"><h3>' + esc(rail.title) +
          '</h3><div class="rail-track" id="' + prefix + '-track-' + n + '" data-scroll="x"></div></div>';
      }).join('') + '<p class="muted empty-state" id="' + prefix + '-status">' + (rails.length ? 'Laadin valikut…' : 'Valik on tühi.') + '</p>';
      function status() {
        var el = $(prefix + '-status'); if (!el) return;
        var done = !pending && state.every(function (value) { return value === 2; });
        el.textContent = shown ? '' : done ? noItemsMessage : 'Laadin valikut…';
        el.classList.toggle('hidden', !!shown);
      }
      function loadNext() { for (var n = 0; n < rails.length; n++) if (!state[n]) { load(n); return; } }
      function load(n) {
        if (n >= rails.length || state[n]) return;
        state[n] = 1; pending++;
        Promise.resolve().then(function () { return source.catalogueItems(section, rails[n], 0); }).then(function (page) {
          return page.items;
        }, function (error) {
          if (isCurrent() && !catalogueFailed(error)) noItemsMessage = 'Valiku laadimine ebaõnnestus.';
          return null;
        }).then(function (items) {
          pending--; state[n] = 2;
          if (!isCurrent() || !document.body.contains(host)) return;
          var el = $(prefix + '-rail-' + n), track = $(prefix + '-track-' + n);
          if (el && track && items && items.length) {
            track.innerHTML = items.map(function (item) { return tileHtml(item, { poster: true, sub: accessLabel(item, ent) }); }).join('');
            wireTiles(track, itemLookup(items));
            el.classList.remove('hidden'); shown++;
            if (shown === 1 && S.screen === 'main' && !menuFocused() && $('modal').classList.contains('hidden')) {
              var focus = FOCUS.get();
              if (!focus || !document.body.contains(focus) || focus === document.body) FOCUS.first(track);
            }
          } else loadNext(); // keep the list growing past empty rails
          status();
        });
      }
      host.addEventListener('tvfocus', function (ev) {
        var rail = ev.target.closest && ev.target.closest('.rail'); if (!rail) return;
        var n = Number(rail.getAttribute('data-rail'));
        for (var k = n + 1; k <= n + 3; k++) load(k);
      });
      for (var first = 0; first < 4; first++) load(first);
      status();
    }).catch(function (error) {
      if (!isCurrent() || catalogueFailed(error) || !document.body.contains(host)) return;
      host.innerHTML = '<p class="muted empty-state">Valiku laadimine ebaõnnestus.</p>';
    });
  }
  // One category as a grid (kids corner). Loads up to four pages.
  function loadCatalogueGrid(grid, section, key, isCurrent) {
    var source = API.source;
    grid.innerHTML = '<p class="muted empty-state">Laadin valikut…</p>';
    Promise.resolve().then(function () {
      return Promise.all([source.catalogue(section), loadEntitlements(source)]);
    }).then(function (result) {
      if (!isCurrent()) return;
      var rail = result[0].filter(function (r) { return r.key === key; })[0], ent = result[1], all = [];
      if (!rail) { grid.innerHTML = '<p class="muted empty-state">Info puudub</p>'; return; }
      function page(offset) {
        return Promise.resolve().then(function () { return source.catalogueItems(section, rail, offset); }).then(function (answer) {
          if (!isCurrent()) return;
          all = all.concat(answer.items);
          var tiles = function (items) {
            return items.map(function (item) { return tileHtml(item, { poster: true, sub: accessLabel(item, ent) }); }).join('');
          };
          // Later pages are appended so an already highlighted poster stays put.
          if (offset && grid.insertAdjacentHTML) grid.insertAdjacentHTML('beforeend', tiles(answer.items));
          else grid.innerHTML = tiles(all);
          wireTiles(grid, itemLookup(all));
          if (!all.length) grid.innerHTML = '<p class="muted empty-state">Info puudub</p>';
          else if (answer.hasMore && answer.items.length && offset + C.catalogueRailSize < C.catalogueRailSize * 4) return page(offset + C.catalogueRailSize);
        });
      }
      return page(0);
    }).catch(function (error) {
      if (!isCurrent() || catalogueFailed(error)) return;
      if (!grid.querySelector('.tile')) grid.innerHTML = '<p class="muted empty-state">Valiku laadimine ebaõnnestus.</p>';
    });
  }

  var filmsRequest = 0;
  var FILM_TABS = [['films', 'Filmid'], ['series', 'Sarjad'], ['rental', 'Videolaenutus']];
  RENDER.films = function () {
    var page = $('page-films'), request = ++filmsRequest, version = loginVersion, tab = S.filmsTab, source = API.source;
    page.innerHTML = '<h1 class="page-title">Filmid ja sarjad</h1><div class="toggle-row">' + FILM_TABS.map(function (t) {
      return '<button class="chip focusable' + (tab === t[0] ? ' on' : '') + '" data-t="' + t[0] + '">' + t[1] + '</button>';
    }).join('') + '</div><div class="rows catalogue-rows" data-scroll="y" id="films-rails"></div>';
    Array.prototype.forEach.call(page.querySelectorAll('.chip'), function (el) {
      el.onclick = function () { S.filmsTab = el.getAttribute('data-t'); RENDER.films(); FOCUS.set(page.querySelector('.chip[data-t="' + S.filmsTab + '"]')); };
    });
    loadCatalogueRails($('films-rails'), tab, function () {
      return request === filmsRequest && version === loginVersion && source === API.source;
    }, tab === 'rental' && !API.isDemo() ?
      'Laenutada saab Telia TV äpis või lehel teliatv.ee. Laenutatud ja sinu paketti kuuluvaid filme saab vaadata siin.' : '');
  };

  var assetRequest = 0;
  function episodeLabel(e) {
    var parts = [];
    if (e.season != null) parts.push('H' + e.season);
    if (e.episode != null) parts.push('O' + e.episode);
    return parts.join(' ');
  }
  function packetNames(item, ent) {
    if (!ent || !ent.packets || !Array.isArray(item.packetIds)) return '';
    return Object.keys(ent.packets).map(function (key) { return ent.packets[key]; }).filter(function (packet) {
      return item.packetIds.indexOf(packet.id) >= 0 && typeof packet.title === 'string' && packet.title && !/^product_/.test(packet.title);
    }).map(function (packet) { return packet.title; }).slice(0, 3).join(', ');
  }
  function showAsset(a, backOverride) {
    if (!a) return;
    var back = backOverride || FOCUS.get(), source = API.source;
    var known = a.type === 'series' || a.type === 'vod' || a.type === 'assets';
    if (API.isDemo() || typeof source.assetDetail !== 'function' || !known) {
      modal('<h2>' + esc(a.title) + '</h2><div class="meta">' + esc([a.year, a.duration ? a.duration + ' min' : '', a.seasons ? a.seasons + ' hooaega' : ''].filter(Boolean).join(' · ')) +
        '</div><p>' + esc(a.description || 'Info puudub') + '</p><div class="modal-actions">' +
        (known ? '<button class="btn primary focusable" data-a="play">Vaatan</button>' : '') +
        '<button class="btn focusable" data-a="close">Sulgen</button></div>', back, function (act) {
        if (act === 'play') playAsset(a);
      });
      return;
    }
    var request = ++assetRequest, version = loginVersion;
    modal('<h2>' + esc(a.title) + '</h2><p>Laadin andmeid…</p><div class="modal-actions">' +
      '<button class="btn focusable" data-a="close">Sulgen</button></div>', back);
    var revision = modalRevision;
    function current() {
      return request === assetRequest && version === loginVersion && source === API.source &&
        revision === modalRevision && !$('modal').classList.contains('hidden');
    }
    Promise.all([source.assetDetail(a), loadEntitlements(source, a._recheck)]).then(function (result) {
      if (!current()) return;
      if (result[0].type === 'series') showSeries(result[0], result[1], back);
      else showFilm(result[0], result[1], back, a);
    }).catch(function (error) {
      if (!current()) return;
      if (error && error.message === 'not-signed-in') { closeModal(); goLogin('Seanss on aegunud. Logi uuesti sisse.'); return; }
      modal('<h2>' + esc(a.title) + '</h2><p>Andmete laadimine ebaõnnestus. Proovi uuesti.</p><div class="modal-actions">' +
        '<button class="btn primary focusable" data-a="retry">Proovi uuesti</button>' +
        '<button class="btn focusable" data-a="close">Sulgen</button></div>', back, function (act) {
        if (act === 'retry') showAsset(a, back);
      });
    });
  }
  // Film or episode details. The play button appears only when the account's
  // packets or active rentals cover the content, or when that could not be
  // checked; Telia's play request still decides in every case.
  function showFilm(d, ent, back, listItem, onBack) {
    var access = accessOf(d, ent) || 'unknown';
    var playable = access === 'included' || access === 'rented' || access === 'unknown';
    var names = packetNames(d, ent);
    var statusText = access === 'included' ? 'Kuulub sinu paketti.' :
      access === 'rented' ? 'Laenutatud – saad vaadata.' :
      access === 'rental' ? 'Laenutuse hind ' + RULES.formatPrice(d.price) + '. Laenuta Telia TV äpis või lehel teliatv.ee – seejärel saad filmi siin vaadata.' :
      access === 'package' ? 'Vaatamiseks on vaja lisapaketti' + (names ? ': ' + names : '') + '. Tellida saab Telia iseteeninduses.' :
      'Vaatamisõigust ei saanud kontrollida.';
    var title = d.seriesTitle ? d.seriesTitle + (episodeLabel(d) ? ' · ' + episodeLabel(d) : '') : d.title;
    var meta = [d.seriesTitle ? d.title : '', d.year, d.duration ? d.duration + ' min' : '', d.ageRating != null ? d.ageRating + '+' : '',
      (d.tags || []).slice(0, 3).join(', ')].filter(Boolean).join(' · ');
    modal('<div class="programme-details"><h2>' + esc(title) + '</h2><div class="meta">' + esc(meta) + '</div><p>' +
      esc(d.description || (d.seriesTitle ? '' : 'Info puudub')) + '</p></div><div class="asset-status">' + esc(statusText) + '</div><div class="modal-actions">' +
      (playable ? '<button class="btn primary focusable" data-a="play">Vaatan</button>' :
        '<button class="btn primary focusable" data-a="recheck">Kontrolli uuesti</button>') +
      '<button class="btn focusable" data-a="close">' + (onBack ? 'Tagasi' : 'Sulgen') + '</button></div>', back, function (act) {
      if (act === 'play') playAsset(d);
      else if (act === 'recheck' && listItem) { listItem._recheck = true; showAsset(listItem, back); listItem._recheck = false; }
      else if (act === 'close' && onBack) onBack();
    });
    if (onBack) modalState.onBack = onBack;
  }
  function showSeries(d, ent, back, season, focusEpisode) {
    var seasons = d.seasons || [];
    if (season == null || seasons.indexOf(season) < 0) season = seasons.length ? seasons[0] : null;
    var episodes = d.episodes.filter(function (e) { return season == null || e.season === season; })
      .sort(function (x, y) { return (x.episode == null ? 0 : x.episode) - (y.episode == null ? 0 : y.episode); });
    var meta = [d.year, seasons.length > 1 ? seasons.length + ' hooaega' : '', d.episodes.length + ' osa',
      d.ageRating != null ? d.ageRating + '+' : '', (d.tags || []).slice(0, 3).join(', ')].filter(Boolean).join(' · ');
    modal('<div class="programme-details series-details"><h2>' + esc(d.title) + '</h2><div class="meta">' + esc(meta) + '</div><p>' +
      esc(d.description || 'Info puudub') + '</p></div>' +
      (seasons.length > 1 ? '<div class="modal-actions season-row">' + seasons.map(function (n) {
        return '<button class="chip focusable' + (n === season ? ' on' : '') + '" data-season="' + n + '">Hooaeg ' + n + '</button>';
      }).join('') + '</div>' : '') +
      '<div class="episode-list" data-scroll="y">' + (episodes.map(function (e) {
        var badge = accessLabel(e, ent);
        return '<button class="episode focusable" data-episode="' + esc(e.id) + '"><span class="episode-title">' +
          esc((e.episode != null ? e.episode + '. ' : '') + (e.title || 'Osa')) + '</span><span class="episode-meta">' +
          esc([e.duration ? e.duration + ' min' : '', badge].filter(Boolean).join(' · ')) + '</span></button>';
      }).join('') || '<p class="muted">Osi ei leitud.</p>') + '</div>' +
      '<div class="modal-actions"><button class="btn focusable" data-a="close">Sulgen</button></div>', back);
    var box = $('modal-box');
    Array.prototype.forEach.call(box.querySelectorAll('[data-season]'), function (el) {
      el.onclick = function () {
        showSeries(d, ent, back, Number(el.getAttribute('data-season')));
        var chip = $('modal-box').querySelector('.chip.on'); if (chip) FOCUS.set(chip);
      };
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-episode]'), function (el) {
      el.onclick = function () {
        var id = el.getAttribute('data-episode');
        var episode = episodes.filter(function (e) { return String(e.id) === id; })[0];
        if (!episode) return;
        var access = accessOf(episode, ent) || 'unknown';
        if (access === 'included' || access === 'rented' || access === 'unknown') { closeModal(); playAsset(episode); return; }
        showFilm(episode, ent, back, null, function () { showSeries(d, ent, back, season, id); });
      };
    });
    var target = focusEpisode != null && box.querySelector('[data-episode="' + String(focusEpisode).replace(/[^0-9A-Za-z_-]/g, '') + '"]');
    FOCUS.set(target || box.querySelector('.episode') || box.querySelector('.focusable'));
  }

  // ---------- Kids ----------
  var kidsRequest = 0;
  RENDER.kids = function () {
    var page = $('page-kids'), request = ++kidsRequest, version = loginVersion, filter = S.kidsFilter, source = API.source;
    var filters = [['kids-channels', 'TV-kanalid'], ['lastefilmid', 'Filmid'], ['lastelavastused', 'Lavastused'], ['multikad', 'Multikad']];
    page.innerHTML = '<h1 class="page-title">Lapsed</h1><div class="toggle-row">' + filters.map(function (f) {
      return '<button class="chip focusable' + (S.kidsFilter === f[0] ? ' on' : '') + '" data-k="' + f[0] + '">' + f[1] + '</button>';
    }).join('') + '</div><div class="grid" data-scroll="y"><div class="grid-inner" id="kids-grid"></div></div>';
    Array.prototype.forEach.call(page.querySelectorAll('.chip'), function (el) {
      el.onclick = function () { S.kidsFilter = el.getAttribute('data-k'); RENDER.kids(); FOCUS.set(page.querySelector('.chip[data-k="' + S.kidsFilter + '"]')); };
    });
    var g = $('kids-grid');
    if (S.kidsFilter === 'kids-channels') {
      function showKidsChannels(channels) {
        g.innerHTML = channels.map(channelTileHtml).join('') || '<p class="muted empty-state">Lastekanaleid ei leitud.</p>';
        wireTiles(g);
      }
      if (source.name === 'demo') {
        showKidsChannels(playableChannels().filter(function (c) { return c.kids === true; }));
      } else {
        g.innerHTML = '<p class="muted empty-state">Lastekanalite laadimine...</p>';
        Promise.resolve().then(function () {
          if (typeof source.kidsPacketId !== 'function') throw new Error('kids-packet-unavailable');
          return source.kidsPacketId();
        }).then(function (id) {
          if (request !== kidsRequest || version !== loginVersion || source !== API.source || g !== $('kids-grid')) return;
          showKidsChannels(playableChannels().filter(function (c) {
            return Array.isArray(c.packetIds) && c.packetIds.indexOf(id) >= 0;
          }));
        }).catch(function () {
          if (request === kidsRequest && version === loginVersion && source === API.source && g === $('kids-grid')) {
            g.innerHTML = '<p class="muted empty-state">Lastekanalite laadimine ebaõnnestus. Proovi TV-kanalite valikut uuesti.</p>';
          }
        });
      }
    } else {
      loadCatalogueGrid(g, 'kids', filter, function () {
        return request === kidsRequest && version === loginVersion && source === API.source && g === $('kids-grid');
      });
    }
  };

  // ---------- Search ----------
  var searchTimer = null, searchRequest = 0, searchArchiveJob = null, searchRefresh = null, searchPendingRender = null, searchIncomplete = false;
  function searchStatus(message, retry) {
    if (S.screen === 'main' && S.page === 'search') {
      $('search-progress').textContent = message;
      $('search-retry').classList.toggle('hidden', !retry);
    }
  }
  function loadSearchArchive() {
    if (S.screen !== 'main' || S.page !== 'search' || !playableChannels().length) return;
    if (searchArchiveJob && searchArchiveJob.version === loginVersion && searchArchiveJob.generation === guideGeneration) return;
    var job = { version: loginVersion, generation: guideGeneration, now: Date.now(), day: 0, segments: [], incomplete: false, consecutiveFailures: 0 };
    searchIncomplete = false;
    searchArchiveJob = job;
    function step() {
      if (searchArchiveJob !== job || job.version !== loginVersion || job.generation !== guideGeneration) return;
      if (S.screen !== 'main' || S.page !== 'search' || S.query.trim().length < 2) {
        searchArchiveJob = null; return;
      }
      while (job.day >= -14) {
        var currentDay = job.day === 0;
        var day = API.calendarDay(job.day--, job.now);
        var covered = S.guideRanges.some(function (range) { return range[0] <= day.start && range[1] >= day.end; });
        // Today's schedule can change while the app remains open. Refresh it
        // for search too; historical days retain their existing cache policy.
        if (!covered || (currentDay && !guideRangeFresh(day.start, day.end, Date.now()))) break;
        day = null;
      }
      if (!day) {
        searchArchiveJob = null;
        searchIncomplete = job.incomplete;
        searchStatus(searchIncomplete ? 'Osa telekavast jäi laadimata või on aegunud.' :
          (searchPendingRender ? 'Uute tulemuste nägemiseks liigu tagasi klaviatuurile.' : ''), searchIncomplete);
        return;
      }
      searchStatus('Otsin varasematest saadetest…');
      loadGuide(day.start, day.end, { segments: job.segments }).then(function (loaded) {
        if (searchArchiveJob !== job || job.version !== loginVersion || job.generation !== guideGeneration) return;
        if (!loaded) {
          // A single unavailable day must not hide results from older days.
          // Stop after repeated failures instead of walking the entire archive
          // during an extended outage; the retry button resumes missing days.
          job.incomplete = true;
          job.consecutiveFailures++;
          if (job.consecutiveFailures >= 2) {
            searchArchiveJob = null; searchIncomplete = true;
            searchStatus('Osa telekavast ei ole praegu saadaval.', true); return;
          }
          step(); return;
        }
        job.consecutiveFailures = 0;
        if (!S.guideRanges.some(function (range) { return range[0] <= day.start && range[1] >= day.end; }) ||
            (currentDay && !guideRangeFresh(day.start, day.end, Date.now()))) job.incomplete = true;
        if (S.screen === 'main' && S.page === 'search' && searchRefresh) searchRefresh();
        step();
      }).catch(function (error) {
        if (searchArchiveJob !== job || job.version !== loginVersion || job.generation !== guideGeneration) return;
        searchArchiveJob = null;
        if (error && error.message === 'not-signed-in') goLogin('Seanss on aegunud. Logi uuesti sisse.');
        else { searchIncomplete = true; searchStatus('Osa telekavast ei ole praegu saadaval.', true); }
      });
    }
    step();
  }
  RENDER.search = function () {
    var page = $('page-search');
    var keys = 'abcdefghijklmnopqrsšzžtuvwõäöüxy0123456789'.split('');
    page.innerHTML = '<h1 class="page-title">Otsing</h1><div class="search-box"><span id="q">' + esc(S.query) + '</span><span class="caret"></span></div>' +
      '<div class="keyboard">' + keys.map(function (k) { return '<button class="key focusable" data-k="' + k + '">' + k + '</button>'; }).join('') +
      '<button class="key wide focusable" data-k=" ">tühik</button><button class="key wide focusable" data-k="del">kustuta</button><button class="key wide focusable" data-k="clr">tühjenda</button></div>' +
      '<div class="search-results" data-scroll="y"><p class="muted" id="search-progress"></p><button class="btn small focusable hidden" id="search-retry">Proovi uuesti</button><div class="grid-inner" id="search-grid"></div></div>';
    $('search-retry').onclick = function () {
      if (searchArchiveJob) return;
      var key = page.querySelector('.keyboard .key');
      if (key) FOCUS.set(key);
      loadSearchArchive();
    };
    if (page._searchFocusListener) page.removeEventListener('tvfocus', page._searchFocusListener);
    page._searchFocusListener = function (ev) {
      var grid = $('search-grid');
      if (searchPendingRender && !modalState && grid && !grid.contains(ev.target)) {
        var render = searchPendingRender; searchPendingRender = null; render();
        if (!searchArchiveJob) searchStatus(searchIncomplete ? 'Osa telekavast jäi laadimata või on aegunud.' : '', searchIncomplete);
      }
    };
    page.addEventListener('tvfocus', page._searchFocusListener);
    Array.prototype.forEach.call(page.querySelectorAll('.key'), function (el) {
      el.onclick = function () {
        var k = el.getAttribute('data-k');
        if (k === 'del') S.query = S.query.slice(0, -1); else if (k === 'clr') S.query = ''; else S.query += k;
        $('q').textContent = S.query;
        clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 400);
      };
    });
    runSearch();
  };
  function runSearch() {
    var g = $('search-grid'), request = ++searchRequest, version = loginVersion, query = S.query.trim(); if (!g) return;
    searchPendingRender = null;
    if (query.length < 2) { searchRefresh = null; searchIncomplete = false; searchStatus(''); g.innerHTML = '<p class="muted empty-state search-hint">Sisesta vähemalt kaks tähte. Otsing leiab filme, sarju ja saateid.</p>'; return; }
    var needle = query.toLowerCase(), latestItems = [], latestFailed = false;
    function stillCurrent() { return request === searchRequest && version === loginVersion && query === S.query.trim() && g === $('search-grid'); }
    function renderResults() {
      if (!stillCurrent()) return;
      var programmes = [];
      Object.keys(S.guide).forEach(function (channelId) {
        (S.guide[channelId] || []).forEach(function (programme) {
          if (programme && typeof programme.title === 'string' && programme.title.toLowerCase().indexOf(needle) >= 0 && channelById(programme.channelId)) programmes.push(programme);
        });
      });
      var searchNow = Date.now();
      function programmeRank(p) { return p.startAt <= searchNow && searchNow < p.endAt ? 0 : p.endAt <= searchNow ? 1 : 2; }
      programmes.sort(function (a, b) {
        var ar = programmeRank(a), br = programmeRank(b);
        return ar !== br ? ar - br : (ar === 2 ? a.startAt - b.startAt : b.startAt - a.startAt);
      });
      programmes = programmes.slice(0, 12);
      var guideTiles = programmes.map(function (p, index) {
        var channel = channelById(p.channelId);
        return tileHtml(p, { poster: true, kind: 'programme', id: 'programme-' + index,
          sub: (channel ? channel.name + ' · ' : '') + API.formatDate(p.startAt) + ' ' + hhmm(p.startAt) + '–' + hhmm(p.endAt) });
      }).join('');
      var assets = latestItems.filter(function (item) {
        return item && item.channelId == null && String(item.type || '').toLowerCase() !== 'programme';
      });
      var assetTiles = assets.slice(0, Math.max(0, 24 - programmes.length)).map(function (item) { return tileHtml(item, { poster: true }); }).join('');
      g.innerHTML = guideTiles + assetTiles || '<p class="muted empty-state">' + (latestFailed ? 'Otsing ebaõnnestus.' : 'Midagi ei leitud.') + '</p>';
      if (latestFailed && guideTiles) g.innerHTML += '<p class="muted empty-state">Muud otsingutulemused ei ole praegu saadaval.</p>';
      wireTiles(g, function (id, kind) {
        if (kind === 'programme') {
          var match = /^programme-(\d+)$/.exec(id);
          return match ? programmes[+match[1]] : null;
        }
        for (var k = 0; k < assets.length; k++) if (String(assets[k].id) === String(id)) return assets[k];
        return null;
      });
    }
    function refreshResults() {
      if (!stillCurrent()) return;
      var focused = FOCUS.get();
      if (modalState || (focused && g.contains && g.contains(focused))) { searchPendingRender = renderResults; return; }
      searchPendingRender = null; renderResults();
    }
    searchRefresh = refreshResults;
    refreshResults();
    loadSearchArchive();
    API.source.search(query).then(function (items) {
      if (!stillCurrent()) return;
      latestItems = items; latestFailed = false; refreshResults();
    }).catch(function () {
      if (stillCurrent()) { latestItems = []; latestFailed = true; refreshResults(); }
    });
  }

  // ---------- Settings ----------
  // RequestConstants.ALLOWED_LANGUAGES_ARRAY (et, en, ru)
  var LANG_NAMES = { et: 'Eesti', en: 'English', ru: 'Русский' };
  var LANGS = C.languages.map(function (l) { return [l, LANG_NAMES[l] || l]; });
  var filmLogEnabled = store('film-log-enabled') === true;
  var lastFilmLog = store('film-log-last');

  // Keep one snapshot per attempt. Only the selected format, a flag and fixed
  // stage labels reach storage, the screen or the inspector console.
  function beginFilmLog(request) {
    var format = 'ootel', widevine = 'teadmata', licenseSeen = false;
    var currentStage, subtitleState = '';
    var subtitles = {
      'subtitle-manifest': 'eesti rada valitud voost',
      'subtitle-file': 'eesti rada valitud failist',
      'subtitle-none': 'sobivat eesti rada ei leitud',
      'subtitle-manual': 'rada valitud menüüst',
      'subtitle-off': 'väljas',
      'subtitle-error': 'raja valimine ebaõnnestus'
    };
    function record(stage) {
      if (request !== playbackRequest) return;
      currentStage = stage;
      lastFilmLog = 'Voog: ' + format + ' · Widevine’i aadress: ' + widevine +
        ' · Shaka litsentsipäring: ' + (licenseSeen ? 'nähtud' : 'seni nägemata') + ' · ' + stage +
        (subtitleState ? ' · Subtiitrid: ' + subtitleState : '');
      store('film-log-last', lastFilmLog);
      $('film-log').textContent = lastFilmLog;
      if (global.console && global.console.info) global.console.info('[Filmilogi] ' + lastFilmLog);
    }
    record('Ootan Telia vastust');
    return {
      selected: function (type, hasWidevine) {
        format = ['multiformat_dash', 'multiformat_hls', 'hls'].indexOf(type) >= 0 ? type : 'valimata';
        widevine = hasWidevine ? 'jah' : 'ei';
        record('Telia vastus');
      },
      shaka: function (event) {
        if (event === 'start') record('Shaka käivitub');
        if (event === 'license' && !licenseSeen) { licenseSeen = true; record('Shaka valmistab litsentsipäringut ette'); }
        if (Object.prototype.hasOwnProperty.call(subtitles, event)) { subtitleState = subtitles[event]; record(currentStage); }
      },
      started: function () { record('Video mängib'); },
      failed: function () { record('Käivitamine ebaõnnestus'); }
    };
  }

  RENDER.settings = function () {
    var page = $('page-settings');
    var lang = LANGS.filter(function (l) { return l[0] === C.language; })[0] || LANGS[0];
    page.innerHTML = '<h1 class="page-title">Seaded</h1><div class="settings-list">' +
      row('user', 'Vaheta kasutajat', S.user ? S.user.name : '') +
      row('lang', 'Sisu keel', lang[1]) +
      row('mode', 'Andmed', API.isDemo() ? 'Näidisandmed' : 'Telia teenus') +
      row('weburl', 'Telia sisselogimise leht', C.webUrl) +
      row('film-log', 'Filmi taasesituse logi', filmLogEnabled ? 'Sees' : 'Väljas') +
      row('logout', API.isDemo() ? 'Logi sisse Telia kaudu' : 'Tagasi sisselogimisse', '') +
      row('about', 'Versioon', C.appVersion) +
      '</div>' + (filmLogEnabled && typeof lastFilmLog === 'string' ?
        '<p class="settings-note">Viimane filmikatse · ' + esc(lastFilmLog) + '</p>' : '') +
      '<p class="settings-note">Rakendus kasutab Telia seanssi, mille Telia enda leht loob. Parooli rakendus ei näe. ' +
      'Telia seansi täielikuks lõpetamiseks logi välja ka Telia lehel.</p>';
    function row(a, label, value) { return '<button class="srow focusable" data-a="' + a + '"><span>' + esc(label) + '</span><span class="v">' + esc(value) + '</span></button>'; }
    Array.prototype.forEach.call(page.querySelectorAll('.srow'), function (el) {
      el.onclick = function () {
        var a = el.getAttribute('data-a');
        if (a === 'user') showProfiles();
        if (a === 'film-log') {
          filmLogEnabled = !filmLogEnabled;
          store('film-log-enabled', filmLogEnabled);
          if (!filmLogEnabled) { lastFilmLog = null; store('film-log-last', null); }
          RENDER.settings(); FOCUS.set(page.querySelector('[data-a="film-log"]'));
        }
        if (a === 'lang') {
          var i = LANGS.map(function (l) { return l[0]; }).indexOf(C.language);
          C.language = LANGS[(i + 1) % LANGS.length][0]; C.save();
          RENDER.settings(); FOCUS.set(page.querySelector('[data-a="lang"]'));
          if (!API.isDemo()) {
            // Old-language guide responses and cached historical days must not
            // be reused after changing the content language.
            guideGeneration++; S.guide = {}; S.guideRanges = []; S.guideFreshRanges = [];
            loadAll();
          }
        }
        if (a === 'mode' || a === 'logout') {
          var wasTelia = !API.isDemo();
          store('mode', null); API.useDemo();
          S.user = null; S.channels = []; S.guide = {}; S.pinUnlocked = {};
          goLogin(wasTelia ? 'Telia seansi lõpetamiseks logi välja ka Telia enda lehel.' : '');
        }
        if (a === 'weburl') editWebUrl(el);
        if (a === 'about') toast('Minu TV ' + C.appVersion + ' · Samsung Tizen');
      };
    });
  };
  function editWebUrl(back) {
    modal('<h2>Telia sisselogimise leht</h2><p>Leht, mille rakendus sisselogimiseks avab. Vaikimisi on see Telia TV ametlik brauserileht.</p>' +
      '<input id="weburl-input" class="focusable weburl-input" value="' + esc(C.webUrl) + '">' +
      '<div class="modal-actions"><button class="btn primary focusable" data-a="save">Salvestan</button><button class="btn focusable" data-a="reset">Taasta vaikimisi</button>' +
      '<button class="btn focusable" data-a="close">Sulgen</button></div>', back, function (a) {
      if (a === 'save') { var v = $('weburl-input').value.trim(); if (/^https:\/\//.test(v)) { C.webUrl = v; C.save(); toast('Salvestatud'); } else toast('Aadress peab algama https://'); }
      if (a === 'reset') { C.webUrl = C.defaultWebUrl; C.save(); toast('Taastatud'); }
      RENDER.settings();
    });
  }

  // ---------- Modal ----------
  var modalState = null, modalRevision = 0;
  function modal(html, back, onAction) {
    profilesRequest++;
    if (numBuf) cancelNumberEntry();
    var m = $('modal'), box = $('modal-box');
    m.classList.remove('player-actions');
    box.innerHTML = html;
    present(box);
    m.classList.remove('hidden');
    modalRevision++;
    modalState = { back: back || FOCUS.get(), onAction: onAction };
    FOCUS.scope(m);
    Array.prototype.forEach.call(box.querySelectorAll('[data-a]'), function (el) {
      el.onclick = function () { var a = el.getAttribute('data-a'); closeModal(); if (onAction) onAction(a); };
    });
    FOCUS.first(box);
  }
  function closeModal() {
    var m = $('modal'); if (m.classList.contains('hidden')) return false;
    m.classList.add('hidden');
    m.classList.remove('player-actions');
    FOCUS.scope($(S.screen));
    var back = modalState && modalState.back;
    modalState = null;
    if (back && document.body.contains(back)) FOCUS.set(back); else FOCUS.first($(S.screen));
    return true;
  }

  // ---------- PIN ----------
  function askPin(onOk) {
    if (Date.now() < S.pin.lockedUntil) {
      toast('PIN-kood on ' + Math.ceil((S.pin.lockedUntil - Date.now()) / 60000) + ' minutit lukus'); return;
    }
    var entered = '', validating = false;
    var back = FOCUS.get();
    var pad = [1, 2, 3, 4, 5, 6, 7, 8, 9, 'del', 0, 'ok'].map(function (k) {
      return '<button class="key focusable" data-p="' + k + '">' + (k === 'del' ? '⌫' : (k === 'ok' ? 'Kinnitan' : k)) + '</button>';
    }).join('');
    var dots = ''; for (var i = 0; i < C.pinLength; i++) dots += '<i></i>';
    var m = $('modal'), box = $('modal-box');
    box.innerHTML = '<h2 class="pin-title">Sisesta PIN-kood</h2><div class="pin-dots" id="pin-dots">' + dots +
      '</div><div class="pin-msg" id="pin-msg">' + (API.isDemo() ? 'Näidisandmete PIN on 1234' : '') + '</div><div class="pin-pad">' + pad + '</div>';
    m.classList.remove('hidden');
    modalRevision++;
    modalState = { back: back, pin: true };
    FOCUS.scope(m);
    function paint() {
      Array.prototype.forEach.call($('pin-dots').children, function (d, n) { d.classList.toggle('on', n < entered.length); d.textContent = n < entered.length ? '•' : ''; });
    }
    function submit() {
      // Validation has a pending state. Keep one request in flight, and ignore
      // results after Back or after another modal replaces this PIN prompt.
      if (validating || entered.length !== C.pinLength) return;
      validating = true;
      var pendingModal = modalState, pendingVersion = loginVersion;
      API.source.validatePin(entered).then(function (r) {
        validating = false;
        if (modalState !== pendingModal || pendingVersion !== loginVersion) return;
        if (r.ok) { S.pin.attempts = C.pinAttempts; closeModal(); onOk(); return; }
        entered = ''; paint();
        if (r.failed) { $('pin-msg').textContent = 'Tekkis tehniline tõrge.'; return; }
        if (!API.isDemo()) {
          // Telia decides attempts and lock time.
          if (r.locked) {
            S.pin.lockedUntil = r.lockedUntilMs || Date.now();
            closeModal(); toast('PIN-kood on ' + Math.max(1, Math.ceil((S.pin.lockedUntil - Date.now()) / 60000)) + ' minutit lukus');
          } else {
            $('pin-msg').textContent = 'Vale PIN, jäänud veel ' + r.remainingAttempts + ' korda';
          }
          return;
        }
        // Sample data: a local stand-in for Telia's counter.
        S.pin.attempts--;
        if (S.pin.attempts <= 0) {
          S.pin.lockedUntil = Date.now() + C.pinLockMinutes * 60000; S.pin.attempts = C.pinAttempts;
          closeModal(); toast('PIN-kood on ' + C.pinLockMinutes + ' minutit lukus');
        } else $('pin-msg').textContent = 'Vale PIN, jäänud veel ' + S.pin.attempts + ' korda';
      }).catch(function () {
        validating = false;
        if (modalState !== pendingModal || pendingVersion !== loginVersion) return;
        entered = ''; paint();
        $('pin-msg').textContent = 'Tekkis tehniline tõrge.';
      });
    }
    Array.prototype.forEach.call(box.querySelectorAll('[data-p]'), function (el) {
      el.onclick = function () {
        if (validating) return;
        var k = el.getAttribute('data-p');
        if (k === 'del') entered = entered.slice(0, -1);
        else if (k === 'ok') { if (entered.length === C.pinLength) submit(); return; }
        else if (entered.length < C.pinLength) entered += k;
        paint();
        if (entered.length === C.pinLength) submit();
      };
    });
    modalState.digit = function (d) {
      if (validating) return;
      if (entered.length < C.pinLength) { entered += d; paint(); if (entered.length === C.pinLength) submit(); }
    };
    FOCUS.first(box);
  }

  // ---------- Player ----------
  function playerEls() { return { video: $('video'), canvas: $('testpic') }; }
  var infoTimer = null;
  var playbackRequest = 0;
  var pendingPlayback = null;
  var playbackEnded = false;
  var playbackFailed = false, playbackRetryOptions = null;
  function pauseError() { toast('Video peatamine või jätkamine ebaõnnestus. Proovi uuesti.'); }
  function setPlaybackPaused(paused) {
    if (pendingPlayback) { pendingPlayback.paused = paused; return; }
    if (PLAYER.setPaused(playerEls(), paused, pauseError) === 'unavailable') pauseError();
  }
  function togglePlaybackPaused() {
    if (pendingPlayback) { pendingPlayback.paused = !pendingPlayback.paused; return; }
    if (PLAYER.togglePause(playerEls(), pauseError) === 'unavailable') pauseError();
  }
  function subtitleLabel(option) {
    if (option.id === 'off') return 'Väljas';
    var languages = { et: 'Eesti', est: 'Eesti', en: 'Inglise', eng: 'Inglise', ru: 'Vene', rus: 'Vene',
      fi: 'Soome', fin: 'Soome', lv: 'Läti', lav: 'Läti', lt: 'Leedu', lit: 'Leedu',
      de: 'Saksa', deu: 'Saksa', sv: 'Rootsi', swe: 'Rootsi', uk: 'Ukraina', ukr: 'Ukraina' };
    var code = String(option.language || '').toLowerCase(), base = code.split(/[-_]/)[0];
    var name = Object.prototype.hasOwnProperty.call(languages, base) ? languages[base] : '';
    if (name && base !== code) name += ' (' + code + ')';
    if (!name && code !== 'und') name = code;
    var label = String(option.label || '').trim();
    if (!name) return label || 'Määramata keel';
    return label && label.toLowerCase() !== name.toLowerCase() && label.toLowerCase() !== code ? name + ' · ' + label : name;
  }
  function subtitleMenu() {
    var options = PLAYER.subtitleOptions(), labels = (options || []).map(subtitleLabel);
    var rows = (options || []).map(function (option, index) {
      var name = labels[index];
      if (labels.indexOf(name) !== labels.lastIndexOf(name)) {
        var ordinal = labels.slice(0, index + 1).filter(function (label) { return label === name; }).length;
        name += ' · rada ' + ordinal;
      }
      return '<button class="btn focusable" data-subtitle="' + index + '" aria-pressed="' + !!option.selected + '">' +
        esc(name) + (option.selected ? ' ✓' : '') + '</button>';
    }).join('');
    var message = !options ? 'Subtiitrite valik pole praegu saadaval.' :
      options.every(function (o) { return o.id === 'off'; }) ? 'Sellel videol pole subtiitriradu.' : '';
    modal('<h2>Subtiitrid</h2><p id="subtitle-status" role="status">' + message + '</p>' +
      (rows ? '<div class="subtitle-options" data-scroll="y">' + rows + '</div>' : '') +
      '<div class="modal-actions">' + (!options ? '<button class="btn focusable" data-a="retry">Proovi uuesti</button>' : '') +
      '<button class="btn focusable" data-a="back">Tagasi</button></div>', null, function (action) {
      if (action === 'retry') subtitleMenu(); else playerMenu(true);
    });
    modalState.onBack = function () { playerMenu(true); };
    var box = $('modal-box'), picker = modalState, request = playbackRequest, selection = 0;
    Array.prototype.forEach.call(box.querySelectorAll('[data-subtitle]'), function (el) {
      el.onclick = function () {
        var choice = ++selection, option = options[Number(el.getAttribute('data-subtitle'))];
        $('subtitle-status').textContent = 'Valin subtiitreid…';
        function finish(ok) {
          if (modalState !== picker || playbackRequest !== request || choice !== selection || S.screen !== 'player') return;
          if (ok) closeModal();
          else $('subtitle-status').textContent = 'Subtiitriraja valimine ebaõnnestus. Proovi uuesti või vali teine rada.';
        }
        PLAYER.selectSubtitle(option.id).then(finish, function () { finish(false); });
      };
    });
    var selected = box.querySelector('[data-subtitle][aria-pressed="true"]');
    if (selected) FOCUS.set(selected);
  }
  function playerMenu(focusSubtitles) {
    // The action panel occupies the same bottom area as the info bar.
    clearTimeout(infoTimer);
    $('infobar').classList.add('off');
    modal('<h2>Vaatamise valikud</h2><div class="modal-actions">' +
      (playbackFailed ? '<button class="btn primary focusable" data-a="restart">Proovi uuesti</button>' :
        playbackEnded ? '<button class="btn primary focusable" data-a="restart">Vaata uuesti</button>' :
          '<button class="btn primary focusable" data-a="continue">Jätkan vaatamist</button>') +
      (S.playing && S.playing.assetId != null ?
        (!playbackFailed && !playbackEnded && !API.isDemo() ? '<button class="btn focusable" data-a="subtitles">Subtiitrid</button>' : '') +
        '<button class="btn focusable" data-a="leave">Lõpetan vaatamise</button>' :
        (S.playingProgramme ? '<button class="btn focusable" data-a="live">Otse-eetrisse</button>' : '') +
        '<button class="btn focusable" data-a="guide">Telekava</button>' +
        '<button class="btn focusable" data-a="channels">Kanalid</button>') + '</div>', null, function (action) {
      if ((action === 'restart' || (action === 'continue' && (playbackEnded || playbackFailed))) && S.playing) {
        playChannel(S.playing, S.playingProgramme, playbackFailed ? playbackRetryOptions : null);
      }
      else if (action === 'subtitles') subtitleMenu();
      else if (action === 'live' && S.playing) playChannel(S.playing);
      else if (action === 'leave') closePlayer();
      else if (action === 'guide' || action === 'channels') closePlayer(action);
    });
    $('modal').classList.add('player-actions');
    if (focusSubtitles) {
      var button = $('modal-box').querySelector('[data-a="subtitles"]');
      if (button) FOCUS.set(button);
    }
  }
  function showInfo() {
    var ch = S.playing; if (!ch) return;
    var np = nowProgramme(ch.id), now = np.now, next = np.next;
    var archive = S.playingProgramme;
    if (archive) { now = archive; next = null; }
    $('ib-vertical-key').textContent = archive ? '▼' : '▲▼';
    $('ib-vertical-label').textContent = archive && archive.asset ? 'valikud / subtiitrid' : archive ? 'valikud' : 'kanal';
    $('ib-ok-label').textContent = archive ? 'paus / jätka' : 'peamenüü';
    $('ib-ok-hold-hint').style.display = archive ? 'none' : '';
    $('ib-left-label').textContent = archive ? '10 s tagasi' : 'kanalid';
    $('ib-right-label').textContent = archive ? '10 s edasi' : 'telekava';
    $('ib-num').textContent = ch.number == null ? '' : ch.number; $('ib-name').textContent = ch.name;
    $('ib-title').textContent = now ? programmeTitle(now) : 'Info puudub';
    $('ib-time').textContent = now ? hhmm(now.startAt) + '–' + hhmm(now.endAt) : '';
    var progress = archive ? PLAYER.progress(playerEls()) :
      (now ? (Date.now() - now.startAt) / (now.endAt - now.startAt) : 0);
    $('ib-progress').style.width = Math.round(Math.max(0, Math.min(1, progress)) * 100) + '%';
    $('ib-next').textContent = archive ? 'Järelvaatamine' : (next ? 'Järgmisena ' + hhmm(next.startAt) + ' ' + programmeTitle(next) : '');
    if (archive && archive.asset) { $('ib-time').textContent = ''; $('ib-next').textContent = ''; }
    var ib = $('infobar'); ib.classList.remove('off');
    clearTimeout(infoTimer); infoTimer = setTimeout(function () { ib.classList.add('off'); }, 5000);
  }
  function playChannel(ch, programme, options) {
    if (!ch) return;
    if (numBuf) cancelNumberEntry();
    if (ch.type === 'abstract') { toast('See on kanalite jaotis.'); return; }
    if (ch.locked && !S.pinUnlocked[ch.id]) { askPin(function () { S.pinUnlocked[ch.id] = true; playChannel(ch, programme, options); }); return; }
    returnToLive = null;
    if (S.screen !== 'player') S.returnFocus = FOCUS.get();
    S.playing = ch;
    S.playingProgramme = programme || null;
    playbackEnded = false;
    playbackFailed = false;
    playbackRetryOptions = options && options.livePause ? { livePause: true } : null;
    var request = ++playbackRequest;
    $('film-log').textContent = '';
    var filmLog = filmLogEnabled && ch.assetId != null && !API.isDemo() ? beginFilmLog(request) : null;
    pendingPlayback = { paused: !!(options && options.livePause), seekSeconds: 0 };
    PLAYER.stop(playerEls());
    show('player');
    FOCUS.scope($('player'));
    var msg = $('player-msg'); msg.textContent = 'Laadin videot…'; msg.style.display = 'block';
    var streamResult;
    try {
      streamResult = API.source.stream(ch, programme, options, function () {
        return request === playbackRequest && S.screen === 'player';
      }, filmLog && filmLog.selected);
    } catch (error) { streamResult = Promise.reject(error); }
    Promise.resolve(streamResult).then(function (stream) {
      if (request !== playbackRequest || S.screen !== 'player') {
        if (stream && stream.release) stream.release().catch(function () {});
        return;
      }
      var startPaused = pendingPlayback && pendingPlayback.paused;
      var initialSeek = pendingPlayback && pendingPlayback.seekSeconds;
      pendingPlayback = null;
      if (stream) stream.startPaused = !!startPaused;
      if (stream && ch.assetId != null) stream.preferEstonianSubtitles = true;
      if (stream && filmLog) stream.onShakaStage = filmLog.shaka;
      var playerType = PLAYER.play(playerEls(), stream, ch.name, ch.color, function (err) {
        if (request !== playbackRequest || S.screen !== 'player') return;
        if (filmLog) filmLog.failed();
        playbackFailed = true;
        if (typeof err === 'string' && /^PLAYER_ERROR_/.test(err)) {
          msg.textContent = stream && (stream.playready || stream.widevine) ?
            'Kaitstud videot ei õnnestunud käivitada. Kontrolli seadme tuge ja võrguühendust.' :
            'Videot ei õnnestunud käivitada. Kontrolli võrguühendust.';
        } else msg.textContent = 'Videot ei õnnestunud käivitada.' + (err ? ' ' + err : '');
        msg.textContent += ' Vajuta OK, et proovida uuesti.'; msg.style.display = 'block';
      }, API.isDemo(), function () {
        if (request !== playbackRequest || S.screen !== 'player') return;
        playbackEnded = true;
        msg.textContent = 'Video lõppes. Vajuta OK, et valida uuesti vaatamine, või Tagasi.';
        msg.style.display = 'block';
      }, function () {
        if (request !== playbackRequest || S.screen !== 'player' || playbackFailed) return;
        if (filmLog) filmLog.started();
        msg.style.display = 'none';
        if (ch.assetId == null) store('last-channel', ch.id);
        if (!programme) scheduleGuidePrefetch(0);
      });
      if (playerType === 'test' && startPaused) PLAYER.setPaused(playerEls(), true);
      if (initialSeek) {
        var seekError = function () { toast('Seda videot ei saa praegu kerida.'); };
        if (!PLAYER.seekBy(playerEls(), initialSeek, showInfo, seekError)) seekError();
      }
      if (!stream && !API.isDemo()) {
        playbackFailed = true;
        msg.textContent = 'Selle kanali sobivat videovoogu ei leitud. Vajuta OK, et proovida uuesti.'; msg.style.display = 'block';
      }
    }).catch(function (err) {
      if (request !== playbackRequest || S.screen !== 'player') return;
      pendingPlayback = null;
      playbackFailed = true;
      if (filmLog) filmLog.failed();
      msg.textContent = err && (err.status === 402 || err.status === 403) ? 'Telia ei andnud sellele sisule vaatamisõigust.' :
        ((err && err.message) || 'Videovoo laadimine ebaõnnestus.');
      msg.textContent += ' Vajuta OK, et proovida uuesti.';
      msg.style.display = 'block';
    });
    // "Jätkan vaatamist"
    if (ch.assetId == null) {
      S.continueWatching = [{ channelId: ch.id }].concat(S.continueWatching.filter(function (c) { return c.channelId !== ch.id; })).slice(0, 8);
      store('continue', S.continueWatching);
    }
    showInfo();
  }
  function playAsset(a) {
    if (!API.isDemo()) {
      // Adult titles use the same PIN gate as locked channels.
      if (a.adult && !S.pinUnlocked['asset-' + a.id]) {
        askPin(function () { S.pinUnlocked['asset-' + a.id] = true; playAsset(a); });
        return;
      }
      var name = a.seriesTitle ? a.seriesTitle + (episodeLabel(a) ? ' · ' + episodeLabel(a) : '') : a.title;
      // Played like an archive programme: OK pauses, arrows seek, Down opens options.
      playChannel({ id: 'asset-' + a.id, assetId: a.id, type: 'asset', number: '', name: name, color: '#5E0092' },
        { id: a.id, asset: true, title: a.seriesTitle && a.title ? a.title : name, startAt: 0, endAt: 0 });
      return;
    }
    playbackRequest++;
    pendingPlayback = null;
    playbackEnded = false;
    playbackFailed = false; playbackRetryOptions = null;
    S.returnFocus = FOCUS.get();
    S.playing = { id: 'asset-' + a.id, number: '', name: a.title, color: 'hsl(' + (a.hue || 280) + ',60%,32%)' };
    S.playingProgramme = null;
    $('film-log').textContent = '';
    show('player'); FOCUS.scope($('player'));
    var msg = $('player-msg'); msg.style.display = 'none';
    PLAYER.play(playerEls(), null, a.title, S.playing.color, null, API.isDemo());
    if (!API.isDemo()) { msg.textContent = 'Filmide esitamine pole veel ühendatud. Tagasi viib filmide juurde.'; msg.style.display = 'block'; }
    showInfo();
  }
  function openChannelsForChannel(channelId) {
    if (S.channelFilter === 'fav' && channelPreferenceIndex(S.favourites, channelId) < 0) S.channelFilter = 'all';
    openPage('channels', true);
    var page = $('page-channels');
    var channel = Array.prototype.filter.call(page.querySelectorAll('.chrow-main'), function (el) {
      return el.getAttribute('data-id') === String(channelId);
    })[0];
    if (channel) { S.pageFocus.channels = channel; FOCUS.set(channel); }
  }
  function closePlayer(destination, allowReturnToLive) {
    returnToLive = allowReturnToLive && !S.playingProgramme && S.playing &&
      (destination === 'guide' || destination === 'channels') ?
      { id: S.playing.id, page: destination } : null;
    playbackRequest++;
    pendingPlayback = null;
    playbackEnded = false;
    playbackFailed = false; playbackRetryOptions = null;
    clearTimeout(infoTimer);
    PLAYER.stop(playerEls());
    // Live TV should open the current guide, even if the last guide visit was
    // to a historical day. Archive navigation keeps its selected day.
    var liveGuideChannel = destination === 'guide' && !S.playingProgramme && S.playing ? S.playing.id : null;
    var listChannel = destination === 'channels' && S.playing && channelById(S.playing.id) ? S.playing.id : null;
    if (destination === 'guide' && !S.playingProgramme) S.guideDay = 0;
    S.playing = null;
    S.playingProgramme = null;
    show('main'); FOCUS.scope($('main'));
    if (destination === 'guide' && liveGuideChannel !== null && liveGuideChannel !== undefined) { openGuideForChannel(liveGuideChannel); return; }
    if (listChannel !== null && listChannel !== undefined) { openChannelsForChannel(listChannel); return; }
    if (destination) { openPage(destination, true); return; }
    if (S.page === 'channels' || S.page === 'home' || (S.page === 'kids' && S.kidsFilter === 'kids-channels')) RENDER[S.page]();
    var back = S.returnFocus;
    if (back && document.body.contains(back)) FOCUS.set(back); else focusPage();
  }
  function zap(step) {
    var channels = playableChannels();
    if (!S.playing || !channels.length) return;
    // A channel refresh replaces the objects even when the same channel IDs
    // remain, so object identity cannot determine the current position.
    var i = -1;
    for (var n = 0; n < channels.length; n++) {
      if (String(channels[n].id) === String(S.playing.id)) { i = n; break; }
    }
    var next = i < 0 ? channels[step > 0 ? 0 : channels.length - 1] :
      channels[(i + step + channels.length) % channels.length];
    playChannel(next);
  }
  var numBuf = '', numTimer = null, numGeneration = 0;
  function cancelNumberEntry() {
    numGeneration++;
    clearTimeout(numTimer); numTimer = null; numBuf = '';
    $('numinput').style.display = 'none';
  }
  function numberKey(d) {
    numBuf = (numBuf + d).slice(-3);
    var box = $('numinput'); box.textContent = numBuf; box.style.display = 'block';
    clearTimeout(numTimer);
    var generation = ++numGeneration;
    numTimer = setTimeout(function () {
      if (generation !== numGeneration) return;
      var n = parseInt(numBuf, 10);
      cancelNumberEntry();
      if (document.hidden || (S.screen !== 'player' && S.screen !== 'main')) return;
      var ch = numberedChannel(n);
      if (ch) playChannel(ch); else toast('Kanalit ' + n + ' ei ole');
    }, 2000);
  }

  // ---------- reminders ----------
  setInterval(function () {
    var now = Date.now(), due = S.reminders.filter(function (r) { return r.startAt <= now; });
    if (!due.length) return;
    S.reminders = S.reminders.filter(function (r) { return r.startAt > now; });
    store('reminders', S.reminders);
    toast(due.length > 1 ? due.length + ' meelespead' : 'Meelespea: "' + due[0].title + '" on käimas', 6000);
  }, 15000);

  // ---------- clock ----------
  var liveGuideAttempt = null, liveGuidePending = null;
  function updateGuideLiveState(scroller, now) {
    if (typeof scroller._guideNextBoundary === 'number' && now >= scroller._guideStateTime && now < scroller._guideNextBoundary) return;
    var next = Infinity;
    Array.prototype.forEach.call(scroller.querySelectorAll('.gp'), function (el) {
      var start = Number(el.getAttribute('data-start')), end = Number(el.getAttribute('data-end'));
      if (!isFinite(start) || !isFinite(end) || end <= start) return;
      el.classList.toggle('live', start < now && now < end);
      el.classList.toggle('past', end < now);
      if (start >= now) next = Math.min(next, start + 1);
      if (end >= now) next = Math.min(next, end === now ? end + 1 : end);
    });
    scroller._guideStateTime = now; scroller._guideNextBoundary = next;
  }
  function rolloverGuide(scroller, now) {
    var page = $('page-guide'), focused = FOCUS.get();
    var wasInGuide = !!(focused && page.contains(focused));
    var channel = wasInGuide && focused.classList.contains('gp') ? focused.getAttribute('data-ch') : null;
    var start = channel !== null ? focused.getAttribute('data-start') : null;
    var oldDay = S.guideDay, oldDate = scroller.getAttribute('data-guide-date');
    var scrollTop = scroller.scrollTop, scrollLeft = scroller.scrollLeft;
    // A viewer on Today follows the new day. Other date selections keep the
    // same calendar date as their relative offset shifts at midnight.
    if (oldDay !== 0) {
      var found = false;
      for (var d = -14; d <= 3; d++) {
        if (API.calendarDay(d, now).date === oldDate) { S.guideDay = d; found = true; break; }
      }
      if (!found) S.guideDay = oldDate < API.calendarDay(-14, now).date ? -14 : 3;
    }
    guideTarget = channel !== null ? { id: String(channel), fallback: null } : null;
    RENDER.guide();
    var updated = $('guide-scroll');
    if (updated) {
      updated.scrollTop = scrollTop;
      if (oldDay !== 0 && found) updated.scrollLeft = scrollLeft;
      if (updated._updateGuideLabels) updated._updateGuideLabels();
    }
    if (wasInGuide) {
      var exact = null;
      if (oldDay !== 0 && found && channel !== null) {
        exact = Array.prototype.filter.call(page.querySelectorAll('.gp'), function (el) {
          return el.getAttribute('data-ch') === channel && el.getAttribute('data-start') === start;
        })[0];
      }
      // Until the channel's data is loaded, focus the date and follow the
      // pending channel only if the viewer remains there.
      var target = exact || (channel !== null && !guideTarget ? S.pageFocus.guide :
        page.querySelector('.datebar .chip[data-day="' + S.guideDay + '"]'));
      if (target) FOCUS.set(target); else FOCUS.first(page);
      if (guideTarget) guideTarget.fallback = FOCUS.get();
    }
  }
  function refreshLiveGuide() {
    if (document.hidden || S.screen !== 'player' || S.playingProgramme || !S.playing || !S.channels.length) return;
    if (!S.channels.some(function (channel) { return String(channel.id) === String(S.playing.id); })) return;
    var now = Date.now(), day;
    try { day = API.calendarDay(0, now); } catch (e) { return; }
    if (guideRangeFresh(day.start, day.end, now)) return;
    var version = loginVersion, generation = guideGeneration;
    if (liveGuidePending && liveGuidePending.version === version && liveGuidePending.generation === generation &&
        liveGuidePending.date === day.date) return;
    if (liveGuideAttempt && liveGuideAttempt.version === version && liveGuideAttempt.generation === generation &&
        liveGuideAttempt.date === day.date && now >= liveGuideAttempt.at && now - liveGuideAttempt.at < 300000) return;
    var request = { version: version, generation: generation, date: day.date, at: now };
    liveGuideAttempt = request; liveGuidePending = request;
    Promise.resolve().then(function () {
      if (version !== loginVersion || generation !== guideGeneration || document.hidden || S.screen !== 'player' || S.playingProgramme) {
        if (liveGuideAttempt === request) liveGuideAttempt = null;
        return;
      }
      return loadGuide(day.start, day.end, { quiet: true });
    }).catch(function () { /* Background refresh never interrupts playback. */ }).then(function () {
      if (liveGuidePending === request) liveGuidePending = null;
    });
  }
  var visibleGuideAttempt = null;
  function refreshVisibleGuide(day, now) {
    if (document.hidden || guideRangeFresh(day.start, day.end, now) || !playableChannels().length) return;
    var version = loginVersion, generation = guideGeneration;
    var key = version + ':' + generation + ':' + day.date;
    if (guideLoading[key]) return;
    if (visibleGuideAttempt && visibleGuideAttempt.key === key && now >= visibleGuideAttempt.at && now - visibleGuideAttempt.at < 300000) return;
    visibleGuideAttempt = { key: key, at: now };
    requestGuideDay(day, true);
  }
  function tick() {
    var now = Date.now(), c = $('clock'); if (c) c.textContent = hhmm(now);
    if (S.screen === 'main' && S.page === 'guide') {
      var scroller = $('guide-scroll'), line = $('guide-nowline'), day;
      try { day = API.calendarDay(S.guideDay, now); } catch (e) { day = null; }
      // Do not move today's line over yesterday's timetable. Defer the day
      // rollover while a dialog is open so it keeps its focus and target.
      if (day && scroller && scroller.getAttribute('data-guide-date') === day.date) {
        if (S.guideDay === 0 && line) {
          line.style.left = (280 + (now - day.start) / 60000 * PX_PER_MIN) + 'px';
          updateGuideLiveState(scroller, now);
        }
        refreshVisibleGuide(day, now);
      } else if (day && scroller && !document.hidden) {
        if ($('modal').classList.contains('hidden')) rolloverGuide(scroller, now);
        else if (!scroller._dayExpired) {
          scroller._dayExpired = true;
          var preview = $('guide-preview');
          if (preview) preview.textContent = 'Kuupäev on muutunud. Telekava uueneb pärast akna sulgemist.';
        }
      }
    }
    refreshLiveGuide();
  }
  setInterval(tick, 10000);

  // ---------- remote ----------
  function onKey(name) {
    pointerNavigation = false;
    if (numBuf && !/^digit/.test(name)) cancelNumberEntry();
    // Dialog open
    if (!$('modal').classList.contains('hidden')) {
      if (name === 'back') {
        var modalBackAction = modalState && modalState.onBack;
        closeModal();
        if (modalBackAction) modalBackAction();
        return;
      }
      if (modalState && modalState.pin && /^digit/.test(name)) { modalState.digit(name.slice(5)); return; }
      if (name === 'ok') { var f = FOCUS.get(); if (f && f.tagName !== 'INPUT') f.click(); return; }
      if (/^(left|right|up|down)$/.test(name)) {
        var focused = FOCUS.get();
        if (focused && focused.classList && focused.classList.contains('programme-full-text') && (name === 'up' || name === 'down')) {
          var previousScroll = focused.scrollTop;
          focused.scrollTop += name === 'down' ? 320 : -320;
          if (name === 'down' && focused.scrollTop === previousScroll) FOCUS.move('down');
          return;
        }
        var rowGroup = focused && focused.closest && focused.closest('.modal-actions, .pin-pad');
        if (rowGroup && (name === 'left' || name === 'right')) FOCUS.move(name, rowGroup, true);
        else FOCUS.move(name);
      }
      return;
    }

    if (S.screen === 'player') {
      if (name === 'back' || name === 'stop') { closePlayer(); return; }
      if (name === 'ok') {
        if (playbackFailed || playbackEnded) playerMenu();
        else if (S.playingProgramme) { togglePlaybackPaused(); showInfo(); }
        else {
          closePlayer();
          $('main').classList.add('menu-open');
          var mainMenuItem = document.querySelector('.menu-item[data-page="' + S.page + '"]') || document.querySelector('.menu-item');
          if (mainMenuItem) FOCUS.set(mainMenuItem);
        }
        return;
      }
      if (name === 'okhold') {
        if (S.playingProgramme) return;
        var current = S.playing && nowProgramme(S.playing.id).now;
        if (!current) { toast('Praegust saadet ei leitud telekavast.'); return; }
        playChannel(S.playing, current, { livePause: true });
        return;
      }
      if (name === 'down' && S.playingProgramme) { playerMenu(); return; }
      // The Samsung channel rocker can also emit Guide when pressed. Keep all
      // channel/guide shortcuts from interrupting catch-up; Down opens actions.
      if (S.playingProgramme && (name === 'up' || name === 'chup' || name === 'chdown' ||
          name === 'guide' || name === 'channellist')) return;
      if (name === 'up' || name === 'chup') { zap(1); return; }
      if (name === 'down' || name === 'chdown') { zap(-1); return; }
      if (/^digit/.test(name)) { numberKey(name.slice(5)); return; }
      if (name === 'playpause' || name === 'play' || name === 'pause') {
        if (name === 'playpause') togglePlaybackPaused();
        else setPlaybackPaused(name === 'pause');
        showInfo(); return;
      }
      if ((name === 'rewind' || name === 'forward' || name === 'left' || name === 'right') && S.playingProgramme) {
        var seekError = function () { toast('Seda videot ei saa praegu kerida.'); };
        var seekAmount = name === 'rewind' || name === 'left' ? -10 : 10;
        if (pendingPlayback) {
          pendingPlayback.seekSeconds = Math.max(-86400, Math.min(86400, pendingPlayback.seekSeconds + seekAmount));
          showInfo();
        } else if (!PLAYER.seekBy(playerEls(), seekAmount, showInfo, seekError)) seekError();
        return;
      }
      if (name === 'right' || name === 'guide') { closePlayer('guide', name === 'right'); return; }
      if (name === 'left' || name === 'channellist') { closePlayer('channels', name === 'left'); return; }
      showInfo();
      return;
    }

    if (S.screen === 'signin' || S.screen === 'pairing') {
      if (name === 'back') { goLogin(); return; }
      if (name === 'ok') { var g = FOCUS.get(); if (g) g.click(); return; }
      if (/^(left|right|up|down)$/.test(name)) FOCUS.move(name);
      return;
    }

    if (name === 'back') {
      if (S.screen === 'main') {
        if (returnToLive && S.page === returnToLive.page) {
          var previous = returnToLive; returnToLive = null;
          var channel = playableChannels().filter(function (item) { return String(item.id) === String(previous.id); })[0];
          if (channel) { playChannel(channel); return; }
          toast('Eelmine kanal pole enam saadaval.');
        }
        if (!menuFocused()) { $('main').classList.add('menu-open'); FOCUS.set(document.querySelector('.menu-item[data-page="' + S.page + '"]')); return; }
        if (S.page !== 'channels') { openPage('channels'); FOCUS.set(document.querySelector('.menu-item[data-page="channels"]')); return; }
        confirmExit(); return;
      }
      if (S.screen === 'profiles' && S.user) { openMain(); return; }
      confirmExit(); return;
    }
    if (name === 'exit') { KEYSExit(); return; }

    if (S.screen === 'main') {
      if (name === 'guide') { openPage('guide', true); return; }
      if (name === 'channellist') { openPage('channels', true); return; }
      if (/^digit/.test(name) && S.channels.length) { numberKey(name.slice(5)); return; }
      if (name === 'chup' || name === 'chdown') { playChannel(playableChannels()[0]); return; }
    }

    if (name === 'ok') { var el = FOCUS.get(); if (el) el.click(); return; }
    if (/^(left|right|up|down)$/.test(name)) {
      var before = FOCUS.get();
      if (S.screen === 'main') {
        if (menuFocused()) {
          if (name === 'right') { openPage(before.getAttribute('data-page'), true); return; }
          if (name === 'up' || name === 'down') FOCUS.move(name, $('menu'));
          return;
        }
        var page = $('page-' + S.page);
        if (before && page.contains(before)) S.pageFocus[S.page] = before;
        if (S.page === 'guide' && before && before.classList.contains('gp-placeholder') &&
            before.getAttribute('data-waiting') === 'true' && (name === 'left' || name === 'right')) return;
        // Keep keyboard movement within its grid. At a row's right edge,
        // enter results if present instead of jumping diagonally to another row.
        var keyboard = S.page === 'search' && before && before.closest && before.closest('.keyboard');
        if (keyboard) {
          var keyboardMoved = FOCUS.move(name, keyboard, name === 'left' || name === 'right');
          if (!keyboardMoved && name === 'right') keyboardMoved = !!FOCUS.first($('search-grid'));
          if (!keyboardMoved && name === 'right' && !$('search-retry').classList.contains('hidden')) {
            FOCUS.set($('search-retry')); keyboardMoved = true;
          }
          if (!keyboardMoved && name === 'left') {
            $('main').classList.add('menu-open');
            FOCUS.set(document.querySelector('.menu-item[data-page="search"]'));
          } else if (keyboardMoved) S.pageFocus.search = FOCUS.get();
          return;
        }
        if (S.page === 'guide' && before && before.classList.contains('gp') &&
            (name === 'up' || name === 'down') && moveGuideVertical(page, before, name)) {
          S.pageFocus.guide = FOCUS.get();
          return;
        }
        if (S.page === 'guide' && (name === 'left' || name === 'right')) guideAnchorElement = null;
        // Programme cards vary greatly in width. Restrict horizontal moves to
        // the same channel so geometry cannot jump to another channel or day.
        var moveBoundary = page;
        // Each home rail is a separate horizontal list. A tiny geometry shift
        // between equally aligned rows must not turn Left/Right into Up/Down.
        if (S.page === 'home' && before && before.classList.contains('tile') &&
            (name === 'left' || name === 'right') && before.closest) {
          moveBoundary = before.closest('.rail-track') || page;
        }
        if (S.page === 'channels' && before && (name === 'left' || name === 'right') && before.closest) {
          moveBoundary = before.closest('.chrow') || before.closest('.toggle-row') || page;
        }
        if (S.page === 'guide' && before && before.classList.contains('chip') &&
            (name === 'left' || name === 'right') && before.closest) {
          moveBoundary = before.closest('.datebar') || page;
        }
        if (S.page === 'guide' && before && before.classList.contains('gp') &&
            (name === 'left' || name === 'right') && before.closest) {
          moveBoundary = before.closest('.grow') || page;
        }
        var movedInPage = FOCUS.move(name, moveBoundary);
        if (!movedInPage && S.page === 'guide' && before && before.classList.contains('gp') &&
            (name === 'left' || name === 'right')) {
          moveGuideDay(page, before, name);
          return;
        }
        // At the top of the guide, Up should reach the currently selected day,
        // not whichever date happens to be geometrically closest to the show.
        if (movedInPage && S.page === 'guide' && name === 'up' && before &&
            before.classList.contains('gp') && FOCUS.get() && FOCUS.get().classList.contains('chip')) {
          var selectedDay = page.querySelector('.datebar .chip[data-day="' + S.guideDay + '"]');
          if (selectedDay) FOCUS.set(selectedDay);
        }
        if (!movedInPage && name === 'left') {
          $('main').classList.add('menu-open');
          FOCUS.set(document.querySelector('.menu-item[data-page="' + S.page + '"]'));
        } else if (movedInPage) S.pageFocus[S.page] = FOCUS.get();
        return;
      }
      FOCUS.move(name);
    }
  }
  function KEYSExit() { if (!global.KEYS.exitApp()) toast('Rakendusest väljumiseks vajuta teleri Kodu nuppu.'); }
  function confirmExit() {
    modal('<h2>Kas sulgen rakenduse?</h2><p>Saad selle hiljem teleri rakenduste alt uuesti avada.</p><div class="modal-actions">' +
      '<button class="btn focusable" data-a="no">Ei</button><button class="btn primary focusable" data-a="yes">Sulgen</button></div>', FOCUS.get(), function (a) {
      if (a === 'yes') KEYSExit();
    });
  }

  // Preview the highlighted section while keeping focus in the sidebar.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && numBuf) cancelNumberEntry();
    if (!document.hidden) refreshPairingOnReturn();
  });
  document.addEventListener('tvfocus', function (ev) {
    var el = ev.target;
    if (S.screen !== 'main') return;
    var inMenu = el.classList.contains('menu-item');
    $('main').classList.toggle('menu-open', inMenu);
    if (inMenu) {
      var page = el.getAttribute('data-page');
      if (page && page !== S.page && RENDER[page]) openPage(page, false);
    }
  });

  // ---------- start ----------
  var sdkStarted = false;
  function boot() {
    // Finish loading Samsung's API before remote actions can start playback.
    if (global.tizen && !sdkStarted) {
      sdkStarted = true;
      var sdk = document.createElement('script'); sdk.src = '$WEBAPIS/webapis/webapis.js';
      sdk.onload = boot; sdk.onerror = boot; document.head.appendChild(sdk);
      return;
    }
    fit();
    global.addEventListener('resize', fit);
    tick();
    Array.prototype.forEach.call(document.querySelectorAll('.menu-item'), function (el) {
      el.onclick = function () { openPage(el.getAttribute('data-page'), true); };
    });
    $('btn-signin').onclick = function () { openSignin('web'); };
    $('btn-signin-code').onclick = openPairing;
    $('btn-demo').onclick = startDemo;
    $('btn-signin-done').onclick = finishSignin;
    $('btn-signin-retry').onclick = function () { openSignin(signinMode); };
    $('btn-signin-browser').onclick = function () { openSignin('web'); };
    $('btn-signin-back').onclick = function () { goLogin(); };
    $('btn-pair-retry').onclick = retryPairing;
    $('btn-pair-confirm').onclick = confirmPairing;
    $('btn-pair-back').onclick = function () { goLogin(); };
    $('btn-signin-full').onclick = function () {
      // Fallback for TV engines without popup support. Never use an iframe.
      store('mode', 'telia-pending');
      loginVersion++;
      stopSignin();
      global.location.href = signinUrl;
    };
    function checkOnReturn() {
      refreshPairingOnReturn();
      if (S.screen === 'signin' && !document.hidden) finishSignin(true);
    }
    global.addEventListener('focus', checkOnReturn);
    document.addEventListener('visibilitychange', checkOnReturn);
    global.addEventListener('pageshow', function () {
      if (store('mode') === 'telia-pending') finishSignin();
    });
    $('btn-manage-users').onclick = function () {
      if (API.isDemo()) toast('Kasutajaid haldad Telia enda lehel pärast sisselogimist.');
      else {
        // Account management must stay open even when already signed in.
        // The sign-in poll would immediately close an authenticated window.
        try {
          if (!global.open(C.webUrl, '_blank', 'popup,width=1920,height=1080')) toast('Telia akent ei saanud avada.');
        } catch (e) { toast('Telia akent ei saanud avada.'); }
      }
    };
    global.KEYS.listen(onKey, function () { return S.screen === 'player' && $('modal').classList.contains('hidden'); }, remoteInputContext);
    // Stationary/emulated mouseover events after a render must not steal remote focus.
    document.addEventListener('mousemove', function (ev) {
      if (pointerX !== null && (Math.abs(ev.clientX - pointerX) > 2 || Math.abs(ev.clientY - pointerY) > 2)) pointerNavigation = true;
      pointerX = ev.clientX; pointerY = ev.clientY;
    });
    document.addEventListener('mouseover', function (ev) {
      if (!pointerNavigation) return;
      var el = ev.target.closest && ev.target.closest('.focusable');
      if (el && el !== FOCUS.get()) FOCUS.set(el);
    });

    var mode = store('mode');
    var q = global.location.search || '';
    if (/[?&]demo=1/.test(q)) { startDemo(); return; }
    if (mode === 'telia-pair') { openPairing(); return; }
    if (mode === 'telia' || mode === 'telia-pending') {
      finishSignin();
      return;
    }
    if (mode === 'demo') { startDemo(); return; }
    goLogin();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})(window);
