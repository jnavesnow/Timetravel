/* Timetravel Web Design Museum reference viewport lock.
 *
 * Renders historical captures at exact W x H CSS pixels inside a centered,
 * scaled stage. Line wraps and aspect ratio come from the locked reference
 * frame, never from the host page viewport. */
(function (global) {
  'use strict';

  const presetsApi = global.TimetravelPresets;
  const presets = presetsApi && presetsApi.getPresets
    ? presetsApi.getPresets()
    : {
        viewports: [
          { id: 'auto-era', width: null, height: null },
          { id: '640x480', width: 640, height: 480 },
          { id: '800x600', width: 800, height: 600 },
          { id: '1024x768', width: 1024, height: 768 },
          { id: '1280x1024', width: 1280, height: 1024 },
          { id: 'custom', width: null, height: null },
        ],
        autoEraViewports: [
          { maxYear: 2000, viewport: '640x480' },
          { maxYear: 2004, viewport: '800x600' },
          { maxYear: 2008, viewport: '1024x768' },
          { maxYear: 9999, viewport: '1280x1024' },
        ],
      };

  const REFERENCE_VIEWPORTS = presets.viewports.filter((viewport) => viewport.width && viewport.height);
  const DEFAULT_VIEWPORT = { id: '800x600', label: '800 × 600', width: 800, height: 600 };

  function positiveDimension(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 320 && number <= 4096 ? Math.round(number) : fallback;
  }

  function autoEraId(year) {
    const value = Number(year) || 2007;
    const rule = (presets.autoEraViewports || []).find((entry) => value <= Number(entry.maxYear));
    return rule ? rule.viewport : '1024x768';
  }

  function byId(id) {
    return presets.viewports.find((viewport) => viewport.id === id) || null;
  }

  function resolveViewport(selection, custom) {
    const requested = selection && typeof selection === 'object' ? selection : { id: selection };
    let id = requested.id || requested.viewport || requested.value || 'auto-era';
    if (id === 'auto-era') id = autoEraId(requested.year || selection.year);
    const preset = byId(id) || DEFAULT_VIEWPORT;
    const customSize = custom || requested.custom || {};
    const width = positiveDimension(customSize.width ?? requested.width, preset.width || DEFAULT_VIEWPORT.width);
    const height = positiveDimension(customSize.height ?? requested.height, preset.height || DEFAULT_VIEWPORT.height);
    return {
      id: preset.id === 'custom' ? 'custom' : id,
      label: preset.id === 'custom' ? `Custom ${width} × ${height}` : preset.label || `${width} × ${height}`,
      width,
      height,
      reference: preset.reference || null,
      autoEra: id === 'auto-era',
    };
  }

  function viewportForYear(year, selection, custom) {
    const request = selection && typeof selection === 'object'
      ? { ...selection, year }
      : { id: selection || 'auto-era', year };
    return resolveViewport(request, custom);
  }

  function computeStagePlan(input) {
    const options = input || {};
    const viewport = options.viewport && options.viewport.width
      ? options.viewport
      : resolveViewport(options.selection || options.viewport, options.custom);
    const containerWidth = Math.max(1, Number(options.containerWidth) || viewport.width);
    const containerHeight = Math.max(1, Number(options.containerHeight) || viewport.height);
    let scale = Math.min(containerWidth / viewport.width, containerHeight / viewport.height);
    const maxScale = Number(options.maxScale);
    if (Number.isFinite(maxScale) && maxScale > 0) scale = Math.min(scale, maxScale);
    if (options.quantize) {
      const step = Number(options.quantize) > 0 ? Number(options.quantize) : 0.25;
      scale = Math.max(step, Math.floor(scale / step) * step);
    }
    scale = Math.round(scale * 100000) / 100000;
    const outerWidth = Math.round(viewport.width * scale * 1000) / 1000;
    const outerHeight = Math.round(viewport.height * scale * 1000) / 1000;
    const offsetX = Math.max(0, (containerWidth - outerWidth) / 2);
    const offsetY = Math.max(0, (containerHeight - outerHeight) / 2);
    return {
      centered: true,
      viewport,
      containerWidth,
      containerHeight,
      scale,
      outerWidth,
      outerHeight,
      offsetX,
      offsetY,
      aspectRatio: viewport.width / viewport.height,
      frameStyle: [
        `width:${viewport.width}px`,
        `height:${viewport.height}px`,
        `transform:scale(${scale})`,
        'transform-origin:top left',
        'image-rendering:pixelated',
        'overflow:hidden',
      ].join(';'),
      wrapperStyle: [
        'position:relative',
        `width:${outerWidth}px`,
        `height:${outerHeight}px`,
        `margin-left:${offsetX}px`,
        `margin-top:${offsetY}px`,
        'overflow:hidden',
      ].join(';'),
    };
  }

  function renderViewportMarkup(plan, contentHtml) {
    return [
      `<div class="tt-viewport-frame" data-tt-viewport="${plan.viewport.id}" data-tt-viewport-width="${plan.viewport.width}" data-tt-viewport-height="${plan.viewport.height}" data-tt-viewport-scale="${plan.scale}" style="${plan.wrapperStyle}">`,
      `<div class="tt-viewport-stage" style="${plan.frameStyle}">${contentHtml || ''}</div>`,
      '</div>',
    ].join('');
  }

  const api = {
    REFERENCE_VIEWPORTS,
    DEFAULT_VIEWPORT,
    autoEraId,
    byId,
    resolveViewport,
    viewportForYear,
    computeStagePlan,
    renderViewportMarkup,
  };

  global.TimetravelViewportStage = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
