/* Era 2005 binder (byte-identical behavior to the original slots.js). */
/* Bind live Piped data into the exact DOM slots of the raw 2005 pages.
 * No layout tables, inline styles or class names are recreated: only text,
 * href/src values and repeated archival nodes are updated in place. */
(function () {
  'use strict';
  var data = window.TT_PIPED || {};
  var videos = Array.isArray(data.videos) ? data.videos : [];
  var related = Array.isArray(data.related) ? data.related : [];
  var tags = Array.isArray(data.recentTags) ? data.recentTags : [];
  var users = Array.isArray(data.onlineUsers) ? data.onlineUsers : [];
  var comments = Array.isArray(data.comments) ? data.comments : [];

  function all(selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); }
  function one(selector, root) { return (root || document).querySelector(selector); }
  function setText(node, value) { if (node) node.textContent = String(value == null ? '' : value); }
  function findTextNode(value) {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
    var node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue.replace(/\s+/g, ' ').trim() === value) return node;
    }
    return null;
  }
  function fmtNumber(n) { return Number(n || 0).toLocaleString('en-US'); }
  function hrefFor(id) { return '/watch?v=' + encodeURIComponent(id); }
  function thumbFor(video) {
    var id = encodeURIComponent(video && video.id || '');
    var src = video && video.thumbnail || '';
    // Pipe every remote thumbnail through the local proxy: it always answers
    // 200 (archived still or neutral fallback) and never leaves a broken image.
    return src.charAt(0) === '/' ? src : '/api/thumbnail?id=' + id;
  }
  function setImage(img, src, alt) {
    if (!img) return;
    img.src = src;
    if (alt !== undefined) img.alt = alt;
  }
  function setLink(anchor, href, label) {
    if (!anchor) return;
    anchor.href = href;
    if (label !== undefined) anchor.textContent = label;
  }
  function repeat(nodes, count, parent) {
    while (nodes.length < count && nodes.length) {
      var clone = nodes[nodes.length - 1].cloneNode(true);
      parent.appendChild(clone);
      nodes.push(clone);
    }
    return nodes;
  }
  function stars(nobr, rating, sample) {
    if (!nobr) return;
    var value = Math.max(0, Math.min(5, Number(rating) || 0));
    var small = sample && /star_sm/.test(sample.getAttribute('src') || '');
    var fullStar = small ? '/assets/2005/star_sm.gif' : '/assets/2005/star.gif';
    var halfStar = small ? '/assets/2005/star_sm_half.gif' : '/assets/2005/star.gif';
    var emptyStar = small ? '/assets/2005/star_sm_bg.gif' : '/assets/2005/star_bg.gif';
    var fragment = document.createDocumentFragment();
    for (var i = 0; i < 5; i += 1) {
      var img = sample ? sample.cloneNode(false) : document.createElement('img');
      img.src = value >= i + 1 ? fullStar : value > i ? halfStar : emptyStar;
      fragment.appendChild(img);
      fragment.appendChild(document.createTextNode('\n\t'));
    }
    nobr.textContent = '';
    nobr.appendChild(fragment);
  }

  function bindFeatured() {
    if (!videos.length) return;
    var marker = all('span').filter(function (node) { return /Today's Featured Videos/.test(node.textContent); })[0];
    if (!marker) return;
    var table = marker.closest('table');
    var entries = all('.moduleEntry', table);
    if (!entries.length) return;
    entries.forEach(function (entry, index) {
      var video = videos[index % videos.length];
      if (!video) return;
      var thumbLink = one('a[href]', one('td', entry));
      setLink(thumbLink, hrefFor(video.id));
      setImage(one('img.moduleEntryThumb', entry), thumbFor(video), video.title);
      var titleLink = one('.moduleEntryTitle a', entry);
      setLink(titleLink, hrefFor(video.id), video.title);
      setText(one('.moduleEntryDescription', entry), video.description || '');
      var tagRows = all('.moduleEntryTags', entry);
      if (tagRows[0]) {
        tagRows[0].innerHTML = 'Tags //  ' + (video.tags || []).map(function (tag) {
          return '<a href="/results?search=' + encodeURIComponent(tag) + '">' + escapeHtml(tag) + '</a>';
        }).join(' : ');
      }
      if (tagRows[1]) {
        var channels = (video.channels && video.channels.length ? video.channels : [video.channel]).filter(Boolean);
        tagRows[1].innerHTML = 'Channels // ' + channels.map(function (channel) {
          return '<a href="/channels_portal.php">' + escapeHtml(channel) + '</a>';
        }).join(' : ');
      }
      var details = all('.moduleEntryDetails', entry);
      if (details[0]) {
        details[0].innerHTML = 'Added: ' + escapeHtml(video.uploaded || '2005') + ' by <a href="/profile?user=' + encodeURIComponent(video.channel || 'youtube') + '">' + escapeHtml(video.channel || 'youtube') + '</a>';
      }
      if (details[1]) {
        setText(details[1], 'Runtime: ' + (video.runtime || '00:00') + ' | Views: ' + fmtNumber(video.views)
          + ' | Comments: ' + fmtNumber(video.comments));
      }
      var nobr = one('nobr', entry);
      if (nobr) {
        var sample = one('img', nobr);
        stars(nobr, video.rating, sample);
        var count = nobr.nextElementSibling;
        if (count && count.tagName === 'SPAN') setText(count, '(' + fmtNumber(video.ratingCount) + ' ratings)');
      }
    });
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function bindRecentTags() {
    if (!tags.length) return;
    var node = findTextNode('Recent Tags:');
    if (!node) return;
    var container = node.parentElement.nextElementSibling;
    if (!container) return;
    var anchors = all('a[href^="/results?search="]', container);
    if (!anchors.length) return;
    anchors = repeat(anchors, tags.length, container);
    anchors.forEach(function (anchor, index) {
      if (index >= tags.length) { anchor.style.display = 'none'; return; }
      anchor.style.display = '';
      anchor.style.fontSize = index % 3 === 1 ? '17px' : '12px';
      setLink(anchor, '/results?search=' + encodeURIComponent(tags[index]), tags[index]);
    });
  }

  function bindOnlineUsers() {
    if (!users.length) return;
    var node = findTextNode('Last 5 users online...');
    if (!node) return;
    var table = node.parentElement.closest('table');
    if (!table) return;
    var boldDivs = all('div', table).filter(function (div) {
      return /font-weight:\s*bold/i.test(div.getAttribute('style') || '') && one('a[href^="/profile?user="]', div);
    });
    if (!boldDivs.length) return;
    var pairs = boldDivs.map(function (div) { return [div, div.nextElementSibling]; });
    pairs = repeat(pairs, Math.min(5, users.length), pairs[0][0].parentNode);
    pairs.forEach(function (pair, index) {
      if (index >= users.length) return;
      var name = users[index];
      var label = typeof name === 'string' ? name : name.channel || name.name || 'viewer';
      setLink(one('a', pair[0]), '/profile?user=' + encodeURIComponent(label), label);
      var counts = all('a', pair[1]);
      if (counts.length >= 3) {
        counts.forEach(function (anchor) {
          setLink(anchor, anchor.getAttribute('href'), '0');
        });
      }
    });
  }

  function bindWatch() {
    var video = data.video || {};
    if (video.id && one('#video_title')) setText(one('#video_title'), video.title);
    var keywords = one('meta[name="keywords"]');
    if (keywords && video.tags && video.tags.length) keywords.content = video.tags.join(', ');

    var ratingDiv = one('#ratingDiv');
    if (ratingDiv) {
      var nobr = one('nobr', ratingDiv);
      if (nobr) stars(nobr, video.rating, one('img', nobr));
      all('div.rating', ratingDiv).forEach(function (div) {
        if (/ratings/.test(div.textContent)) setText(div, fmtNumber(video.ratingCount) + ' ratings');
      });
    }

    var stats = all('#statsDiv .statVal');
    if (stats.length >= 2) {
      setText(stats[0], fmtNumber(video.views));
      setText(stats[1], fmtNumber(video.comments));
      if (stats[2]) setText(stats[2], '0');
    }
    var largeText = all('b.largeText').filter(function (node) { return /Text Comments/.test(node.textContent); })[0];
    if (largeText) setText(largeText, 'Text Comments (' + fmtNumber(video.comments) + ')');
    var viewAll = all('a').filter(function (node) { return /View all \d+ comments/.test(node.textContent); })[0];
    if (viewAll) setText(viewAll, 'View all ' + fmtNumber(video.comments) + ' comments');

    var commentHost = one('#recent_comments');
    if (commentHost && comments.length) {
      var entries = all('.commentEntry', commentHost);
      entries = repeat(entries, Math.min(8, comments.length), commentHost);
      entries.forEach(function (entry, index) {
        if (index >= comments.length) return;
        var comment = comments[index];
        setLink(one('.commentHead b a', entry), '/user/' + encodeURIComponent(comment.author || 'viewer'), comment.author);
        setText(one('.commentHead .smallText', entry), ' (' + (comment.age || '2005') + ') ');
        setText(one('.commentBody', entry), comment.text);
      });
    }

    var side = one('#side_results');
    if (side && related.length) {
      var entries = all('.vWatchEntry', side);
      entries = repeat(entries, Math.min(20, related.length), side);
      entries.forEach(function (entry, index) {
        if (index >= related.length) return;
        var item = related[index];
        var href = hrefFor(item.id);
        var thumbAnchor = one('.img a', entry);
        setLink(thumbAnchor, href);
        setImage(one('img.vimgSm', entry), thumbFor(item), item.title);
        var titleAnchor = one('.title a', entry);
        setLink(titleAnchor, href, item.title);
        setText(one('.runtime', entry), item.runtime || '00:00');
        var from = all('.facets a', entry)[0];
        setLink(from, '/user/' + encodeURIComponent(item.channel || 'youtube'), item.channel);
        var views = all('.facets', entry)[0];
        var grayViews = all('span.grayText', views).filter(function (span) { return /Views:/.test(span.textContent); })[0];
        if (grayViews) grayViews.nextSibling.nodeValue = ' ' + fmtNumber(item.views);
      });
    }
  }

  /* Archived ad/thumbnail hosts are long gone; keep zero broken images. */
  function guardExternalImages() {
    document.addEventListener('error', function (event) {
      var target = event.target;
      if (target && target.tagName === 'IMG' && /^https?:/i.test(target.src)) {
        target.src = '/assets/2005/thumb_placeholder.gif';
      }
    }, true);
  }

  function boot() {
    guardExternalImages();
    if (data.page === 'home') {
      bindFeatured();
      bindRecentTags();
      bindOnlineUsers();
    } else if (data.page === 'watch') {
      bindWatch();
    }
    document.documentElement.setAttribute('data-tt-bound', data.page || 'unknown');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
}());
