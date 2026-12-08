/* Content-piping backend for the multi-era retro YouTube server.
 *
 * Live data comes from Piped API instances with failover and a short in-memory
 * cache. When an instance is unreachable (common in offline/lab runs) the exact
 * values harvested from that era's Wayback id_ pages are used instead, so every
 * era's DOM slots are always populated. No Wayback request is ever made here.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SEED = JSON.parse(fs.readFileSync(path.join(HERE, 'seed_data.json'), 'utf8'));
const seedCache = new Map([[2005, SEED]]);

const DEFAULT_INSTANCES = [
  'https://pipedapi.ducks.party',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.reallyaweso.me',
  'https://pipedapi.leptons.xyz',
];
const INSTANCES = (process.env.PIPED_INSTANCES || DEFAULT_INSTANCES.join(','))
  .split(',').map((value) => value.trim().replace(/\/$/, '')).filter(Boolean);
const TTL = Number(process.env.PIPED_CACHE_TTL_MS || 5 * 60 * 1000);
const cache = new Map();

function cached(key, producer) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  return producer();
}

async function piped(endpoint) {
  return cached(`piped:${endpoint}`, async () => {
    let result = null;
    for (const instance of INSTANCES) {
      try {
        const response = await fetch(`${instance}${endpoint}`, {
          headers: { Accept: 'application/json', 'User-Agent': 'TimetravelRetroPiped/2.0' },
          signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) continue;
        const data = await response.json();
        if (data && typeof data === 'object') {
          result = { data, instance };
          break;
        }
      } catch { /* try the next instance */ }
    }
    // Cache misses briefly too: offline lab runs must not re-walk every instance
    // for each thumbnail request on a replayed page.
    cache.set(`piped:${endpoint}`, { at: Date.now() - (TTL - 30000), value: result });
    return result;
  });
}

const num = (value) => {
  const n = Number(String(value ?? 0).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const text = (value, fallback = '') => String(value ?? fallback).trim();

export function options(input = {}) {
  if (typeof input === 'number' || typeof input === 'string') input = { year: input };
  const year = Number(input.year) || 2005;
  const mode = input.mode === 'period' ? 'period' : 'live';
  return { year, mode };
}

export function seedFor(year) {
  const resolved = Number(year) || 2005;
  if (!seedCache.has(resolved)) {
    try {
      seedCache.set(resolved, JSON.parse(fs.readFileSync(path.join(HERE, `seed_data_${resolved}.json`), 'utf8')));
    } catch {
      seedCache.set(resolved, SEED);
    }
  }
  return seedCache.get(resolved);
}

function duration(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const seconds = Math.max(0, Math.floor(value));
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }
  return text(value, '00:00');
}

function normalizeVideo(raw, index = 0, year = 2005) {
  if (!raw) return null;
  const id = text(raw.id || raw.videoId || raw.url?.split('v=')[1]);
  if (!id) return null;
  const tags = Array.isArray(raw.tags) ? raw.tags.map((tag) => text(tag)).filter(Boolean) : [];
  return {
    id,
    title: text(raw.title, 'Untitled'),
    description: text(raw.description || raw.shortDescription, ''),
    thumbnail: text(raw.thumbnailUrl || (typeof raw.thumbnail === 'string' ? raw.thumbnail : ''), `/api/thumbnail?id=${id}&year=${year}`),
    channel: text(raw.uploaderName || raw.channelName || raw.uploader, 'youtube'),
    tags: tags.length ? tags.slice(0, 12) : ['video', 'youtube'],
    channels: (Array.isArray(raw.channels) ? raw.channels : []).map((c) => text(c)).filter(Boolean),
    runtime: duration(raw.duration),
    views: num(raw.views),
    comments: num(raw.comments),
    ratingCount: num(raw.likes ?? raw.ratingCount),
    rating: raw.rating !== undefined ? Math.max(0, Math.min(5, num(raw.rating))) : 4,
    uploaded: text(raw.uploadDate || raw.uploadedDate || raw.uploaded, String(year)),
    index,
  };
}

function seedVideo(entry, index = 0, year = 2005) {
  return { ...entry, thumbnail: `/api/thumbnail?id=${entry.id}&year=${year}`, index };
}

function feedFrom(source, year = 2005) {
  if (!Array.isArray(source)) return [];
  return source.map((item, index) => normalizeVideo(item, index, year)).filter(Boolean);
}

function periodVideos(videos, year) {
  const filtered = videos.filter((video) => {
    const stamp = String(video.uploaded || '');
    const match = stamp.match(/\b(19|20)\d{2}\b/);
    return !match || Number(match[0]) <= year;
  });
  return filtered.length ? filtered : videos;
}

function archiveHome(year) {
  const seed = seedFor(year);
  return {
    source: `archive-${year}-wayback-id_`,
    videos: periodVideos(seed.home.featured.slice(0, 10).map((entry, i) => seedVideo(entry, i, year)), year),
    recentTags: seed.home.recentTags,
    onlineUsers: seed.home.onlineUsers,
  };
}

function archiveWatch(id, year) {
  const seed = seedFor(year);
  const base = id === seed.watch.id ? seed.watch : {
    ...seed.watch, id, title: `Video ${id}`, description: '', related: seed.watch.related, commentsList: seed.watch.commentsList,
  };
  return {
    source: `archive-${year}-wayback-id_`,
    video: { ...base, thumbnail: `/api/thumbnail?id=${id}&year=${year}`, tags: base.tags || [], channels: [] },
    related: periodVideos(base.related.map((entry, i) => seedVideo(entry, i, year)), year),
    comments: base.commentsList || [],
    streams: [],
  };
}

export async function getHome(input = {}) {
  const { year, mode } = options(input);
  if (mode === 'period') return archiveHome(year);

  const live = await piped('/trending?region=US');
  const items = live ? feedFrom(Array.isArray(live.data) ? live.data : live.data.items, year) : [];
  if (items.length) {
    const liveTags = [...new Set(items.flatMap((item) => item.tags))];
    // Trending responses rarely carry tags; top up with the period tag cloud
    // so the archived "Recent Tags" slot stays visually faithful.
    const tags = [...new Set([...liveTags, ...seedFor(year).home.recentTags])].slice(0, 52);
    return {
      source: `piped:${live.instance}`,
      videos: items.slice(0, 10),
      recentTags: tags,
      onlineUsers: [...new Set([...items.map((item) => item.channel), ...seedFor(year).home.onlineUsers])].slice(0, 5),
    };
  }
  return archiveHome(year);
}

export async function getWatch(requestedId, input = {}) {
  const { year, mode } = options(input);
  const id = text(requestedId, seedFor(year).watch.id || SEED.watch.id);
  if (mode === 'period') return archiveWatch(id, year);

  const live = await piped(`/streams/${encodeURIComponent(id)}`);
  if (live?.data?.title) {
    const video = normalizeVideo(live.data, 0, year) || { id, title: text(live.data.title), thumbnail: `/api/thumbnail?id=${id}&year=${year}` };
    const related = feedFrom(live.data.relatedStreams, year).slice(0, 20);
    const comments = Array.isArray(live.data.comments)
      ? live.data.comments.map((c) => ({ author: text(c.author), text: text(c.content || c.comment), age: text(c.publishedText || c.uploadDate) })).filter((c) => c.text)
      : [];
    const commentFeed = comments.length ? comments : await getComments(id);
    return {
      source: `piped:${live.instance}`,
      video: { ...video, description: text(live.data.description, ''), channels: [] },
      related: related.length ? related : archiveWatch(id, year).related,
      comments: commentFeed.length ? commentFeed : archiveWatch(id, year).comments,
      streams: Array.isArray(live.data.videoStreams) ? live.data.videoStreams : [],
    };
  }
  return archiveWatch(id, year);
}

async function getComments(id) {
  const live = await piped(`/comments/${encodeURIComponent(id)}`);
  if (!live) return [];
  const list = Array.isArray(live.data) ? live.data : live.data.comments || [];
  return list.map((item) => ({
    author: text(item.author),
    text: text(item.content || item.comment),
    age: text(item.publishedText || item.uploadDate),
  })).filter((c) => c.text);
}

export async function getStreamUrl(requestedId, input = {}) {
  const { year } = options(input);
  const id = text(requestedId, SEED.watch.id);
  const watch = await getWatch(id, { ...options(input), mode: 'live' });
  const streams = watch.streams || [];
  const playable = streams.filter((stream) => stream?.url && !stream.videoOnly);
  const preferred = playable.find((stream) => /480p|720p/i.test(text(stream.quality)))
    || playable.find((stream) => /mp4/i.test(text(stream.format, stream.videoOnly ? 'hls' : 'mp4')))
    || playable[0];
  if (preferred?.url) return { url: preferred.url, source: watch.source };
  return { url: `/assets/${year}/sample_video.webm`, source: 'local-era-sample' };
}

export async function getThumbnailUrl(requestedId, input = {}) {
  const { year } = options(input);
  const id = text(requestedId, SEED.watch.id);
  for (const source of [seedFor(year), SEED]) {
    const archived = [...(source.home?.featured || []), ...(source.watch?.related || [])].find((video) => video.id === id);
    if (archived?.thumbnail?.startsWith('/assets/')) {
      return { url: archived.thumbnail, source: `archive-${year}-wayback-id_` };
    }
  }
  return { url: `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`, source: 'youtube-cdn' };
}

export function health() {
  return {
    instances: INSTANCES,
    cacheKeys: cache.size,
    seedSource: SEED.home.source,
    seedWatch: SEED.watch.source,
    years: [...seedCache.keys()],
  };
}
