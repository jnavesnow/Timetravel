/* Timetravel MV3 message bus: typed, async-safe response routing.
 *
 * Used by the background service worker. It is intentionally independent of
 * the legacy TIMETRAVEL_REEXAMINE and TIMETRAVEL_GET_DEFAULTS handlers so old
 * message behavior remains byte-for-byte intact. */
(function (global) {
  'use strict';

  function response(result) {
    if (result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(result, 'ok')) return result;
    return { ok: true, result };
  }

  function failure(error, type) {
    return {
      ok: false,
      type: type || null,
      error: error && error.message ? error.message : String(error || 'Unknown message bus error'),
    };
  }

  function create(options) {
    const config = options || {};
    const handlers = config.handlers || {};
    const logger = config.logger || null;

    function has(type) {
      return typeof handlers[type] === 'function';
    }

    function handle(message, sender, sendResponse) {
      const type = message && message.type;
      if (!has(type)) return false;
      let pending = null;
      try {
        pending = handlers[type](message, sender);
      } catch (error) {
        if (logger && typeof logger.warn === 'function') logger.warn(`[Timetravel] ${type} failed`, error);
        sendResponse(failure(error, type));
        return true;
      }
      if (pending && typeof pending.then === 'function') {
        pending
          .then((result) => sendResponse(response(result)))
          .catch((error) => sendResponse(failure(error, type)));
      } else {
        sendResponse(response(pending));
      }
      return true;
    }

    function register(chromeLike) {
      const runtime = chromeLike && chromeLike.runtime;
      if (!runtime || !runtime.onMessage || typeof runtime.onMessage.addListener !== 'function') return false;
      runtime.onMessage.addListener(handle);
      return true;
    }

    return { has, handle, register, types: () => Object.keys(handlers) };
  }

  const api = { create, response, failure };
  global.TimetravelMessageBus = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
