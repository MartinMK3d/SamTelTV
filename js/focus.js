/* Moving the highlight with the remote's arrow keys: picks the nearest visible
   item in the pressed direction inside the open screen (or the open dialog). */
(function (global) {
  'use strict';

  var current = null;
  var scopeEl = null;

  function visible(el) {
    if (!el || el.disabled) return false;
    var r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    var s = global.getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  }

  function candidates(boundary) {
    var root = boundary || scopeEl || document;
    return Array.prototype.filter.call(root.querySelectorAll('.focusable'), function (el) {
      if (!visible(el)) return false;
      // Items inside a scrolled list still count even if scrolled out of view.
      var p = el.closest('.screen, #modal');
      return !p || p.classList.contains('active') || p.id === 'modal';
    });
  }

  function ensureVisible(el) {
    var node = el.parentElement;
    while (node && node !== document.body) {
      var mode = node.getAttribute && node.getAttribute('data-scroll');
      if (mode) {
        var r = el.getBoundingClientRect();
        var b = node.getBoundingClientRect();
        var scale = b.width / node.offsetWidth || 1;
        var margin = 60 * scale;
        if (mode.indexOf('x') >= 0) {
          if (r.left < b.left + margin + (node.getAttribute('data-pad-left') | 0) * scale) {
            node.scrollLeft -= (b.left + margin + (node.getAttribute('data-pad-left') | 0) * scale - r.left) / scale;
          } else if (r.right > b.right - margin) {
            node.scrollLeft += (r.right - b.right + margin) / scale;
          }
        }
        if (mode.indexOf('y') >= 0) {
          if (r.top < b.top + margin) node.scrollTop -= (b.top + margin - r.top) / scale;
          else if (r.bottom > b.bottom - margin) node.scrollTop += (r.bottom - b.bottom + margin) / scale;
        }
      }
      node = node.parentElement;
    }
  }

  function set(el) {
    if (!el) return;
    if (current && current !== el) current.classList.remove('focused');
    current = el;
    el.classList.add('focused');
    try { el.focus({ preventScroll: true }); } catch (e) { /* old engines */ }
    ensureVisible(el);
    var ev = new CustomEvent('tvfocus', { bubbles: true });
    el.dispatchEvent(ev);
  }

  function move(dir, boundary, sameRow) {
    var list = candidates(boundary);
    if (!current || list.indexOf(current) < 0) { if (list[0]) set(list[0]); return !!list[0]; }
    var a = current.getBoundingClientRect();
    var ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    var best = null, bestScore = Infinity;
    list.forEach(function (el) {
      if (el === current) return;
      var r = el.getBoundingClientRect();
      var bx = r.left + r.width / 2, by = r.top + r.height / 2;
      var primary, secondary, overlap;
      if (dir === 'left' || dir === 'right') {
        primary = dir === 'left' ? a.left - r.right : r.left - a.right;
        if ((dir === 'left' && bx >= ax) || (dir === 'right' && bx <= ax)) return;
        overlap = Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top);
        if (sameRow && overlap <= 0) return;
        secondary = overlap > 0 ? 0 : Math.abs(by - ay);
      } else {
        primary = dir === 'up' ? a.top - r.bottom : r.top - a.bottom;
        if ((dir === 'up' && by >= ay) || (dir === 'down' && by <= ay)) return;
        overlap = Math.min(a.right, r.right) - Math.max(a.left, r.left);
        secondary = overlap > 0 ? 0 : Math.abs(bx - ax);
        // In lists prefer the item that starts nearest the current one's left edge.
        if (overlap > 0) secondary = Math.abs(r.left - a.left) * 0.05;
      }
      var score = Math.max(primary, -40) + secondary * 3;
      if (score < bestScore) { bestScore = score; best = el; }
    });
    if (best) { set(best); return true; }
    return false;
  }

  global.FOCUS = {
    set: set,
    move: move,
    get: function () { return current; },
    scope: function (el) { scopeEl = el || null; },
    first: function (root) {
      var el = Array.prototype.find.call((root || document).querySelectorAll('.focusable'), visible);
      if (el) set(el);
      return el;
    },
    ensureVisible: ensureVisible
  };
})(window);
