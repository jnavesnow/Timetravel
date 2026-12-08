/* Timetravel presets. Declarative data only; routing logic lives in src/archive/.
 * This UMD-shaped module works as a classic content script, a service-worker
 * importScripts() dependency, and a CommonJS module in Node verification. */
(function (global) {
  'use strict';

  const PRESETS = {
    schema: 1,
    name: 'Timetravel modular site presets',
    description: 'Declarative archive providers, reference viewports and site routing presets. Kept separate from core routing logic in src/.',
    defaultProviderOrder: ['wayback', 'archive_today', 'ghostarchive', 'mementoweb'],
    providers: [
      {
        id: 'wayback',
        label: 'Internet Archive Wayback Machine',
        enabled: true,
        aliases: ['wayback', 'web.archive.org', 'internet_archive'],
        cdxEndpoint: 'https://web.archive.org/cdx/search/cdx',
        rawTemplate: 'https://web.archive.org/web/{timestamp}id_/{url}',
        playbackTemplate: 'https://web.archive.org/web/{timestamp}/{url}',
        rawModes: ['id_', 'idraw_'],
        cdxFields: ['timestamp', 'original', 'mimetype', 'statuscode', 'digest', 'length'],
        notes: 'CDX discovery plus id_ raw asset assembly. Local fixtures are used before a repeated network request.',
      },
      {
        id: 'archive_today',
        label: 'archive.today / archive.ph / archive.is',
        enabled: true,
        aliases: ['archive.today', 'archive.ph', 'archive.is', 'archive_md', 'archive-today'],
        endpoints: [
          'https://archive.ph/{url}',
          'https://archive.is/{url}',
          'https://archive.today/{url}',
        ],
        notes: 'Alias waterfall inside one provider. 429/403 responses advance to the next provider.',
      },
      {
        id: 'ghostarchive',
        label: 'Ghostarchive',
        enabled: true,
        aliases: ['ghostarchive', 'ghostarchive.org'],
        endpoints: ['https://ghostarchive.org/archive/{url}'],
        notes: 'Third hop in the fallback waterfall.',
      },
      {
        id: 'mementoweb',
        label: 'Memento TimeGate / TimeMap',
        enabled: true,
        aliases: ['memento', 'mementoweb', 'timetravel.mementoweb.org'],
        timeGate: 'https://timetravel.mementoweb.org/timegate/{url}',
        timeMap: 'https://timetravel.mementoweb.org/timemap/link/{url}',
        notes: 'Final hop. Parses RFC 7089 Link headers and TimeMap Memento relations.',
      },
    ],
    viewports: [
      { id: 'auto-era', label: 'Auto-Era (by year)', width: null, height: null },
      { id: '640x480', label: '640 × 480', width: 640, height: 480, reference: 'Early web / Web Design Museum' },
      { id: '800x600', label: '800 × 600', width: 800, height: 600, reference: 'Web Design Museum' },
      { id: '1024x768', label: '1024 × 768', width: 1024, height: 768, reference: 'Web Design Museum' },
      { id: '1280x1024', label: '1280 × 1024', width: 1280, height: 1024, reference: 'Web Design Museum' },
      { id: 'custom', label: 'Custom W × H', width: null, height: null },
    ],
    autoEraViewports: [
      { maxYear: 2000, viewport: '640x480' },
      { maxYear: 2004, viewport: '800x600' },
      { maxYear: 2008, viewport: '1024x768' },
      { maxYear: 9999, viewport: '1280x1024' },
    ],
    compareModes: [
      { id: 'side-by-side', label: 'Side-by-Side' },
      { id: 'split-curtain', label: 'Split-Curtain Slider' },
      { id: 'onion-skin', label: 'Onion-Skin Overlay' },
    ],
    sites: [
      {
        domain: 'youtube.com',
        pages: ['watch', 'home', 'results'],
        rawPageKinds: ['watch', 'home', 'results'],
        yearRange: [2005, 2016],
        preset: 'baked-wayback-id-slots',
      },
      {
        domain: 'google.com',
        pages: ['home', 'search'],
        rawPageKinds: ['home', 'results', 'search'],
        yearRange: [1995, 2016],
        preset: 'baked-wayback-id-slots',
      },
    ],
  };

  const api = {
    PRESETS,
    getPresets: () => PRESETS,
    providerById: (id) => PRESETS.providers.find((provider) => provider.id === id || provider.aliases.includes(id)) || null,
    viewportById: (id) => PRESETS.viewports.find((viewport) => viewport.id === id) || null,
  };

  global.TimetravelPresets = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
