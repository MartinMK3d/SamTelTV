/* TV client settings and service protocol defaults. */
(function (global) {
  'use strict';

  var CONFIG = {
    // Service address, verified from the TV emulator.
    defaultApiBase: 'https://api.teliatv.ee/dtv-api/',
    apiBase: 'https://api.teliatv.ee/dtv-api/',
    // Browser sign-in.
    defaultWebUrl: 'https://www.teliatv.ee/',
    webUrl: 'https://www.teliatv.ee/',
    // Remote-oriented TV sign-in page.
    tvSigninUrl: 'https://inet-static.mw.elion.ee/dtv-frontend-android-live/',
    requestTimeoutMs: 15000, // local recovery limits, not Telia protocol constants
    signinPollMs: 3000,
    signinWaitMs: 300000, // stop automatic checks after five minutes; manual retry remains available
    // API versions
    versions: {
      authentication: '3.0', // browser authentication/sso
      playback: '3.0',       // browser channels/{id}/play and /stop
      users: '3.1',
      channels: '3.2',
      guide: '3.3',
      pin: '3.1',
      assets: '3.2',       // estimated
      search: '3.2',
      categories: '3.4',
      categoryItems: '3.3',
      asset: '3.3',
      packets: '3.0',
      orders: '3.0'
    },
    languages: ['et', 'en', 'ru'],
    language: 'et',        // first of the allowed list
    timeZone: 'Europe/Tallinn',
    // Guide request parameters
    guideFields: 'title,description,images,broadcast.images,year,tags,broadcast.countries,broadcast.description',
    guideRelations: 'programmes,broadcasts',
    guideStartAtOp: 'lte',
    guideEndAtOp: 'gt',
    // The list that holds every TV channel
    channelListGroup: 'tv',
    channelListAllType: 'all',
    // Stream formats; the order is our choice for Samsung (estimated)
    streamPreference: ['multiformat_dash', 'multiformat_hls', 'hls'],
    pinWrongCode: 'E_WRONG_PIN',
    pinLockedCode: 'E_PIN_LOCKED',
    channelImageSize: '300x300',
    // Telia's public constants: staticHost. Catalogue image paths are relative to it.
    staticHost: 'https://static.teliatv.ee',
    // From Telia's public 3.2 applications list: the "content" application
    // (root 1006, id 30) with its movies / series / video_rental filters and
    // the "kids" application (root 49, id 23). Each returned category carries
    // its own urlParameters for the item request.
    catalogue: {
      films: { root: 1006, params: { applicationId: 30, type: 'assets', categoryTypes: 'banner,custom,category' } },
      series: { root: 1006, params: { applicationId: 30, type: 'series', categoryTypes: 'banner,custom,category' } },
      rental: { root: 1006, params: { applicationId: 30, tvod: 1, type: 'assets', categoryTypes: 'banner,custom,category' } },
      kids: { root: 49, params: { applicationId: 23, type: 'assets,series,channels', isNative: false } }
    },
    catalogueRailSize: 24,
    assetUi: 'tv-web',
    assetModel: 'android',
    pinLength: 4,
    // Sample data only (estimated): with Telia, attempts and lock time come from its answer
    pinAttempts: 3,
    pinLockMinutes: 15,
    appVersion: '0.1.0'
  };

  // Settings the person can change on the TV are kept on the TV.
  var KEY = 'tvclient.settings';
  function load() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(KEY);
      if (raw) {
        var saved = JSON.parse(raw);
        ['webUrl', 'apiBase', 'language'].forEach(function (k) {
          if (typeof saved[k] === 'string' && saved[k]) CONFIG[k] = saved[k];
        });
        // Migrate the old default even on TVs that already saved settings.
        if (/^https:\/\/inet-static\.mw\.elion\.ee\/dtv-frontend-android-live\/?$/.test(CONFIG.webUrl)) {
          CONFIG.webUrl = CONFIG.defaultWebUrl;
        }
        if (/^https:\/\/inet-publicapi\.mw\.elion\.ee\/dtv-api\/?$/.test(CONFIG.apiBase)) {
          CONFIG.apiBase = CONFIG.defaultApiBase;
        }
      }
    } catch (e) { /* ignore broken settings */ }
  }
  CONFIG.save = function () {
    try {
      global.localStorage.setItem(KEY, JSON.stringify({
        webUrl: CONFIG.webUrl, apiBase: CONFIG.apiBase, language: CONFIG.language
      }));
    } catch (e) { /* storage full or off */ }
  };
  load();

  global.CONFIG = CONFIG;
})(window);
