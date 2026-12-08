/* Single source of truth for the retro YouTube era matrix.
 *
 * The six raw-template eras are the layouts harvested from Wayback id_ captures.
 * Player skins additionally cover the 2010/2012 boundary years inherited from
 * the neighbouring layouts. Everything is declarative so the server, the slot
 * binder generator and verification all agree on one matrix.
 */
export const ERAS = [
  {
    year: 2005,
    label: '2005 Early YouTube',
    layout: '2005',
    skin: '2005–2006 gray bevel',
    player: { width: 450, height: 370, stageWidth: 448, stageHeight: 338, tray: 30, controls: ['play', 'seek', 'time', 'mute', 'volume', 'fullscreen'] },
  },
  {
    year: 2006,
    label: '2006 Early YouTube',
    layout: '2006',
    skin: '2005–2006 gray bevel',
    player: { width: 450, height: 370, stageWidth: 448, stageHeight: 338, tray: 30, controls: ['play', 'seek', 'time', 'mute', 'volume', 'fullscreen'] },
  },
  {
    year: 2007,
    label: '2007 Broadcast Yourself',
    layout: '2007',
    skin: '2007–2008 silver gloss + red scrub bar',
    player: { width: 450, height: 370, stageWidth: 448, stageHeight: 338, tray: 30, controls: ['play', 'seek', 'time', 'mute', 'volume', 'fullscreen'] },
  },
  {
    year: 2008,
    label: '2008 Classic Watch',
    layout: '2008',
    skin: '2007–2008 silver gloss + red scrub bar',
    player: { width: 480, height: 400, stageWidth: 478, stageHeight: 368, tray: 30, controls: ['play', 'seek', 'time', 'mute', 'volume', 'fullscreen', 'quality'] },
  },
  {
    year: 2009,
    label: '2009 Classic Watch',
    layout: '2009',
    skin: '2009–2010 dark metallic bar',
    player: { width: 640, height: 514, stageWidth: 640, stageHeight: 480, tray: 34, controls: ['play', 'seek', 'time', 'mute', 'volume', 'fullscreen', 'quality', 'cc'] },
  },
  {
    year: 2011,
    label: '2011 Cosmic Panda',
    layout: '2011',
    skin: '2011–2012 Cosmic Panda dark theater bar',
    player: { width: 854, height: 514, stageWidth: 854, stageHeight: 480, tray: 34, controls: ['play', 'seek', 'time', 'mute', 'volume', 'fullscreen', 'quality', 'cc', 'wide'] },
  },
];

export const PLAYER_SKINS = [
  { id: 'bevel', years: [2005, 2006], label: '2005–2006 gray bevel', progress: '#cc181e' },
  { id: 'gloss', years: [2007, 2008], label: '2007–2008 silver gloss + red scrub bar', progress: '#cc181e' },
  { id: 'metallic', years: [2009, 2010], label: '2009–2010 dark metallic bar', progress: '#cc181e' },
  { id: 'cosmic', years: [2011, 2012], label: '2011–2012 Cosmic Panda dark theater bar', progress: '#c95145' },
];

export const YEARS = ERAS.map((era) => era.year);
export const MODES = ['live', 'period'];

export function eraFor(year) {
  const wanted = Number(year);
  return ERAS.find((era) => era.year === wanted) || ERAS[0];
}

export function skinFor(year) {
  const wanted = Number(year);
  return PLAYER_SKINS.find((skin) => skin.years.includes(wanted)) || PLAYER_SKINS[0];
}

export function normalizeYear(year) {
  const wanted = Number(year);
  return YEARS.includes(wanted) ? wanted : 2005;
}

export function normalizeMode(mode) {
  return mode === 'period' ? 'period' : 'live';
}

/* DOM selectors for the exact archived cards of each era. The binder only
 * writes into nodes that already exist in the saved id_ template. */
export const SLOT_SELECTORS = {
  2005: {
    entries: '.moduleFeatured, .moduleEntry',
    title: '.moduleFeaturedTitle, .moduleEntryTitle a, .vtitlelink a',
    thumb: 'img.moduleFeaturedThumb, img.moduleEntryThumb, img',
    link: 'a[href*="v="]',
    description: '.moduleEntryDescription, .video-description',
    views: '.moduleEntryDetails, .video-view-count, .view-count',
    rating: 'nobr, .rating, .ratingVS, .video-rating-grid',
    channel: '.moduleEntryTags a, .video-username, a[href^="/user/"]',
    watchTitle: '#video_title',
    watchComments: '.commentEntry',
    watchRelated: '#side_results .vWatchEntry',
    watchRating: '#ratingDiv nobr, .rating, .video-rating-grid',
    watchViews: '#statsDiv .statVal, .video-view-count, .view-count, .stat',
    commentText: '.commentBody, .comment-text, .comment-body',
    relatedTitle: '.title a, .vtitle a, .vtitlelink, .video-title a, a.video-title-link',
    relatedThumb: 'img.vimgSm, img.video-thumb, img',
  },
  2006: {
    entries: '.moduleEntry',
    title: '.moduleEntryTitle a, .vtitlelink a',
    thumb: 'img.moduleEntryThumb, img',
    link: 'a[href*="v="]',
    description: '.moduleEntryDescription',
    views: '.moduleEntryDetails',
    rating: 'nobr, .rating, .ratingVS',
    channel: '.moduleEntryTags a, a[href^="/user/"]',
    watchTitle: '#video_title',
    watchComments: '.commentEntry',
    watchRelated: '#side_results .vWatchEntry, .vWatchEntry',
    watchRating: '#ratingDiv nobr, .rating',
    watchViews: '#statsDiv .statVal, .view-count, .stat',
    commentText: '.commentBody, .comment-text',
    relatedTitle: '.title a, .vtitle a, .vtitlelink',
    relatedThumb: 'img.vimgSm, img',
  },
  2007: {
    entries: '.vEntry, .v80hEntry',
    title: '.vtitle a, .vtitlelink, a.vtitlelink',
    thumb: 'img.video-thumb, img',
    link: 'a[href*="v="]',
    description: '.vfacets, .video-description',
    views: '.vfacets, .view-count, .stat',
    rating: '.rating, .ratingVS, .video-rating-grid',
    channel: '.vfacets a, a[href^="/user/"]',
    watchTitle: '#video_title, h1.title, h1.watch-title',
    watchComments: '.commentEntry',
    watchRelated: '.vWatchEntry',
    watchRating: '#ratingDiv nobr, .rating',
    watchViews: '#statsDiv .statVal, .stat, .view-count',
    commentText: '.commentBody, .comment-text',
    relatedTitle: '.title a, .vtitle a, .vtitlelink',
    relatedThumb: 'img.vimgSm, img.video-thumb, img',
  },
  2008: {
    entries: '.vEntry, .video-entry, .v80hEntry',
    title: '.vtitlelink a, a.vtitlelink, .vtitle a',
    thumb: 'img.video-thumb, img',
    link: 'a[href*="v="]',
    description: '.video-description, .vfacets',
    views: '.vfacets, .video-view-count, .view-count',
    rating: '.rating, .ratingVS, .video-rating-grid, .video-thumb-duration-rating',
    channel: '.vfacets a, .video-username, a[href^="/user/"]',
    watchTitle: '#video_title, h1.title, h1.watch-title, #watch-vid-title div, #watch-vid-title h1',
    watchComments: '.watch-comment-entry, .commentEntry',
    watchRelated: '.watch-discoverbox-entry, .video-entry',
    watchRating: '.rating, .video-rating-grid, .watch-comment-voting',
    watchViews: '.video-view-count, .view-count, .stat, #statsDiv .statVal',
    commentText: '.comment-text, .comment-body, .commentBody',
    relatedTitle: '.vtitlelink, .video-title a, .title a, a[href*="v="]',
    relatedThumb: 'img.video-thumb, img.watch-discoverbox-thumb, img',
  },
  2009: {
    entries: '.video-entry, .v120WideEntry',
    title: '.video-title a, a.video-title, .video-short-title, .video-long-title',
    thumb: 'img.video-thumb, img.video-thumb-120, img',
    link: 'a[href*="v="]',
    description: '.video-description, .video-facets',
    views: '.video-view-count, .video-facets',
    rating: '.ratingVS, .video-rating-grid, .video-rating-list',
    channel: '.video-username, .video-facets a',
    watchTitle: '#video_title, h1.title, h1.watch-title, .watch-title, #watch-vid-title h1, #watch-vid-title div',
    watchComments: '.watch-comment-entry, .commentEntry',
    watchRelated: '.video-entry, .v90WideEntry',
    watchRating: '.ratingVS, .video-rating-grid, .watch-comment-voting',
    watchViews: '.video-view-count, .view-count, .stat',
    commentText: '.comment-text, .comment-body, .commentBody',
    relatedTitle: '.video-title a, .video-mini-title a, a[href*="v="]',
    relatedThumb: 'img.video-thumb, img.video-thumb-90, img',
  },
  2011: {
    entries: '.video-list-item, .video-entry, .feedmodule-entry',
    title: '.video-title, .feed-item-title a, a.video-list-item-link',
    thumb: 'img.video-thumb, img.ux-thumb, img',
    link: 'a[href*="v="]',
    description: '.video-description, .video-actions',
    views: '.view-count, .stat, .video-view-count',
    rating: '.rating, .ratingVS, .stat, .comments-rating-positive',
    channel: '.yt-user-name, .stat a, a[href^="/user/"]',
    watchTitle: '#video_title, h1.title, h1.watch-title, .watch-title',
    watchComments: '.comment, .comment-text, .watch-comment-entry',
    watchRelated: '.video-list-item, .video-entry',
    watchRating: '.rating, .ratingVS, .comments-rating-positive, .stat',
    watchViews: '.view-count, .stat, .video-view-count',
    commentText: '.comment-text, .comment-body, .commentBody',
    relatedTitle: '.title a, .video-title, a.video-list-item-link',
    relatedThumb: 'img.video-thumb, img.ux-thumb, img',
  },
};
