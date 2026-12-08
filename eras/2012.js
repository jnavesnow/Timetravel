/* Timetravel — 2012–2016 YouTube layout renderer.
 *
 * Four layout families, each matched to Wayback Machine captures:
 *   2012        Cosmic Panda / watch7: grey texture, 970px centred page,
 *               Browse · Movies · Upload masthead, dark guide on the home page.
 *   2013        One Channel launch: light-grey masthead, collapsed "GUIDE" on
 *               watch, red-tab guide on home, white content column.
 *   2014        Flat masthead with ☰▾ next to the logo, grey canvas, white
 *               cards, About / Share / Add to tabs under the video.
 *   2015, 2016  Card watch page with "Up Next" + Autoplay, Add to / Share /
 *               More action row; home tabs and "Best of YouTube" guide. 2016
 *               moves the ☰ to the left of the logo.
 * Every year plays 640x360 video (+34px era tray); the Wide control switches
 * to the 854x480 large player.
 */
(() => {
  'use strict';

  if (!window.TimetravelEras) window.TimetravelEras = {};

  const ICON = {
    search: '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4.8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 10l4.5 4.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
    menu: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M1 3h14M1 8h14M1 13h14" stroke="currentColor" stroke-width="2"/></svg>',
    like: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M1 7h3v8H1zM5 7.5 8.6 1.6c.9-.6 2 .1 1.9 1.1L9.9 6H14c1 0 1.7.9 1.5 1.8l-1.3 6.1c-.2.7-.8 1.1-1.5 1.1H5z"/></svg>',
    dislike: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M15 9h-3V1h3zM11 8.5 7.4 14.4c-.9.6-2-.1-1.9-1.1L6.1 10H2C1 10 .3 9.1.5 8.2l1.3-6.1C2 1.4 2.6 1 3.3 1H11z"/></svg>',
    flag: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M3 1h1.6v14H3zM5.4 2h8.1l-2 3.5 2 3.5H5.4z"/></svg>',
    transcript: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.4" d="M2.5 1.5h11v13h-11zM5 5h6M5 8h6M5 11h4"/></svg>',
    stats: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M2 9h2v5H2zm3.5-4h2v9h-2zM9 7h2v7H9zm3.5-4h2v11h-2z"/></svg>',
    add: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 1.5v13M1.5 8h13" stroke="currentColor" stroke-width="2.4"/></svg>',
    share: '<svg viewBox="0 0 16 16" width="18" height="16" aria-hidden="true"><path fill="currentColor" d="M9.5 2v3.2C4.6 5.7 2 9 1.3 14c1.8-2.8 4.4-4.2 8.2-4.2V13L15 7.5z"/></svg>',
    more: '<svg viewBox="0 0 20 6" width="20" height="6" aria-hidden="true"><circle cx="3" cy="3" r="2" fill="currentColor"/><circle cx="10" cy="3" r="2" fill="currentColor"/><circle cx="17" cy="3" r="2" fill="currentColor"/></svg>',
    play: '<svg viewBox="0 0 16 12" width="16" height="12" aria-hidden="true"><rect width="16" height="12" rx="3" fill="#ffffff"/><path d="M6 3.2v5.6L10.8 6z" fill="#e62117"/></svg>',
    plusCircle: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="7.5" fill="currentColor"/><path d="M8 4v8M4 8h8" stroke="#fff" stroke-width="2"/></svg>',
    home: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8 1 0 8h2v7h4.5v-5h3v5H14V8h2z"/></svg>',
    flame: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8.5 0C9 3 13 5 13 9.5 13 13 10.8 16 8 16s-5-2.2-5-5.3C3 7.8 5 6.6 5.5 4.5 7 6 7 7.5 7 7.5 8.8 5.6 9 3 8.5 0z"/></svg>',
    star: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="#fff" d="m8 1 2.1 4.6 5 .5-3.8 3.4 1.1 5L8 12l-4.4 2.5 1.1-5L.9 6.1l5-.5z"/></svg>',
    check: '<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><rect width="12" height="12" rx="2" fill="#b8b8b8"/><path d="m3 6 2 2 4-4.5" fill="none" stroke="#fff" stroke-width="1.6"/></svg>',
    caret: '<svg viewBox="0 0 8 5" width="8" height="5" aria-hidden="true"><path fill="currentColor" d="M0 0h8L4 5z"/></svg>',
  };

  const GUIDE_CATEGORIES = {
    2012: ['From YouTube', 'Trending', 'Popular', 'Music', 'Entertainment', 'Sports', 'Comedy', 'Film & Animation', 'Gaming'],
    2013: ['Popular on YouTube', 'Music', 'Sports', 'Gaming', 'Movies', 'TV Shows', 'News', 'Spotlight'],
    2014: ['Popular on YouTube', 'Music', 'Sports', 'Gaming', 'Education', 'Movies', 'TV Shows', 'News', 'Spotlight'],
    2015: ['Popular on YouTube', 'Music', 'Sports', 'Gaming', 'Education', 'Movies', 'TV Shows', 'News', 'Live', 'Spotlight', '360° Video'],
    2016: ['Music', 'Sports', 'Gaming', 'Movies', 'TV Shows', 'News', 'Live', 'Spotlight', '360° Video'],
  };
  const SHELVES = {
    2013: ['Sports', 'Music', 'Entertainment', 'Gaming'],
    2014: ['Popular on YouTube', 'Sports', 'Music', 'Gaming'],
    2015: ['Popular on YouTube', 'Music', 'Sports', 'Gaming'],
    2016: ['Popular on YouTube', 'Trailers', 'Recent music videos', 'Gaming'],
  };

  const render = (ctx) => {
    const { h, info, feed, related, comments, isWatch, auth, account } = ctx;
    const year = Number(ctx.year) || 2012;
    const v = year <= 2012 ? 2012 : year === 2013 ? 2013 : year === 2014 ? 2014 : 2015;
    const isSearch = /results/.test(ctx.url || '');

    const viewsLine = (video) => {
      const rawViews = String(video.views ?? '').trim().replace(/\s*views\s*$/i, '');
      const compact = ctx.formatViews(rawViews);
      return compact ? `${compact} views` : '';
    };
    const fullViews = (video) => {
      const raw = String(video.views ?? '').replace(/\s*views\s*$/i, '').trim();
      return /^[\d,]+$/.test(raw) ? `${ctx.formatNumber(raw)} views` : viewsLine(video);
    };
    const parseCount = (value) => {
      const m = String(value ?? '').replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i);
      if (!m) return 0;
      const scale = { K: 1e3, M: 1e6, B: 1e9 }[String(m[2] || '').toUpperCase()] || 1;
      return Math.round(Number(m[1]) * scale) || 0;
    };
    const viewCount = parseCount(info.views);
    const likes = parseCount(info.likes) ||
      Math.max(1, Math.round(viewCount * 0.0055) || Math.round((Number(info.rating) || 4.4) * 100));
    const dislikes = Math.max(0, Math.round(likes / 12));
    const likePct = Math.round((likes / Math.max(1, likes + dislikes)) * 100);
    const fmt = (n) => Number(n).toLocaleString('en-US');
    const subs = info.subscribers ? h(info.subscribers) : fmt(Math.max(12, Math.round(viewCount / 260)));
    const author = h(info.author || 'YouTube');
    const authorInitial = h(String(info.author || 'Y').trim().charAt(0).toUpperCase());
    const by = year >= 2016 ? '' : 'by ';

    /* ---------- masthead ---------- */
    const searchForm = (cls) => `
      <form class="tt12-search ${cls}" data-tt-action="search">
        <input name="search_query" data-tt-search-input aria-label="Search"${v === 2016 ? ' placeholder="Search"' : ''} />
        <button type="submit" data-tt-search-button aria-label="Search">${ICON.search}<span class="tt12-search-label">Search</span></button>
      </form>`;
    // Archived masthead logo image (scripts/build_masthead_logos.mjs); the
    // You/Tube spans stay in the markup for screen readers and as a text
    // fallback but are visually hidden.
    const wordmark = '<a class="tt12-masthead-brand tt12-wordmark" href="/" data-tt-action="nav" data-tt-logo aria-label="YouTube">' +
      `<img class="tt12-wordmark-img" src="${h(ctx.asset('logo_masthead.png'))}" alt="" />` +
      '<span class="tt12-wordmark-you">You</span><span class="tt12-wordmark-tube">Tube</span></a>';

    let masthead;
    if (v === 2012) {
      masthead = `
      <header class="tt12-masthead tt12-mh12">
        <div class="tt12-mh-inner">
          <a class="tt12-masthead-brand" href="/" data-tt-action="nav" data-tt-logo><img src="${h(ctx.asset('logo_masthead.png'))}" alt="YouTube" /></a>
          ${searchForm('tt12-search12')}
          <nav class="tt12-mh-nav" data-tt-nav-row>
            <a href="/channels" data-tt-action="nav" data-tt-nav-tab>Browse</a><span>|</span>
            <a href="/movies" data-tt-action="nav" data-tt-nav-tab>Movies</a><span>|</span>
            <a href="/upload" data-tt-action="nav" data-tt-nav-tab>Upload</a>
          </nav>
          <div class="tt12-account">${account.signedIn
            ? `<a href="${h(account.channelUrl || '#')}">${h(account.name || 'Account')}</a><span>|</span><a href="${h(auth.signOut)}">Sign Out</a>`
            : `<a href="${h(auth.signUp)}">Create Account</a><span>|</span><a href="${h(auth.signIn)}">Sign In</a>`}</div>
        </div>
      </header>`;
    } else {
      const burger = `<button type="button" class="tt12-burger" aria-label="Guide">${ICON.menu}${year === 2014 || year === 2015 ? ICON.caret : ''}</button>`;
      const signedIn = account.signedIn
        ? `<a class="tt12-account-name" href="${h(account.channelUrl || '#')}">${h(account.name || 'Account')}</a><a class="tt12-btn" href="${h(auth.signOut)}">Sign out</a>`
        : `<a class="tt12-btn tt12-btn-blue" href="${h(auth.signIn)}">Sign in</a>`;
      masthead = `
      <header class="tt12-masthead tt12-mh${v === 2013 ? 13 : 14}">
        <div class="tt12-mh-inner">
          <div class="tt12-mh-left">${year >= 2016 ? burger + wordmark : v === 2013 ? wordmark : wordmark + burger}</div>
          ${searchForm('')}
          <a class="tt12-btn tt12-upload" href="/upload" data-tt-action="nav">Upload</a>
          <div class="tt12-account">${signedIn}</div>
        </div>
      </header>`;
    }

    /* ---------- shared pieces ---------- */
    const thumb = (video, cls = '') => `
      <a href="${h(video.url)}" data-tt-action="nav" class="tt12-thumb ${cls}">
        <img src="${h(video.thumb)}" alt="" loading="lazy" />
        <span class="tt12-duration">${h(video.length)}</span>
      </a>`;
    const railItem = (video) => `
      <div class="tt12-video tt12-rail-item">
        ${thumb(video)}
        <div class="tt12-video-meta">
          <a href="${h(video.url)}" data-tt-action="nav" class="tt12-video-title">${h(video.title)}</a>
          <div class="tt12-video-by">${by}${h(video.channel)}</div>
          <div class="tt12-video-views">${h(fullViews(video))}</div>
        </div>
      </div>`;
    const card = (video) => `
      <div class="tt12-video tt12-card">
        ${thumb(video)}
        <a href="${h(video.url)}" data-tt-action="nav" class="tt12-video-title">${h(video.title)}</a>
        <div class="tt12-video-by">${by}${h(video.channel)}${v >= 2014 ? ` ${ICON.check}` : ''}</div>
        <div class="tt12-video-views">${h(viewsLine(video))}${video.date ? ` <span class="tt12-dot">${v >= 2015 ? '•' : ''}</span> ${h(ctx.cleanDate(video.date))}` : ''}</div>
      </div>`;

    const commentHtml = (comment) => `
      <div class="tt12-comment" data-comment-id="${h(comment.id)}">
        ${v >= 2013 ? (comment.avatar ? `<img class="tt12-avatar" src="${h(comment.avatar)}" alt="" />` : '<span class="tt12-avatar"></span>') : ''}
        <div class="tt12-comment-body">
          ${v === 2012
            ? `<p>${h(comment.text)}</p><div class="tt12-comment-meta"><a href="#" class="tt12-author">${h(comment.author)}</a><span>${h(comment.date)}</span>${comment.likes ? `<span class="tt12-up">${h(comment.likes)} ${ICON.like}</span>` : ''}</div>`
            : `<div class="tt12-comment-meta"><a href="#" class="tt12-author">${h(comment.author)}</a><span>${h(comment.date)}</span></div><p>${h(comment.text)}</p>`}
          <div class="tt12-comment-actions">
            <a href="#" data-tt-action="replies" data-count="${comment.replyCount || 0}">Reply${comment.replyCount ? ` (${comment.replyCount})` : ''}</a>
            ${v >= 2013 ? `<span>·</span><span class="tt12-up">${comment.likes ? h(comment.likes) : ''} ${ICON.like}</span><span class="tt12-down">${ICON.dislike}</span>` : ''}
          </div>
          <div class="tt12-replies" hidden>
            ${(comment.replies || []).map((reply) => `<div><strong>${h(reply.author)}</strong> ${h(reply.date)}<p>${h(reply.text)}</p></div>`).join('') || '<em>No replies yet.</em>'}
            <form data-tt-action="comment" data-comment-id="${h(comment.id)}" class="tt12-reply-form">
              <input type="text" placeholder="Reply…" /><button type="submit">Reply</button>
            </form>
          </div>
        </div>
      </div>`;
    const commentBox = account.signedIn
      ? `<form data-tt-action="comment" class="tt12-comment-form"><textarea rows="2" placeholder="${v >= 2013 ? 'Share your thoughts' : 'Respond to this video...'}"></textarea><button type="submit" data-tt-watch-action="Comment">Post</button></form>`
      : `<div class="tt12-comment-signin"><a href="${h(auth.signIn)}">Sign In</a> or <a href="${h(auth.signUp)}">Sign Up</a> now to post a comment!</div>`;
    const commentsBlock = `
      <div class="tt12-comments">
        ${comments.length ? `<h4 class="tt12-comments-head">${v === 2012 ? `All Comments (${fmt(comments.length)}) <a href="#">see all</a>` : `All Comments (${fmt(comments.length)})`}</h4>` : ''}
        ${commentBox}
        <div data-tt-slot="comments">${comments.map(commentHtml).join('') || '<em class="tt12-empty">No comments yet.</em>'}</div>
      </div>`;
    const description = `
      <div class="tt12-description" data-tt-slot="description-body">
        <div class="tt12-uploaded">${v === 2012 ? `Uploaded by <a href="${h(info.channelUrl)}">${author}</a> on ${h(info.addedLabel)}` : `<strong>${v >= 2013 ? 'Uploaded' : 'Published'} on ${h(info.addedLabel)}</strong>`}</div>
        <p>${h(info.description)}</p>
        ${info.tags.length && v === 2012 ? `<div class="tt12-tags">Tags: ${info.tags.slice(0, 12).map((tag) => h(tag)).join(', ')}</div>` : ''}
      </div>
      <a href="#" class="tt12-showmore" data-tt-action="description">${v >= 2015 ? 'SHOW MORE' : 'Show more'}</a>`;
    const player = `<div class="tt12-player" data-tt-slot="player" data-tt-aspect="16:9" data-tt-video-size="640x360" data-tt-large-size="854x480" data-tt-tray-height="34"></div>`;
    const sentiment = (barClass) => `
      <div class="tt12-sentiment ${barClass}"><i style="width:${likePct}%"></i></div>
      <div class="tt12-likecounts"><span>${ICON.like} ${fmt(likes)}</span><span>${ICON.dislike} ${fmt(dislikes)}</span></div>`;
    const owner = (subLabel) => `
      <div class="tt12-owner">
        <a class="tt12-owner-avatar" href="${h(info.channelUrl)}">${authorInitial}</a>
        <div>
          <div class="tt12-owner-name"><a href="${h(info.channelUrl)}">${author}</a>${v <= 2014 ? '<span class="tt12-owner-count"> · videos</span>' : ''}</div>
          <button type="button" class="tt12-subscribe" data-tt-watch-action="Subscribe">${subLabel}</button><span class="tt12-subcount">${subs}</span>
        </div>
      </div>`;

    let html = '';

    if (v === 2012) {
      /* ---------------- 2012 Cosmic Panda ---------------- */
      if (isWatch) {
        html = `
        <div class="tt12-page tt12-w12">
          <main class="tt12-main">
            <h1 class="tt12-title">${h(info.title)}</h1>
            <div class="tt12-headline-row">
              <span class="tt12-btngroup"><a class="tt12-gbtn" href="${h(info.channelUrl)}">${author}</a><button type="button" class="tt12-gbtn tt12-subscribe" data-tt-watch-action="Subscribe">${ICON.plusCircle} Subscribe</button></span>
              <button type="button" class="tt12-gbtn">videos ${ICON.caret}</button>
            </div>
            ${player}
            <div class="tt12-actions" data-tt-watch-actions>
              <div class="tt12-actions-left">
                <span class="tt12-btngroup"><button type="button" class="tt12-gbtn tt12-like" data-tt-watch-action="Like">${ICON.like} Like</button><button type="button" class="tt12-gbtn" data-tt-watch-action="Dislike" aria-label="Dislike">${ICON.dislike}</button></span>
                <button type="button" class="tt12-gbtn" data-tt-watch-action="Share">Share</button>
                <button type="button" class="tt12-gbtn" data-tt-watch-action="Flag" aria-label="Flag">${ICON.flag}</button>
                <button type="button" class="tt12-gbtn" aria-label="Transcript">${ICON.transcript}</button>
              </div>
              <div class="tt12-actions-right">
                <div class="tt12-viewcount">${h(info.views)} <button type="button" class="tt12-gbtn" aria-label="Statistics">${ICON.stats}</button></div>
                <div class="tt12-sentiment tt12-sent12"><i style="width:${likePct}%"></i></div>
                <div class="tt12-likesline">${fmt(likes)} likes, ${fmt(dislikes)} dislikes</div>
              </div>
            </div>
            ${description}
            ${commentsBlock}
          </main>
          <aside class="tt12-rail">${related.map(railItem).join('')}</aside>
        </div>`;
      } else {
        const guideItems = GUIDE_CATEGORIES[2012].map((name, i) =>
          `<a href="${i === 0 ? '/' : '#'}" data-tt-action="nav" data-tt-nav-tab class="tt12-guide-link${i === 0 ? ' tt12-guide-home-active' : ''}"><i></i>${h(name)}</a>`).join('');
        html = `
        <div class="tt12-page tt12-h12">
          <aside class="tt12-guide" data-tt-nav-row>
            ${account.signedIn ? `<div class="tt12-guide-user">${h(account.name || 'Account')}</div>` : `
            <div class="tt12-guide-signin">
              <p>Sign in to add channels to your homepage</p>
              <a class="tt12-gs-signin" href="${h(auth.signIn)}">Sign In</a>
              <a class="tt12-gs-create" href="${h(auth.signUp)}">Create Account</a>
            </div>`}
            ${guideItems}
          </aside>
          <main class="tt12-main">
            <div class="tt12-feed-head">${ICON.menu}<span>${isSearch ? 'Search results' : 'From YouTube'}</span></div>
            <div class="tt12-feed">${feed.map((video) => `
              <div class="tt12-feed-item">
                ${thumb(video)}
                <div class="tt12-video-meta">
                  <a href="${h(video.url)}" data-tt-action="nav" class="tt12-video-title">${h(video.title)}</a>
                  <div class="tt12-video-views">${h(video.channel)} · ${h(viewsLine(video))}</div>
                  <div class="tt12-feed-uploader"><span></span>${h(video.channel)} uploaded</div>
                </div>
                <span class="tt12-feed-age">${h(ctx.cleanDate(video.date || ''))}</span>
              </div>`).join('')}</div>
          </main>
          <aside class="tt12-rail">
            <div class="tt12-rail-label">Spotlight</div>
            <div class="tt12-spot-title">${h(feed[0]?.title || 'Spotlight')}</div>
            <div class="tt12-spot-by">Presented by: <a href="#">YouTube</a></div>
            ${feed.slice(1, 5).map(railItem).join('')}
            <div class="tt12-rail-label">Featured</div>
            ${feed.slice(5, 8).map(railItem).join('')}
          </aside>
        </div>`;
      }
    } else if (v === 2013) {
      /* ---------------- 2013 One Channel launch ---------------- */
      if (isWatch) {
        html = `
        <div class="tt12-page tt12-w13">
          <aside class="tt12-guide-collapsed"><button type="button" class="tt12-guide-toggle">${ICON.menu}<span>GUIDE</span></button></aside>
          <main class="tt12-main">
            ${player}
            <div class="tt12-card tt12-headline">
              <h1 class="tt12-title">${h(info.title)}</h1>
              <div class="tt12-headline-row">
                ${owner(`<span class="tt12-subicon">${ICON.play}</span>Subscribe`)}
                <div class="tt12-stats">
                  <div class="tt12-viewcount">${h(info.views)}</div>
                  ${sentiment('tt12-sent13')}
                </div>
              </div>
              <div class="tt12-tabs" data-tt-watch-actions>
                <button type="button" class="tt12-tab tt12-like" data-tt-watch-action="Like">${ICON.like} Like</button>
                <button type="button" class="tt12-tab" data-tt-watch-action="Dislike" aria-label="Dislike">${ICON.dislike}</button>
                <span class="tt12-tabs-spacer"></span>
                <button type="button" class="tt12-tab tt12-tab-active">About</button>
                <button type="button" class="tt12-tab" data-tt-watch-action="Share">Share</button>
                <button type="button" class="tt12-tab" data-tt-watch-action="Add to">Add to</button>
                <button type="button" class="tt12-tab" aria-label="Transcript">${ICON.transcript}</button>
                <button type="button" class="tt12-tab" aria-label="Statistics">${ICON.stats}</button>
                <button type="button" class="tt12-tab" data-tt-watch-action="Flag" aria-label="Report">${ICON.flag}</button>
              </div>
              ${description}
              <h4 class="tt12-top-comments">Top Comments</h4>
              ${commentsBlock}
            </div>
          </main>
          <aside class="tt12-rail">${related.map(railItem).join('')}</aside>
        </div>`;
      } else {
        html = `
        <div class="tt12-page tt12-h13">
          ${guide13()}
          <main class="tt12-main">
            ${featuredBlock()}
            ${shelves(SHELVES[2013])}
          </main>
        </div>`;
      }
    } else {
      /* ---------------- 2014 / 2015 / 2016 ---------------- */
      if (isWatch) {
        const tabs2014 = `
          <div class="tt12-tabs" data-tt-watch-actions>
            <button type="button" class="tt12-tab tt12-like" data-tt-watch-action="Like">${ICON.like} Like</button>
            <button type="button" class="tt12-tab" data-tt-watch-action="Dislike" aria-label="Dislike">${ICON.dislike}</button>
            <span class="tt12-tabs-spacer"></span>
            <button type="button" class="tt12-tab tt12-tab-active">About</button>
            <button type="button" class="tt12-tab" data-tt-watch-action="Share">Share</button>
            <button type="button" class="tt12-tab" data-tt-watch-action="Add to">Add to</button>
            <button type="button" class="tt12-tab" aria-label="Transcript">${ICON.transcript}</button>
            <button type="button" class="tt12-tab" aria-label="Statistics">${ICON.stats}</button>
            <button type="button" class="tt12-tab" data-tt-watch-action="Flag" aria-label="Report">${ICON.flag}</button>
          </div>`;
        const actions2015 = `
          <div class="tt12-actions15" data-tt-watch-actions>
            <button type="button" class="tt12-act" data-tt-watch-action="Add to">${ICON.add}<span>Add to</span></button>
            <button type="button" class="tt12-act" data-tt-watch-action="Share">${ICON.share}<span>Share</span></button>
            <button type="button" class="tt12-act" data-tt-watch-action="More">${ICON.more}<span>More</span></button>
            <span class="tt12-tabs-spacer"></span>
            <button type="button" class="tt12-act tt12-like" data-tt-watch-action="Like">${ICON.like}<span>${fmt(likes)}</span></button>
            <button type="button" class="tt12-act" data-tt-watch-action="Dislike">${ICON.dislike}<span>${fmt(dislikes)}</span></button>
          </div>`;
        const modern = year >= 2015;
        html = `
        <div class="tt12-page tt12-w14${modern ? ' tt12-w15' : ''}">
          <main class="tt12-main">
            ${player}
            <div class="tt12-card tt12-headline">
              <h1 class="tt12-title">${h(info.title)}</h1>
              <div class="tt12-headline-row">
                ${owner(`<span class="tt12-subicon">${ICON.play}</span>Subscribe`)}
                <div class="tt12-stats">
                  <div class="tt12-viewcount">${h(info.views)}${year >= 2016 ? ' views' : ''}</div>
                  ${modern ? '<div class="tt12-sentiment tt12-sent14"><i style="width:' + likePct + '%"></i></div>' : sentiment('tt12-sent14')}
                </div>
              </div>
              ${modern ? actions2015 : tabs2014}
              ${modern ? '' : description}
            </div>
            ${modern ? `<div class="tt12-card tt12-desc-card">${description}</div>` : ''}
            <div class="tt12-card tt12-comments-card">${commentsBlock}</div>
          </main>
          <aside class="tt12-rail">
            ${modern ? `<div class="tt12-upnext-head"><strong>${year >= 2016 ? 'Up next' : 'Up Next'}</strong><span class="tt12-autoplay">Autoplay <i class="tt12-info">i</i> <i class="tt12-toggle"></i></span></div>
            ${related.slice(0, 1).map(railItem).join('')}<hr class="tt12-upnext-rule" />${related.slice(1).map(railItem).join('')}`
            : related.map(railItem).join('')}
          </aside>
        </div>`;
      } else {
        const tabsBar = year >= 2015
          ? `<div class="tt12-hometabs"><a href="/" data-tt-action="nav" class="tt12-hometab-active">${year >= 2016 ? 'Home' : 'What to Watch'}</a><a href="/feed/trending" data-tt-action="nav">${year >= 2016 ? 'Trending' : 'Music'}</a></div>`
          : '';
        html = `
        <div class="tt12-page tt12-h14">
          ${guide14()}
          <div class="tt12-content">
            ${tabsBar}
            <main class="tt12-main">
              ${featuredBlock()}
              ${shelves(SHELVES[year] || SHELVES[2014])}
            </main>
          </div>
        </div>`;
      }
    }

    function guide13() {
      const items = GUIDE_CATEGORIES[2013].map((name, i) =>
        `<a href="${i === 0 ? '/' : '#'}" data-tt-action="nav" data-tt-nav-tab class="tt12-guide-link${i === 0 ? ' tt12-guide-home-active' : ''}"${i === 0 ? ' aria-current="page"' : ''}><i></i>${h(name)}</a>`).join('');
      return `
        <aside class="tt12-guide" data-tt-nav-row>
          ${items}
          <div class="tt12-guide-heading">Channels for you</div>
          ${['YouTube Spotlight', info.author || 'YouTube', 'Trending'].map((name) => `<a href="#" class="tt12-guide-link"><i></i>${h(name)}</a>`).join('')}
          <a href="/channels" class="tt12-guide-link tt12-guide-browse" data-tt-action="nav">${ICON.plusCircle}Browse channels</a>
          ${account.signedIn ? '' : `<div class="tt12-guide-promo"><p>Sign in now to see your channels and recommendations!</p><a class="tt12-btn tt12-btn-blue" href="${h(auth.signIn)}">Sign in ›</a></div>`}
        </aside>`;
    }
    function guide14() {
      const top = year >= 2016
        ? `<a href="/" data-tt-action="nav" data-tt-nav-tab class="tt12-guide-link tt12-guide-home-active" aria-current="page">${ICON.home}Home</a>
           <a href="/feed/trending" data-tt-action="nav" data-tt-nav-tab class="tt12-guide-link tt12-guide-icon">${ICON.flame}Trending</a>`
        : `<a href="/" data-tt-action="nav" data-tt-nav-tab class="tt12-guide-link tt12-guide-home-active" aria-current="page">${ICON.home}What to Watch</a>`;
      const items = (GUIDE_CATEGORIES[year] || GUIDE_CATEGORIES[2014]).map((name) =>
        `<a href="#" data-tt-nav-tab class="tt12-guide-link"><i></i>${h(name)}</a>`).join('');
      return `
        <aside class="tt12-guide" data-tt-nav-row>
          <div class="tt12-guide-section">${top}</div>
          <div class="tt12-guide-section"><div class="tt12-guide-heading">Best of YouTube</div>${items}</div>
          <div class="tt12-guide-section"><a href="/channels" class="tt12-guide-link tt12-guide-browse" data-tt-action="nav">${ICON.plusCircle}Browse channels</a></div>
          ${account.signedIn ? '' : `<div class="tt12-guide-section tt12-guide-promo"><p>Sign in now to see your channels and recommendations!</p><a class="tt12-btn tt12-btn-blue" href="${h(auth.signIn)}">Sign in</a></div>`}
        </aside>`;
    }
    function featuredBlock() {
      const lead = feed[0];
      if (!lead) return '';
      return `
        <section class="tt12-featured">
          <div class="tt12-featured-lead">
            ${thumb(lead, 'tt12-thumb-lead')}
            <a href="${h(lead.url)}" data-tt-action="nav" class="tt12-video-title">${h(lead.title)}</a>
            <div class="tt12-video-by">${by}${h(lead.channel)} <span class="tt12-video-views">${h(viewsLine(lead))}</span></div>
          </div>
          <div class="tt12-featured-side">${feed.slice(1, 4).map((video) => `
            <div class="tt12-video tt12-side-item">
              ${thumb(video)}
              <div class="tt12-video-meta">
                <a href="${h(video.url)}" data-tt-action="nav" class="tt12-video-title">${h(video.title)}</a>
                <div class="tt12-video-by">${by}${h(video.channel)}</div>
                <div class="tt12-video-views">${h(viewsLine(video))}${video.date ? ` <span class="tt12-dot">${year >= 2015 ? '•' : ''}</span> ${h(ctx.cleanDate(video.date))}` : ''}</div>
              </div>
            </div>`).join('')}
          </div>
        </section>`;
    }
    function shelves(names) {
      const pool = feed.length ? feed : [];
      return names.map((name, i) => {
        const items = pool.slice(4 + i * 4, 8 + i * 4);
        const list = items.length ? items : pool.slice(0, 4);
        if (!list.length) return '';
        return `
        <section class="tt12-shelf">
          <h3 class="tt12-shelf-title"><span class="tt12-shelf-icon">${year >= 2016 ? ICON.star : ''}</span>${h(name)}${year >= 2016 ? ' <small>by YouTube</small>' : ''}</h3>
          <div class="tt12-shelf-row">${list.map(card).join('')}</div>
        </section>`;
      }).join('');
    }

    return `${masthead}${html}
      <footer class="tt12-footer"><span>${ctx.h('© ' + year + ' YouTube, LLC')}</span></footer>`;
  };

  window.TimetravelEras['2012'] = { year: 2012, label: '2012–2016 YouTube', render };
})();
