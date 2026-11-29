/**
 * Same-origin HTML preview for missing-alt images.
 * Re-fetches page HTML, rewrites base href so assets resolve, injects a
 * small locator script that scrolls to / highlights the matching <img>.
 */
import * as cheerio from 'cheerio';
import { fetchWithRedirects } from './analyzer.js';

const TARGET_SRC_MAX = 4096;

function escapeAttr(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeJsString(value) {
  return JSON.stringify(String(value || ''));
}

/**
 * Inject <base>, strip frame/CSP metas that would block our highlighter,
 * and append scroll+flash script for targetSrc.
 */
export function buildPagePreviewHtml(html, { baseHref, targetSrc }) {
  const $ = cheerio.load(html || '', { decodeEntities: false });

  $('meta[http-equiv]').each((_, el) => {
    const v = (($(el).attr('http-equiv') || '')).toLowerCase();
    if (v === 'content-security-policy' || v === 'x-frame-options') {
      $(el).remove();
    }
  });

  if (!$('head').length) {
    $.root().prepend('<head></head>');
  }
  $('base').remove();
  $('head').prepend(`<base href="${escapeAttr(baseHref)}">`);

  const styleAndScript = `
<style id="scu-img-preview-style">
@keyframes scu-img-flash {
  0% { outline-color: transparent; background-color: transparent; box-shadow: none; }
  12% { outline-color: rgba(245, 158, 11, 0.85); background-color: rgba(245, 158, 11, 0.12); box-shadow: 0 0 0 6px rgba(245, 158, 11, 0.2); }
  100% { outline-color: rgba(245, 158, 11, 0.35); background-color: transparent; box-shadow: none; }
}
.scu-img-highlight {
  outline: 3px solid rgba(245, 158, 11, 0.8) !important;
  outline-offset: 4px !important;
  border-radius: 2px;
  scroll-margin: 96px;
  animation: scu-img-flash 1.4s ease-out;
  position: relative;
  z-index: 2147483646 !important;
}
#scu-img-preview-banner {
  position: fixed; top: 12px; left: 50%; transform: translateX(-50%);
  z-index: 2147483647; max-width: min(520px, calc(100vw - 24px));
  padding: 10px 14px; border-radius: 8px; font: 13px/1.4 system-ui, sans-serif;
  background: #111; color: #f5f5f5; border: 1px solid rgba(245, 158, 11, 0.55);
  box-shadow: 0 8px 28px rgba(0,0,0,0.35); pointer-events: none;
}
#scu-img-preview-banner[data-kind="miss"] {
  border-color: rgba(239, 68, 68, 0.55);
}
</style>
<script id="scu-img-preview-script">
(function () {
  var TARGET = ${escapeJsString(targetSrc)};
  var BASE = ${escapeJsString(baseHref)};

  function absUrl(raw) {
    if (!raw) return '';
    try { return new URL(raw, BASE).href; } catch (e) { return String(raw); }
  }
  function stripQuery(href) {
    try {
      var u = new URL(href);
      u.search = '';
      u.hash = '';
      return u.href;
    } catch (e) {
      return String(href || '').split('#')[0].split('?')[0];
    }
  }
  function fileName(href) {
    try {
      var p = new URL(href).pathname;
      return decodeURIComponent(p.split('/').pop() || '');
    } catch (e) {
      var s = String(href || '').split('?')[0].split('#')[0];
      return decodeURIComponent(s.split('/').pop() || '');
    }
  }
  function pathKey(href) {
    try { return new URL(href).pathname; } catch (e) {
      return String(href || '').split('?')[0].split('#')[0];
    }
  }
  function imgCandidates(img) {
    var attrs = [
      img.getAttribute('src'),
      img.getAttribute('data-src'),
      img.getAttribute('data-lazy-src'),
      img.getAttribute('data-original'),
      img.getAttribute('data-url')
    ];
    var srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset') || '';
    if (srcset) {
      var first = srcset.split(',')[0].trim().split(/\\s+/)[0];
      if (first) attrs.push(first);
    }
    var out = [];
    for (var i = 0; i < attrs.length; i++) {
      if (attrs[i]) out.push(absUrl(attrs[i].trim()));
    }
    return out;
  }
  function scoreMatch(candidate, targetAbs) {
    if (!candidate || !targetAbs) return 0;
    if (candidate === targetAbs) return 100;
    if (stripQuery(candidate) === stripQuery(targetAbs)) return 90;
    if (pathKey(candidate) && pathKey(candidate) === pathKey(targetAbs)) return 80;
    var a = fileName(candidate);
    var b = fileName(targetAbs);
    if (a && b && a === b) return 60;
    return 0;
  }
  function findBestImg() {
    var targetAbs = absUrl(TARGET);
    if (!targetAbs || targetAbs.indexOf('data:') === 0) return null;
    var imgs = document.querySelectorAll('img');
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < imgs.length; i++) {
      var cands = imgCandidates(imgs[i]);
      for (var j = 0; j < cands.length; j++) {
        var s = scoreMatch(cands[j], targetAbs);
        if (s > bestScore) {
          bestScore = s;
          best = imgs[i];
        }
      }
    }
    return bestScore >= 60 ? best : null;
  }
  function showBanner(kind, text) {
    var el = document.getElementById('scu-img-preview-banner');
    if (!el) {
      el = document.createElement('div');
      el.id = 'scu-img-preview-banner';
      document.documentElement.appendChild(el);
    }
    el.dataset.kind = kind;
    el.textContent = text;
  }
  function notify(found) {
    try {
      parent.postMessage({ type: 'scu-img-preview', found: !!found }, '*');
    } catch (e) { /* ignore */ }
  }
  function run() {
    var img = findBestImg();
    if (!img) {
      showBanner('miss', 'Bild im HTML nicht gefunden (vermutlich lazy/JS-geladen).');
      notify(false);
      return;
    }
    img.classList.add('scu-img-highlight');
    try {
      img.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    } catch (e) {
      img.scrollIntoView(true);
    }
    showBanner('ok', 'Bild auf der Seite markiert');
    notify(true);
    setTimeout(function () {
      img.classList.remove('scu-img-highlight');
      var b = document.getElementById('scu-img-preview-banner');
      if (b) b.remove();
    }, 2200);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(run, 50); });
  } else {
    setTimeout(run, 50);
  }
})();
</script>`;

  if ($('body').length) {
    $('body').append(styleAndScript);
  } else {
    $.root().append(styleAndScript);
  }

  return $.html();
}

/**
 * Resolve auth from active crawl memory or Basic Authorization header.
 */
export function resolvePreviewAuth(authFromActive, authorizationHeader) {
  if (authFromActive && (authFromActive.username || authFromActive.password)) {
    return {
      username: String(authFromActive.username || ''),
      password: String(authFromActive.password || '')
    };
  }
  const h = String(authorizationHeader || '');
  if (/^Basic\s+/i.test(h)) {
    try {
      const decoded = Buffer.from(h.replace(/^Basic\s+/i, ''), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      if (idx >= 0) {
        return {
          username: decoded.slice(0, idx),
          password: decoded.slice(idx + 1)
        };
      }
    } catch {
      /* ignore malformed auth */
    }
  }
  return null;
}

/**
 * Fetch crawl page HTML and return rewritten preview document.
 * Only allows URLs that belong to the crawl (anti-SSRF).
 *
 * Response shape for callers:
 *   { ok: true, html, finalUrl, pageUrl }
 *   { ok: false, status, error }
 */
export async function createPagePreview({ crawl, pageUrl, targetSrc, auth }) {
  const rawUrl = String(pageUrl || '').trim();
  const rawTarget = String(targetSrc || '').trim().slice(0, TARGET_SRC_MAX);

  if (!rawUrl) {
    return { ok: false, status: 400, error: 'Query-Parameter url ist erforderlich.' };
  }
  if (!rawTarget) {
    return { ok: false, status: 400, error: 'Query-Parameter targetSrc ist erforderlich.' };
  }

  const page = (crawl.pages || []).find(
    (p) => p.url === rawUrl || p.finalUrl === rawUrl
  );
  if (!page) {
    return { ok: false, status: 404, error: 'Seite gehört nicht zu diesem Crawl.' };
  }

  const fetchUrl = page.finalUrl || page.url;
  let pageOrigin = '';
  try {
    pageOrigin = new URL(fetchUrl).origin;
  } catch {
    return { ok: false, status: 400, error: 'Ungültige Seiten-URL.' };
  }

  if (crawl.origin && pageOrigin !== crawl.origin) {
    // Allow same-host final URLs after redirect within crawl pages only (already checked membership)
  }

  const fetched = await fetchWithRedirects(fetchUrl, auth, 20000);
  if (fetched.error && !fetched.html) {
    return {
      ok: false,
      status: 502,
      error: `Seite konnte nicht geladen werden: ${fetched.error}`
    };
  }
  if (!fetched.html) {
    return {
      ok: false,
      status: 502,
      error: 'Antwort enthielt kein HTML (vermutlich kein HTML-Dokument).'
    };
  }
  if (fetched.finalStatus === 401 || fetched.finalStatus === 403) {
    return {
      ok: false,
      status: 502,
      error: `Zugriff verweigert (HTTP ${fetched.finalStatus}). Falls die Seite Passwortschutz hat, Auth erneut mitsenden.`
    };
  }
  if (fetched.finalStatus >= 400) {
    return {
      ok: false,
      status: 502,
      error: `Seite antwortete mit HTTP ${fetched.finalStatus}.`
    };
  }

  const baseHref = fetched.finalUrl || fetchUrl;
  const html = buildPagePreviewHtml(fetched.html, {
    baseHref,
    targetSrc: rawTarget
  });

  return {
    ok: true,
    html,
    finalUrl: baseHref,
    pageUrl: page.url
  };
}
