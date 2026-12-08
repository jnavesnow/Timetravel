/* Timetravel page-world bridge — declared with world:"MAIN" in manifest.json.
 * Runs at document_start. Reads YouTube's own globals, the hydrated DOM, and —
 * when YouTube never hydrates a slot because ytd-app is hidden — calls YouTube's
 * own same-origin youtubei/browse endpoints to fetch live feed, related videos,
 * and comments. Communicates only via window.postMessage.
 */
(() => {
  'use strict';

  // Pre-baked non-YouTube sites have their own DOM extractors. Keeping this
  // YouTube bridge inert there prevents cross-site assumption errors.
  const siteHost = location.hostname.replace(/^www\./, '').toLowerCase();
  if (siteHost !== 'youtube.com' && siteHost !== 'm.youtube.com') return;

  const CHANNEL = 'TIMETRAVEL';
  let config = {
    year: 2007, era: '2007', playerEra: 'gloss',
    enabled: true, eraFilterEnabled: false, classicScrubberEnabled: true, rawTemplatesEnabled: false,
    captureDate: '2007-01-01',
    archiveProviders: { wayback: true, archive_today: true, ghostarchive: true, mementoweb: true },
    viewport: { selection: 'auto-era', width: 1024, height:768 },
    compareModeEnabled: false,
    compareMode: 'side-by-side',
    compareTarget: '',
  };
  let lastEmit = 0;
  let emitTimer = null;
  let lastRewrite = '';
  let observer = null;
  let homeFeedDone = false;
  let homeFeedTimer = null;
  let homeFeedAttempts = 0;
  let homeFeedGeneration = 0;
  let resultsFetchDone = '';
  let watchFetchDone = '';
  let watchFetchPending = '';
  let searchPending = false;
  let searchAttempts = 0;
  let searchNextAt = 0;

  const post = (type, payload) => window.postMessage({ type, source: CHANNEL, ...payload }, '*');

  // Strict raw mode is offline by design: every visible node comes from a baked
  // Wayback template plus YouTube's own already-loaded globals/DOM. Supplements
  // that call /youtubei/* or /results are disabled until raw mode is turned off.
  const supplementsAllowed = () => !config.rawTemplatesEnabled;

  const textOf = (value) => {
    if (value == null) return '';
    if (typeof value === 'string' || typeof value === 'number') return String(value);
    if (Array.isArray(value)) return value.map(textOf).join('');
    if (value.simpleText != null) return textOf(value.simpleText);
    if (value.runs) return value.runs.map((run) => run.text || '').join('');
    if (value.content != null) return textOf(value.content);
    if (value.text != null) return textOf(value.text);
    return '';
  };

  const asNumber = (value) => Number(String(value ?? '').replace(/[^0-9]/g, '')) || 0;

  const videoIdFromHref = (href) => {
    if (!href) return '';
    try {
      const url = new URL(href, location.href);
      return url.searchParams.get('v') || (url.pathname.match(/\/(?:embed|shorts|v)\/([\w-]{11})/) || [])[1] || '';
    } catch (_) {
      return '';
    }
  };

  const absolute = (src) => {
    if (!src) return '';
    if (src.startsWith('//')) return `https:${src}`;
    try { return new URL(src, location.href).href; } catch (_) { return src; }
  };

  const firstText = (selectors, root = document) => {
    for (const selector of selectors.split(',').map((s) => s.trim()).filter(Boolean)) {
      const node = root.querySelector(selector);
      if (!node) continue;
      const value = (node.getAttribute('content') || node.innerText || node.textContent || '').trim();
      if (value) return value;
    }
    return '';
  };

  function collectByKey(root, key, limit = 100) {
    const found = [];
    const seen = new WeakSet();
    const stack = [root];
    while (stack.length && found.length < limit) {
      const node = stack.pop();
      if (!node || typeof node !== 'object' || seen.has(node)) continue;
      seen.add(node);
      if (Object.prototype.hasOwnProperty.call(node, key)) found.push(node[key]);
      for (const value of Object.values(node)) if (value && typeof value === 'object') stack.push(value);
    }
    return found;
  }

  function findCommentToken(root) {
    const tokens = [];
    const walk = (node, trail) => {
      if (!node || typeof node !== 'object') return;
      const token = node.continuationEndpoint?.continuationCommand?.token || node.continuationCommand?.token;
      if (token) tokens.push({ token, trail });
      for (const [key, value] of Object.entries(node)) {
        if (value && typeof value === 'object') walk(value, `${trail}.${key}`);
      }
    };
    walk(root, '');
    return tokens.find((entry) => /engagementPanels/i.test(entry.trail))?.token ||
      tokens.find((entry) => /results\.results|itemSectionRenderer/i.test(entry.trail))?.token ||
      tokens[0]?.token || '';
  }

  function extractJsonAssignment(html, name) {
    const markers = [`var ${name} =`, `window["${name}"] =`, `window.${name} =`, `${name} =`];
    let start = -1;
    for (const marker of markers) {
      const index = html.indexOf(marker);
      if (index >= 0) { start = html.indexOf('{', index); break; }
    }
    if (start < 0) return null;
    let depth = 0;
    let quote = null;
    let escaped = false;
    for (let i = start; i < html.length; i += 1) {
      const char = html[i];
      if (escaped) { escaped = false; continue; }
      if (quote) {
        if (char === '\\') escaped = true;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === '"' || char === "'") { quote = char; continue; }
      if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          try { return JSON.parse(html.slice(start, i + 1)); } catch (_) { return null; }
        }
      }
    }
    return null;
  }

  function lockupToVideo(entry) {
    const lockup = entry?.lockupViewModel || entry;
    if (!lockup || lockup.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
    const id = lockup.contentId;
    if (!id) return null;
    const metadata = lockup.metadata?.lockupMetadataViewModel || {};
    const title = textOf(metadata.title);
    const rows = metadata.metadata?.contentMetadataViewModel?.metadataRows || [];
    const rowTexts = rows.map((row) => (row.metadataParts || []).map((part) => textOf(part.text)).filter(Boolean).join(' '));
    const sources = lockup.contentImage?.thumbnailViewModel?.image?.sources || [];
    const source = sources.find((item) => (item.width || 0) >= 120) || sources[sources.length - 1] || {};
    let length = '';
    for (const overlay of lockup.contentImage?.thumbnailViewModel?.overlays || []) {
      const badge = overlay.thumbnailBottomOverlayViewModel?.badges?.[0]?.thumbnailBadgeViewModel;
      if (badge?.text) { length = badge.text; break; }
    }
    // A single row can carry both facts ("13K views · 6mo ago"). Split it once
    // so the view count never leaks into the Added/date slot.
    const viewPattern = /(\d[\d,.]*)\s*([KMB])?\s*views?\b/i;
    const splitRow = (line) => {
      const view = line.match(viewPattern) ||
        line.match(/^\s*(\d[\d,.]*)\s*([KMB])?(?![A-Za-z])/i);
      const when = line.match(/\b(?:\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)\s*ago|(?:streamed|premiered)[^,·|]*|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+(?:19|20)\d{2})\b/i);
      return {
        views: view ? `${view[1]}${view[2] ? view[2].toUpperCase() : ''}` : '',
        date: when ? when[0] : '',
      };
    };
    const parts = rowTexts.map(splitRow);
    const views = parts.find((part) => part.views)?.views || '';
    const date = parts.find((part) => part.date)?.date || '';
    return {
      id, title,
      thumb: source.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      views, length, channel: rowTexts[0] || '', date,
      url: `/watch?v=${id}`,
    };
  }

  function payloadToComment(entry) {
    const payload = entry?.commentEntityPayload || entry;
    if (!payload) return null;
    const properties = payload.properties || {};
    const author = payload.author || {};
    const toolbar = payload.toolbar || {};
    const text = textOf(properties.content);
    if (!text) return null;
    return {
      id: properties.commentId || payload.key || '',
      author: textOf(author.displayName) || 'YouTube user',
      avatar: author.avatarThumbnailUrl || '',
      text,
      date: textOf(properties.publishedTime),
      likes: asNumber(toolbar.likeCountLiked || toolbar.likeCountNotliked),
      replyCount: asNumber(toolbar.replyCount),
      parentId: Number(properties.replyLevel || 0) > 0 ? (properties.parentCommentId || '') : '',
      replies: [],
    };
  }

  function rendererToVideo(renderer) {
    const id = renderer.videoId;
    if (!id) return null;
    const thumbnails = renderer.thumbnail?.thumbnails || [];
    const thumb = (thumbnails.find((item) => (item.width || 0) >= 120) || thumbnails[thumbnails.length - 1] || {}).url ||
      `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    return {
      id,
      title: textOf(renderer.title),
      thumb,
      views: textOf(renderer.viewCountText || renderer.shortViewCountText),
      length: textOf(renderer.lengthText),
      channel: textOf(renderer.ownerText || renderer.longBylineText || renderer.shortBylineText),
      date: textOf(renderer.publishedTimeText),
      url: `/watch?v=${id}`,
    };
  }

  function uniqueVideos(videos) {
    const seen = new Set();
    const result = [];
    for (const video of videos) {
      if (!video?.id || !video.title || seen.has(video.id)) continue;
      seen.add(video.id);
      result.push(video);
    }
    return result;
  }

  const eraClause = () => !!config.enabled && !!config.eraFilterEnabled && Number.isFinite(Number(config.year));
  const beforeDate = () => `${Number(config.year) + 1}-01-01`;

  const domTitleFromDocument = () => String(document.title || '').replace(/\s*-\s*YouTube\s*$/i, '');

  function topicFromTitle(title) {
    const stop = new Set([
      'the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'at', 'to', 'for', 'with',
      'my', 'your', 'is', 'are', 'was', 'were', 'this', 'that', 'it', 'me', 'you',
      'we', 'official', 'video', 'youtube', 'hd', 'full', 'first', 'ever',
    ]);
    const words = String(title || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 2 && !stop.has(word));
    return words.slice(0, 3).join(' ') || 'classic';
  }

  function resetSupplements() {
    // In-flight home requests carry the query that was current when they
    // started. Invalidate them so a late unfiltered response cannot satisfy a
    // newly era-filtered page.
    homeFeedGeneration += 1;
    homeFeedDone = false;
    homeFeedAttempts = 0;
    clearTimeout(homeFeedTimer);
    homeFeedTimer = null;
    resultsFetchDone = '';
    watchFetchDone = '';
    watchFetchPending = '';
    searchAttempts = 0;
    searchNextAt = 0;
  }

  /** Parse live same-origin search results into video cards. YouTube often
   * aborts a direct /results navigation from a hidden ytd-app, so the Innertube
   * search endpoint is preferred; the HTML browse response is a fallback. */
  async function fetchSearchVideos(query, limit = 30) {
    if (!supplementsAllowed()) return [];
    const key = window.ytcfg?.get?.('INNERTUBE_API_KEY');
    const context = window.ytcfg?.get?.('INNERTUBE_CONTEXT') ||
      { client: { clientName: 'WEB', clientVersion: '2.20261125.00.00' } };
    if (key) {
      try {
        const response = await fetch(`/youtubei/v1/search?key=${encodeURIComponent(key)}&prettyPrint=false`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ context, query }),
        });
        if (!response.ok) throw new Error(`search HTTP ${response.status}`);
        const data = await response.json();
        const fromApi = [
          ...collectByKey(data, 'videoRenderer', limit * 2).map(rendererToVideo),
          ...collectByKey(data, 'lockupViewModel', limit * 2).map(lockupToVideo),
        ];
        const videos = uniqueVideos(fromApi).slice(0, limit);
        if (videos.length) return videos;
      } catch (error) {
        console.info('[Timetravel] youtubei search supplement unavailable:', error.message);
      }
    }
    const response = await fetch(`/results?search_query=${encodeURIComponent(query)}`, { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`browse HTTP ${response.status}`);
    const data = extractJsonAssignment(await response.text(), 'ytInitialData');
    const fromRenderers = collectByKey(data, 'videoRenderer', limit * 2).map(rendererToVideo);
    const fromLockups = collectByKey(data, 'lockupViewModel', limit * 2).map(lockupToVideo);
    return uniqueVideos([...fromRenderers, ...fromLockups]).slice(0, limit);
  }

  /** Headless first paint can beat YouTube's ytcfg bootstrap; retry briefly. */
  async function retrySearch(query, limit = 30) {
    if (searchPending || Date.now() < searchNextAt) return [];
    searchPending = true;
    const attempt = ++searchAttempts;
    try {
      if (!window.ytcfg?.get?.('INNERTUBE_API_KEY')) throw new Error('ytcfg not ready');
      const videos = await fetchSearchVideos(query, limit);
      if (!videos.length) throw new Error('browse response had no video items');
      return videos;
    } catch (error) {
      if (attempt < 8) searchNextAt = Date.now() + Math.min(400 * attempt, 2500);
      else console.warn('[Timetravel] live search supplement unavailable:', error.message);
      return [];
    } finally {
      searchPending = false;
    }
  }

  /** Signed-out YouTube home often has zero videos in ytInitialData. Use its own
   * search response as a live feed source, era-restricted when requested. */
  async function fetchHomeFeed() {
    if (!supplementsAllowed() || homeFeedDone || !config.enabled || location.pathname !== '/') return;
    // "cats" returns a stable, parser-friendly mixed-video browse response;
    // generic "music" often resolves to a music shelf with no video renderers.
    const generation = homeFeedGeneration;
    const query = eraClause() ? `cats before:${beforeDate()}` : 'cats';
    const feed = await retrySearch(query, 30);
    // A config change (for example enabling Era Videos Only from the popup)
    // may land while the request is in flight. Drop that stale response; the
    // reset already scheduled a fresh emit with the corrected query.
    if (generation !== homeFeedGeneration || !config.enabled || location.pathname !== '/') return;
    if (!feed.length) {
      // ytd-app is hidden at document_start, so ytcfg can arrive after the
      // initial emit. Keep retrying instead of leaving an empty Featured list.
      if (homeFeedAttempts < 20) {
        homeFeedAttempts += 1;
        clearTimeout(homeFeedTimer);
        homeFeedTimer = setTimeout(() => void fetchHomeFeed(), 1000);
      }
      return;
    }
    homeFeedDone = true;
    clearTimeout(homeFeedTimer);
    homeFeedTimer = null;
    post('TIMETRAVEL_HOME_FEED', { feed, query, at: Date.now() });
  }

  /** /results pages can stay unhydrated after an SPA pushState (especially in
   * headless Chromium). Fetch the same-origin search response directly so the
   * era listing is always populated from live data. */
  async function fetchResultsFeed() {
    if (!supplementsAllowed() || !config.enabled || location.pathname !== '/results') return;
    const query = new URL(location.href).searchParams.get('search_query') || '';
    if (!query) return;
    const key = `${config.year}|${config.eraFilterEnabled}|${query}`;
    if (resultsFetchDone === key) return;
    const fetchQuery = eraClause() && !/before:/i.test(query)
      ? `${query.trim()} before:${beforeDate()}`
      : query;
    const feed = await retrySearch(fetchQuery, 30);
    if (!feed.length) return;
    resultsFetchDone = key;
    post('TIMETRAVEL_HOME_FEED', { feed, query: fetchQuery, source: 'results', at: Date.now() });
  }

  /** Watch pages defer related videos and comments into separate youtubei calls.
   * ytd-app is hidden, so those calls never happen naturally; make them here. */
  async function fetchWatchSideData(videoId, title) {
    if (!supplementsAllowed() || !videoId || watchFetchDone === videoId || watchFetchPending === videoId) return;
    watchFetchPending = videoId;
    try {
      const key = window.ytcfg?.get?.('INNERTUBE_API_KEY');
      const context = window.ytcfg?.get?.('INNERTUBE_CONTEXT') ||
        { client: { clientName: 'WEB', clientVersion: '2.20261125.00.00' } };
      if (!key) throw new Error('INNERTUBE_API_KEY unavailable');
      const next = async (extra) => {
        const response = await fetch(`/youtubei/v1/next?key=${encodeURIComponent(key)}`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ context, ...extra }),
        });
        if (!response.ok) throw new Error(`next HTTP ${response.status}`);
        return response.json();
      };

      const first = await next({ videoId });
      const related = collectByKey(first, 'lockupViewModel', 40).map(lockupToVideo).filter(Boolean);
      const token = findCommentToken(first);
      let comments = [];
      if (token) {
        const second = await next({ continuation: token });
        comments = collectByKey(second, 'commentEntityPayload', 30).map(payloadToComment).filter(Boolean);
      }
      let relatedSearch = [];
      if (eraClause()) {
        const topic = topicFromTitle(title || domTitleFromDocument());
        const queries = [
          `${topic} before:${beforeDate()}`,
          `classic youtube before:${beforeDate()}`,
        ];
        const found = [];
        for (const query of queries) {
          found.push(...(await retrySearch(query, 20)));
          if (found.length >= 6) break;
        }
        relatedSearch = uniqueVideos(found).filter((video) => video.id !== videoId).slice(0, 12);
      }
      watchFetchDone = videoId;
      post('TIMETRAVEL_WATCH_DATA', { videoId, related, relatedSearch, comments, at: Date.now() });
    } catch (error) {
      console.warn('[Timetravel] live watch-side supplement unavailable:', error.message);
    } finally {
      watchFetchPending = '';
    }
  }

  function readHydratedDom() {
    const dom = { watch: {}, comments: [], related: [], feed: [] };

    const titleNode = document.querySelector(
      'ytd-watch-metadata #title h1, #title h1, h1.title.style-scope.ytd-watch-metadata, meta[name="title"]',
    );
    dom.watch.title = titleNode
      ? (titleNode.getAttribute('content') || titleNode.innerText || titleNode.textContent || '').trim()
      : '';
    dom.watch.views = firstText('.view-count, #view-count, #info-container #view-count, ytd-watch-info-text span', document)
      .replace(/^\s*(\d[\d,.]*\s*(?:K|M|B|views?)?)\s*$/i, '$1');
    dom.watch.date = firstText('#date, ytd-watch-info-text #date, .date.style-scope.ytd-watch-metadata, #publish-date', document);
    dom.watch.channel = firstText('#channel-name #text, ytd-channel-name #text, #owner-name a, .ytd-channel-name', document);
    dom.watch.channelUrl = document.querySelector('#channel-name a, #owner-name a')?.href || '';
    dom.watch.description = firstText(
      '#description-inline-expander #expanded-snippet-container, ytd-expander #content, #description .content, #description-text',
      document,
    );
    dom.watch.thumb = absolute(document.querySelector('meta[property="og:image"]')?.content || '');
    dom.watch.id = videoIdFromHref(location.href);

    for (const node of document.querySelectorAll('ytd-comment-thread-renderer, ytd-comment-renderer')) {
      const text = firstText('#content-text, .content-text, #main-content', node);
      if (!text) continue;
      dom.comments.push({
        id: node.getAttribute('data-comment-id') || node.id || '',
        author: firstText('#author-text, #author-name, ytd-channel-name #text', node),
        avatar: absolute(node.querySelector('#author-thumbnail img, img.style-scope.ytd-avatar')?.src || ''),
        text,
        date: firstText('#published-time-text a, #published-time-text, .published-time', node),
        likes: asNumber((firstText('#vote-count-middle, #vote-count, .vote-count', node).match(/\d[\d,]*/) || ['0'])[0]),
        replyCount: asNumber((firstText('#replied-text, #reply-button, .reply-count', node).match(/\d[\d,]*/) || ['0'])[0]),
        parentId: '',
        replies: [],
      });
      if (dom.comments.length >= 12) break;
    }

    const readCard = (node) => {
      const title = firstText('#video-title, #video-title-link, h3 a, .title', node);
      const href = node.querySelector('#video-title-link, #video-title, a[href*="watch"]')?.href || '';
      const id = videoIdFromHref(href);
      if (!title || !id) return null;
      const meta = firstText('#metadata-line, .metadata-line, #metadata', node).split('\n').map((s) => s.trim()).filter(Boolean);
      return {
        id, title,
        thumb: absolute(node.querySelector('ytd-thumbnail img, img.style-scope.ytd-thumbnail')?.src || `https://i.ytimg.com/vi/${id}/default.jpg`),
        views: meta.find((line) => /\d[\d,.]*\s*[KMB]?\s*views?\b/i.test(line)) || firstText('.view-count', node),
        length: firstText('ytd-thumbnail-overlay-time-status-renderer #text, .badge, #length-text', node),
        channel: firstText('#channel-name #text, ytd-channel-name #text, .byline', node),
        date: meta.find((line) =>
          /ago|year|month|week|day|hour|min|streamed|premiered/i.test(line) &&
          !/\d[\d,.]*\s*[KMB]?\s*views?\b/i.test(line)) || firstText('#published-time-text, #date-text', node),
        url: `/watch?v=${id}`,
      };
    };

    for (const node of document.querySelectorAll('ytd-compact-video-renderer')) {
      const card = readCard(node);
      if (card) dom.related.push(card);
      if (dom.related.length >= 12) break;
    }
    for (const node of document.querySelectorAll('ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer')) {
      const card = readCard(node);
      if (card) dom.feed.push(card);
      if (dom.feed.length >= 24) break;
    }
    return dom;
  }

  /** Read YouTube's signed-in account state from ytInitialData and #avatar-btn. */
  function readAccountState(data) {
    const avatar = document.querySelector(
      '#avatar-btn, ytd-topbar-menu-button-renderer #avatar-btn, yt-icon-button[aria-label*="Account" i]',
    );
    const avatarVisible = !!avatar && !!(
      avatar.offsetWidth || avatar.offsetHeight || avatar.getClientRects().length
    );
    if (!avatarVisible) {
      return { signedIn: false, name: '', channelId: '', channelUrl: '', source: 'signed-out' };
    }
    let name = '';
    let channelId = '';
    let channelUrl = '';
    const seen = new WeakSet();
    const stack = [{ node: data, path: '' }];
    const nameKeys = ['accountName', 'channelName', 'accountDisplayName', 'givenName', 'displayName', 'name', 'title'];
    let visited = 0;
    while (stack.length && !(name && channelId) && visited < 12000) {
      const { node, path } = stack.pop();
      visited += 1;
      if (!node || typeof node !== 'object' || seen.has(node)) continue;
      seen.add(node);
      const accountContext = /account|topbar|activeaccount|identity/i.test(path);
      if (accountContext) {
        for (const key of nameKeys) {
          const value = textOf(node[key]);
          if (value && value.length <= 80 && !/^(?:account|sign ?in|upload|notifications)$/i.test(value)) {
            name = value;
            break;
          }
        }
        const candidateId = node.channelId || node.externalChannelId || node.id;
        if (!channelId && typeof candidateId === 'string' && /^(?:UC|HC)/.test(candidateId)) {
          channelId = candidateId;
        }
        const endpoint = node.navigationEndpoint?.browseEndpoint ||
          node.command?.browseEndpoint || node.browseEndpoint;
        if (!channelUrl && endpoint?.canonicalBaseUrl) channelUrl = endpoint.canonicalBaseUrl;
      }
      for (const [key, value] of Object.entries(node)) {
        if (value && typeof value === 'object') stack.push({ node: value, path: `${path}.${key}` });
      }
    }
    if (!name && avatarVisible) {
      name = firstText('#account-name, ytd-account-settings #name, ytd-topbar-menu-button-renderer #avatar-btn',
        document).replace(/^Account\s*/i, '') || 'Account';
    }
    if (!channelUrl && channelId) channelUrl = `/channel/${channelId}`;
    return {
      signedIn: !!avatarVisible,
      name: avatarVisible ? (name || 'Account') : '',
      channelId,
      channelUrl,
      source: avatarVisible ? 'ytInitialData/avatar-btn' : 'signed-out',
    };
  }

  function emit() {
    const now = Date.now();
    if (now - lastEmit < 60) {
      clearTimeout(emitTimer);
      emitTimer = setTimeout(emit, 70);
      return;
    }
    lastEmit = now;
    let data = null;
    let playerResponse = null;
    let dom = { watch: {}, comments: [], related: [], feed: [] };
    try { data = window.ytInitialData || (window.yt && window.yt.InitialData) || null; } catch (_) { data = null; }
    try { playerResponse = window.ytInitialPlayerResponse || null; } catch (_) { playerResponse = null; }
    try { dom = readHydratedDom(); } catch (_) { /* DOM not ready yet. */ }
    let account = { signedIn: false, name: '', channelId: '', channelUrl: '', source: 'signed-out' };
    try { account = readAccountState(data); } catch (_) { /* signed-out or data not ready */ }

    post('TIMETRAVEL_PAGE_DATA', {
      data,
      playerResponse,
      dom,
      account,
      url: window.location.href,
      title: document.title,
      at: now,
    });

    if (config.enabled) {
      if (/\/watch(?:[?#]|$)/.test(location.pathname)) {
        void fetchWatchSideData(dom.watch.id || videoIdFromHref(location.href), dom.watch.title);
      } else if (location.pathname === '/') {
        void fetchHomeFeed();
      } else if (location.pathname === '/results') {
        void fetchResultsFeed();
      }
    }
  }

  const scheduleEmit = () => {
    clearTimeout(emitTimer);
    emitTimer = setTimeout(emit, 0);
  };

  function startObserving() {
    if (observer) return;
    observer = new MutationObserver(scheduleEmit);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  /** Rewrite the live URL when Era Videos Only is enabled on /results. */
  function rewriteResultsUrl() {
    if (!eraClause() || !/\/results/.test(location.pathname)) return;
    const url = new URL(location.href);
    const query = url.searchParams.get('search_query');
    if (!query || /before:/i.test(query)) return;
    const next = `${url.pathname}${url.search}`;
    if (lastRewrite === next) return;
    lastRewrite = next;
    url.searchParams.set('search_query', `${query.trim()} before:${beforeDate()}`);
    try {
      history.replaceState(history.state, '', url.pathname + url.search);
      window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    } catch (_) { /* Content-script navigation will handle it. */ }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    const data = event.data;
    if (data.type === 'TIMETRAVEL_CONFIG') {
      const next = { ...config, ...data.config };
      const changed = JSON.stringify(next) !== JSON.stringify(config);
      const supplementsStale = next.year !== config.year || next.eraFilterEnabled !== config.eraFilterEnabled;
      config = next;
      if (supplementsStale) resetSupplements();
      if (changed) {
        scheduleEmit();
        rewriteResultsUrl();
      }
      return;
    }
    if (data.type === 'TIMETRAVEL_SUPPLEMENTS_RESET') {
      resetSupplements();
      scheduleEmit();
      return;
    }
    if (data.type === 'TIMETRAVEL_REQUEST_DATA') { scheduleEmit(); return; }
    if (data.type === 'TIMETRAVEL_POST_COMMENT') {
      post('TIMETRAVEL_POST_RESULT', { outcome: postComment(data.text), requestId: data.requestId });
      return;
    }
    if (data.type === 'TIMETRAVEL_POST_REPLY') {
      post('TIMETRAVEL_POST_RESULT', { outcome: postComment(data.text, data.commentId), requestId: data.requestId });
    }
  });

  /* Append before:<EraYear+1>-01-01 to every YouTube search submission. */
  document.addEventListener('submit', (event) => {
    if (!eraClause()) return;
    const year = Number(config.year);
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const input = form.querySelector('input[name="search_query"], #search, input[type="text"]');
    if (!input || typeof input.value !== 'string') return;
    const clause = `before:${year + 1}-01-01`;
    input.value = /before:/i.test(input.value)
      ? input.value.replace(/before:\d{4}-\d{2}-\d{2}/gi, clause)
      : `${input.value.trim()} ${clause}`.trim();
  }, true);

  for (const eventName of [
    'yt-navigate-finish', 'yt-page-data-updated', 'yt-navigate-start', 'yt-render-progress',
  ]) {
    document.addEventListener(eventName, scheduleEmit);
  }
  window.addEventListener('popstate', () => { scheduleEmit(); rewriteResultsUrl(); });
  window.addEventListener('hashchange', scheduleEmit);
  document.addEventListener('DOMContentLoaded', () => { startObserving(); scheduleEmit(); });
  window.addEventListener('load', () => { startObserving(); scheduleEmit(); });
  startObserving();

  // Polling catches pages where YouTube sets ytInitialData without an event.
  const poll = setInterval(() => {
    scheduleEmit();
    rewriteResultsUrl();
  }, 700);
  setTimeout(() => clearInterval(poll), 10 * 60 * 1000);

  scheduleEmit();

  function postComment(text, commentId) {
    if (!text || !text.trim()) return { ok: false, reason: 'empty comment' };
    try {
      let host = null;
      if (commentId) {
        const escaped = String(commentId).replace(/["\\]/g, '\\$&');
        host = document.querySelector(`[data-comment-id="${escaped}"], [comment-id="${escaped}"]`) ||
          [...document.querySelectorAll('ytd-comment-thread-renderer')].find((node) => node.textContent.includes(String(commentId))) || null;
        if (host) {
          const replyButton = host.querySelector('#reply-button, [aria-label*="Reply" i], yt-button-renderer[aria-label*="Reply" i]');
          if (replyButton) replyButton.click();
        }
      }
      const scope = host || document;
      const editable = scope.querySelector('#contenteditable-root, [contenteditable="true"]') ||
        document.querySelector('ytd-commentbox #contenteditable-root, ytd-commentbox [contenteditable="true"]');
      if (!editable) return { ok: false, reason: 'live comment box not found' };
      editable.focus();
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editable);
      selection.removeAllRanges();
      selection.addRange(range);
      document.execCommand('insertText', false, text.trim());
      editable.dispatchEvent(new Event('input', { bubbles: true }));
      const submit = scope.querySelector('#submit-button, #submit-button yt-button-renderer') ||
        document.querySelector('ytd-commentbox #submit-button');
      if (!submit) return { ok: false, reason: 'submit button not found' };
      submit.click();
      setTimeout(scheduleEmit, 500);
      return { ok: true, postedVia: 'youtube' };
    } catch (error) {
      return { ok: false, reason: error.message };
    }
  }
})();
