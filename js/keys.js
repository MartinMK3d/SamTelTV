/* Remote control keys. Samsung key codes, with PC keyboard equivalents so the app
   can also be tried in a browser. Direction keys repeat
   while held;
   OK is one action per press so a screen transition cannot trigger it twice. */
(function (global) {
  'use strict';

  var CODES = {
    37: 'left', 38: 'up', 39: 'right', 40: 'down',
    13: 'ok', 10009: 'back', 27: 'back', 8: 'back',
    427: 'chup', 428: 'chdown', 33: 'chup', 34: 'chdown',
    10252: 'playpause', 415: 'play', 19: 'pause', 413: 'stop', 412: 'rewind', 417: 'forward',
    403: 'red', 404: 'green', 405: 'yellow', 406: 'blue',
    10182: 'exit', 457: 'info', 10073: 'channellist', 458: 'guide'
  };
  for (var d = 0; d <= 9; d++) { CODES[48 + d] = 'digit' + d; CODES[96 + d] = 'digit' + d; }
  // Same keys by name, for keyboards and tools that send no key code.
  var NAMES = { ArrowLeft: 'left', ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', Enter: 'ok',
    Escape: 'back', Backspace: 'back', GoBack: 'back', PageUp: 'chup', PageDown: 'chdown',
    MediaPlayPause: 'playpause', ChannelUp: 'chup', ChannelDown: 'chdown' };
  for (var e = 0; e <= 9; e++) NAMES[String(e)] = 'digit' + e;

  // Keys the TV only sends to apps that ask for them.
  var TIZEN_KEYS = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind',
    'MediaFastForward', 'ChannelUp', 'ChannelDown', 'ColorF0Red', 'ColorF1Green',
    'ColorF2Yellow', 'ColorF3Blue', 'Info', 'Guide', 'ChannelList',
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

  function registerTizenKeys() {
    try {
      if (global.tizen && global.tizen.tvinputdevice) {
        TIZEN_KEYS.forEach(function (k) {
          try { global.tizen.tvinputdevice.registerKey(k); } catch (e) { /* not on this model */ }
        });
      }
    } catch (e) { /* not a Samsung TV */ }
  }

  function listen(handler, holdEnabled, inputContext) {
    registerTizenKeys();
    var pendingOk = null, okPressed = false, holdMs = 800;
    var pressContexts = Object.create(null);
    function cancelOk() {
      if (!pendingOk) return;
      clearTimeout(pendingOk.timer);
      pendingOk = null;
    }
    document.addEventListener('keydown', function (ev) {
      // Typing into a text field: leave letters to the field.
      var name = CODES[ev.keyCode] || NAMES[ev.key];
      if (!name) return;
      var tag = (ev.target && ev.target.tagName) || '';
      if (tag === 'INPUT' && ((name === 'back' && ev.keyCode === 8) || name.indexOf('digit') === 0 ||
          name === 'left' || name === 'right')) return;

      // A held arrow or Back can open another screen or close a dialog on its
      // first keydown. Do not replay the same held press in that new context.
      // Repeats within the same screen still navigate normally.
      if (name !== 'ok' && inputContext && /^(left|right|up|down|back)$/.test(name)) {
        var currentContext = inputContext();
        if (!ev.repeat || !Object.prototype.hasOwnProperty.call(pressContexts, name)) pressContexts[name] = currentContext;
        else if (pressContexts[name] !== currentContext) { ev.preventDefault(); return; }
      }

      // Another remote action supersedes a pending OK press; its later keyup
      // must not open a menu or pause a newly selected channel.
      if (name !== 'ok' && pendingOk) cancelOk();
      if (name === 'ok') {
        if (okPressed || ev.repeat) { ev.preventDefault(); return; }
        okPressed = true;
      }
      if (name === 'ok' && (pendingOk || (holdEnabled && holdEnabled()))) {
        if (!pendingOk) {
          var press = { fired: false, timer: null };
          pendingOk = press;
          press.timer = setTimeout(function () {
            if (pendingOk !== press) return;
            press.fired = true;
            if (holdEnabled && holdEnabled()) handler('okhold', ev);
          }, holdMs);
        }
        ev.preventDefault();
        return;
      }
      if (handler(name, ev) !== false) ev.preventDefault();
    });
    document.addEventListener('keyup', function (ev) {
      var name = CODES[ev.keyCode] || NAMES[ev.key];
      if (name) delete pressContexts[name];
      if (name !== 'ok') return;
      okPressed = false;
      if (!pendingOk) return;
      var press = pendingOk;
      cancelOk();
      if (!press.fired && holdEnabled && holdEnabled()) handler('ok', ev);
      ev.preventDefault();
    });
    if (global.addEventListener) global.addEventListener('blur', function () { okPressed = false; pressContexts = Object.create(null); cancelOk(); });
    // A TV can hide the app without delivering a matching keyup or window
    // blur. Discard the held OK so it cannot fire after the app returns.
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { okPressed = false; pressContexts = Object.create(null); cancelOk(); }
    });
  }

  function exitApp() {
    try {
      if (global.tizen && global.tizen.application) {
        global.tizen.application.getCurrentApplication().exit();
        return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  global.KEYS = { listen: listen, exitApp: exitApp };
})(window);
