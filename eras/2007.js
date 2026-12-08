/* Timetravel — 2005–2007 Classic YouTube layout renderer.
 *
 * Structure follows the Wayback captures of youtube.com for each year:
 *   2005  centred home (blue pill nav, big logo, tag cloud, 5-up Featured box);
 *         compact masthead + two-column watch, 425x350 player.
 *   2006  logo + side links, light-blue tab row (Home/Videos/Channels/Groups/
 *         Categories/Upload) over a grey "My …" sub-nav; Director Videos strip,
 *         grey Featured box; 450x370 player.
 *   2007  "Broadcast Yourself™" masthead, Videos/Categories/Channels/Community
 *         gradient tabs over a grey bar; Promoted + Featured lists, Member Login;
 *         three-column watch (player+comments | info+Related tabs | Director rail).
 * Page width is the archived 875px. Live data is written into these slots only.
 */
(() => {
  'use strict';

  if (!window.TimetravelEras) window.TimetravelEras = {};

  const PLAYER = {
    2005: { width: 425, video: 316, size: '425x316' },
    2006: { width: 450, video: 336, size: '450x336' },
    2007: { width: 450, video: 336, size: '450x336' },
  };
  const CATEGORIES = [
    'Autos & Vehicles', 'Comedy', 'Entertainment', 'Film & Animation', 'Gadgets & Games', 'Howto & DIY',
    'Music', 'News & Politics', 'People & Blogs', 'Pets & Animals', 'Sports', 'Travel & Places',
  ];

  const render = (ctx) => {
    const { h, info, feed, related, comments, isWatch, auth, account } = ctx;
    const year = Math.min(2007, Math.max(2005, Number(ctx.year) || 2007));
    const logo = ctx.logo();
    const starFull = ctx.starFull();
    const starEmpty = ctx.starEmpty();
    const views = (value) => ctx.formatViews(value) || '—';
    const user = (name) => `<a href="#" class="tt07-user">${h(name || 'YouTube')}</a>`;
    const stars = (count, cls = 'tt07-stars') =>
      `<span class="${cls}" aria-label="rating">${[1, 2, 3, 4, 5]
        .map((n) => `<img src="${n <= count ? starFull : starEmpty}" alt="" />`).join('')}</span>`;
    const searchForm = (cls, extra = '') => `
      <form class="tt07-search ${cls}" data-tt-action="search">
        <input type="text" name="search_query" data-tt-search-input />${extra}
        <button type="submit" data-tt-search-button>${year === 2005 && !isWatch ? 'Search Videos' : 'Search'}</button>
      </form>`;
    const signIn = account.signedIn
      ? `<a href="${h(account.channelUrl || '#')}"><b>${h(account.name || 'Account')}</b></a> | <a href="${h(auth.signOut)}">Log Out</a>`
      : `<a href="${h(auth.signUp)}"><b>Sign Up</b></a> | `;
    const topLinks = {
      2005: account.signedIn ? signIn : `${signIn}<a href="${h(auth.signIn)}">Log In</a> | <a href="#">Help</a>`,
      2006: account.signedIn ? `${signIn} | <a href="#">Help</a>`
        : `${signIn}<a href="${h(auth.signIn)}">Log In</a> | <a href="/feed/history" data-tt-action="nav">Viewing History</a> | <a href="#">Help</a>`,
      2007: account.signedIn ? `${signIn} | <a href="/feed/history" data-tt-action="nav">History</a> | <a href="#">Help</a>`
        : `${signIn}<a href="#">My Account</a> | <a href="/feed/history" data-tt-action="nav">History</a> | <a href="#">Help</a> | <a href="${h(auth.signIn)}">Log In</a>`,
    }[year];

    /* ------------------------------------------------------------ mastheads */
    const masthead05 = () => `
      <div class="tt07-mh05">
        <div class="tt07-mh05-pill">
          <a href="/" data-tt-action="nav"><b>Home</b></a> | <a href="/feed/library" data-tt-action="nav">My Videos</a> |
          <a href="/feed/playlists" data-tt-action="nav">My Favorites</a> | <a href="#">My Messages</a> | <a href="#">My Profile</a>
        </div>
        <div class="tt07-mh05-links">${topLinks}</div>
        ${isWatch ? `
        <div class="tt07-mh05-compact">
          <a class="tt07-logo" href="/" data-tt-action="nav" data-tt-logo><img src="${logo}" alt="YouTube" /></a>
          ${searchForm('tt07-search-05')}
          <a class="tt07-upload-big" href="/upload">Upload Videos</a>
        </div>` : `
        <div class="tt07-mh05-hero">
          <a class="tt07-logo" href="/" data-tt-action="nav" data-tt-logo><img src="${logo}" alt="YouTube" /></a>
          <div class="tt07-mh05-tagline">Your Digital Video Repository</div>
          ${searchForm('tt07-search-05')}
          <a class="tt07-upload-big" href="/upload">Upload Your Videos</a>
        </div>`}
      </div>`;

    const masthead06 = () => `
      <div class="tt07-mh06">
        <div class="tt07-mh06-top">
          <a class="tt07-logo" href="/" data-tt-action="nav" data-tt-logo><img src="${logo}" alt="YouTube" /></a>
          <div class="tt07-mh06-right">
            <div class="tt07-toplinks">${topLinks}</div>
            ${searchForm('tt07-search-06', '<select class="tt07-search-scope" aria-label="Search scope"><option>Videos</option><option>Channels</option></select>')}
          </div>
        </div>
        <div class="tt07-tabs06" data-tt-nav-row>
          ${[['Home', '/'], ['Videos', '/feed/trending'], ['Channels', '/feed/channels'], ['Groups', '#'], ['Categories', '#'], ['Upload', '/upload']]
            .map(([label, href], index) => `<a class="tt07-tab06${index === 0 && !isWatch ? ' tt07-tab06-active' : ''}" href="${href}"${href.startsWith('/') ? ' data-tt-action="nav"' : ''} data-tt-nav-tab>${label}</a>`).join('')}
        </div>
        <div class="tt07-subnav06">
          ${['My Videos', 'My Favorites', 'My Friends', 'My Inbox', 'My Subscriptions', 'My Playlists', 'My Groups', 'My Profile']
            .map((label) => `<a href="#">${label}</a>`).join('<span>|</span>')}
        </div>
      </div>`;

    const masthead07 = () => `
      <div class="tt07-mh07${isWatch ? ' tt07-mh07-watch' : ''}">
        <div class="tt07-mh07-top">
          <a class="tt07-logo" href="/" data-tt-action="nav" data-tt-logo>
            <img src="${logo}" alt="YouTube" />
            <span>Broadcast Yourself™</span>
          </a>
          <div class="tt07-mh07-right">
            <div class="tt07-toplinks">${topLinks}</div>
            ${isWatch ? searchForm('tt07-search-07w') : ''}
          </div>
        </div>
        <div class="tt07-tabs" data-tt-nav-row>
          ${[['Videos', '/feed/trending'], ['Categories', '#'], ['Channels', '/feed/channels'], ['Community', '#']]
            .map(([label, href], index) => `<a class="tt07-tab${index === 0 && isWatch ? ' tt07-tab-active' : ''}" href="${href}"${href.startsWith('/') ? ' data-tt-action="nav"' : ''} data-tt-nav-tab>${label}</a>`).join('')}
          <a class="tt07-upload" href="/upload"><span class="tt07-upload-icon" aria-hidden="true">&#10148;</span>${isWatch ? 'Upload Videos' : 'Upload'}</a>
        </div>
        <div class="tt07-greybar">${isWatch ? '' : searchForm('tt07-search-07')}</div>
      </div>`;

    const masthead = year === 2005 ? masthead05() : year === 2006 ? masthead06() : masthead07();

    /* ----------------------------------------------------------- list items */
    const thumb = (video, cls = 'tt07-thumb') =>
      `<a class="${cls}" href="${h(video.url)}" data-tt-action="nav"><img src="${h(video.thumb)}" alt="" /></a>`;

    const featuredEntry = (video, index) => {
      const rating = 3 + (index % 3);
      if (year === 2007) {
        return `
        <div class="tt07-fv">
          ${thumb(video, 'tt07-thumb tt07-thumb-120')}
          <div class="tt07-fv-main">
            <a class="tt07-fv-title" href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
            ${video.description ? `<div class="tt07-fv-desc">${h(video.description)}</div>` : ''}
            <div class="tt07-fv-time">Time: <b>${h(video.length || '—')}</b></div>
          </div>
          <div class="tt07-fv-side">
            <div>From: ${user(video.channel)}</div>
            <div>Views: ${h(views(video.views))}</div>
            ${stars(rating)}
          </div>
        </div>`;
      }
      return `
        <div class="tt07-fv06">
          ${thumb(video, 'tt07-thumb tt07-thumb-130')}
          <div class="tt07-fv06-main">
            <a class="tt07-link-b" href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
            <div><b>${h(video.length || '—')}</b></div>
            ${video.description ? `<div class="tt07-fv06-desc">${h(video.description)}</div>` : ''}
            <div class="tt07-dim">Added: <span class="tt07-dark">${h(ctx.cleanDate(video.date) || '—')}</span></div>
            <div class="tt07-dim">From: ${user(video.channel)}</div>
            <div class="tt07-dim">Views: <span class="tt07-dark">${h(views(video.views))}</span></div>
            ${stars(rating)}
          </div>
        </div>`;
    };

    const miniEntry = (video, cls = 'tt07-mini') => `
      <div class="${cls}">
        ${thumb(video, 'tt07-thumb tt07-thumb-90')}
        <a class="tt07-link-b" href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
        <div><b>${h(video.length || '')}</b></div>
        <div class="tt07-dim">From: <span class="tt07-dark">${h(video.channel || 'YouTube')}</span></div>
      </div>`;

    const relatedEntry = (video, current = false) => `
      <div class="tt07-rel${current ? ' tt07-rel-now' : ''}">
        ${thumb(video, 'tt07-thumb tt07-thumb-rel')}
        <div class="tt07-rel-text">
          <a class="tt07-link-b" href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
          <div><b>${h(video.length || '')}</b></div>
          <div class="tt07-dim">From: ${user(video.channel)}</div>
          <div class="tt07-dim">Views: ${h(views(video.views))}</div>
          ${current ? '<div class="tt07-now">&lt;&lt; Now Playing</div>' : ''}
        </div>
      </div>`;

    const commentHtml = (comment) => `
      <div class="tt07-comment" data-comment-id="${h(comment.id)}">
        <div class="tt07-comment-head">${user(comment.author)} <span class="tt07-comment-date">(${h(comment.date)})</span></div>
        <div class="tt07-comment-text">${h(comment.text)}</div>
        <div class="tt07-comment-foot"><a class="tt07-reply-toggle" href="#" data-tt-action="replies" data-count="${comment.replyCount || 0}">(Reply)</a></div>
        <div class="tt07-replies" hidden>
          ${(comment.replies || []).map((reply) => `
            <div class="tt07-reply"><b>${h(reply.author)}</b> <span class="tt07-comment-date">(${h(reply.date)})</span>
              <div>${h(reply.text)}</div></div>`).join('')}
          <form class="tt07-reply-form" data-tt-action="comment" data-comment-id="${h(comment.id)}">
            <input type="text" placeholder="Reply to this comment" />
            <button type="submit">Post Reply</button>
          </form>
        </div>
      </div>`;

    const footer = `
      <div class="tt07-footer">
        <div class="tt07-footer-search">${year === 2005 ? '' : searchForm('tt07-search-foot')}</div>
        <div class="tt07-footer-links">
          <a href="#">Your Account</a> | <a href="#">Help</a> | <a href="#">About</a> |
          <a href="#">Terms of Use</a> | <a href="#">Privacy Policy</a> | <a href="#">Copyright Notice</a>
        </div>
        <div class="tt07-copyright">Copyright &copy; ${year} YouTube, ${year >= 2007 ? 'LLC' : 'Inc.'}</div>
      </div>`;

    let body = '';
    if (isWatch) {
      const player = PLAYER[year];
      const rating = Math.max(0, Math.min(5, Math.round(Number(info.rating) || 4)));
      const current = { url: ctx.url, title: info.title, thumb: info.thumb || (info.id ? `https://i.ytimg.com/vi/${info.id}/mqdefault.jpg` : ''), length: info.length, channel: info.author, views: info.views };
      const tags = (info.tags || []).slice(0, 8);
      const rail = year === 2005 ? '' : `
        <td class="tt07-rail">
          <div class="tt07-rail-head">Director Videos</div>
          ${related.slice(6, 11).map((video) => miniEntry(video, 'tt07-rail-item')).join('')}
        </td>`;
      body = `
        <h1 class="tt07-title">${h(info.title)}</h1>
        <table class="tt07-watch" cellpadding="0" cellspacing="0"><tr>
          <td class="tt07-watch-left" style="width:${player.width}px">
            <div class="tt07-player" data-tt-slot="player" data-tt-aspect="4:3"
              data-tt-video-size="${player.size}" data-tt-tray-height="34"
              style="width:${player.width}px;height:${player.video + 34}px"></div>
            <div class="tt07-ratebox">
              <div class="tt07-ratebox-top">
                <div class="tt07-rate">
                  <div class="tt07-rate-label">${account.signedIn ? 'Rate this video:' : `<a href="${h(auth.signIn)}">Login</a> to rate`}</div>
                  ${stars(rating)}
                  <div class="tt07-rate-count">${h(ctx.formatNumber(Math.round((Number(info.rating) || 4) * 137)))} ratings</div>
                </div>
                <div class="tt07-actions" data-tt-watch-actions>
                  <a href="#" data-tt-watch-action="Favorite"><i class="tt07-ico">&#9825;</i>Save to Favorites</a>
                  <a href="#" data-tt-watch-action="Share"><i class="tt07-ico">&#9993;</i>Share Video</a>
                  <a href="#" data-tt-watch-action="Flag"><i class="tt07-ico">&#10007;</i>Flag as Inappropriate</a>
                  <a href="#" data-tt-watch-action="Playlist"><i class="tt07-ico">&#9776;</i>Add to Playlists</a>
                  <a href="#" data-tt-watch-action="Prev" hidden>Prev</a>
                  <a href="#" data-tt-watch-action="Next" hidden>Next</a>
                </div>
              </div>
              <div class="tt07-ratebox-stats">
                <span>Views: <b>${h(ctx.formatNumber(info.views) || '—')}</b></span><i>|</i>
                <span>Comments: <b>${comments.length}</b></span>
              </div>
            </div>
            <div class="tt07-comments-box">
              <h2 class="tt07-h2">Comments &amp; Responses</h2>
              <div class="tt07-comments-head"><b>Text Comments (${comments.length})</b>
                <a href="#tt07-post" class="tt07-post-link">Post a text comment</a></div>
              <div data-tt-slot="comments">
                <form id="tt07-post" class="tt07-comment-form" data-tt-action="comment">
                  <textarea rows="3" placeholder="Add a comment"></textarea>
                  <button type="submit" data-tt-watch-action="Comment">Post Comment</button>
                </form>
                ${comments.map(commentHtml).join('') || '<div class="tt07-empty">No comments on this video yet.</div>'}
              </div>
            </div>
          </td>
          <td class="tt07-watch-mid">
            <div class="tt07-infobox">
              <div class="tt07-infobox-head">
                <div>
                  <div><span class="tt07-label">Added:</span> <b>${h(info.addedLabel || '—')}</b></div>
                  <div><span class="tt07-label">From:</span> <a href="${h(info.channelUrl)}" class="tt07-link-b">${h(info.author || 'YouTube')}</a></div>
                </div>
                <div class="tt07-sub">
                  <button type="button" class="tt07-subscribe" data-tt-watch-action="Subscribe">&#10004; SUBSCRIBE</button>
                  <div>to ${h(info.author || 'YouTube')}</div>
                </div>
              </div>
              <div class="tt07-desc-preview">${h(info.description.slice(0, 160))}${info.description.length > 160 ? ' …' : ''}
                ${info.description.length > 160 ? '(<a href="#" data-tt-action="description">more</a>)' : ''}</div>
              <div class="tt07-desc-body" data-tt-slot="description-body" hidden>${h(info.description)}</div>
              ${tags.length ? `<div class="tt07-tags"><span class="tt07-label">Tags:</span> ${tags
                .map((tag) => `<a href="/results?search_query=${h(encodeURIComponent(tag))}" data-tt-action="nav">${h(tag)}</a>`).join(' ')}</div>` : ''}
              <div class="tt07-field"><span class="tt07-label">URL</span><input type="text" readonly value="${h(ctx.url)}" /></div>
              <div class="tt07-field"><span class="tt07-label">Embed</span><input type="text" readonly
                value="${h(`<object width="425" height="350"><param name="movie" value="${ctx.url}"></param></object>`)}" /></div>
            </div>
            <div class="tt07-reltabs">
              <span class="tt07-reltab tt07-reltab-active">Related</span>
              <a class="tt07-reltab" href="${h(info.channelUrl)}">More from this user</a>
              <a class="tt07-reltab" href="#">Playlists</a>
            </div>
            <div class="tt07-relbox">
              <div class="tt07-relbox-head">Showing 1-${Math.min(20, related.length + 1)} of ${related.length + 1}
                <a href="/results?search_query=${h(encodeURIComponent(info.title))}" data-tt-action="nav">See All Videos</a></div>
              <div class="tt07-rel-list">
                ${relatedEntry(current, true)}
                ${related.slice(0, 19).map((video) => relatedEntry(video)).join('')}
              </div>
            </div>
          </td>
          ${rail}
        </tr></table>`;
    } else if (year === 2005) {
      const words = [...new Set(feed.flatMap((video) => String(video.title || '').toLowerCase()
        .split(/[^a-z0-9]+/).filter((word) => word.length > 2)))].slice(0, 40);
      body = `
        <div class="tt07-cloud">${words.map((word, index) =>
          `<a href="/results?search_query=${h(encodeURIComponent(word))}" data-tt-action="nav" class="tt07-cloud-${index % 4}">${h(word)}</a>`).join(' : ')}
          <div><a class="tt07-cloud-more" href="#"><b>See More Tags</b></a></div>
        </div>
        <div class="tt07-box05">
          <div class="tt07-box05-head"><b>Featured Videos</b><a href="/feed/trending" data-tt-action="nav">&gt;&gt;&gt; Watch More Videos</a></div>
          <div class="tt07-box05-row">
            ${feed.slice(0, 5).map((video) => `
              <div class="tt07-box05-item">
                ${thumb(video, 'tt07-thumb tt07-thumb-120 tt07-thumb-frame')}
                <a class="tt07-link-b" href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
                <div class="tt07-dim">Added: ${h(ctx.cleanDate(video.date) || '—')}</div>
                <div class="tt07-dim">by ${user(video.channel)}</div>
                <div class="tt07-dim">Views: ${h(views(video.views))}</div>
              </div>`).join('')}
          </div>
        </div>`;
    } else {
      const loginBox = `
        <div class="tt07-sidebox">
          <div class="tt07-sidebox-head">Member Login</div>
          <div class="tt07-sidebox-body tt07-login">
            ${account.signedIn
              ? `Signed in as <a href="${h(account.channelUrl || '#')}" class="tt07-link-b">${h(account.name || 'Account')}</a>`
              : `<a class="tt07-btn" href="${h(auth.signIn)}">Login</a>
                 <div class="tt07-login-links"><a href="${h(auth.signUp)}">Sign Up</a> | <a href="${h(auth.signIn)}">Forgot Password</a></div>`}
          </div>
        </div>`;
      const categoryBox = `
        <div class="tt07-plainbox">
          <h3 class="tt07-h3">Categories</h3>
          <div class="tt07-cats">${CATEGORIES.map((name) =>
            `<a href="/results?search_query=${h(encodeURIComponent(name))}" data-tt-action="nav">${h(name)}</a>`).join('')}</div>
        </div>`;
      if (year === 2006) {
        body = `
          <table class="tt07-home" cellpadding="0" cellspacing="0"><tr>
            <td class="tt07-home-left">
              <div class="tt07-strip-head">Director Videos</div>
              <div class="tt07-strip">${feed.slice(8, 12).map((video) => miniEntry(video)).join('')}</div>
              <div class="tt07-greybox">
                <div class="tt07-greybox-head"><b>Featured Videos</b><a href="/feed/trending" data-tt-action="nav">See More Videos</a></div>
                ${feed.slice(0, 8).map(featuredEntry).join('')}
              </div>
            </td>
            <td class="tt07-home-right">
              <div class="tt07-sidebox">
                <div class="tt07-sidebox-head">Broadcast Yourself on YouTube</div>
                <div class="tt07-sidebox-body tt07-pitch">
                  <div><a href="/feed/trending" data-tt-action="nav">Watch</a><span>Find and watch videos in a click.</span></div>
                  <div><a href="/upload">Upload</a><span>Put your own videos online in almost any format.</span></div>
                  <div><a href="#">Share</a><span>Send videos to friends, family and co-workers.</span></div>
                </div>
              </div>
              ${loginBox}
              <div class="tt07-sidebox">
                <div class="tt07-sidebox-head">Active Channels</div>
                <div class="tt07-sidebox-body">
                  ${feed.slice(0, 4).map((video) => `
                    <div class="tt07-chan">${thumb(video, 'tt07-thumb tt07-thumb-chan')}
                      <div>${user(video.channel)}<div class="tt07-dark">${h(views(video.views))} views</div></div></div>`).join('')}
                </div>
              </div>
              ${categoryBox}
            </td>
          </tr></table>`;
      } else {
        body = `
          <table class="tt07-home" cellpadding="0" cellspacing="0"><tr>
            <td class="tt07-home-left">
              <h2 class="tt07-h2">Promoted Videos</h2>
              <div class="tt07-promo">
                ${feed.slice(8, 12).map((video) => `
                  <div class="tt07-promo-item">
                    ${thumb(video, 'tt07-thumb tt07-thumb-120 tt07-thumb-frame')}
                    <a class="tt07-link-b" href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
                    <div>${user(video.channel)}</div>
                  </div>`).join('')}
              </div>
              <div class="tt07-fv-head"><h2 class="tt07-h2 tt07-h2-big">Featured Videos</h2>
                <a href="/feed/trending" data-tt-action="nav">See More Featured Videos</a></div>
              <div class="tt07-fv-box">
                <div class="tt07-fv-tabs">
                  <b>Featured</b><a href="/feed/trending" data-tt-action="nav">Most Viewed</a>
                  <a href="#">Most Discussed</a><a href="#">Top Favorites</a>
                </div>
                ${feed.slice(0, 8).map(featuredEntry).join('')}
              </div>
            </td>
            <td class="tt07-home-right">
              ${loginBox}
              ${categoryBox}
              <div class="tt07-plainbox">
                <h3 class="tt07-h3">Most Viewed</h3>
                ${feed.slice(0, 5).map((video) => `<div class="tt07-side-item"><a href="${h(video.url)}" data-tt-action="nav">${h(video.title)}</a>
                  <span>${h(views(video.views))} views</span></div>`).join('')}
              </div>
            </td>
          </tr></table>`;
      }
    }

    return `<div class="tt07-page tt07-y${year}">${masthead}<div class="tt07-body">${body}</div>${footer}</div>`;
  };

  window.TimetravelEras['2007'] = { year: 2007, label: '2005–2007 Classic', render };
})();
