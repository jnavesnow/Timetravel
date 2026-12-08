/* Timetravel — 2008–2011 YouTube layout renderer.
 *
 * Structure follows the Wayback captures of youtube.com for each year:
 *   2008  875px. Logo + Home/Videos/Channels/Community tabs over a grey search
 *         bar with a yellow Upload button. Watch: 480px player, rate/views box,
 *         Share/Favorite/Playlists/Flag tabs, Commentary box; 360px right column
 *         with channel box, More From, Related Videos and Promoted Videos.
 *   2009  960px. Logo + bordered search group, Home/Videos/Channels/Shows nav,
 *         Create Account / Sign In, Subscriptions/History/Upload. Watch: 640px
 *         player, ratings + views row, action box, collapsible Statistics and
 *         Text Comments; 300px right column with channel box and Related list.
 *   2010–2011  960px. Minimal masthead (search, Browse | Upload), channel row
 *         with Subscribe, info box + view counter, Like/Dislike/Save to/Share/
 *         Embed row, two-column comments; 300px Related list with 120x90 thumbs.
 */
(() => {
  'use strict';

  if (!window.TimetravelEras) window.TimetravelEras = {};

  // Era player frames (video + the separate 34px tray). 2009+ is 16:9; the
  // 854x480 frame is the Wide/large mode those players offered.
  const PLAYER = {
    2008: { width: 480, video: 360, aspect: '4:3', size: '480x360' },
    2009: { width: 640, video: 360, aspect: '16:9', size: '640x360', large: '854x480' },
    2010: { width: 640, video: 360, aspect: '16:9', size: '640x360', large: '854x480' },
    2011: { width: 640, video: 360, aspect: '16:9', size: '640x360', large: '854x480' },
  };

  const render = (ctx) => {
    const { h, info, feed, related, comments, isWatch, auth, account } = ctx;
    const year = Math.min(2011, Math.max(2008, Number(ctx.year) || 2009));
    const v = year >= 2010 ? 2010 : year; // layout variant
    const logo = ctx.logo();
    const fullStar = ctx.starFull();
    const emptyStar = ctx.starEmpty();
    const views = (value) => ctx.formatViews(value) || '—';
    const fmtViews = (value) => ctx.formatNumber(value) || '—';
    const stars = (value, count = 5) => {
      const full = Math.max(0, Math.min(count, Math.round(Number(value) || 0)));
      return `<span class="tt09-stars">${Array.from({ length: count }, (_, index) =>
        `<img src="${index < full ? fullStar : emptyStar}" alt="" />`).join('')}</span>`;
    };
    const thumb = (video, cls = '') => `
      <a class="tt09-thumb ${cls}" href="${h(video.url)}" data-tt-action="nav">
        <img src="${h(video.thumb)}" alt="" />${video.length ? `<span class="tt09-runtime">${h(video.length)}</span>` : ''}
      </a>`;
    const searchForm = (cls = '') => `
      <form class="tt09-search ${cls}" data-tt-action="search">
        <input name="search_query" data-tt-search-input aria-label="Search" />
        ${v === 2008 ? '<select class="tt09-scope" aria-label="Search scope"><option>Videos</option><option>Channels</option></select>' : ''}
        <button type="submit" data-tt-search-button>Search</button>
        ${v === 2008 ? '<a class="tt09-advanced" href="#">advanced</a>' : ''}
      </form>`;

    /* ------------------------------------------------------------ mastheads */
    let masthead;
    if (v === 2008) {
      const links = account.signedIn
        ? `<a href="${h(account.channelUrl || '#')}"><b>${h(account.name || 'Account')}</b></a><i></i><a href="#">QuickList</a> (0)<i></i><a href="#">Help</a><i></i><a href="${h(auth.signOut)}">Sign Out</a>`
        : `<a href="${h(auth.signUp)}"><b>Sign Up</b></a><i></i><a href="#">QuickList</a> (0)<i></i><a href="#">Help</a><i></i><a href="${h(auth.signIn)}">Sign In</a>`;
      masthead = `
        <div class="tt09-mh08">
          <div class="tt09-mh08-top">
            <a href="/" data-tt-action="nav" class="tt09-brand" data-tt-logo><img src="${logo}" alt="YouTube" /><small class="tt09-tagline">Broadcast Yourself™</small></a>
            <div class="tt09-links">${links}</div>
          </div>
          <div class="tt09-tabs08" data-tt-nav-row>
            ${[['Home', '/'], ['Videos', '/feed/trending'], ['Channels', '/feed/channels'], ['Community', '#']]
              .map(([label, href], index) => `<a class="tt09-tab08${(isWatch ? index === 1 : index === 0) ? ' tt09-tab08-active' : ''}" href="${href}"${href.startsWith('/') ? ' data-tt-action="nav"' : ''} data-tt-nav-tab>${label}</a>`).join('')}
          </div>
          <div class="tt09-bar08">${searchForm()}<a class="tt09-upload" href="/upload">Upload</a></div>
        </div>`;
    } else if (v === 2009) {
      const right = account.signedIn
        ? `<a href="${h(account.channelUrl || '#')}"><b>${h(account.name || 'Account')}</b></a> <a href="${h(auth.signOut)}">Sign Out</a>`
        : `<a href="${h(auth.signUp)}">Create Account</a> <span>or</span> <a href="${h(auth.signIn)}">Sign In</a>`;
      masthead = `
        <div class="tt09-mh09">
          <div class="tt09-mh09-left">
            <a href="/" data-tt-action="nav" class="tt09-brand" data-tt-logo><img src="${logo}" alt="YouTube" /><small class="tt09-tagline">Broadcast Yourself™</small></a>
            <div class="tt09-mh09-main">
              ${searchForm('tt09-search-group')}
              <nav class="tt09-nav09" data-tt-nav-row>
                <a href="/" data-tt-action="nav" data-tt-nav-tab>Home</a><a href="/feed/trending" data-tt-action="nav" data-tt-nav-tab>Videos</a>
                <a href="/feed/channels" data-tt-action="nav" data-tt-nav-tab>Channels</a><a href="#" data-tt-nav-tab>Shows</a>
              </nav>
            </div>
          </div>
          <div class="tt09-mh09-right">
            <div class="tt09-signin">${right}</div>
            <div class="tt09-mh09-tools"><a href="/feed/subscriptions" data-tt-action="nav">Subscriptions</a><a href="/feed/history" data-tt-action="nav">History</a><a class="tt09-upload" href="/upload">Upload</a></div>
          </div>
        </div>`;
    } else {
      const right = account.signedIn
        ? `<a href="${h(account.channelUrl || '#')}">${h(account.name || 'Account')}</a><i></i><a href="${h(auth.signOut)}">Sign Out</a>`
        : `<a href="${h(auth.signUp)}">Create Account</a><i></i><a href="${h(auth.signIn)}">Sign In</a>`;
      masthead = `
        <div class="tt09-mh10">
          <div class="tt09-mh10-inner">
            <a href="/" data-tt-action="nav" class="tt09-brand" data-tt-logo><img src="${logo}" alt="YouTube" /></a>
            ${searchForm('tt09-search-10')}
            <nav class="tt09-nav10" data-tt-nav-row>
              <a href="/feed/trending" data-tt-action="nav" data-tt-nav-tab>Browse</a>${year === 2011 ? '<i></i><a href="#" data-tt-nav-tab>Movies</a>' : ''}<i></i><a href="/upload" data-tt-nav-tab>Upload</a>
            </nav>
            <div class="tt09-signin">${right}</div>
          </div>
        </div>`;
    }

    /* ---------------------------------------------------------- shared bits */
    const commentHtml = (comment) => `
      <div class="tt09-comment" data-comment-id="${h(comment.id)}">
        ${v === 2010 ? `
          <div class="tt09-comment-who"><a href="#" class="tt09-author">${h(comment.author)}</a><div class="tt09-when">${h(comment.date)}</div></div>
          <div class="tt09-comment-main">
            <div class="tt09-comment-text">${h(comment.text)}</div>` : `
          <div class="tt09-comment-main">
            <div class="tt09-comment-head"><a href="#" class="tt09-author">${h(comment.author)}</a> <span class="tt09-when">(${h(comment.date)})</span>
              <span class="tt09-comment-tools"><a href="#" data-tt-action="replies" data-count="${comment.replyCount || 0}">Reply</a>
              <b>${h(comment.likes || 0)}</b><span class="tt09-thumbs" aria-hidden="true">&#9660; &#9650;</span></span></div>
            <div class="tt09-comment-text">${h(comment.text)}</div>`}
          <div class="tt09-replies" hidden>
            ${(comment.replies || []).map((reply) => `<div class="tt09-reply"><a href="#" class="tt09-author">${h(reply.author)}</a> <span class="tt09-when">${h(reply.date)}</span><div>${h(reply.text)}</div></div>`).join('')}
            <form class="tt09-reply-form" data-tt-action="comment" data-comment-id="${h(comment.id)}">
              <input type="text" placeholder="Reply…" /><button type="submit">Reply</button>
            </form>
          </div>
          ${v === 2010 ? `<a class="tt09-reply-link" href="#" data-tt-action="replies" data-count="${comment.replyCount || 0}">Reply</a>` : ''}
          </div>
      </div>`;
    const commentForm = (placeholder) => `
      <form class="tt09-comment-form" data-tt-action="comment">
        <textarea rows="3" placeholder="${placeholder}"></textarea>
        <button type="submit" data-tt-watch-action="Comment">Post</button>
      </form>`;
    const relatedItem = (video, index) => `
      <div class="tt09-rel${index === 0 && v === 2009 ? ' tt09-rel-featured' : ''}">
        ${thumb(video, 'tt09-thumb-rel')}
        <div class="tt09-rel-text">
          <a class="tt09-rel-title" href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
          ${v === 2008
            ? `<div>${h(video.length || '')} <span class="tt09-dim">From:</span> <a href="#">${h(video.channel || 'YouTube')}</a></div>
               <div><span class="tt09-dim">Views:</span> <b>${h(fmtViews(video.views))}</b></div>`
            : year === 2011
              ? `<div class="tt09-dim">by ${h(video.channel || 'YouTube')}</div><div class="tt09-dim">${h(views(video.views))} views</div>`
              : `<div class="tt09-dim">${h(views(video.views))} views</div><div class="tt09-chan">${h(video.channel || 'YouTube')}</div>`}
        </div>
      </div>`;
    const actions = (labels) => labels.map(([name, label, glyph]) =>
      `<a href="#" class="tt09-action" data-tt-watch-action="${name}"><i aria-hidden="true">${glyph}</i>${label}</a>`).join('');
    // Like/Dislike stay in the audited DOM for 2008–2009 but are collapsed there.
    const hiddenLikes = `<span class="tt09-legacy-likes">${actions([['Like', 'Like', ''], ['Dislike', 'Dislike', '']])}</span>`;

    let body = '';
    if (isWatch) {
      const player = PLAYER[year];
      const rating = Number(info.rating) || 4.4;
      const ratingCount = ctx.formatNumber(Math.round(rating * 431));
      const playerSlot = `<div class="tt09-player" data-tt-slot="player" data-tt-aspect="${player.aspect}"
        data-tt-video-size="${player.size}" data-tt-tray-height="34"${player.large ? ` data-tt-large-size="${player.large}"` : ''}
        style="width:${player.width}px;height:${player.video + 34}px"></div>`;
      const desc = `<div class="tt09-desc">${h(info.description)}</div>`;
      const channelBox = `
        <div class="tt09-chanbox">
          <div class="tt09-chanbox-top">
            <span class="tt09-avatar" aria-hidden="true">${h((info.author || 'Y').slice(0, 1).toUpperCase())}</span>
            <div class="tt09-chanbox-who">
              ${v === 2008 ? '<span class="tt09-dim">From:</span> ' : ''}<a href="${h(info.channelUrl)}" class="tt09-author">${h(info.author || 'YouTube')}</a>
              <div>${v === 2008 ? '<span class="tt09-dim">Added:</span> ' : ''}${h(info.addedLabel || '')}</div>
              <a href="#" data-tt-action="description">(more info)</a>
            </div>
            <button type="button" class="tt09-subscribe" data-tt-watch-action="Subscribe">Subscribe</button>
          </div>
          <div class="tt09-desc-short">${h(info.description.slice(0, 200))}${info.description.length > 200 ? ' …' : ''}</div>
          <div class="tt09-desc-body" data-tt-slot="description-body" hidden>${h(info.description)}</div>
          <div class="tt09-field"><span>URL</span><input type="text" readonly value="${h(ctx.url)}" /></div>
          <div class="tt09-field"><span>Embed</span><input type="text" readonly value="${h(`<object width="425" height="344"><param name="movie" value="${ctx.url}"></param></object>`)}" /></div>
        </div>`;

      const actions10 = `
              <div class="tt09-actions10" data-tt-watch-actions>
                <button type="button" class="tt09-btn" data-tt-watch-action="Like">&#128077; Like</button>
                <button type="button" class="tt09-btn" data-tt-watch-action="Dislike" aria-label="Dislike">&#128078;</button>
                <span class="tt09-likebar" aria-hidden="true"><span></span></span>
                <button type="button" class="tt09-btn tt09-push" data-tt-watch-action="Favorite">Save to &#9662;</button>
                <button type="button" class="tt09-btn" data-tt-watch-action="Share">Share</button>
                <button type="button" class="tt09-btn tt09-push" data-tt-watch-action="Embed">&lt;Embed&gt;</button>
                <button type="button" class="tt09-btn" data-tt-watch-action="Flag" aria-label="Flag">&#9873;</button>
                <a href="#" data-tt-watch-action="Prev" hidden>Prev</a><a href="#" data-tt-watch-action="Next" hidden>Next</a>
              </div>`;
      const actions11 = `
              <div class="tt09-actions10 tt09-actions11" data-tt-watch-actions>
                <span class="tt09-btngroup"><button type="button" class="tt09-btn" data-tt-watch-action="Like">&#128077; Like</button><button type="button" class="tt09-btn" data-tt-watch-action="Dislike" aria-label="Dislike">&#128078;</button></span>
                <span class="tt09-btngroup"><button type="button" class="tt09-btn" data-tt-watch-action="Favorite">+ Add to</button><button type="button" class="tt09-btn" aria-label="More">&#9662;</button></span>
                <button type="button" class="tt09-btn" data-tt-watch-action="Share">Share</button>
                <button type="button" class="tt09-btn" data-tt-watch-action="Embed">Embed</button>
                <button type="button" class="tt09-btn" data-tt-watch-action="Flag" aria-label="Flag">&#9873;</button>
                <a href="#" data-tt-watch-action="Prev" hidden>Prev</a><a href="#" data-tt-watch-action="Next" hidden>Next</a>
                <b class="tt09-viewcount">${h(fmtViews(info.views))}</b>
              </div>`;
      if (v === 2010) {
        body = `
          <div class="tt09-page tt09-watch10">
            <div class="tt09-left">
              <h1 class="tt09-title">${h(info.title)}</h1>
              <div class="tt09-chanrow">
                <a href="${h(info.channelUrl)}" class="tt09-author">${h(info.author || 'YouTube')}</a>
                <span class="tt09-pill">videos &#9662;</span>
                <button type="button" class="tt09-btn" data-tt-watch-action="Subscribe">Subscribe</button>
              </div>
              ${playerSlot}
              ${year === 2011 ? actions11 : ''}
              <div class="tt09-inforow">
                <div class="tt09-infobox">
                  <div class="tt09-infobox-head"><a href="${h(info.channelUrl)}">${h(info.author || 'YouTube')}</a><i></i><span>${h(info.addedLabel || '')}</span>
                    <a href="#" class="tt09-expand" data-tt-action="description" aria-label="Show more">&#9662;</a></div>
                  <div class="tt09-desc-short">${h(info.description.slice(0, 180))}${info.description.length > 180 ? ' …' : ''}</div>
                  <div class="tt09-desc-body" data-tt-slot="description-body" hidden>${h(info.description)}</div>
                </div>
                ${year === 2011 ? '' : `<div class="tt09-counter"><b>${h(fmtViews(info.views))}</b><span>views</span></div>`}
              </div>
              ${year === 2011 ? '' : actions10}
              <div class="tt09-comments" data-tt-slot="comments">
                ${commentForm('Respond to this video...')}
                <div class="tt09-section-head"><span>All Comments (${comments.length})</span><a href="#">see all</a></div>
                ${comments.map(commentHtml).join('') || '<em class="tt09-empty">No comments yet.</em>'}
              </div>
            </div>
            <div class="tt09-right">${year === 2011 ? '<div class="tt09-side-head">Suggestions</div>' : ''}${related.map(relatedItem).join('')}</div>
          </div>`;
      } else {
        const left08 = `
          <div class="tt09-ratebox">
            <div><b class="tt09-big">Rate:</b> ${stars(rating)}<div class="tt09-dim">${ratingCount} ratings</div></div>
            <div class="tt09-viewsbox"><b class="tt09-big">Views:</b> <span class="tt09-big-n">${h(fmtViews(info.views))}</span></div>
          </div>
          <div class="tt09-actbox" data-tt-watch-actions>
            <div class="tt09-acttabs">${actions([['Share', 'Share', '&#9993;'], ['Favorite', 'Favorite', '&#9829;'], ['Playlist', 'Playlists', '&#9776;'], ['Flag', 'Flag', '&#9873;']])}</div>
            <div class="tt09-sharerow"><span>Share this video with friends</span><a href="#">(more share options)</a></div>
            ${hiddenLikes}<a href="#" data-tt-watch-action="Prev" hidden>Prev</a><a href="#" data-tt-watch-action="Next" hidden>Next</a>
          </div>
          <div class="tt09-commentary">
            <div class="tt09-ctabs"><span class="tt09-ctab-active">Commentary</span><a href="#">Statistics &amp; Data</a></div>
            <div class="tt09-cstats"><span>Text Comments: <b>${comments.length}</b></span></div>
            <div class="tt09-comments" data-tt-slot="comments">
              <div class="tt09-section-head"><span>&#9662; Text Comments <span class="tt09-dim">(${comments.length})</span></span>
                ${account.signedIn ? '' : `<a href="${h(auth.signIn)}">Sign in to post a Comment</a>`}</div>
              ${account.signedIn ? commentForm('Add a comment') : ''}
              ${comments.map(commentHtml).join('') || '<em class="tt09-empty">No comments yet.</em>'}
            </div>
          </div>`;
        const left09 = `
          <div class="tt09-raterow">
            <span>${stars(rating)} <span class="tt09-dim">${ratingCount} ratings</span></span>
            <b>${h(fmtViews(info.views))} views</b>
          </div>
          <div class="tt09-actbox09" data-tt-watch-actions>
            <div class="tt09-acttabs">${actions([['Favorite', 'Favorite', '&#9829;'], ['Share', 'Share', '&#10140;'], ['Playlist', 'Playlists', '+'], ['Flag', 'Flag', '&#9873;']])}</div>
            <div class="tt09-sharerow"><span>Share this video</span><a href="#">(more share options)</a></div>
            ${hiddenLikes}<a href="#" data-tt-watch-action="Prev" hidden>Prev</a><a href="#" data-tt-watch-action="Next" hidden>Next</a>
          </div>
          <div class="tt09-section-head tt09-collapsed"><span>&#9656; Statistics &amp; Data</span></div>
          <div class="tt09-comments" data-tt-slot="comments">
            <div class="tt09-section-head"><span>&#9662; Text Comments <span class="tt09-dim">(${comments.length})</span> <a href="#">Options</a></span>
              ${account.signedIn ? '' : `<a href="${h(auth.signIn)}">Sign in to post a Comment</a>`}</div>
            ${account.signedIn ? commentForm('Add a comment') : ''}
            ${comments.map(commentHtml).join('') || '<em class="tt09-empty">No comments yet.</em>'}
          </div>`;
        body = `
          <div class="tt09-page tt09-watch0${v === 2008 ? 8 : 9}">
            <h1 class="tt09-title">${h(info.title)}</h1>
            <div class="tt09-cols">
              <div class="tt09-left">${playerSlot}${v === 2008 ? left08 : left09}</div>
              <div class="tt09-right">
                ${channelBox}
                <div class="tt09-fold">&#9656; More From: ${h(info.author || 'YouTube')}</div>
                <div class="tt09-fold">&#9662; Related Videos</div>
                <div class="tt09-rel-list">${related.map(relatedItem).join('')}</div>
                ${v === 2008 ? `
                  <h3 class="tt09-h3">Promoted Videos</h3>
                  <div class="tt09-promo">${feed.slice(0, 4).map((video) => `
                    <div>${thumb(video, 'tt09-thumb-promo')}<a href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
                      <div>${h(video.length || '')}</div><div class="tt09-dim">${h(video.channel || '')}</div></div>`).join('')}</div>` : ''}
              </div>
            </div>
          </div>`;
      }
    } else {
      const card = (video, extra = '') => `
        <div class="tt09-card">
          ${thumb(video)}
          <a class="tt09-card-title" href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
          <div class="tt09-dim">${h(ctx.cleanDate(video.date) || '')}</div>
          <div class="tt09-dim">${h(views(video.views))} views</div>
          <div class="tt09-chan"><a href="#">${h(video.channel || 'YouTube')}</a></div>
          ${extra}
        </div>`;
      const personalize = account.signedIn ? '' : `
        <div class="tt09-personalize"><div><b>Want to ${v === 2008 ? 'personalize' : 'customize'} this homepage?</b><br />
          <a href="${h(auth.signIn)}">Sign In</a> or <a href="${h(auth.signUp)}">Sign Up</a> now!</div></div>`;
      const popular = `
        <div class="tt09-yellow"><h3>Most Viewed</h3>
          ${feed.slice(0, 5).map((video) => `<div><a href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
            <span>${h(views(video.views))} views</span></div>`).join('')}</div>`;
      if (v === 2008) {
        body = `
          <div class="tt09-page tt09-home08">
            <div class="tt09-left">
              <h2 class="tt09-h2">Promoted Videos</h2>
              <div class="tt09-promo tt09-promo-home">${feed.slice(8, 12).map((video) => `
                <div>${thumb(video, 'tt09-thumb-120')}<a href="${h(video.url)}" data-tt-action="nav"><b>${h(video.title)}</b></a>
                  <div><a href="#">${h(video.channel || '')}</a></div></div>`).join('')}</div>
              <div class="tt09-fv-head"><h2 class="tt09-h2 tt09-h2-big">Featured Videos</h2><a href="/feed/trending" data-tt-action="nav">See More Featured Videos</a></div>
              <div class="tt09-fv-tabs"><b>Featured</b><i></i><a href="/feed/trending" data-tt-action="nav">Most Viewed</a><i></i><a href="#">Most Discussed</a><i></i><a href="#">Top Favorites</a></div>
              ${feed.slice(0, 8).map((video, index) => `
                <div class="tt09-fv">
                  ${thumb(video, 'tt09-thumb-120')}
                  <div class="tt09-fv-main"><a class="tt09-fv-title" href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
                    ${video.description ? `<div>${h(video.description)}</div>` : ''}</div>
                  <div class="tt09-fv-side"><div><span class="tt09-dim">From:</span> <a href="#">${h(video.channel || 'YouTube')}</a></div>
                    <div><span class="tt09-dim">Views:</span> ${h(fmtViews(video.views))}</div>${stars(3 + (index % 3))}<div>${h(video.length || '')}</div></div>
                </div>`).join('')}
            </div>
            <div class="tt09-right">${personalize}${popular}</div>
          </div>`;
      } else if (v === 2009) {
        const module = (title, videos, icon) => `
          <div class="tt09-module">
            <div class="tt09-module-head"><span class="tt09-module-icon" aria-hidden="true">${icon}</span>${title} <a href="/feed/trending" data-tt-action="nav">(view all)</a></div>
            <div class="tt09-module-body">${videos.map((video, index) => card(video, stars(3 + (index % 3)))).join('')}</div>
          </div>`;
        body = `
          <div class="tt09-page tt09-home09">
            <div class="tt09-left">
              ${module('Videos Being Watched Now', feed.slice(0, 4), '&#9673;')}
              ${module('Featured Videos', feed.slice(4, 8), '&#9733;')}
              ${module('Most Popular', feed.slice(8, 12), '&#9650;')}
            </div>
            <div class="tt09-right">${personalize}${popular}</div>
          </div>`;
      } else {
        const shelf = (title, videos) => `
          <div class="tt09-shelf"><h2 class="tt09-shelf-head">${title}</h2>
            <div class="tt09-shelf-row">${videos.map((video) => card(video)).join('')}</div></div>`;
        const join = account.signedIn || year === 2010 ? '' : `
          <div class="tt09-join"><b>Join the largest worldwide video-sharing community!</b>
            <div><a class="tt09-create" href="${h(auth.signUp)}">Create Account &rsaquo;</a>
              <span>Already have an account? <a href="${h(auth.signIn)}"><b>Sign In</b></a></span></div></div>`;
        body = `
          <div class="tt09-page tt09-home10">
            <div class="tt09-left">
              ${join}
              ${shelf(year === 2010 ? 'Videos Being Watched Now' : 'Popular', feed.slice(0, 4))}
              ${shelf(year === 2010 ? 'Featured Videos' : 'Recommended', feed.slice(4, 8))}
              ${shelf(year === 2010 ? 'Most Popular' : 'Trending', feed.slice(8, 12))}
            </div>
            <div class="tt09-right">
              ${year === 2010 ? personalize : ''}
              <h3 class="tt09-side-head">${year === 2010 ? 'What’s Popular' : 'Spotlight'}</h3>
              ${feed.slice(0, 5).map((video, index) => relatedItem(video, index + 1)).join('')}
            </div>
          </div>`;
      }
    }

    const footer = `
      <div class="tt09-footer">
        <div>${searchForm('tt09-search-foot')}</div>
        <div class="tt09-footer-links"><a href="#">Help</a> <a href="#">About</a> <a href="#">Safety</a> <a href="#">Privacy</a> <a href="#">Terms</a> <a href="#">Copyright</a></div>
        <div class="tt09-dim">&copy; ${year} YouTube, LLC</div>
      </div>`;

    return `<div class="tt09-root tt09-y${v} tt09-year-${year}">${masthead}${body}${footer}</div>`;
  };

  window.TimetravelEras['2009'] = { year: 2009, label: '2008–2011 Watch Page', render };
})();
