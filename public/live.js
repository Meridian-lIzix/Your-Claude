'use strict';

(function () {
  let snapshot = null;
  let inFlight = null;
  let timer = null;
  let polling = false;
  let epoch = 0;
  const listeners = new Set();

  function emit() {
    listeners.forEach((listener) => {
      try { listener(snapshot); } catch (_) { }
    });
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return function () { };
    listeners.add(listener);
    listener(snapshot);
    return function () { listeners.delete(listener); };
  }

  function refresh() {
    if (inFlight) return inFlight.promise;
    const controller = new AbortController();
    const request = {};
    request.controller = controller;
    request.promise = fetch('/api/live', { cache: 'no-store', signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('live ' + response.status);
        return response.json();
      })
      .then((data) => {
        snapshot = data;
        emit();
        return data;
      })
      .catch((error) => {
        if (error && error.name === 'AbortError') return snapshot;
        return snapshot;
      })
      .finally(() => {
        if (inFlight === request) inFlight = null;
      });
    inFlight = request;
    return request.promise;
  }

  async function tick(token) {
    await refresh();
    if (!polling || token !== epoch) return;
    timer = setTimeout(() => tick(token), 4000);
  }

  function startPolling() {
    if (polling) return;
    polling = true;
    const token = ++epoch;
    tick(token);
  }

  function stopPolling() {
    polling = false;
    epoch++;
    if (timer) clearTimeout(timer);
    timer = null;
    if (inFlight) {
      const request = inFlight;
      inFlight = null;
      request.controller.abort();
    }
  }

  window.ChatsLive = {
    current: () => snapshot,
    isPolling: () => polling,
    refresh,
    startPolling,
    stopPolling,
    subscribe,
  };
})();
