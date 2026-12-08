/* Timetravel synchronized page compare engine.
 *
 * Three modes share one locked W x H viewport plan:
 *   side-by-side   - two equal stages with synchronized scrolling
 *   split-curtain  - draggable before/after curtain over identical frames
 *   onion-skin     - translucent after capture overlaid on the before capture
 *
 * The DOM helpers work with a real Document and with the string renderer used
 * by offline verification. */
(function (global) {
  'use strict';

  const viewportApi = global.TimetravelViewportStage;
  const MODES = ['side-by-side', 'split-curtain', 'onion-skin'];

  function clamp(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
  }

  function normaliseCompare(input) {
    const options = input || {};
    const mode = MODES.includes(options.mode) ? options.mode : MODES[0];
    const viewportInput = options.viewport || options.selection || 'auto-era';
    const viewport = viewportApi && typeof viewportApi.resolveViewport === 'function'
      ? (viewportInput.width
          ? viewportApi.resolveViewport(viewportInput, options.custom)
          : viewportApi.viewportForYear(options.year, viewportInput, options.custom))
      : {
          id: (viewportInput && viewportInput.id) || '800x600',
          width: (viewportInput && viewportInput.width) || 800,
          height: (viewportInput && viewportInput.height) || 600,
          label: '800 × 600',
        };
    const plan = viewportApi && typeof viewportApi.computeStagePlan === 'function'
      ? viewportApi.computeStagePlan({
          viewport,
          containerWidth: options.containerWidth || viewport.width,
          containerHeight: options.containerHeight || viewport.height,
          maxScale: options.maxScale,
        })
      : {
          viewport,
          scale: 1,
          frameStyle: `width:${viewport.width}px;height:${viewport.height}px;transform:scale(1);transform-origin:top left`,
          wrapperStyle: `position:relative;width:${viewport.width}px;height:${viewport.height}px`,
        };
    return {
      mode,
      viewport,
      plan,
      left: options.left || options.before || { id: 'before', label: 'Before', html: '' },
      right: options.right || options.after || { id: 'after', label: 'After', html: '' },
      curtain: clamp(options.curtain, 0, 1, 0.5),
      opacity: clamp(options.opacity, 0, 1, 0.5),
      syncScroll: options.syncScroll !== false,
      width: viewport.width,
      height: viewport.height,
    };
  }

  function paneMarkup(pane, state, side) {
    const html = pane.html || '';
    const stage = viewportApi && typeof viewportApi.renderViewportMarkup === 'function'
      ? viewportApi.renderViewportMarkup(state.plan, html)
      : `<div class="tt-viewport-frame" data-tt-viewport="${state.viewport.id}"><div class="tt-viewport-stage" style="${state.plan.frameStyle}">${html}</div></div>`;
    const style = side === 'after' && state.mode === 'split-curtain'
      ? ` style="clip-path:inset(0 0 0 ${Math.round(state.curtain * 100)}%);-webkit-clip-path:inset(0 0 0 ${Math.round(state.curtain * 100)}%)"`
      : side === 'after' && state.mode === 'onion-skin'
        ? ` style="opacity:${state.opacity};mix-blend-mode:multiply"`
        : '';
    return [
      `<div class="tt-compare-pane tt-compare-pane--${side}" data-tt-pane="${side}" data-tt-scroll-sync="${state.syncScroll ? 'on' : 'off'}" data-tt-pane-id="${pane.id || side}"${style}>`,
      `<div class="tt-compare-pane-label">${pane.label || (side === 'before' ? 'Before' : 'After')}</div>`,
      stage,
      '</div>',
    ].join('');
  }

  function renderCompareMarkup(input) {
    const state = normaliseCompare(input);
    const curtainHidden = state.mode === 'split-curtain' ? '' : ' hidden';
    const onionHidden = state.mode === 'onion-skin' ? '' : ' hidden';
    const curtainPercent = Math.round(state.curtain * 100);
    return [
      `<section class="tt-compare" data-tt-compare-root="true" data-tt-compare-mode="${state.mode}" data-tt-sync-scroll="${state.syncScroll ? 'true' : 'false'}" data-tt-curtain="${state.curtain}" data-tt-opacity="${state.opacity}" data-tt-viewport="${state.viewport.id}" data-tt-viewport-width="${state.width}" data-tt-viewport-height="${state.height}" style="--tt-viewport-width:${state.width}px;--tt-viewport-height:${state.height}px;--tt-curtain:${state.curtain};--tt-opacity:${state.opacity}">`,
      '<header class="tt-compare-toolbar">',
      `<span class="tt-compare-title">${state.viewport.label || `${state.width} × ${state.height}`}</span>`,
      `<span class="tt-compare-mode">${state.mode}</span>`,
      '</header>',
      `<div class="tt-compare-panes tt-compare-panes--${state.mode}" data-tt-compare-panes="true">`,
      paneMarkup(state.left, state, 'before'),
      paneMarkup(state.right, state, 'after'),
      `<div class="tt-compare-curtain" data-tt-curtain-line${curtainHidden} style="left:${curtainPercent}%"><span class="tt-compare-handle" data-tt-curtain-handle aria-label="Drag compare curtain"></span></div>`,
      '</div>',
      `<div class="tt-compare-controls" data-tt-control="split-curtain"${curtainHidden}>`,
      `<label>Split curtain <input type="range" min="0" max="100" value="${curtainPercent}" data-tt-curtain-slider aria-label="Split curtain position" /></label>`,
      '</div>',
      `<div class="tt-compare-controls" data-tt-control="onion-skin"${onionHidden}>`,
      `<label>Overlay opacity <input type="range" min="0" max="100" value="${Math.round(state.opacity * 100)}" data-tt-opacity-slider aria-label="Onion-skin overlay opacity" /></label>`,
      '</div>',
      '</section>',
    ].join('');
  }

  function query(root, selector) {
    if (!root || typeof root.querySelector !== 'function') return null;
    return root.querySelector(selector);
  }

  function setCurtain(root, value) {
    const percent = clamp(value, 0, 1, 0.5);
    if (!root || typeof root.setAttribute !== 'function') return percent;
    root.setAttribute('data-tt-curtain', String(percent));
    root.style.setProperty('--tt-curtain', String(percent));
    const line = query(root, '[data-tt-curtain-line]');
    if (line) line.style.left = `${Math.round(percent * 100)}%`;
    const slider = query(root, '[data-tt-curtain-slider]');
    if (slider) slider.value = String(Math.round(percent * 100));
    const after = query(root, '[data-tt-pane="after"]');
    if (after && (root.getAttribute('data-tt-compare-mode') === 'split-curtain')) {
      const clip = `inset(0 0 0 ${Math.round(percent * 100)}%)`;
      after.style.clipPath = clip;
      after.style.webkitClipPath = clip;
    }
    return percent;
  }

  function setOnionOpacity(root, value) {
    const opacity = clamp(value, 0, 1, 0.5);
    if (!root || typeof root.setAttribute !== 'function') return opacity;
    root.setAttribute('data-tt-opacity', String(opacity));
    root.style.setProperty('--tt-opacity', String(opacity));
    const slider = query(root, '[data-tt-opacity-slider]');
    if (slider) slider.value = String(Math.round(opacity * 100));
    const after = query(root, '[data-tt-pane="after"]');
    if (after && (root.getAttribute('data-tt-compare-mode') === 'onion-skin')) after.style.opacity = String(opacity);
    return opacity;
  }

  function syncScroll(source, target) {
    if (!source || !target) return false;
    target.scrollTop = source.scrollTop;
    target.scrollLeft = source.scrollLeft;
    return true;
  }

  function installScrollSync(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return () => {};
    const panes = Array.from(root.querySelectorAll('[data-tt-pane]'));
    if (panes.length < 2) return () => {};
    let locking = false;
    const listeners = [];
    for (const pane of panes) {
      const listener = () => {
        if (locking || root.getAttribute('data-tt-sync-scroll') !== 'true') return;
        locking = true;
        for (const other of panes) if (other !== pane) syncScroll(pane, other);
        locking = false;
      };
      pane.addEventListener('scroll', listener, { passive: true });
      listeners.push({ pane, listener });
    }
    return () => {
      for (const { pane, listener } of listeners) pane.removeEventListener('scroll', listener);
    };
  }

  function applyCompareMode(root, input) {
    const state = normaliseCompare(input);
    if (!root || typeof root.setAttribute !== 'function') return state;
    root.setAttribute('data-tt-compare-mode', state.mode);
    root.setAttribute('data-tt-sync-scroll', state.syncScroll ? 'true' : 'false');
    root.setAttribute('data-tt-viewport', state.viewport.id);
    root.setAttribute('data-tt-viewport-width', String(state.width));
    root.setAttribute('data-tt-viewport-height', String(state.height));
    for (const control of Array.from(root.querySelectorAll('[data-tt-control]'))) {
      control.hidden = control.getAttribute('data-tt-control') !== state.mode;
    }
    const line = query(root, '[data-tt-curtain-line]');
    if (line) line.hidden = state.mode !== 'split-curtain';
    setCurtain(root, state.curtain);
    setOnionOpacity(root, state.opacity);
    return state;
  }

  const api = {
    MODES,
    normaliseCompare,
    createCompareState: normaliseCompare,
    renderCompareMarkup,
    setCurtain,
    setOnionOpacity,
    syncScroll,
    installScrollSync,
    applyCompareMode,
  };

  global.TimetravelCompareEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
