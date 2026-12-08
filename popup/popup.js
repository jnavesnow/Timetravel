/* Timetravel toolbar popup — year slider, master switch, popup-only era filter. */

const DEFAULTS = {
  year: 2007,
  era: '2007',
  enabled: true,
  eraFilterEnabled: false,
  classicScrubberEnabled: true,
  rawTemplatesEnabled: false,
  captureDate: '2007-01-01',
  archiveProviders: { wayback: true, archive_today: true, ghostarchive: true, mementoweb: true },
  viewport: { selection: 'auto-era', width: 1024, height: 768 },
  compareModeEnabled: false,
  compareMode: 'side-by-side',
  compareTarget: '',
};

const MILESTONES = [
  { min: 2005, max: 2006, label: '2005–2006 Early YouTube', era: '2007', playerEra: 'gloss' },
  { min: 2007, max: 2007, label: '2007 Broadcast Yourself', era: '2007', playerEra: 'gloss' },
  { min: 2008, max: 2009, label: '2008–2009 Classic Watch', era: '2009', playerEra: 'dark' },
  { min: 2010, max: 2011, label: '2010–2011 Clean Gray', era: '2009', playerEra: 'gray' },
  { min: 2012, max: 2012, label: '2012 Cosmic Panda', era: '2012', playerEra: 'cosmic' },
  { min: 2013, max: 2016, label: '2013–2016 One Channel', era: '2012', playerEra: 'one' },
];

const yearSlider = document.getElementById('yearSlider');
const yearValue = document.getElementById('yearValue');
const eraBadge = document.getElementById('eraBadge');
const enabledToggle = document.getElementById('enabledToggle');
const filterToggle = document.getElementById('eraFilterEnabled');
const scrubToggle = document.getElementById('classicScrubberEnabled');
const rawToggle = document.getElementById('rawTemplatesEnabled');
const beforeHint = document.getElementById('beforeHint');
const statusEl = document.getElementById('status');
const pageBadge = document.getElementById('pageBadge');
const captureDate = document.getElementById('captureDate');
const providerToggles = {
  wayback: document.getElementById('providerWayback'),
  archive_today: document.getElementById('providerArchiveToday'),
  ghostarchive: document.getElementById('providerGhostarchive'),
  mementoweb: document.getElementById('providerMementoweb'),
};
const viewportSelect = document.getElementById('viewportSelect');
const customViewportFields = document.getElementById('customViewportFields');
const customViewportWidth = document.getElementById('customViewportWidth');
const customViewportHeight = document.getElementById('customViewportHeight');
const compareModeEnabled = document.getElementById('compareModeEnabled');
const compareModeLayout = document.getElementById('compareModeLayout');
const compareTarget = document.getElementById('compareTarget');
const openArchiveLab = document.getElementById('openArchiveLab');

let config = { ...DEFAULTS };
let pushTimer = null;

const storageArea = () =>
  (chrome.storage && chrome.storage.local) || (chrome.storage && chrome.storage.sync) || null;

const clampYear = (value) => Math.min(2016, Math.max(2005, Math.round(Number(value) || 2007)));

function clampCaptureDate(value) {
  const text = String(value || '').trim();
  const year = Number(text.slice(0, 4));
  if (/^\d{4}-\d{2}-\d{2}$/.test(text) && year >= 1995 && year <= 2016) return text;
  return '2007-01-01';
}

function normaliseProviders(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    wayback: source.wayback !== false,
    archive_today: source.archive_today !== false,
    ghostarchive: source.ghostarchive !== false,
    mementoweb: source.mementoweb !== false,
  };
}

function normaliseViewport(value) {
  const source = value && typeof value === 'object' ? value : {};
  const selection = ['auto-era', '640x480', '800x600', '1024x768', '1280x1024', 'custom'].includes(source.selection)
    ? source.selection
    : 'auto-era';
  const width = Math.min(4096, Math.max(320, Math.round(Number(source.width) || 1024)));
  const height = Math.min(4096, Math.max(320, Math.round(Number(source.height) || 768)));
  return { selection, width, height };
}

function broadcastConfig() {
  try {
    chrome.runtime.sendMessage({ type: 'TIMETRAVEL_ARCHIVE_CONFIG', config }, () => {
      void (chrome.runtime && chrome.runtime.lastError);
    });
  } catch (_) { /* no extension page is listening yet */ }
}

function milestoneFor(year) {
  const value = clampYear(year);
  return MILESTONES.find((entry) => value >= entry.min && value <= entry.max) || MILESTONES[1];
}

/** Player chrome changes at slightly different boundaries than layout milestones. */
function playerEraFor(year) {
  if (year <= 2008) return 'gloss';
  if (year <= 2010) return 'dark';
  if (year === 2011) return 'gray';
  if (year === 2012) return 'cosmic';
  return 'one';
}

function normalise(next) {
  const merged = { ...DEFAULTS, ...next };
  const year = clampYear(merged.year ?? merged.era);
  const era = milestoneFor(year);
  return {
    ...merged,
    year,
    era: era.era,
    playerEra: playerEraFor(year),
    enabled: merged.enabled !== false,
    captureDate: clampCaptureDate(merged.captureDate),
    archiveProviders: normaliseProviders(merged.archiveProviders),
    viewport: normaliseViewport(merged.viewport),
    compareModeEnabled: !!merged.compareModeEnabled,
    compareMode: ['side-by-side', 'split-curtain', 'onion-skin'].includes(merged.compareMode)
      ? merged.compareMode
      : 'side-by-side',
    compareTarget: typeof merged.compareTarget === 'string' ? merged.compareTarget : '',
  };
}

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle('error', isError);
}

function paint() {
  const year = config.year;
  const milestone = milestoneFor(year);
  yearSlider.value = String(year);
  yearSlider.setAttribute('aria-valuetext', `${year}, ${milestone.label}`);
  yearValue.textContent = String(year);
  eraBadge.textContent = milestone.label;
  enabledToggle.checked = !!config.enabled;
  filterToggle.checked = !!config.eraFilterEnabled;
  scrubToggle.checked = !!config.classicScrubberEnabled;
  rawToggle.checked = !!config.rawTemplatesEnabled;
  captureDate.value = config.captureDate;
  for (const [provider, toggle] of Object.entries(providerToggles)) {
    if (toggle) toggle.checked = config.archiveProviders[provider] !== false;
  }
  viewportSelect.value = config.viewport.selection;
  customViewportFields.hidden = config.viewport.selection !== 'custom';
  customViewportWidth.value = String(config.viewport.width);
  customViewportHeight.value = String(config.viewport.height);
  compareModeEnabled.checked = !!config.compareModeEnabled;
  compareModeLayout.value = config.compareMode;
  compareTarget.value = config.compareTarget || '';
  beforeHint.textContent = `Google: 1995–${year} only · YouTube: before:${year + 1}-01-01`;
  pageBadge.textContent = config.enabled ? String(year) : 'Off';
  pageBadge.classList.toggle('off', !config.enabled);
}

function persist(done) {
  const area = storageArea();
  if (!area) { done?.(); return; }
  area.set(config, () => {
    const lastError = chrome.runtime && chrome.runtime.lastError;
    if (lastError) setStatus('Storage unavailable', true);
    done?.();
  });
}

/** A fresh page load is the cleanest way to reinitialise the live player and layout. */
async function reloadActiveTimetravelTab(message) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const hostname = new URL(tab?.url || 'about:blank').hostname;
    if (!tab || !/^([a-z0-9-]+\.)?(youtube|google)\.com$/i.test(hostname)) {
      setStatus(message || 'Open YouTube or Google to apply');
      return;
    }
    await chrome.tabs.reload(tab.id);
    setStatus(message ? `${message} · reloading` : `Reloading ${hostname}`);
  } catch (_) {
    setStatus('Could not reload the active tab', true);
  }
}

function update(patch, message) {
  config = normalise({ ...config, ...patch });
  paint();
  clearTimeout(pushTimer);
  persist(() => {
    broadcastConfig();
    void reloadActiveTimetravelTab(message);
  });
}

/* While dragging, preview the badge only; persist + reload on release. */
yearSlider.addEventListener('input', () => {
  config = normalise({ ...config, year: yearSlider.value });
  paint();
});

yearSlider.addEventListener('change', () => {
  update({ year: yearSlider.value }, `Traveled to ${config.year}`);
});

enabledToggle.addEventListener('change', () => {
  update({ enabled: enabledToggle.checked }, enabledToggle.checked ? 'Timetravel enabled' : 'Timetravel off');
});

filterToggle.addEventListener('change', () => {
  update(
    { eraFilterEnabled: filterToggle.checked },
    filterToggle.checked ? `Era Content Only: ${config.year} and earlier` : 'Era Content Only off',
  );
});

scrubToggle.addEventListener('change', () => {
  update(
    { classicScrubberEnabled: scrubToggle.checked },
    scrubToggle.checked ? 'Classic player chrome on' : 'Classic player chrome off',
  );
});

rawToggle.addEventListener('change', () => {
  update(
    { rawTemplatesEnabled: rawToggle.checked },
    rawToggle.checked ? 'Raw archived structure on' : 'Raw archived structure off',
  );
});

captureDate.addEventListener('change', () => {
  update({ captureDate: captureDate.value }, `Capture date: ${config.captureDate}`);
});

for (const [provider, toggle] of Object.entries(providerToggles)) {
  if (!toggle) continue;
  toggle.addEventListener('change', () => {
    update(
      { archiveProviders: { ...config.archiveProviders, [provider]: toggle.checked } },
      `${provider} ${toggle.checked ? 'enabled' : 'disabled'}`,
    );
  });
}

viewportSelect.addEventListener('change', () => {
  update({ viewport: { ...config.viewport, selection: viewportSelect.value } }, 'Reference viewport updated');
});

customViewportWidth.addEventListener('change', () => {
  update({ viewport: { ...config.viewport, width: customViewportWidth.value } }, 'Custom viewport width updated');
});

customViewportHeight.addEventListener('change', () => {
  update({ viewport: { ...config.viewport, height: customViewportHeight.value } }, 'Custom viewport height updated');
});

compareModeEnabled.addEventListener('change', () => {
  update({ compareModeEnabled: compareModeEnabled.checked }, compareModeEnabled.checked ? 'Compare Mode on' : 'Compare Mode off');
});

compareModeLayout.addEventListener('change', () => {
  update({ compareMode: compareModeLayout.value }, `Compare layout: ${config.compareMode}`);
});

compareTarget.addEventListener('change', () => {
  update({ compareTarget: compareTarget.value }, 'Museum reference updated');
});

openArchiveLab.addEventListener('click', () => {
  persist(() => {
    broadcastConfig();
    chrome.tabs.create({ url: chrome.runtime.getURL('archive_lab/archive_lab.html') });
    setStatus('Capture Lab opened');
  });
});

(async () => {
  const area = storageArea();
  if (area) {
    const stored = await area.get(DEFAULTS);
    config = normalise(stored);
  }
  paint();
  setStatus('Ready');
})();
