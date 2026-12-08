/* Self-contained classic HTML5 player for every retro era: no Flash, no YouTube JS.
 * The chrome is year-matched by the CSS linked in server.mjs; this controller
 * wires the same media element for play/pause, seek, volume, quality, CC, wide
 * playback and fullscreen in every era. */
(function () {
  'use strict';
  var player = one('#playerDiv');
  var video = one('#tt-video');
  if (!player || !video) return;

  function one(selector, root) { return (root || document).querySelector(selector); }
  var root = document.documentElement;
  var year = Number(player.getAttribute('data-tt-year') || root.getAttribute('data-tt-year') || 2005);
  var skin = player.getAttribute('data-tt-skin') || root.getAttribute('data-tt-player-skin') || 'bevel';
  var play = one('#tt-play', player);
  var seek = one('#tt-seek', player);
  var time = one('#tt-time', player);
  var mute = one('#tt-mute', player);
  var volume = one('#tt-volume', player);
  var full = one('#tt-fullscreen', player);
  var layer = one('#tt-click-layer', player);
  var quality = one('#tt-quality', player);
  var cc = one('#tt-cc', player);
  var wide = one('#tt-wide', player);
  var userSeeking = false;

  function clock(seconds) {
    if (!isFinite(seconds) || seconds < 0) seconds = 0;
    var value = Math.floor(seconds);
    return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0');
  }

  function paintRange(input) {
    var min = Number(input.min || 0);
    var max = Number(input.max || 100);
    var percent = max === min ? 0 : ((Number(input.value) - min) / (max - min)) * 100;
    input.style.setProperty('--tt-progress', percent.toFixed(2) + '%');
  }

  function setText(node, value) { if (node) node.textContent = value; }

  function sync() {
    var duration = video.duration || 0;
    var ratio = duration ? video.currentTime / duration : 0;
    if (!userSeeking) seek.value = String(Math.round(ratio * 1000));
    paintRange(seek);
    setText(time, clock(video.currentTime) + ' / ' + clock(duration));
    setText(play, video.paused || video.ended ? '\u25B6' : '\u275A\u275A');
    mute.textContent = video.muted || video.volume === 0 ? 'UNMUTE' : 'MUTE';
    volume.value = String(Math.round((video.muted ? 0 : video.volume) * 100));
    paintRange(volume);
  }

  function toggle() {
    if (video.paused || video.ended) {
      var result = video.play();
      if (result && typeof result.catch === 'function') result.catch(function () { /* autoplay policy */ });
    } else video.pause();
  }

  play.addEventListener('click', toggle);
  layer.addEventListener('click', toggle);
  layer.addEventListener('dblclick', function () { player.requestFullscreen && player.requestFullscreen(); });
  seek.addEventListener('input', function () {
    if (video.duration) video.currentTime = (Number(seek.value) / 1000) * video.duration;
    userSeeking = true;
    paintRange(seek);
    // Keep the user's scrub position until media time catches up; streams
    // without a finite duration still show a working, responsive seek bar.
    setTimeout(function () { userSeeking = false; sync(); }, 250);
  });
  volume.addEventListener('input', function () {
    video.volume = Math.max(0, Math.min(1, Number(volume.value) / 100));
    video.muted = video.volume === 0;
    sync();
  });
  mute.addEventListener('click', function () { video.muted = !video.muted; sync(); });
  full.addEventListener('click', function () {
    if (document.fullscreenElement) document.exitFullscreen && document.exitFullscreen();
    else if (player.requestFullscreen) player.requestFullscreen();
  });

  if (quality) {
    var tiers = year === 2008 ? ['HQ', 'SD'] : ['HD', 'HQ', 'SD'];
    var index = Math.max(0, tiers.indexOf(year === 2008 ? 'HQ' : 'HD'));
    function paintQuality() {
      setText(quality, tiers[index]);
      quality.setAttribute('data-quality', tiers[index]);
      player.setAttribute('data-tt-quality', tiers[index]);
    }
    quality.addEventListener('click', function () {
      index = (index + 1) % tiers.length;
      paintQuality();
      player.dispatchEvent(new CustomEvent('tt-quality-change', { detail: { quality: tiers[index] }, bubbles: true }));
    });
    paintQuality();
  }

  if (cc) {
    cc.addEventListener('click', function () {
      var enabled = player.getAttribute('data-tt-captions') !== 'on';
      player.setAttribute('data-tt-captions', enabled ? 'on' : 'off');
      cc.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    });
  }

  if (wide) {
    wide.addEventListener('click', function () {
      var enabled = !player.classList.contains('tt-wide-mode');
      player.classList.toggle('tt-wide-mode', enabled);
      wide.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    });
  }

  video.addEventListener('timeupdate', sync);
  video.addEventListener('loadedmetadata', sync);
  video.addEventListener('play', sync);
  video.addEventListener('pause', sync);
  video.addEventListener('volumechange', sync);
  video.volume = 0.8;
  paintRange(seek);
  paintRange(volume);
  sync();
  player.setAttribute('data-tt-player-ready', '1');
  player.setAttribute('data-tt-player-skin', skin);
  player.setAttribute('data-tt-player-year', String(year));
}());
