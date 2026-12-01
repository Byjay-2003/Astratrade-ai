/* SYSTEM PRO — polyfills minimaux pour anciens WebView Android (POS Android 8.x, Chrome ~60+). */
(function () {
  'use strict';
  var g = typeof window !== 'undefined' ? window : self;
  if (typeof g.globalThis === 'undefined') g.globalThis = g;
  if (!g.queueMicrotask) g.queueMicrotask = function (fn) { Promise.resolve().then(fn); };
  if (typeof Promise !== 'undefined') {
    if (!Promise.prototype['finally']) {
      Promise.prototype['finally'] = function (cb) {
        var P = this.constructor;
        return this.then(
          function (v) { return P.resolve(cb()).then(function () { return v; }); },
          function (e) { return P.resolve(cb()).then(function () { throw e; }); }
        );
      };
    }
    if (!Promise.allSettled) {
      Promise.allSettled = function (list) {
        return Promise.all(Array.prototype.map.call(list, function (p) {
          return Promise.resolve(p).then(
            function (value) { return { status: 'fulfilled', value: value }; },
            function (reason) { return { status: 'rejected', reason: reason }; }
          );
        }));
      };
    }
  }
  function def(proto, name, fn) {
    if (!proto[name]) Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true });
  }
  def(Array.prototype, 'flat', function (depth) {
    var d = depth === undefined ? 1 : Number(depth);
    var out = [];
    (function walk(arr, lvl) {
      for (var i = 0; i < arr.length; i++) {
        if (Array.isArray(arr[i]) && lvl > 0) walk(arr[i], lvl - 1); else out.push(arr[i]);
      }
    })(this, d);
    return out;
  });
  def(Array.prototype, 'flatMap', function (fn, thisArg) { return Array.prototype.map.call(this, fn, thisArg).flat(1); });
  def(Array.prototype, 'at', function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this[i]; });
  def(String.prototype, 'at', function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this.charAt(i); });
  def(String.prototype, 'replaceAll', function (a, b) {
    if (a instanceof RegExp) return this.replace(a, b);
    return this.split(String(a)).join(b);
  });
  if (!Object.fromEntries) {
    Object.fromEntries = function (entries) {
      var o = {};
      Array.prototype.forEach.call(entries, function (e) { o[e[0]] = e[1]; });
      return o;
    };
  }
  if (!Object.entries) {
    Object.entries = function (o) { return Object.keys(o).map(function (k) { return [k, o[k]]; }); };
  }
  if (!Object.values) {
    Object.values = function (o) { return Object.keys(o).map(function (k) { return o[k]; }); };
  }
  if (typeof g.AbortController === 'undefined') {
    g.AbortController = function () {
      var listeners = [];
      this.signal = {
        aborted: false,
        addEventListener: function (t, fn) { if (t === 'abort') listeners.push(fn); },
        removeEventListener: function (t, fn) { listeners = listeners.filter(function (l) { return l !== fn; }); }
      };
      this.abort = function () {
        if (this.signal.aborted) return;
        this.signal.aborted = true;
        listeners.slice().forEach(function (fn) { try { fn({ type: 'abort' }); } catch (_) {} });
      };
    };
  }
  if (typeof g.structuredClone === 'undefined') {
    g.structuredClone = function (v) { return JSON.parse(JSON.stringify(v)); };
  }
})();
