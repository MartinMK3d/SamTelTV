/* Data for the screens: sample data or Telia's service. Paired credentials,
   when present, are kept in memory and sent only to known Telia API origins. */
(function (global) {
  'use strict';
  var C = global.CONFIG;
  var pairedBearer = null, pairedCookieSession = false, pairingSessionVersion = 0;
  var PAIRING_API_BASE = 'https://inet-publicapi.mw.elion.ee/dtv-api/';

  function url(version, path, query, baseOverride) {
    var base = baseOverride || (pairedBearer || pairedCookieSession ? PAIRING_API_BASE : C.apiBase);
    var u = base.replace(/\/?$/, '/') + version + '/' + encodeURIComponent(C.language) + '/' + path;
    var parts = [];
    Object.keys(query || {}).forEach(function (k) {
      var v = query[k];
      if (v === undefined || v === null || v === '') return;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    });
    return parts.length ? u + '?' + parts.join('&') : u;
  }

  function timedRequest(address, options, parseResponse) {
    // Bound both connection and body parsing. Some TV engines have no
    // AbortController; the settled guard still releases the UI on those TVs.
    return new Promise(function (resolve, reject) {
      var settled = false;
      var controller = global.AbortController ? new global.AbortController() : null;
      var timer = setTimeout(function () {
        finish(new Error('request-timeout'));
        if (controller) controller.abort();
      }, C.requestTimeoutMs);
      function finish(error, value) {
        if (settled) return;
        settled = true; clearTimeout(timer);
        if (error) reject(error); else resolve(value);
      }
      if (controller) options.signal = controller.signal;
      Promise.resolve().then(function () {
        if (!settled) return fetch(address, options);
      }).then(function (response) {
        // Some older engines cannot abort a request. A response arriving after
        // timeout must not change credentials or trigger response side effects.
        if (!settled) return parseResponse(response);
      })
        .then(function (value) { finish(null, value); }, function (error) { finish(error); });
    });
  }

  function authorize(address, options, bearer) {
    if (bearer) {
      if (!/^https:\/\/(?:api\.teliatv\.ee|inet-publicapi\.mw\.elion\.ee)\/dtv-api\//i.test(address)) {
        return false;
      }
      options.headers.Authorization = 'Bearer ' + bearer;
    }
    return true;
  }

  // A temporary packet-service failure during sign-in should not leave the
  // viewer with an empty list until the next application launch. Retry once,
  // but never repeat a request after the account session has changed.
  function packetsForAvailability() {
    var version = pairingSessionVersion;
    return Telia.packets().catch(function (error) {
      var transient = error && (error.message === 'request-timeout' ||
        (error.status >= 500 && error.status < 600) || error.name === 'TypeError');
      if (!transient) throw error;
      return new Promise(function (resolve) { setTimeout(resolve, 750); }).then(function () {
        if (version !== pairingSessionVersion) throw new Error('pairing-cancelled');
        return Telia.packets();
      });
    });
  }

  function getJson(address, form, bearerOverride, forbiddenIsPermissionError, onAccepted) {
    var options = { credentials: 'include', headers: { Accept: 'application/json' } };
    var bearer = bearerOverride || pairedBearer, sessionVersion = pairingSessionVersion;
    if (!authorize(address, options, bearer)) return Promise.reject(new Error('pairing-untrusted-api'));
    if (form) {
      options.method = 'POST';
      options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
      options.body = Object.keys(form).map(function (key) {
        return encodeURIComponent(key) + '=' + encodeURIComponent(form[key]);
      }).join('&');
    }
    return timedRequest(address, options, function (r) {
        if (r.status === 401 || (r.status === 403 && !forbiddenIsPermissionError)) {
          if (!bearerOverride && sessionVersion === pairingSessionVersion &&
              ((bearer && bearer === pairedBearer) || (!bearer && pairedCookieSession))) {
            pairedBearer = null; pairedCookieSession = false;
          }
          var e = new Error('not-signed-in'); e.status = r.status; throw e;
        }
        if (!r.ok) { var e2 = new Error('http-' + r.status); e2.status = r.status; throw e2; }
        if (onAccepted) onAccepted();
        return r.status === 204 ? null : r.json();
    });
  }

  // Optional, short-lived cache owned by a single history-search job. Two UTC
  // segments are enough for adjacent Tallinn days; failures are never cached.
  function guideDayRequest(address, cache) {
    function readGuide() {
      return getJson(address).then(function (data) {
        // categoryItems and relations are required. A null programmes map
        // means an empty programme list.
        var relations = data && data.relations;
        var items = data && data.categoryItems;
        var programmes = relations && relations.programmes;
        if (!data || Array.isArray(data) || typeof data !== 'object' ||
            !relations || Array.isArray(relations) || typeof relations !== 'object' ||
            !items || Array.isArray(items) || typeof items !== 'object' ||
            (programmes != null && (Array.isArray(programmes) || typeof programmes !== 'object'))) {
          throw new Error('invalid-guide-response');
        }
        if (Object.keys(items).some(function (key) { return !Array.isArray(items[key]); })) {
          throw new Error('invalid-guide-response');
        }
        // Validate nested metadata before caching the response. Otherwise a
        // malformed programmeIds list fails only during later parsing and the
        // bad UTC segment remains cached for the rest of the search job.
        if (Object.keys(items).some(function (key) {
          return items[key].some(function (item) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) return true;
            if (item.related == null) return false;
            if (typeof item.related !== 'object' || Array.isArray(item.related)) return true;
            return item.related.programmeIds != null && !Array.isArray(item.related.programmeIds);
          });
        })) throw new Error('invalid-guide-response');
        if (Object.keys(programmes || {}).some(function (key) {
          var p = programmes[key];
          if (!p || p.channelId === undefined || p.channelId === null) return false;
          var start = time(p.startAt), end = time(p.endAt);
          return p.id === undefined || p.id === null || !isFinite(start) || !isFinite(end) || start <= 0 || end <= start;
        })) throw new Error('invalid-guide-response');
        return data;
      });
    }
    if (!cache) return readGuide();
    var key = pairingSessionVersion + ':' + address;
    for (var i = 0; i < cache.length; i++) {
      if (cache[i].key === key) {
        var hit = cache.splice(i, 1)[0]; cache.push(hit); return hit.promise;
      }
    }
    var entry = { key: key, promise: null };
    entry.promise = readGuide().catch(function (error) {
      var index = cache.indexOf(entry); if (index >= 0) cache.splice(index, 1);
      throw error;
    });
    cache.push(entry);
    if (cache.length > 2) cache.shift();
    return entry.promise;
  }

  function normalizeUsers(j) {
    if (!Array.isArray(j)) throw new Error('Kasutajate vastus ei ole oodatud loend.');
    return j.map(function (u, n) {
      if (!u || typeof u.id !== 'number' || !isFinite(u.id) || Math.floor(u.id) !== u.id ||
          typeof u.name !== 'string' || (u.avatarPath != null && typeof u.avatarPath !== 'string')) {
        throw new Error('Kasutaja andmed ei ole oodatud kujul.');
      }
      return { id: String(u.id), name: u.name, avatarPath: u.avatarPath == null ? null : u.avatarPath,
        color: ['#990AE3', '#E58E26', '#2E6DB4', '#27AE60'][n % 4] };
    });
  }

  // Keep stop/start requests in order, including rapid channel changes. A late
  // response for the same channel must not stop its newer playback session.
  var playbackQueue = Promise.resolve(), playbackSequence = 0;
  var channelPlayback = Object.create(null);
  function playbackRequest(path, beforeStart, rejectIfSkipped, onAccepted) {
    var pending = playbackQueue.catch(function () {}).then(function () {
      if (beforeStart && !beforeStart()) {
        if (rejectIfSkipped) throw new Error('playback-cancelled');
        return;
      }
      return getJson(url(C.versions.playback, path), {}, null, true, onAccepted);
    });
    playbackQueue = pending;
    return pending;
  }

  // Fallback for search answers whose complete shape is still unverified.
  function findList(obj, wanted) {
    var seen = 0;
    function walk(o) {
      if (seen++ > 5000 || !o || typeof o !== 'object') return null;
      if (Array.isArray(o)) {
        if (o.length && o[0] && typeof o[0] === 'object' && wanted.every(function (k) { return k in o[0]; })) return o;
        for (var i = 0; i < o.length; i++) { var f = walk(o[i]); if (f) return f; }
        return null;
      }
      for (var key in o) { if (Object.prototype.hasOwnProperty.call(o, key)) { var g = walk(o[key]); if (g) return g; } }
      return null;
    }
    return walk(obj) || [];
  }

  function pick(o, names) {
    for (var i = 0; i < names.length; i++) if (o[names[i]] !== undefined && o[names[i]] !== null) return o[names[i]];
    return undefined;
  }
  function imageOf(o) {
    var img = pick(o, ['image', 'logo', 'images', 'poster', 'backdrop']);
    if (typeof img === 'string') return img;
    if (img && typeof img === 'object') {
      if (Array.isArray(img)) img = img[0];
      if (img && typeof img === 'object') {
        var direct = pick(img, ['url', 'src', 'href', 'path']);
        if (typeof direct === 'string') return direct;
        var keys = Object.keys(img);
        for (var i = 0; i < keys.length; i++) if (typeof img[keys[i]] === 'string') return img[keys[i]];
      }
    }
    return undefined;
  }
  function time(v) { if (typeof v === 'number') return v < 1e12 ? v * 1000 : v; var t = Date.parse(v); return isNaN(t) ? 0 : t; }

  var entitlementCache = null;
  function catalogueItem(a, n) {
    var path = a.images && typeof a.images === 'object' && typeof a.images.posterJpg === 'string' ? a.images.posterJpg : '';
    return { id: a.id, type: a.type === 'series' ? 'series' : 'vod', title: a.name,
      image: path ? (/^https?:\/\//i.test(path) ? path : C.staticHost + path) : undefined,
      hue: ((n || 0) * 37) % 360, price: typeof a.price === 'number' && isFinite(a.price) ? a.price : null,
      packetIds: Array.isArray(a.packetIds) ? a.packetIds.slice() : [] };
  }
  function popular(section) {
    return Telia.catalogue(section).then(function (rails) {
      var rail = rails.filter(function (r) { return r.key === 'enim-vaadatud'; })[0] ||
        rails.filter(function (r) { return r.type === 'portrait' && !r.params.volatile; })[0];
      if (!rail) return [];
      return Telia.catalogueItems(section, rail, 0).then(function (page) { return page.items; });
    });
  }
  function demoRails(section) {
    if (section === 'kids') {
      return [['multikad', 'Multikad'], ['lastefilmid', 'Lastefilmid'], ['lastelavastused', 'Lastelavastused']].map(function (f) {
        return { key: f[0], id: f[0], title: f[1], type: 'portrait', params: {},
          items: global.DEMO.kids.filter(function (i) { return i.kidsFilter === f[0]; }) };
      });
    }
    if (section === 'series') return [{ key: 'series', id: 'series', title: 'Sarjad', type: 'portrait', params: {}, items: global.DEMO.series }];
    return [{ key: section, id: section, title: section === 'rental' ? 'Videolaenutus' : 'Filmid', type: 'portrait', params: {},
      items: section === 'rental' ? global.DEMO.films.slice(6) : global.DEMO.films.slice() }];
  }

  var Demo = {
    name: 'demo',
    checkSession: function () { return Promise.resolve(true); },
    users: function () { return Promise.resolve(global.DEMO.users); },
    channels: function () { return Promise.resolve(global.DEMO.channels.slice()); },
    guide: function (channels, fromMs, toMs) {
      var out = {};
      channels.forEach(function (ch) { out[ch.id] = global.DEMO.programmesFor(ch, fromMs, toMs); });
      return Promise.resolve(out);
    },
    entitlements: function () { return Promise.resolve(null); },
    catalogue: function (section) { return Promise.resolve(demoRails(section)); },
    catalogueItems: function (section, category) {
      return Promise.resolve({ items: (category.items || []).slice(), hasMore: false });
    },
    assetDetail: function (item) { return Promise.resolve(item); },
    films: function () { return Promise.resolve(global.DEMO.films); },
    series: function () { return Promise.resolve(global.DEMO.series); },
    kids: function () { return Promise.resolve(global.DEMO.kids); },
    search: function (word) {
      var w = word.toLowerCase();
      var all = global.DEMO.films.concat(global.DEMO.series, global.DEMO.kids);
      global.DEMO.channels.forEach(function (ch) {
        global.DEMO.programmesFor(ch, Date.now(), Date.now() + 86400000).forEach(function (p) { all.push(p); });
      });
      var seen = {};
      return Promise.resolve(all.filter(function (x) {
        if (x.title.toLowerCase().indexOf(w) < 0 || seen[x.title]) return false;
        seen[x.title] = true; return true;
      }).slice(0, 24));
    },
    validatePin: function (pin) {
      return Promise.resolve(pin === global.DEMO.demoPin ? { ok: true } : { ok: false });
    },
    stream: function () { return Promise.resolve(null); }
  };

  // Tracks without their own source can still be advertised by the manifest.
  function externalSubtitleTracks(stream) {
    var result = [];
    var formats = { vtt: 'text/vtt', webvtt: 'text/vtt', 'text/vtt': 'text/vtt',
      srt: 'text/srt', subrip: 'text/srt', 'text/srt': 'text/srt', 'application/x-subrip': 'text/srt',
      dfxp: 'application/ttml+xml', ttml: 'application/ttml+xml', 'application/ttml+xml': 'application/ttml+xml' };
    var tracks = Array.isArray(stream.textTracks) ? stream.textTracks : stream.text_tracks;
    (Array.isArray(tracks) ? tracks : []).forEach(function (track) {
      if (!track || !Array.isArray(track.sources)) return;
      var format = typeof track.format === 'string' ? track.format.trim().toLowerCase() : '';
      for (var i = 0; i < track.sources.length; i++) {
        var address = track.sources[i];
        if (typeof address !== 'string' || !/^https:\/\//i.test(address) || /[\\\s]/.test(address)) continue;
        var parsed;
        try { parsed = new URL(address); } catch (invalid) { continue; }
        if (!parsed.hostname || parsed.username || parsed.password) continue;
        var extension = /\.([a-z0-9]+)$/i.exec(parsed.pathname);
        var key = format || (extension && extension[1].toLowerCase());
        if (!Object.prototype.hasOwnProperty.call(formats, key)) continue;
        var language = typeof track.language === 'string' && track.language.trim() ? track.language.trim() : 'und';
        // Telia uses qhi for Estonian subtitles for the hard of hearing.
        var estonianCaptions = /^qhi$/i.test(language);
        result.push({ language: estonianCaptions ? 'et' : language, mimeType: formats[key], url: address,
          accessibility: estonianCaptions || track.isAccessibilityTrack === true || track.accessibility === true });
        break;
      }
    });
    return result;
  }

  var Telia = {
    name: 'telia',
    kidsPacketId: function () {
      // The TV client identifies kids channels by kids.packetId.et in the
      // public constants. No account credentials are needed for this request.
      return timedRequest(url('3.1', 'constants', { ui: C.assetUi }),
        { credentials: 'omit', headers: { Accept: 'application/json' } }, function (r) {
          if (!r.ok) throw new Error('kids-constants-http-' + r.status);
          return r.json();
        }).then(function (data) {
          var id = data && data.kids && data.kids.packetId && data.kids.packetId.et;
          if (typeof id !== 'number' || !isFinite(id) || Math.floor(id) !== id || id <= 0) {
            throw new Error('invalid-kids-packet');
          }
          return id;
        });
    },
    packets: function () {
      // A malformed or unavailable response is unknown, not an empty set of
      // subscriptions. The live account's access and shape remain to be tested.
      return getJson(url(C.versions.packets, 'packets'), null, null, true).then(function (j) {
        if (!j || !j.packets || typeof j.packets !== 'object' || Array.isArray(j.packets)) {
          throw new Error('Paketite vastus ei ole oodatud kujul.');
        }
        var packets = j.packets;
        Object.keys(packets).forEach(function (key) {
          var p = packets[key];
          if (!p || typeof p.id !== 'number' || !isFinite(p.id) || Math.floor(p.id) !== p.id ||
              typeof p.isSubscribed !== 'boolean' || !Array.isArray(p.types) ||
              p.types.some(function (type) { return typeof type !== 'string'; })) {
            throw new Error('Paketi andmed ei ole oodatud kujul.');
          }
        });
        return packets;
      });
    },
    clearPairedSession: function () { pairingSessionVersion++; pairedBearer = null; pairedCookieSession = false; },
    activatePairedSession: function (bearer) {
      if (typeof bearer !== 'string' || !bearer || /[\r\n]/.test(bearer)) return Promise.reject(new Error('pairing-invalid-session'));
      var version = pairingSessionVersion;
      return getJson(url(C.versions.users, 'users', { ui: C.assetUi }, PAIRING_API_BASE), null, bearer).then(function (j) {
        if (!normalizeUsers(j).length) throw new Error('pairing-no-users');
        if (version !== pairingSessionVersion) throw new Error('pairing-cancelled');
        // A validated activation is a new session generation, even when the
        // server reuses the same bearer value as an earlier session.
        pairingSessionVersion++;
        pairedBearer = bearer;
        pairedCookieSession = false;
        return true;
      });
    },
    activatePairedCookieSession: function (userId) {
      if (typeof userId !== 'number' || !isFinite(userId) || Math.floor(userId) !== userId || userId < 0) {
        return Promise.reject(new Error('pairing-invalid-user'));
      }
      var version = pairingSessionVersion;
      var address = url(C.versions.users, 'users', { ui: C.assetUi }, PAIRING_API_BASE);
      return timedRequest(address, { credentials: 'include', headers: { Accept: 'application/json' } }, function (r) {
        if (r.status === 401 || r.status === 403) throw new Error('not-signed-in');
        if (!r.ok) { var e = new Error('http-' + r.status); e.status = r.status; throw e; }
        return r.json();
      }).then(function (data) {
        var users = normalizeUsers(data);
        if (!users.some(function (user) { return user.id === String(userId); })) throw new Error('pairing-user-mismatch');
        if (version !== pairingSessionVersion) throw new Error('pairing-cancelled');
        pairingSessionVersion++; pairedBearer = null; pairedCookieSession = true;
        return true;
      });
    },
    // The browser's SSO cookie first needs an API session. Let the service set
    // its cookies normally; do not extract or persist the returned credentials.
    checkSession: function () {
      var usersUrl = url(C.versions.users, 'users', { ui: C.assetUi });
      return getJson(usersUrl).catch(function (e) {
        if (!e || e.message !== 'not-signed-in') throw e;
        var browser = global.navigator || {};
        return getJson(url(C.versions.authentication, 'authentication/sso'), {
          ui: C.assetUi, uiVersion: C.appVersion,
          swVersion: (browser.platform || '') + ', ' + (browser.userAgent || '')
        }).then(function () { return getJson(usersUrl); });
      })
        .then(function () { return true; })
        .catch(function (e) {
          if (e && e.message === 'not-signed-in') return false;
          throw e; // Network/CORS/timeouts are not an expired login.
        });
    },
    users: function () {
      return getJson(url(C.versions.users, 'users', { ui: C.assetUi })).then(function (j) {
        // A list of users: integer id, required name and nullable avatarPath.
        return normalizeUsers(j);
      });
    },
    // GET 3.2/{lang}/channel-lists?ui=&images=300x300
    // Channel order = channelPositions of the "tv" list whose type is
    // "all". Display numbers follow type and position. Channels are a
    // table keyed by id with title, images, streams; playables is keyed by text.
    channels: function () {
      return getJson(url(C.versions.channels, 'channel-lists', { ui: C.assetUi, images: C.channelImageSize }))
        .then(function (j) {
          if (!j || typeof j !== 'object' || Array.isArray(j) ||
              (j.channels == null && j.channelLists == null) ||
              (j.channels != null && (typeof j.channels !== 'object' || Array.isArray(j.channels))) ||
              (j.channelLists != null && (typeof j.channelLists !== 'object' || Array.isArray(j.channelLists)))) {
            throw new Error('Kanalite vastus ei ole oodatud kujul.');
          }
          var table = (j && j.channels) || {};
          var groups = (j && j.channelLists) || {};
          // Group names ignore case; the last matching key is kept.
          var lists = [];
          Object.keys(groups).forEach(function (group) {
            if (group.toLowerCase() === C.channelListGroup) {
              if (!Array.isArray(groups[group])) throw new Error('Kanaliloend ei ole oodatud kujul.');
              lists = groups[group];
            }
          });
          // Take the first list of the wanted type, ignoring case.
          var all = lists.filter(function (l) {
            return l && typeof l.type === 'string' && l.type.toLowerCase() === C.channelListAllType;
          })[0] || {};
          if (all.channelPositions != null && !Array.isArray(all.channelPositions)) {
            throw new Error('Kanalite järjestus ei ole oodatud kujul.');
          }
          // An absent/empty ALL list stays empty. Do not expose
          // unordered channels from the table or substitute another group (e.g. radio).
          var order = Array.isArray(all.channelPositions) ? all.channelPositions : [];
          var playables = (j && j.playables) || {};
          var channels = order.map(function (id) {
            var c = table[id];
            if (!c) return null;
            return { id: c.id, type: global.MECHANICS.channelType(c.type),
              name: c.title, logo: imageOf(c), color: '#5E0092',
              packetIds: Array.isArray(c.packetIds) ? c.packetIds.slice() : null,
              streams: c.streams || [], playable: playables[String(c.id)] || null };
          }).filter(Boolean);
          return global.MECHANICS.numberChannels(channels, true);
        });
    },
    // Web/TV packet semantics also allow channels that have no orderable TV/CP
    // packet. Unknown availability is hidden and flagged for a retry.
    availableChannels: function () {
      return Promise.all([Telia.channels(), packetsForAvailability().then(function (packets) {
        return { packets: packets };
      }, function (error) {
        if (error && (error.message === 'not-signed-in' || error.message === 'pairing-cancelled')) throw error;
        return { packets: null };
      })]).then(function (results) {
        var all = results[0], packets = results[1].packets, incomplete = !packets;
        var recording = packets ? Object.keys(packets).map(function (key) { return packets[key]; }).filter(function (packet) {
          return packet.isSubscribed === true && packet.types.indexOf('time_machine') >= 0;
        }).map(function (packet) { return packet.id; }) : null;
        var channels = all.filter(function (channel) {
          if (channel.type === 'abstract') return true;
          if (!Array.isArray(channel.packetIds)) { incomplete = true; return false; }
          if (!channel.packetIds.length) return true; // No orderable packet can be associated.
          if (channel.packetIds.some(function (id) {
            return typeof id !== 'number' || !isFinite(id) || Math.floor(id) !== id;
          })) { incomplete = true; return false; }
          if (!packets) { incomplete = true; return false; }
          // A subscribed tv/cp/app packet shows the channel. Packet references
          // missing from the table are not orderable packets and are ignored;
          // they do not make the answer unknown.
          return global.MECHANICS.channelAvailable(channel.packetIds, packets) === true;
        });
        // Omit category headings left with no visible channels.
        channels = channels.filter(function (channel, index) {
          if (channel.type !== 'abstract') return true;
          return index + 1 < channels.length && channels[index + 1].type !== 'abstract';
        });
        channels = global.MECHANICS.numberChannels(channels, true);
        // Catch-up needs a subscribed time_machine packet
        // among the channel's packets. null = not known.
        channels.forEach(function (channel) {
          channel.catchupOrdered = !recording || !Array.isArray(channel.packetIds) ? null :
            channel.packetIds.some(function (id) { return recording.indexOf(id) >= 0; });
        });
        Object.defineProperty(channels, '_subscriptionsIncomplete', { value: incomplete });
        return channels;
      });
    },
    // GET 3.3/{lang}/epg/guide, one UTC day per call:
    // startAt=<next UTC midnight>&startAtOp=lte&endAt=<UTC midnight>&endAtOp=gt, fields and relations
    // from the config. Answer: categoryItems {channelId: [ContentItem]} and
    // relations {programmes {id: Programme}, broadcasts {id: Broadcast}}; an item's title is its
    // name; each related programme ID supplies a separate airing's times.
    guide: function (channels, fromMs, toMs, options) {
      var ids = channels.map(function (c) { return c.id; }).join(',');
      var days = [];
      // Request every UTC date that overlaps the requested Tallinn interval.
      // A local day normally begins on the preceding UTC date, and can span
      // 23 or 25 hours around daylight-saving changes.
      var firstDay = tallinnDate(fromMs), lastDay = tallinnDate(toMs - 1);
      if (!firstDay || !lastDay) return Promise.reject(new Error('Telekava vajab Europe/Tallinn ajavööndi tuge.'));
      var first = Math.floor(fromMs / 86400000) * 86400000;
      var last = Math.floor((toMs - 1) / 86400000) * 86400000;
      for (var t = first; t <= last && toMs > fromMs; t += 86400000) days.push(new Date(t).toISOString().slice(0, 10));
      var out = {};
      var completed = 0, failure = null, loadedRanges = [];
      channels.forEach(function (c) { out[c.id] = []; });
      // History search proceeds backwards. Touch the newer, potentially cached
      // UTC day before inserting an older one into the two-segment cache.
      var requestDays = options && options.segments ? days.slice().reverse() : days;
      return Promise.all(requestDays.map(function (day) {
        var utcStart = Date.parse(day + 'T00:00:00Z');
        var utcEnd = new Date(utcStart + 86400000).toISOString().replace('.000Z', 'Z');
        return guideDayRequest(url(C.versions.guide, 'epg/guide', {
          channelIds: ids,
          startAt: utcEnd, startAtOp: C.guideStartAtOp,
          endAt: day + 'T00:00:00Z', endAtOp: C.guideEndAtOp,
          fields: C.guideFields, relations: C.guideRelations
        }), options && options.segments).then(function (j) {
          var items = (j && j.categoryItems) || {};
          var progs = (j && j.relations && j.relations.programmes) || {};
          var contentByProgramme = Object.create(null);
          Object.keys(items).forEach(function (chId) {
            (items[chId] || []).forEach(function (it) {
              var pids = (it.related && it.related.programmeIds) || [];
              pids.forEach(function (pid) {
                // Take the first matching ContentItem across all
                // categories, matching Programme.id rather than its table key.
                if (!contentByProgramme[pid]) contentByProgramme[pid] = it;
              });
            });
          });
          // Go through the programme relation, even
          // when title metadata is absent. The airing owns its channel ID.
          Object.keys(progs).forEach(function (key) {
            var p = progs[key];
            if (!p || p.channelId === undefined || p.channelId === null) return;
            var it = contentByProgramme[p.id] || {};
            var chId = p.channelId;
            if (!out[chId]) out[chId] = [];
            out[chId].push({ id: p.id, channelId: chId, title: it.name || '',
              startAt: time(p.startAt), endAt: time(p.endAt), description: it.description || '' });
          });
          loadedRanges.push([Math.max(fromMs, utcStart), Math.min(toMs, utcStart + 86400000)]);
          completed++;
        }).catch(function (e) {
          if (!failure || e.message === 'not-signed-in') failure = e;
        });
      })).then(function () {
        if (failure && (failure.message === 'not-signed-in' || !completed)) throw failure;
        Object.keys(out).forEach(function (id) {
          var seen = {};
          out[id] = out[id].filter(function (p) {
            var key = p.id + ':' + p.startAt;
            if (seen[key] || p.endAt <= fromMs || p.startAt >= toMs) return false;
            seen[key] = true; return true;
          }).sort(function (a, b) { return a.startAt - b.startAt; });
        });
        // Keep coverage separate from channel keys. An unsuccessful day must
        // remain eligible for retry even if another day returned programmes.
        Object.defineProperty(out, '_coverage', { value: { ranges: loadedRanges, partial: !!failure } });
        return out;
      });
    },
    // GET 3.0/{lang}/orders: active video rentals keyed by asset id.
    orders: function () {
      return getJson(url(C.versions.orders, 'orders'), null, null, true).then(function (j) {
        if (!j || !j.orders || typeof j.orders !== 'object' || Array.isArray(j.orders)) {
          throw new Error('Laenutuste vastus ei ole oodatud kujul.');
        }
        return j.orders;
      });
    },
    // The account's packets and rentals, shared by the catalogue screens for a
    // few minutes. A failed part is null (unknown), never an empty entitlement.
    entitlements: function (refresh) {
      var now = Date.now();
      if (!refresh && entitlementCache && entitlementCache.version === pairingSessionVersion &&
          now - entitlementCache.at < 300000) return entitlementCache.promise;
      function optional(promise) {
        return promise.catch(function (error) {
          if (error && (error.message === 'not-signed-in' || error.message === 'pairing-cancelled')) throw error;
          return null;
        });
      }
      var entry = { version: pairingSessionVersion, at: now, promise: null };
      entry.promise = Promise.all([optional(packetsForAvailability()), optional(Telia.orders())]).then(function (r) {
        if (!r[0] || !r[1]) entry.at = 0; // retry unknown parts on the next use
        return { packets: r[0], orders: r[1] };
      }, function (error) {
        if (entitlementCache === entry) entitlementCache = null;
        throw error;
      });
      entitlementCache = entry;
      return entry.promise;
    },
    // Rails of one catalogue section: GET 3.4/{lang}/categories/{root}.
    catalogue: function (section) {
      var setup = C.catalogue[section];
      if (!setup) return Promise.reject(new Error('Tundmatu kataloogi jaotis.'));
      var query = { ui: C.assetUi, personal: false };
      Object.keys(setup.params).forEach(function (key) { query[key] = setup.params[key]; });
      return getJson(url(C.versions.categories, 'categories/' + encodeURIComponent(setup.root), query)).then(function (j) {
        if (!j || !Array.isArray(j.categories)) throw new Error('Kategooriate vastus ei ole oodatud kujul.');
        var seen = Object.create(null);
        return j.categories.filter(function (c) {
          if (!c || typeof c.name !== 'string' || (typeof c.id !== 'number' && typeof c.id !== 'string')) return false;
          if (['portrait', 'banner', 'cartoons', 'channels'].indexOf(c.type) < 0) return false;
          var key = String(c.alias || c.id);
          if (seen[key]) return false;
          seen[key] = true; return true;
        }).map(function (c) {
          var params = {};
          if (c.urlParameters && typeof c.urlParameters === 'object' && !Array.isArray(c.urlParameters)) {
            Object.keys(c.urlParameters).forEach(function (key) {
              var value = c.urlParameters[key];
              if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') params[key] = value;
            });
          }
          return { key: String(c.alias || c.id), id: c.id, title: c.name, type: c.type, params: params };
        });
      });
    },
    // Items of one rail: GET 3.3/{lang}/categories/{id}/items with the
    // category's own urlParameters.
    catalogueItems: function (section, category, offset) {
      var query = {};
      Object.keys(category.params || {}).forEach(function (key) { query[key] = category.params[key]; });
      query.ui = C.assetUi; query.limit = C.catalogueRailSize; query.offset = offset || 0; query.images = 'posterJpg';
      return getJson(url(C.versions.categoryItems, 'categories/' + encodeURIComponent(category.id) + '/items', query)).then(function (j) {
        if (!j || !Array.isArray(j.items)) throw new Error('Kataloogi vastus ei ole oodatud kujul.');
        var items = j.items.filter(function (a) {
          return a && (a.type === 'assets' || a.type === 'series') && a.id != null && typeof a.name === 'string';
        }).map(catalogueItem);
        return { items: items, hasMore: j.hasMoreItems === true };
      });
    },
    // GET 3.3/{lang}/assets/{id} (film or episode) or series/{id}.
    assetDetail: function (item) {
      var series = item.type === 'series';
      return getJson(url(C.versions.asset, (series ? 'series/' : 'assets/') + encodeURIComponent(String(item.id)),
        { ui: C.assetUi, images: 'posterJpg' })).then(function (j) {
        var d = j && (series ? j.series : j.assets);
        if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('Sisu andmed ei ole oodatud kujul.');
        var out = { id: d.id == null ? item.id : d.id, type: series ? 'series' : 'vod',
          title: typeof d.title === 'string' && d.title ? d.title : item.title,
          description: typeof d.description === 'string' ? d.description : '',
          year: typeof d.year === 'number' ? d.year : null, image: item.image, hue: item.hue,
          ageRating: typeof d.ageRating === 'number' ? d.ageRating : null, adult: d.isAdult === true,
          tags: Array.isArray(d.tags) ? d.tags.filter(function (t) { return typeof t === 'string'; }) : [] };
        if (series) {
          out.episodes = (Array.isArray(d.episodes) ? d.episodes : []).filter(function (e) {
            return e && e.id != null;
          }).map(function (e) {
            return { id: e.id, type: 'vod', title: typeof e.title === 'string' ? e.title : '',
              seriesTitle: out.title, season: typeof e.season === 'number' ? e.season : null,
              episode: typeof e.episode === 'number' ? e.episode : null,
              duration: typeof e.duration === 'number' ? Math.round(e.duration / 60) : null,
              price: typeof e.price === 'number' ? e.price : null,
              packetIds: Array.isArray(e.packetIds) ? e.packetIds.slice() : [], adult: out.adult, hue: item.hue };
          });
          out.seasons = out.episodes.reduce(function (list, e) {
            if (e.season != null && list.indexOf(e.season) < 0) list.push(e.season);
            return list;
          }, []).sort(function (a, b) { return a - b; });
        } else {
          out.duration = typeof d.duration === 'number' ? Math.round(d.duration / 60) : null;
          out.price = typeof d.price === 'number' ? d.price : null;
          out.packetIds = Array.isArray(d.packetIds) ? d.packetIds.slice() : [];
        }
        return out;
      });
    },
    // Home-page rails: the most watched films and series.
    films: function () { return popular('films'); },
    series: function () { return popular('series'); },
    // GET {v}/{lang}/search/{keyword}?ui=
    search: function (word) {
      return getJson(url(C.versions.search, 'search/' + encodeURIComponent(word), { ui: C.assetUi }))
        .then(function (j) {
          return findList(j, ['title']).slice(0, 24).map(function (a, n) {
            return { id: a.id, type: a.type || 'vod', title: a.title, image: imageOf(a), hue: (n * 37) % 360,
              description: pick(a, ['description', 'shortDescription']) || '' };
          });
        });
    },
    // POST 3.1/{lang}/product/validate-pin, form field pin.
    // A 2xx answer means valid; otherwise the error answer is
    // {errorCode, data {remainingAttempts, lockedUntil}}; E_WRONG_PIN / E_PIN_LOCKED;
    // lockedUntil is seconds since 1970.
    validatePin: function (pin) {
      var address = url(C.versions.pin, 'product/validate-pin', {});
      var bearer = pairedBearer, sessionVersion = pairingSessionVersion;
      var options = {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: 'pin=' + encodeURIComponent(pin)
      };
      if (!authorize(address, options, bearer)) return Promise.resolve({ ok: false, failed: true });
      return timedRequest(address, options, function (r) {
        if (r.ok) return { ok: true };
        if (r.status === 401 && sessionVersion === pairingSessionVersion &&
            ((bearer && bearer === pairedBearer) || (!bearer && pairedCookieSession))) {
          pairedBearer = null; pairedCookieSession = false;
        }
        return r.json().catch(function () { return {}; }).then(function (b) {
          b = b || {};
          var d = b.data || {};
          var wrong = b.errorCode === C.pinWrongCode, locked = b.errorCode === C.pinLockedCode;
          // Only these two codes are a PIN error.
          // A session/server error must not claim the person entered a wrong PIN.
          return { ok: false, wrong: wrong, locked: locked, failed: !wrong && !locked,
            remainingAttempts: d.remainingAttempts || 0,
            lockedUntilMs: d.lockedUntil ? d.lockedUntil * 1000 : 0 };
        });
      }).catch(function () { return { ok: false, failed: true }; });
    },
    // Programme playback uses its own Telia route and the returned startPosition
    // (seconds). Actual recorded content and seeking remain to be verified.
    stream: function (ch, programme, options, isCurrent, onFilmSource) {
      if (!ch) return Promise.resolve(null);
      // Playback routes: channels/{id}, epg/programmes/{id}, assets/{id}.
      var asset = ch.assetId !== undefined && ch.assetId !== null;
      var rawId = asset ? ch.assetId : programme ? programme.id : ch.id;
      if (rawId === undefined || rawId === null || String(rawId) === '') {
        return Promise.reject(new Error('Saate või kanali tunnus puudub.'));
      }
      var path = (asset ? 'assets/' : programme ? 'epg/programmes/' : 'channels/') + encodeURIComponent(String(rawId));
      var sequence = ++playbackSequence, released = false, playAccepted = false, sessionVersion = pairingSessionVersion;
      function release() {
        if (released || channelPlayback[path] !== sequence) return Promise.resolve();
        released = true;
        if (sessionVersion !== pairingSessionVersion) { delete channelPlayback[path]; return Promise.resolve(); }
        return playbackRequest(path + '/stop', function () {
          if (channelPlayback[path] !== sequence) return false;
          delete channelPlayback[path];
          return sessionVersion === pairingSessionVersion;
        });
      }
      return playbackRequest(path + '/play', function () {
        // A later remote action may have made this queued request obsolete.
        // Only a request actually sent to Telia owns the corresponding stop.
        if (sessionVersion !== pairingSessionVersion || (isCurrent && !isCurrent())) return false;
        channelPlayback[path] = sequence;
        return true;
      }, true, function () { playAccepted = true; }).then(function (j) {
        try {
          if (sessionVersion !== pairingSessionVersion) throw new Error('playback-cancelled');
          var p = j && j.playable;
          var streams = p && Array.isArray(p.streams) ? p.streams : [];
          var drm = p && p.drm || {};
          function reportSelection(type) {
            if (p && asset && onFilmSource && (!isCurrent || isCurrent())) {
              onFilmSource(type, typeof drm.widevine === 'string' && !!drm.widevine.trim());
            }
          }
          // A FairPlay-only response is still protected, but Samsung AVPlay
          // cannot consume its Apple licence. Never route it as clear HLS.
          if (drm.fairplay && !drm.playready && !drm.widevine) {
            reportSelection(null);
            throw new Error('Selle voo jaoks puudub Samsungi seadmele sobiv DRM-litsents.');
          }
          var protectedStream = !!(drm.playready || drm.widevine);
          var preference = C.streamPreference.slice();
          // For clear channels HLS.js is the verified smooth path. Keep DRM
          // streams on their configured preference and the native DRM player.
          if (!protectedStream) ['multiformat_hls', 'hls'].forEach(function (format) {
            var index = preference.indexOf(format);
            if (index >= 0) { preference.splice(index, 1); preference.unshift(format); }
          });
          var s = null, sourceUrl = null;
          for (var i = 0; i < preference.length && !s; i++) {
            for (var k = 0; k < streams.length && !s; k++) {
              var candidate = streams[k];
              if (!candidate || candidate.type !== preference[i] || !Array.isArray(candidate.sources)) continue;
              for (var n = 0; n < candidate.sources.length; n++) {
                if (typeof candidate.sources[n] === 'string' && /^https?:\/\//i.test(candidate.sources[n])) {
                  s = candidate; sourceUrl = candidate.sources[n]; break;
                }
              }
            }
          }
          reportSelection(s && s.type);
          if (!s) throw new Error('Telia ei tagastanud sellele kanalile sobivat videovoogu.');
          var startPosition;
          if ((programme || asset) && !(options && options.livePause)) startPosition = global.MECHANICS.archiveStartMilliseconds(p);
          var stream = { url: sourceUrl, type: !protectedStream && s.type === 'multiformat_hls' ? 'hls' : s.type, playready: drm.playready || null,
            widevine: drm.widevine || null, release: release };
          var subtitles = externalSubtitleTracks(s);
          if (subtitles.length) stream.subtitleTracks = subtitles;
          if ((programme || asset) && !(options && options.livePause)) stream.startPositionMs = startPosition;
          if (options && options.livePause) {
            stream.livePause = true; stream.startPaused = true;
            // maxPosition is in seconds. Use it
            // only when present and valid; real response semantics need testing.
            if (p && typeof p.maxPosition === 'number' && isFinite(p.maxPosition) && p.maxPosition > 0 && isFinite(p.maxPosition * 1000)) {
              stream.liveMaxPositionMs = p.maxPosition * 1000;
            }
          }
          return stream;
        } catch (error) {
          // A successful play request may own a server session even when its
          // response is unusable. Release only this request's session.
          return release().catch(function () {}).then(function () { throw error; });
        }
      }, function (error) {
        if (playAccepted) return release().catch(function () {}).then(function () { throw error; });
        if (channelPlayback[path] === sequence) delete channelPlayback[path];
        throw error;
      });
    }
  };

  var dateFormatter = null, dateFieldFormatters = {}, timeFormatter = null;
  var dayStarts = Object.create(null);
  // Calendar day (YYYY-MM-DD) in Telia's time zone (EstonianTime: Europe/Tallinn).
  function tallinnDate(ms) {
    try {
      var d = new Date(ms);
      if (!dateFormatter) dateFormatter = new Intl.DateTimeFormat('en-US', { timeZone: C.timeZone,
        calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' });
      var formatter = dateFormatter;
      var fields = {};
      if (formatter.formatToParts) {
        formatter.formatToParts(d).forEach(function (part) { fields[part.type] = part.value; });
      } else {
        // Older TV engines can format a zone but have no formatToParts. Ask for
        // each field separately so locale punctuation/order cannot change the day.
        ['year', 'month', 'day'].forEach(function (field) {
          var options = { timeZone: C.timeZone, calendar: 'gregory', numberingSystem: 'latn' };
          options[field] = field === 'year' ? 'numeric' : '2-digit';
          if (!dateFieldFormatters[field]) dateFieldFormatters[field] = new Intl.DateTimeFormat('en-US', options);
          fields[field] = dateFieldFormatters[field].format(d);
        });
      }
      var date = fields.year + '-' + fields.month + '-' + fields.day;
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
    } catch (e) { /* Unsupported zone/Intl: never substitute the device's date. */ }
    return null;
  }

  // Search for the first Tallinn minute of the requested date. Searching by
  // calendar date avoids assuming every day has 24 hours at DST transitions.
  function dayStart(date) {
    if (dayStarts[date] !== undefined) return dayStarts[date];
    var noon = Date.parse(date + 'T12:00:00Z');
    var low = Math.floor((noon - 2 * 86400000) / 60000);
    var high = Math.ceil((noon + 2 * 86400000) / 60000);
    while (high - low > 1) {
      var middle = Math.floor((low + high) / 2), value = tallinnDate(middle * 60000);
      if (!value) throw new Error('Telekava vajab Europe/Tallinn ajavööndi tuge.');
      if (value < date) low = middle; else high = middle;
    }
    if (tallinnDate(high * 60000) !== date) throw new Error('Telekava kuupäeva ei saanud määrata.');
    dayStarts[date] = high * 60000;
    return dayStarts[date];
  }
  function calendarDay(offset, now) {
    var today = tallinnDate(now == null ? Date.now() : now);
    if (!today) throw new Error('Telekava vajab Europe/Tallinn ajavööndi tuge.');
    var noon = Date.parse(today + 'T12:00:00Z') + offset * 86400000;
    var date = new Date(noon).toISOString().slice(0, 10);
    var next = new Date(noon + 86400000).toISOString().slice(0, 10);
    var calendar = new Date(noon);
    return { date: date, start: dayStart(date), end: dayStart(next),
      weekday: calendar.getUTCDay(), day: calendar.getUTCDate(), month: calendar.getUTCMonth() + 1 };
  }
  function formatTime(ms) {
    try {
      if (!timeFormatter) timeFormatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: C.timeZone, hour: '2-digit', minute: '2-digit', hour12: false });
      return timeFormatter.format(new Date(ms));
    } catch (e) { return '--:--'; }
  }

  global.API = {
    source: Demo,
    calendarDay: calendarDay,
    formatTime: formatTime,
    formatDate: function (ms) {
      var date = tallinnDate(ms);
      return date ? date.slice(8, 10) + '.' + date.slice(5, 7) + '.' : '';
    },
    useDemo: function () { Telia.clearPairedSession(); this.source = Demo; },
    useTelia: function () { this.source = Telia; },
    isDemo: function () { return this.source === Demo; },
    Telia: Telia,
    Demo: Demo
  };
})(window);
