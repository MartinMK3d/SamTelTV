/* Telia's TV pairing bootstrap. A pairing code is not proof of login. */
(function (global) {
  'use strict';
  var BASE = 'https://inet-publicapi.mw.elion.ee/dtv-api/3.0/';
  var ID_KEY = 'tvclient.pairing.device-id';
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  function deviceId() {
    try {
      var saved = global.localStorage && global.localStorage.getItem(ID_KEY);
      if (typeof saved === 'string' && UUID.test(saved)) return saved;
      if (!global.crypto || !global.crypto.getRandomValues || !global.localStorage) throw new Error('device-id-unavailable');
      var bytes = new Uint8Array(16);
      global.crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      var hex = Array.prototype.map.call(bytes, function (byte) { return ('0' + byte.toString(16)).slice(-2); }).join('');
      var id = hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
      global.localStorage.setItem(ID_KEY, id);
      if (global.localStorage.getItem(ID_KEY) !== id) throw new Error('device-id-unavailable');
      return id;
    } catch (e) {
      // Storage and crypto can throw platform-specific exceptions on TVs.
      throw new Error('device-id-unavailable');
    }
  }

  function post(path, data, allowLocked) {
    var body = Object.keys(data).map(function (key) {
      return encodeURIComponent(key) + '=' + encodeURIComponent(data[key]);
    }).join('&');
    return new Promise(function (resolve, reject) {
      var finished = false;
      var controller = global.AbortController ? new global.AbortController() : null;
      var timer = setTimeout(function () {
        finish(new Error('pairing-timeout'));
        if (controller) controller.abort();
      }, global.CONFIG.requestTimeoutMs);
      function finish(error, value) {
        if (finished) return;
        finished = true; clearTimeout(timer);
        if (error) reject(error); else resolve(value);
      }
      // Telia can return an HTTP-only session cookie after selecting a user.
      // The pairing-code request itself does not need account cookies.
      var options = { method: 'POST', credentials: path === 'authentication/connection' ? 'include' : 'omit', headers: {
        Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: body };
      if (controller) options.signal = controller.signal;
      Promise.resolve().then(function () {
        return global.fetch(BASE + encodeURIComponent(global.CONFIG.language) + '/' + path, options);
      }).then(function (response) {
        if (!response.ok && !(allowLocked && response.status === 423)) { var error = new Error('pairing-http-error'); error.status = response.status; throw error; }
        return response.json().then(function (data) { return { status: response.status, data: data }; });
      }).then(function (value) { finish(null, value); }, function (error) { finish(error); });
    });
  }

  function connection(id, productCode, userId) {
    var data = { ui: 'dtv-frontend', serial: id, model: 'tizen', modelName: 'Tizen TV',
      // Ask Telia to retain the session across app restarts. This is a request,
      // not proof that a persistent session was issued; it is still validated.
      deviceType: 'tv', manufacturer: 'Samsung', rememberMe: 'true' };
    if (productCode) data.useProduct = productCode;
    if (userId !== undefined) data.useUser = userId;
    return post('authentication/connection', data, true);
  }

  function connectionState(response, requestedProduct, pairingFinalized, requestedUserId, requireVerifiedUser) {
    var data = response.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('pairing-invalid-connection');
    var list = Array.isArray(data.products) ? data.products : [];
    var selectedCode = data.currentProductCode || requestedProduct;
    var selected = list.filter(function (product) { return product && product.code === selectedCode; })[0];
    if (list.length === 1) selected = list[0];
    if (list.length > 1 && !selected) {
      var products = data.products.map(function (product) {
        if (!product || typeof product.code !== 'string' || !product.code || product.code.length > 200 ||
            (product.alias != null && typeof product.alias !== 'string')) throw new Error('pairing-invalid-connection');
        return { code: product.code, alias: product.alias || '', limited: !!product.limitType };
      });
      return { state: 'product-selection-needed', products: products };
    }
    if (response.status === 423) return { state: 'limited' };
    // An unpaired device can also return 202 and product users while its wizard
    // is active. A push event or explicit user confirmation allows the user
    // selection step; neither signal authenticates the account by itself.
    var canSelectUser = data.showDeviceBootWizard === false ||
      (pairingFinalized === true && data.showDeviceBootWizard === true);
    var currentUser = data.currentUserId;
    var currentUserValid = typeof currentUser === 'number' && isFinite(currentUser) &&
      Math.floor(currentUser) === currentUser && currentUser >= 0;
    var selectedUsers = selected && Array.isArray(selected.users) ? selected.users : [];
    var wrongUser = requestedUserId !== undefined && (!currentUserValid || currentUser !== requestedUserId);
    var explicitUserMismatch = requestedUserId !== undefined && currentUserValid && currentUser !== requestedUserId;
    if (data.bearerToken && typeof data.bearerToken !== 'string') throw new Error('pairing-invalid-connection');
    if (canSelectUser && selectedUsers.length &&
        ((!data.bearerToken && (response.status === 202 || (response.status === 200 && wrongUser))) || explicitUserMismatch)) {
      var users = selectedUsers.map(function (user) {
        if (!user || typeof user.id !== 'number' || !isFinite(user.id) || Math.floor(user.id) !== user.id || user.id < 0 ||
            typeof user.name !== 'string') throw new Error('pairing-invalid-connection');
        return { id: user.id, name: user.name };
      });
      return { state: 'user-selection-needed', users: users };
    }
    if (!data.bearerToken && response.status === 200 && data.showDeviceBootWizard !== true &&
        currentUserValid && !wrongUser && selectedUsers.some(function (user) { return user && user.id === currentUser; })) {
      return { state: 'needs-cookie-validation', userId: currentUser };
    }
    if (explicitUserMismatch) return { state: requireVerifiedUser === true ? 'user-unconfirmed' : 'pending' };
    if (!data.bearerToken) {
      if (requireVerifiedUser === true && requestedUserId !== undefined && response.status === 200 && !currentUserValid) {
        return { state: 'user-unconfirmed' };
      }
      return { state: 'pending' };
    }
    if (requireVerifiedUser === true && requestedUserId !== undefined && !currentUserValid) {
      return { state: 'user-unconfirmed' };
    }
    // A credential is only used after the caller validates it against users.
    // Preserve a confirmed current user on session resume so the caller can
    // avoid asking for the same profile again after that validation.
    var candidate = { state: 'needs-validation', bearerToken: data.bearerToken };
    if (response.status === 200 && data.showDeviceBootWizard !== true && currentUserValid &&
        selectedUsers.some(function (user) { return user && user.id === currentUser; })) {
      candidate.userId = currentUser;
    }
    return candidate;
  }

  function begin(forceNewCode) {
    var pushToken = null;
    return Promise.resolve().then(function () {
      var id = deviceId();
      return connection(id).then(function (response) {
        var state = connectionState(response);
        // Reuse an existing session or product selection from this response.
        // A bearer still has to pass the caller's users-endpoint validation.
        if (state.state !== 'pending' && !(forceNewCode === true && state.state === 'needs-cookie-validation')) return state;
        if (response.data && typeof response.data.pushToken === 'string') pushToken = response.data.pushToken;
        return post('pairings', { pairingType: 'app2stb', serial: id, size: 330,
          margin: 0, fgColor: '206_206_206', bgColor: '0_0_0' });
      });
    }).then(function (response) {
      if (response && response.state) return response;
      var result = response.data;
      var code = result && typeof result.token === 'string' ? result.token.split('/').pop() : '';
      if (!/^[A-Za-z0-9]{4,32}$/.test(code) || typeof result.image !== 'string' ||
          !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(result.image) ||
          typeof result.expires !== 'number' || !isFinite(result.expires) ||
          !isFinite(result.expires * 1000)) throw new Error('pairing-invalid-response');
      return { code: code, image: result.image, expiresAt: result.expires * 1000, pushToken: pushToken };
    });
  }

  // The TV frontend also receives pairing.finalized through Telia's push
  // service. Keep regular connection polling as the fallback. The push token
  // stays in memory and is only sent over WSS/HTTPS to allowed Telia hosts.
  function watchFinalization(token, onFinalized) {
    var stopped = false, socket = null, heartbeat = null, retry = null, configTimer = null, stableTimer = null, connectTimer = null;
    var pollRequest = null, pollTimer = null, pollHost = null, pollDelay = 5000;
    var configController = null, configRetry = null, configSerial = 0, configDelay = 5000;
    var delay = 5000, host = null;
    function clearHeartbeat() { if (heartbeat !== null) { clearInterval(heartbeat); heartbeat = null; } }
    function stopLongPoll() {
      if (pollTimer !== null) { clearTimeout(pollTimer); pollTimer = null; }
      if (pollRequest) {
        var request = pollRequest; pollRequest = null;
        try { request.abort(); } catch (e) { /* request already finished */ }
      }
    }
    function stop() {
      if (stopped) return;
      stopped = true;
      if (configTimer !== null) clearTimeout(configTimer);
      if (configRetry !== null) clearTimeout(configRetry);
      if (retry !== null) clearTimeout(retry);
      if (stableTimer !== null) clearTimeout(stableTimer);
      if (connectTimer !== null) clearTimeout(connectTimer);
      clearHeartbeat();
      stopLongPoll();
      if (configController) configController.abort();
      if (socket) { try { socket.close(); } catch (e) { /* already closed */ } socket = null; }
    }
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(token) ||
        typeof onFinalized !== 'function' || (!global.WebSocket && !global.XMLHttpRequest)) return stop;
    function handleMessage(value) {
      if (stopped || typeof value !== 'string' || value.length > 8192) return;
      try {
        var message = JSON.parse(value);
        var finalized = message && message.version === '3.0' && message.event === 'pairing.finalized';
        if (Array.isArray(message)) finalized = message.some(function (item) { return item && item.handler === 'pairing.finalized'; });
        if (finalized) onFinalized();
      } catch (e) { /* Ignore malformed or unrelated push messages. */ }
    }
    function scheduleLongPoll(wait) {
      if (stopped || pollTimer !== null || pollRequest || !pollHost || !global.XMLHttpRequest) return;
      pollTimer = setTimeout(function () { pollTimer = null; longPoll(); }, wait);
    }
    function longPoll() {
      if (stopped || pollRequest || !pollHost || !global.XMLHttpRequest) return;
      var request;
      try {
        request = new global.XMLHttpRequest();
        pollRequest = request;
        request.open('GET', 'https://' + pollHost + '/lp/' + encodeURIComponent(token), true);
        request.withCredentials = false;
        request.timeout = 65000;
        request.onload = function () {
          if (pollRequest !== request || stopped) return;
          pollRequest = null;
          if (request.status >= 200 && request.status < 300) {
            pollDelay = 5000; handleMessage(request.responseText);
            scheduleLongPoll(1000);
          } else {
            var wait = pollDelay; pollDelay = Math.min(pollDelay * 2, 60000); scheduleLongPoll(wait);
          }
        };
        request.onerror = function () {
          if (pollRequest !== request || stopped) return;
          pollRequest = null;
          var wait = pollDelay; pollDelay = Math.min(pollDelay * 2, 60000); scheduleLongPoll(wait);
        };
        request.ontimeout = function () {
          if (pollRequest !== request || stopped) return;
          pollRequest = null; scheduleLongPoll(1000);
        };
        request.send();
      } catch (e) {
        if (pollRequest === request) pollRequest = null;
        var wait = pollDelay; pollDelay = Math.min(pollDelay * 2, 60000); scheduleLongPoll(wait);
      }
    }
    function connect() {
      if (stopped || !host || !global.WebSocket) return;
      var current;
      try { current = new global.WebSocket('wss://' + host + '/ws/' + encodeURIComponent(token)); }
      catch (e) { longPoll(); scheduleRetry(); return; }
      socket = current;
      current.onopen = function () {
        if (stopped || socket !== current) return;
        if (connectTimer !== null) { clearTimeout(connectTimer); connectTimer = null; }
        stopLongPoll();
        clearHeartbeat();
        if (stableTimer !== null) clearTimeout(stableTimer);
        stableTimer = setTimeout(function () {
          stableTimer = null;
          if (!stopped && socket === current) delay = 5000;
        }, 30000);
        heartbeat = setInterval(function () {
          if (socket === current && current.readyState === 1) {
            try { current.send(JSON.stringify({ type: 'heartbeat', token: token })); }
            catch (e) { failSocket(current); }
          }
        }, 120000);
      };
      current.onmessage = function (event) {
        if (!stopped && socket === current && event) handleMessage(event.data);
      };
      current.onerror = function () {
        if (stopped || socket !== current) return;
        failSocket(current);
      };
      current.onclose = function () {
        if (socket === current) failSocket(current);
      };
      connectTimer = setTimeout(function () {
        connectTimer = null;
        if (stopped || socket !== current || current.readyState !== 0) return;
        failSocket(current);
      }, 15000);
    }
    function failSocket(current) {
      if (stopped || socket !== current) return;
      socket = null;
      if (connectTimer !== null) { clearTimeout(connectTimer); connectTimer = null; }
      clearHeartbeat();
      if (stableTimer !== null) { clearTimeout(stableTimer); stableTimer = null; }
      try { current.close(); } catch (e) { /* retry even if close fails */ }
      longPoll(); scheduleRetry();
    }
    function scheduleRetry() {
      if (stopped || retry !== null) return;
      var wait = delay; delay = Math.min(delay * 2, 60000);
      retry = setTimeout(function () { retry = null; connect(); }, wait);
    }
    function retryConfig() {
      if (stopped || configRetry !== null) return;
      var wait = configDelay; configDelay = Math.min(configDelay * 2, 60000);
      configRetry = setTimeout(function () { configRetry = null; loadConfig(); }, wait);
    }
    function loadConfig() {
      if (stopped) return;
      var serial = ++configSerial;
      configController = global.AbortController ? new global.AbortController() : null;
      var controller = configController;
      configTimer = setTimeout(function () {
        if (stopped || serial !== configSerial) return;
        configTimer = null; configSerial++;
        configController = null;
        if (controller) controller.abort();
        retryConfig();
      }, global.CONFIG.requestTimeoutMs);
      var options = { credentials: 'omit', headers: { Accept: 'application/json' } };
      if (controller) options.signal = controller.signal;
      Promise.resolve().then(function () {
        if (stopped || serial !== configSerial) throw new Error('push-cancelled');
        return global.fetch(BASE.replace('/3.0/', '/3.1/') + encodeURIComponent(global.CONFIG.language) + '/constants?ui=dtv-frontend', options);
      }).then(function (response) { if (!response.ok) throw new Error('push-constants'); return response.json(); })
        .then(function (data) {
          if (stopped || serial !== configSerial) return;
          clearTimeout(configTimer); configTimer = null; configController = null;
          var value = data && data.push && data.push.websocketsUrl;
          var match = typeof value === 'string' && /^(?:ws|wss):\/\/(inet-push[0-9]+\.mw\.elion\.ee)\/ws\/$/i.exec(value);
          var fallback = data && data.push && data.push.longPollingUrl;
          var fallbackMatch = typeof fallback === 'string' && /^(?:http|https):\/\/(inet-push[0-9]+\.mw\.elion\.ee)\/lp\/$/i.exec(fallback);
          if (match) host = match[1];
          if (fallbackMatch) pollHost = fallbackMatch[1];
          if (host && global.WebSocket) connect(); else longPoll();
        }).catch(function () {
          if (stopped || serial !== configSerial) return;
          clearTimeout(configTimer); configTimer = null; configController = null;
          retryConfig();
        });
    }
    loadConfig();
    return stop;
  }

  function check(productCode, userId, pairingFinalized, requireVerifiedUser) {
    if (productCode !== undefined && (typeof productCode !== 'string' || !productCode || productCode.length > 200)) {
      return Promise.reject(new Error('pairing-invalid-product'));
    }
    if (userId !== undefined && (typeof userId !== 'number' || !isFinite(userId) || Math.floor(userId) !== userId || userId < 0)) {
      return Promise.reject(new Error('pairing-invalid-user'));
    }
    return Promise.resolve().then(function () { return connection(deviceId(), productCode, userId); })
      .then(function (response) { return connectionState(response, productCode, pairingFinalized === true, userId, requireVerifiedUser === true); });
  }

  global.PAIRING = { begin: begin, check: check, watchFinalization: watchFinalization };
})(window);
