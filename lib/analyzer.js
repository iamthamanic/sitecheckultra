import { Parser } from 'htmlparser2';
import {
  formatHttpStatusError,
  formatNetworkError,
  formatNonHtmlError,
  formatRedirectLoopError,
  humanizeCrawlErrorMessage
} from './crawl-error.js';
import { fastFetch } from './http-client.js';
import { scorePage } from './scorer.js';
import { buildAuthHeaders, canonicalCompareKey, normalizeUrl } from './sitemap.js';
import { detectTrackers } from './trackers.js';

const SPA_HINT_REGEX = /id=["'](?:root|app|__next|__nuxt)["']|data-reactroot|type=["']module["']|_next\/static|_nuxt\/|chunk|bundle/i;
const H_TAG_REGEX = /^h([1-9]\d*)$/i;
const WS_COLLAPSE_REGEX = /\s+/g;
// Link texts that give screen readers no clue about the destination (WCAG 2.2 SC 2.4.4)
const GENERIC_LINK_TEXT_REGEX = /^(hier|mehr|weiter|weiterlesen|mehr erfahren|mehr info|infos|info|details|click|klick|link|lesen|hier klicken|hier gehts|hier geht's|hier!\.?|mehr…|…|\*|→|»|>\s*$)$/i;
const TRACKING_PIXEL_SRC_REGEX = /(?:pixel|beacon|track(?:ing)?|analytics|spacer|1x1|transparent\.gif|blank\.gif)/i;
const IMAGE_URL_CAP = 80;
const DATA_URI_RE = /^data:/i;
const SKIP_IMAGE_SCHEME_RE = /^(?:javascript|blob|about):/i;

/** Split srcset / sourceset into raw URL candidates (ignore descriptors). */
export function parseSrcsetUrls(value = '') {
  const out = [];
  const raw = String(value || '').trim();
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const url = part.trim().split(/\s+/)[0];
    if (url) out.push(url);
  }
  return out;
}

function resolveImageCandidate(raw, baseUrl) {
  const src = String(raw || '').trim();
  if (!src || DATA_URI_RE.test(src) || SKIP_IMAGE_SCHEME_RE.test(src)) return null;
  try {
    const abs = new URL(src, baseUrl);
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return null;
    abs.hash = '';
    return abs.href;
  } catch {
    return null;
  }
}

/** WCAG 2.2 SC 1.1.1: images that need no descriptive alt (decorative / already labelled / tracking pixels). */
function isExemptFromAltRequirement(attribs, src = '') {
  const ariaHidden = (attribs['aria-hidden'] || '').toLowerCase();
  if (ariaHidden === 'true') return true;

  const role = (attribs.role || '').toLowerCase();
  if (role === 'presentation' || role === 'none') return true;

  if ((attribs['aria-label'] || '').trim() || (attribs['aria-labelledby'] || '').trim()) return true;

  const w = parseInt(attribs.width, 10);
  const h = parseInt(attribs.height, 10);
  if ((w === 0 || w === 1) && (h === 0 || h === 1)) return true;

  if (src && TRACKING_PIXEL_SRC_REGEX.test(src)) return true;

  return false;
}

export async function fetchWithRedirects(url, auth = null, timeoutMs = 25000, maxHops = 10) {
  const started = Date.now();
  const redirectChain = [];
  let currentUrl = url;
  const headers = buildAuthHeaders(auth);

  try {
    let response = null;
    for (let hop = 0; hop <= maxHops; hop++) {
      response = await fastFetch(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs)
      });

      const status = response.status;
      const location = response.headers.get('location');

      if (status >= 300 && status < 400 && location) {
        const nextUrl = new URL(location, currentUrl).toString();
        redirectChain.push({
          url: currentUrl,
          status,
          location: nextUrl
        });
        await response.body?.cancel().catch(() => {});

        // Last allowed hop still redirects → treat as redirect loop / too many hops
        if (hop >= maxHops) {
          return {
            initialUrl: url,
            finalUrl: currentUrl,
            initialStatus: redirectChain[0]?.status || status,
            finalStatus: 0,
            redirectChain,
            contentType: '',
            headers: {},
            html: '',
            responseTimeMs: Date.now() - started,
            error: formatRedirectLoopError(redirectChain.length)
          };
        }

        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    const finalStatus = response ? response.status : 0;
    const initialStatus = redirectChain.length > 0 ? redirectChain[0].status : finalStatus;
    const contentType = response?.headers.get('content-type') || '';

    const rawHeaders = {
      'x-robots-tag': response?.headers.get('x-robots-tag') || '',
      link: response?.headers.get('link') || '',
      'last-modified': response?.headers.get('last-modified') || '',
      'retry-after': response?.headers.get('retry-after') || ''
    };

    let html = '';
    let fetchError = null;
    if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml') || contentType === '') {
      html = await response.text();
    } else {
      await response.body?.cancel().catch(() => {});
      fetchError = formatNonHtmlError(contentType);
    }

    // Auth / forbidden without usable HTML → concrete HTTP reason
    if (!fetchError && (finalStatus === 401 || finalStatus === 403) && !html) {
      fetchError = formatHttpStatusError(finalStatus);
    }

    return {
      initialUrl: url,
      finalUrl: currentUrl,
      initialStatus,
      finalStatus,
      redirectChain,
      contentType,
      headers: rawHeaders,
      html,
      responseTimeMs: Date.now() - started,
      error: fetchError
    };
  } catch (err) {
    return {
      initialUrl: url,
      finalUrl: currentUrl,
      initialStatus: redirectChain.length > 0 ? redirectChain[0].status : 0,
      finalStatus: 0,
      redirectChain,
      contentType: '',
      headers: {},
      html: '',
      responseTimeMs: Date.now() - started,
      error: formatNetworkError(err, { timeoutMs }) || 'Netzwerkfehler'
    };
  }
}

const HEAD_FALLBACK_STATUSES = new Set([400, 403, 405, 406, 409, 410, 501]);

async function requestRedirectHop(currentUrl, headers, timeoutMs, method, readBody) {
  const response = await fastFetch(currentUrl, {
    method,
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs)
  });

  const status = response.status;
  const location = response.headers.get('location');
  const contentType = response.headers.get('content-type') || '';
  const rawHeaders = {
    'x-robots-tag': response.headers.get('x-robots-tag') || '',
    link: response.headers.get('link') || '',
    'last-modified': response.headers.get('last-modified') || '',
    'retry-after': response.headers.get('retry-after') || ''
  };

  let html = '';
  let error = null;
  if (readBody && (contentType.includes('text/html') || contentType.includes('application/xhtml+xml') || contentType === '')) {
    html = await response.text();
  } else {
    await response.body?.cancel().catch(() => {});
    if (readBody && contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      error = formatNonHtmlError(contentType);
    }
  }

  return {
    status,
    location,
    contentType,
    headers: rawHeaders,
    html,
    error
  };
}

/**
 * Lightweight redirect tracing for bulk redirect validation.
 * Follows manual redirects like the crawler, but avoids downloading HTML bodies
 * unless a HEAD response is unreliable and we need a GET fallback for correctness.
 */
export async function traceRedirectsLite(url, auth = null, timeoutMs = 12000, maxHops = 10) {
  const started = Date.now();
  const redirectChain = [];
  let currentUrl = url;
  const headers = buildAuthHeaders(auth);

  try {
    let responseMeta = null;
    for (let hop = 0; hop <= maxHops; hop++) {
      let method = 'HEAD';
      responseMeta = await requestRedirectHop(currentUrl, headers, timeoutMs, method, false);

      if (HEAD_FALLBACK_STATUSES.has(responseMeta.status)) {
        method = 'GET';
        responseMeta = await requestRedirectHop(currentUrl, headers, timeoutMs, method, false);
      }

      const { status, location } = responseMeta;
      if (status >= 300 && status < 400 && location) {
        const nextUrl = new URL(location, currentUrl).toString();
        redirectChain.push({
          url: currentUrl,
          status,
          location: nextUrl
        });

        if (hop >= maxHops) {
          return {
            initialUrl: url,
            finalUrl: currentUrl,
            initialStatus: redirectChain[0]?.status || status,
            finalStatus: 0,
            redirectChain,
            contentType: '',
            headers: responseMeta.headers || {},
            html: '',
            responseTimeMs: Date.now() - started,
            error: formatRedirectLoopError(redirectChain.length)
          };
        }

        currentUrl = nextUrl;
        continue;
      }

      break;
    }

    const finalStatus = responseMeta?.status || 0;
    const initialStatus = redirectChain.length > 0 ? redirectChain[0].status : finalStatus;
    let fetchError = responseMeta?.error || null;
    if (!fetchError && (finalStatus === 401 || finalStatus === 403)) {
      fetchError = formatHttpStatusError(finalStatus);
    }

    return {
      initialUrl: url,
      finalUrl: currentUrl,
      initialStatus,
      finalStatus,
      redirectChain,
      contentType: responseMeta?.contentType || '',
      headers: responseMeta?.headers || {},
      html: '',
      responseTimeMs: Date.now() - started,
      error: fetchError
    };
  } catch (err) {
    return {
      initialUrl: url,
      finalUrl: currentUrl,
      initialStatus: redirectChain.length > 0 ? redirectChain[0].status : 0,
      finalStatus: 0,
      redirectChain,
      contentType: '',
      headers: {},
      html: '',
      responseTimeMs: Date.now() - started,
      error: formatNetworkError(err, { timeoutMs }) || 'Netzwerkfehler'
    };
  }
}

export function needsJsRender(pageData, html) {
  if (!html || html.length < 50) return false;
  if (pageData.headingCounts?.total === 0 && pageData.wordCount < 30 && SPA_HINT_REGEX.test(html)) {
    return true;
  }
  if (pageData.headingCounts?.h1 === 0 && pageData.wordCount < 50 && SPA_HINT_REGEX.test(html)) {
    return true;
  }
  return false;
}

function parseRobotsDirectives(metaContents = [], xRobotsHeader = '') {
  const parts = [];
  for (let i = 0; i < metaContents.length; i++) {
    if (metaContents[i]) parts.push(metaContents[i]);
  }
  if (xRobotsHeader) parts.push(xRobotsHeader);
  if (parts.length === 0) {
    return { indexable: true, followable: true, raw: 'index, follow' };
  }

  const combined = parts.join(', ').toLowerCase();
  const tokens = combined.split(/[\s,;]+/);

  let indexable = true;
  let followable = true;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'none') {
      indexable = false;
      followable = false;
    } else if (t === 'noindex') {
      indexable = false;
    } else if (t === 'nofollow') {
      followable = false;
    }
  }

  return {
    indexable,
    followable,
    raw: parts.join(' | ')
  };
}

function extractLinkHeaderCanonical(linkHeader) {
  if (!linkHeader) return null;
  const match = linkHeader.match(/<([^>]+)>\s*;\s*rel=["']?canonical["']?/i);
  return match ? match[1].trim() : null;
}

function parseJsonLdBlocks(rawBlocks) {
  const schemas = [];
  const typeSet = new Set();

  for (let b = 0; b < rawBlocks.length; b++) {
    const rawText = rawBlocks[b].trim();
    if (!rawText) continue;
    try {
      const parsed = JSON.parse(rawText);
      const foundTypes = [];
      const collectTypes = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (let i = 0; i < node.length; i++) collectTypes(node[i]);
          return;
        }
        if (node['@type']) {
          const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
          for (let i = 0; i < types.length; i++) {
            const t = types[i];
            if (typeof t === 'string') {
              foundTypes.push(t);
              typeSet.add(t);
            }
          }
        }
        if (Array.isArray(node['@graph'])) {
          for (let i = 0; i < node['@graph'].length; i++) collectTypes(node['@graph'][i]);
        }
      };
      collectTypes(parsed);
      schemas.push({
        types: [...new Set(foundTypes)],
        raw: parsed,
        valid: true
      });
    } catch (err) {
      schemas.push({
        types: ['Ungültiges JSON-LD'],
        raw: rawText,
        valid: false,
        error: err.message
      });
    }
  }

  return { schemas, schemaTypes: [...typeSet] };
}

// Single-pass Zero-DOM SAX HTML Extractor (5x-10x faster than cheerio.load + CSS selectors!)
function parseHtmlSax(html, finalUrl, origin) {
  let title = '';
  let titleCaptured = false;
  let inTitle = false;
  let metaDescription = '';
  let lang = '';
  let viewport = '';
  let htmlCanonical = '';
  const robotsMetaContents = [];
  const og = { title: '', description: '', image: '', type: '' };

  // Depth counters for ignored subtrees
  let ignoreHeadingDepth = 0; // template, noscript
  let nonTextDepth = 0;       // script, style, noscript, template, svg
  let inBody = false;
  let wordCount = 0;

  // JSON-LD capture
  let inJsonLd = false;
  let currentJsonLd = '';
  const rawJsonLdBlocks = [];

  // Heading stack (supports arbitrary nesting & unlimited H1..H99 + ARIA role="heading")
  const headingStack = [];
  const headings = [];
  const headingCounts = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0, total: 0 };
  let maxHeadingLevel = 0;

  // Link capture
  const internalMap = new Map();
  const externalMap =  new Map();
  let activeLink = null;
  let activeLinkDepth = 0;

  /* Link-Kontext: die zuletzt gesehene Überschrift vor dem <a> ist die
   * Sektion, aus der der Link stammt (z. B. Button "Mehr erfahren" unter H2 "Preise"). */
  let currentSectionHeading = '';
  let currentSectionTag = '';

  // Scripts & Images
  const scriptSet = new Set();
  let imageCount = 0;
  const imagesMissingAlt = [];
  let srcsetImgCount = 0;
  const imageUrlSet = new Set();
  const addImageUrl = (raw) => {
    if (imageUrlSet.size >= IMAGE_URL_CAP) return;
    const abs = resolveImageCandidate(raw, finalUrl);
    if (abs) imageUrlSet.add(abs);
  };
  const addSrcsetUrls = (value) => {
    for (const u of parseSrcsetUrls(value)) addImageUrl(u);
  };
  let appleTouchIcon = false;
  let siteIcon = '';
  let siteLogo = '';
  let genericLinkTextCount = 0;

  // WCAG 2.2 HTML signals (static crawl – no browser a11y engine)
  let emptyAccessibleLinkCount = 0;
  let iframeMissingTitleCount = 0;
  let positiveTabindexCount = 0;
  let hasMainLandmark = false;
  // Stack for every <a href> (independent of URL-deduped link maps) to judge accessible names
  const a11yLinkStack = [];

  const countWordsInChunk = (txt) => {
    let inWord = false;
    for (let i = 0; i < txt.length; i++) {
      const ch = txt.charCodeAt(i);
      const isSpace = ch === 32 || ch === 10 || ch === 13 || ch === 9 || ch === 160;
      if (isSpace) {
        inWord = false;
      } else if (!inWord) {
        inWord = true;
        wordCount += 1;
      }
    }
  };

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        // Track ignored subtrees
        if (name === 'template' || name === 'noscript') {
          ignoreHeadingDepth += 1;
          nonTextDepth += 1;
        } else if (name === 'script' || name === 'style' || name === 'svg') {
          nonTextDepth += 1;
        }

        // WCAG 2.2: positive tabindex risks focus order (SC 2.4.3)
        if (attribs.tabindex !== undefined) {
          const ti = Number.parseInt(String(attribs.tabindex).trim(), 10);
          if (Number.isFinite(ti) && ti > 0) positiveTabindexCount += 1;
        }

        // WCAG 2.2: main landmark helps bypass blocks / structure (SC 1.3.1 / 2.4.1)
        if (!hasMainLandmark) {
          if (name === 'main') hasMainLandmark = true;
          else if ((attribs.role || '').toLowerCase() === 'main') hasMainLandmark = true;
        }

        // WCAG 2.2 SC 4.1.2: iframe needs accessible name (title / aria-label)
        if (name === 'iframe' || name === 'frame') {
          const iframeTitle = (attribs.title || '').trim();
          const iframeAria = (attribs['aria-label'] || '').trim();
          const iframeHidden = (attribs['aria-hidden'] || '').toLowerCase() === 'true';
          if (!iframeHidden && !iframeTitle && !iframeAria) iframeMissingTitleCount += 1;
        }

        if (name === 'html' && !lang && attribs.lang) {
          lang = attribs.lang.trim();
        } else if (name === 'body') {
          inBody = true;
        } else if (name === 'title' && !titleCaptured && nonTextDepth === 0) {
          inTitle = true;
        } else if (name === 'meta') {
          const content = attribs.content?.trim();
          if (content) {
            const mName = (attribs.name || '').toLowerCase();
            const mProp = (attribs.property || '').toLowerCase();
            if (mName === 'description' && !metaDescription) metaDescription = content;
            else if (mName === 'viewport' && !viewport) viewport = content;
            else if (mName === 'robots' || mName === 'googlebot') robotsMetaContents.push(content);
            else if (mProp === 'og:title' && !og.title) og.title = content;
            else if (mProp === 'og:description' && !og.description) og.description = content;
            else if (mProp === 'og:image' && !og.image) og.image = content;
            else if (mProp === 'og:type' && !og.type) og.type = content;
          }
        } else if (name === 'link') {
          const rel = (attribs.rel || '').toLowerCase().split(/\s+/);
          if (!htmlCanonical && rel.includes('canonical') && attribs.href) {
            htmlCanonical = attribs.href.trim();
          }
          if (rel.includes('apple-touch-icon') && attribs.href) {
            appleTouchIcon = true;
          }
          if (attribs.href && rel.some((r) => ['icon', 'shortcut', 'apple-touch-icon', 'apple-touch-icon-precomposed', 'mask-icon'].includes(r))) {
            try { siteIcon = new URL(attribs.href, finalUrl).href; } catch { /* Invalid asset URL: keep fallback. */ }
          }
        } else if (name === 'script') {
          const type = (attribs.type || '').toLowerCase();
          if (type === 'application/ld+json') {
            inJsonLd = true;
            currentJsonLd = '';
          } else if (attribs.src) {
            const src = attribs.src.trim();
            if (src) {
              try { scriptSet.add(new URL(src, finalUrl).toString()); } catch { scriptSet.add(src); }
            }
          }
        } else if (name === 'img') {
          imageCount += 1;
          const classAndId = `${attribs.class || ''} ${attribs.id || ''}`;
          if (!siteLogo && (/(?:^|[\s_-])logo(?:$|[\s_-])/i.test(classAndId) || /\blogo\b/i.test(attribs.alt || ''))) {
            const logoSrc = attribs.src || attribs['data-src'] || (attribs.srcset || '').split(',')[0].trim().split(/\s+/)[0];
            if (logoSrc) {
              try { siteLogo = new URL(logoSrc, finalUrl).href; } catch { /* Invalid asset URL: keep fallback. */ }
            }
          }
          if (attribs.srcset || attribs.sourceset) srcsetImgCount += 1;
          addImageUrl(attribs.src);
          addImageUrl(attribs['data-src']);
          addImageUrl(attribs['data-lazy-src']);
          addSrcsetUrls(attribs.srcset);
          addSrcsetUrls(attribs.sourceset);
          const alt = attribs.alt;
          const imgSrc = attribs.src || attribs['data-src'] || '';
          // WCAG 2.2 SC 1.1.1: only flag missing alt. Empty alt="" = decorative (OK).
          // Also skip when aria-hidden / presentation / aria-label cover the image, or 1×1 tracking pixels.
          if (alt === undefined && !isExemptFromAltRequirement(attribs, imgSrc)) {
            if (imagesMissingAlt.length < 50) {
              imagesMissingAlt.push({ src: imgSrc, reason: 'missing' });
            }
          }
          // Img alt / aria-label can provide the accessible name for a wrapping link (SC 2.4.4 / 4.1.2)
          if (a11yLinkStack.length > 0) {
            const linkTop = a11yLinkStack[a11yLinkStack.length - 1];
            if ((alt && alt.trim()) || (attribs['aria-label'] || '').trim()) {
              linkTop.hasImgName = true;
            }
          }
          // Fallback alt text for headings that wrap an <img>
          if (headingStack.length > 0 && alt && alt.trim()) {
            const top = headingStack[headingStack.length - 1];
            if (!top.fallback) top.fallback = alt.trim();
          }
        } else if (name === 'source') {
          // <picture><source srcset> and image-like <source src>
          addSrcsetUrls(attribs.srcset);
          addSrcsetUrls(attribs.sourceset);
          const type = (attribs.type || '').toLowerCase();
          if (!type || type.startsWith('image/')) addImageUrl(attribs.src);
        } else if (name === 'br') {
          if (headingStack.length > 0) {
            headingStack[headingStack.length - 1].text += ' ';
          }
        } else if (name === 'a' && attribs.href && ignoreHeadingDepth === 0) {
          const rawHref = attribs.href.trim();
          // WCAG 2.2: track every href link for empty accessible name (incl. #anchors)
          if (rawHref) {
            a11yLinkStack.push({
              depth: 1,
              text: '',
              ariaLabel: (attribs['aria-label'] || '').trim(),
              ariaLabelledby: (attribs['aria-labelledby'] || '').trim(),
              title: (attribs.title || '').trim(),
              hasImgName: false,
              ariaHidden: (attribs['aria-hidden'] || '').toLowerCase() === 'true'
            });
          }
          if (rawHref && rawHref.charCodeAt(0) !== 35 /* # */) {
            const lowerPrefix = rawHref.slice(0, 11).toLowerCase();
            if (!lowerPrefix.startsWith('mailto:') && !lowerPrefix.startsWith('tel:') && !lowerPrefix.startsWith('javascript:')) {
              const normalized = normalizeUrl(rawHref, finalUrl);
              if (normalized) {
                const isSameOrigin =
                  normalized.startsWith(origin) &&
                  (normalized.length === origin.length || normalized[origin.length] === '/' || normalized[origin.length] === '?');
                const nofollow = (attribs.rel || '').toLowerCase().includes('nofollow');
                const map = isSameOrigin ? internalMap : externalMap;
                if (!map.has(normalized)) {
                  const linkEntry = isSameOrigin
                    ? { url: normalized, path: normalized.slice(origin.length) || '/', text: '', nofollow, fromSection: currentSectionHeading, sectionTag: currentSectionTag }
                    : { url: normalized, host: '', text: '', nofollow, fromSection: currentSectionHeading, sectionTag: currentSectionTag };
                  if (!isSameOrigin) {
                    try { linkEntry.host = new URL(normalized).host; } catch { linkEntry.host = ''; }
                  }
                  map.set(normalized, linkEntry);
                  activeLink = linkEntry;
                  activeLinkDepth = 1;
                }
              }
            }
          }
        } else if (name === 'a') {
          if (activeLink) activeLinkDepth += 1;
          if (a11yLinkStack.length > 0) a11yLinkStack[a11yLinkStack.length - 1].depth += 1;
        }

        // Heading detection (unlimited H1..H99 + ARIA role="heading" aria-level="1..99")
        if (ignoreHeadingDepth === 0) {
          let level = 0;
          let isAria = false;
          const hm = H_TAG_REGEX.exec(name);
          if (hm) {
            level = Number(hm[1]);
          } else if (attribs.role === 'heading' && attribs['aria-level']) {
            const al = Number(attribs['aria-level']);
            if (Number.isInteger(al) && al >= 1 && al <= 99) {
              level = al;
              isAria = true;
            }
          }
          if (level >= 1) {
            headingStack.push({
              tagName: name,
              depth: 1,
              level,
              isAria,
              text: '',
              fallback: (attribs['aria-label'] || '').trim()
            });
          } else if (headingStack.length > 0) {
            const top = headingStack[headingStack.length - 1];
            if (name === top.tagName) top.depth += 1;
            if (!top.fallback && attribs['aria-label']) {
              top.fallback = attribs['aria-label'].trim();
            }
          }
        }
      },

      ontext(text) {
        if (inJsonLd) {
          currentJsonLd += text;
          return;
        }
        if (inTitle) {
          title += text;
        }
        if (nonTextDepth === 0) {
          if (inBody) countWordsInChunk(text);
          if (headingStack.length > 0) {
            for (let i = 0; i < headingStack.length; i++) {
              headingStack[i].text += text;
            }
          }
          if (activeLink && activeLink.text.length < 130) {
            activeLink.text += text;
          }
          if (a11yLinkStack.length > 0) {
            const linkTop = a11yLinkStack[a11yLinkStack.length - 1];
            if (linkTop.text.length < 130) linkTop.text += text;
          }
        }
      },

      onclosetag(name) {
        if (name === 'title' && inTitle) {
          inTitle = false;
          titleCaptured = true;
        } else if (name === 'body') {
          inBody = false;
        } else if (name === 'script' && inJsonLd) {
          inJsonLd = false;
          if (currentJsonLd) rawJsonLdBlocks.push(currentJsonLd);
          currentJsonLd = '';
        }

        if (name === 'a' && a11yLinkStack.length > 0) {
          const linkTop = a11yLinkStack[a11yLinkStack.length - 1];
          linkTop.depth -= 1;
          if (linkTop.depth <= 0) {
            a11yLinkStack.pop();
            const cleanText = linkTop.text.replace(WS_COLLAPSE_REGEX, ' ').trim();
            const hasName = Boolean(
              cleanText ||
              linkTop.ariaLabel ||
              linkTop.ariaLabelledby ||
              linkTop.title ||
              linkTop.hasImgName
            );
            if (!linkTop.ariaHidden && !hasName) emptyAccessibleLinkCount += 1;
          }
        }

        if (activeLink && name === 'a') {
          activeLinkDepth -= 1;
          if (activeLinkDepth <= 0) {
            activeLink.text = activeLink.text.replace(WS_COLLAPSE_REGEX, ' ').trim().slice(0, 120);
            if (GENERIC_LINK_TEXT_REGEX.test(activeLink.text)) {
              genericLinkTextCount += 1;
            }
            activeLink = null;
            activeLinkDepth = 0;
          }
        }

        if (headingStack.length > 0) {
          const top = headingStack[headingStack.length - 1];
          if (name === top.tagName) {
            top.depth -= 1;
            if (top.depth <= 0) {
              headingStack.pop();
              const cleanText = (top.text.replace(WS_COLLAPSE_REGEX, ' ').trim()) || top.fallback || '';
              const tagKey = `h${top.level}`;
              headings.push({
                level: top.level,
                tag: tagKey.toUpperCase(),
                text: cleanText,
                empty: cleanText.length === 0,
                aria: top.isAria
              });
              headingCounts[tagKey] = (headingCounts[tagKey] || 0) + 1;
              headingCounts.total += 1;
              if (top.level > maxHeadingLevel) maxHeadingLevel = top.level;
              /* Sektions-Kontext für Link-Herkunft: die zuletzt geschlossene
               * Überschrift mit Text ist die nächste Sektion über dem Link.
               * Leere H-Tags lassen den bisherigen Kontext bestehen. */
              if (cleanText && top.level <= 6) {
                currentSectionHeading = cleanText.slice(0, 120);
                currentSectionTag = tagKey;
              }
            }
          }
        }

        if (name === 'template' || name === 'noscript') {
          ignoreHeadingDepth = Math.max(0, ignoreHeadingDepth - 1);
          nonTextDepth = Math.max(0, nonTextDepth - 1);
        } else if (name === 'script' || name === 'style' || name === 'svg') {
          nonTextDepth = Math.max(0, nonTextDepth - 1);
        }
      }
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true }
  );

  parser.write(html);
  parser.end();

  // Compute heading audit issues
  const skippedLevels = [];
  let prevLevel = 0;
  let emptyCount = 0;
  let firstH1Text = '';

  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    if (h.empty) emptyCount += 1;
    if (!firstH1Text && h.level === 1 && !h.empty) firstH1Text = h.text;
    if (prevLevel > 0 && h.level > prevLevel + 1) {
      skippedLevels.push({ from: `H${prevLevel}`, to: h.tag, index: i, text: h.text });
    }
    prevLevel = h.level;
  }

  const missingH1 = headingCounts.h1 === 0;
  const multipleH1 = headingCounts.h1 > 1;
  const firstNotH1 = headings.length > 0 && headings[0].level !== 1;
  const hasIssues = missingH1 || multipleH1 || skippedLevels.length > 0 || emptyCount > 0 || firstNotH1;

  const schemaData = parseJsonLdBlocks(rawJsonLdBlocks);

  return {
    title: title.replace(WS_COLLAPSE_REGEX, ' ').trim(),
    metaDescription,
    lang,
    viewport,
    og,
    robotsMetaContents,
    htmlCanonical,
    headingData: {
      headings,
      headingCounts,
      maxHeadingLevel,
      h1Text: firstH1Text,
      headingIssues: { missingH1, multipleH1, emptyCount, skippedLevels, firstNotH1, hasIssues }
    },
    schemaData,
    externalScripts: [...scriptSet],
    internalLinks: [...internalMap.values()],
    externalLinks: [...externalMap.values()],
    imageCount,
    imageUrls: [...imageUrlSet],
    imagesMissingAlt,
    srcsetImgCount,
    appleTouchIcon,
    siteIcon,
    siteLogo,
    genericLinkTextCount,
    emptyAccessibleLinkCount,
    iframeMissingTitleCount,
    positiveTabindexCount,
    hasMainLandmark,
    wordCount
  };
}

export function analyzePage({
  initialUrl,
  finalUrl,
  initialStatus,
  finalStatus,
  redirectChain = [],
  contentType = '',
  headers = {},
  html = '',
  responseTimeMs = 0,
  error = null,
  origin,
  sitemapEntry = null,
  sitemapInfo = null,
  blockedByRobotsTxt = null,
  robotsTxtStatus = null,
  robotsDisallowRule = null,
  robotsInfo = null,
  trackersConfig = null,
  renderedWithJs = false
}) {
  const parsedUrl = new URL(finalUrl || initialUrl);
  const initialParsed = new URL(initialUrl);
  const realPath = `${initialParsed.pathname}${initialParsed.search}`;
  const finalPath = `${parsedUrl.pathname}${parsedUrl.search}`;

  const resolvedSitemapEntry = sitemapEntry || (sitemapInfo
    ? (sitemapInfo.lookup(initialUrl) || sitemapInfo.lookup(finalUrl))
    : null);
  const inSitemap = Boolean(resolvedSitemapEntry);

  const matchedRule = robotsDisallowRule !== null
    ? robotsDisallowRule
    : (robotsInfo?.matchDisallow ? robotsInfo.matchDisallow(initialParsed.pathname) : null);
  const isBlockedByRobots = blockedByRobotsTxt !== null
    ? Boolean(blockedByRobotsTxt)
    : (robotsInfo ? robotsInfo.isDisallowed(initialParsed.pathname) : Boolean(matchedRule));
  const resolvedRobotsTxtStatus = robotsTxtStatus !== null ? robotsTxtStatus : (robotsInfo?.status ?? null);

  const isHtml = Boolean(html) && (contentType.includes('text/html') || contentType.includes('xhtml') || contentType === '' || renderedWithJs);

  // Enrich / normalize crawl failure reason once at analyze boundary
  let resolvedError = error ? humanizeCrawlErrorMessage(error) : null;
  if (!resolvedError) {
    const ct = (contentType || '').toLowerCase();
    const looksHtml = !ct || ct.includes('html') || ct.includes('xhtml') || renderedWithJs;
    if (!looksHtml && !html) {
      resolvedError = formatNonHtmlError(contentType);
    } else if ((finalStatus === 401 || finalStatus === 403) && !html) {
      resolvedError = formatHttpStatusError(finalStatus);
    } else if (finalStatus === 0) {
      resolvedError = 'Verbindungsfehler';
    } else if (finalStatus >= 400 && !isHtml) {
      resolvedError = formatHttpStatusError(finalStatus);
    }
  }

  let title = '';
  let metaDescription = '';
  let robots = parseRobotsDirectives([], headers['x-robots-tag'] || '');
  let canonical = extractLinkHeaderCanonical(headers.link);
  let canonicalType = 'none';
  let og = { title: '', description: '', image: '', type: '' };
  let lang = '';
  let viewport = '';
  let headingData = {
    headings: [],
    headingCounts: { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0, total: 0 },
    maxHeadingLevel: 0,
    h1Text: '',
    headingIssues: {
      missingH1: false,
      multipleH1: false,
      emptyCount: 0,
      skippedLevels: [],
      firstNotH1: false,
      hasIssues: false
    }
  };
  let schemaData = { schemas: [], schemaTypes: [] };
  let externalScripts = [];
  let tracking = detectTrackers('', [], trackersConfig);
  let internalLinks = [];
  let externalLinks = [];
  let imageCount = 0;
  let imageUrls = [];
  let imagesMissingAlt = [];
  let srcsetImgCount = 0;
  let appleTouchIcon = false;
  let siteIcon = '';
  let siteLogo = '';
  let genericLinkTextCount = 0;
  let emptyAccessibleLinkCount = 0;
  let iframeMissingTitleCount = 0;
  let positiveTabindexCount = 0;
  let hasMainLandmark = false;
  let wordCount = 0;

  if (isHtml && html) {
    const parsed = parseHtmlSax(html, finalUrl, origin);
    title = parsed.title;
    metaDescription = parsed.metaDescription;
    lang = parsed.lang;
    viewport = parsed.viewport;
    og = parsed.og;
    robots = parseRobotsDirectives(parsed.robotsMetaContents, headers['x-robots-tag'] || '');

    if (parsed.htmlCanonical) {
      canonical = normalizeUrl(parsed.htmlCanonical, finalUrl) || parsed.htmlCanonical;
    } else if (canonical) {
      canonical = normalizeUrl(canonical, finalUrl) || canonical;
    }

    if (canonical) {
      canonicalType = canonicalCompareKey(canonical) === canonicalCompareKey(finalUrl) ? 'self' : 'other';
    } else {
      canonicalType = 'none';
    }

    headingData = parsed.headingData;
    schemaData = parsed.schemaData;
    externalScripts = parsed.externalScripts;
    tracking = detectTrackers(html, externalScripts, trackersConfig);
    internalLinks = parsed.internalLinks;
    externalLinks = parsed.externalLinks;
    imageCount = parsed.imageCount;
    imageUrls = parsed.imageUrls || [];
    imagesMissingAlt = parsed.imagesMissingAlt;
    srcsetImgCount = parsed.srcsetImgCount;
    appleTouchIcon = parsed.appleTouchIcon;
    siteIcon = parsed.siteIcon;
    siteLogo = parsed.siteLogo;
    genericLinkTextCount = parsed.genericLinkTextCount;
    emptyAccessibleLinkCount = parsed.emptyAccessibleLinkCount;
    iframeMissingTitleCount = parsed.iframeMissingTitleCount;
    positiveTabindexCount = parsed.positiveTabindexCount;
    hasMainLandmark = parsed.hasMainLandmark;
    wordCount = parsed.wordCount;
  }

  // Raw HTML payload size in bytes (page-weight proxy for the Speed score)
  const contentSizeBytes = html ? Buffer.byteLength(html, 'utf8') : 0;

  const hasRedirect = redirectChain.length > 0;
  const redirectStatus = hasRedirect ? redirectChain[0].status : null;
  const redirectTarget = hasRedirect ? finalUrl : null;
  const lastModified = resolvedSitemapEntry?.lastmod || headers['last-modified'] || null;

  const pageResult = {
    url: initialUrl,
    finalUrl,
    path: realPath,
    finalPath,
    initialStatus,
    finalStatus,
    status: finalStatus || initialStatus,
    error: resolvedError,
    responseTimeMs,
    renderedWithJs,
    contentType,
    title,
    titleLength: title.length,
    metaDescription,
    metaDescriptionLength: metaDescription.length,
    lang,
    viewport,
    og,
    indexable: robots.indexable,
    followable: robots.followable,
    robotsRaw: robots.raw,
    blockedByRobotsTxt: isBlockedByRobots,
    robotsTxtStatus: resolvedRobotsTxtStatus,
    robotsDisallowRule: matchedRule || null,
    inSitemap,
    sitemapLastmod: resolvedSitemapEntry?.lastmod || null,
    sitemapLastmodStatus: !inSitemap ? 'not_in_sitemap' : (resolvedSitemapEntry?.lastmod ? 'ok' : 'missing'),
    lastModified,
    canonical: canonical || null,
    canonicalType,
    hasRedirect,
    redirectStatus,
    redirectTarget,
    redirectChain,
    headings: headingData.headings,
    headingCounts: headingData.headingCounts,
    maxHeadingLevel: headingData.maxHeadingLevel || 0,
    h1Text: headingData.h1Text,
    headingIssues: headingData.headingIssues,
    schemas: schemaData.schemas,
    schemaTypes: schemaData.schemaTypes,
    externalScripts,
    tracking,
    internalLinks,
    externalLinks,
    internalLinkCount: internalLinks.length,
    externalLinkCount: externalLinks.length,
    linkCount: internalLinks.length + externalLinks.length,
    brokenLinksCount: 0,
    imageCount,
    imageUrls,
    imagesMissingAltCount: imagesMissingAlt.length,
    imagesMissingAlt,
    srcsetImgCount,
    appleTouchIcon,
    siteIcon,
    siteLogo,
    genericLinkTextCount,
    emptyAccessibleLinkCount,
    iframeMissingTitleCount,
    positiveTabindexCount,
    hasMainLandmark,
    contentSizeBytes,
    wordCount,
    note: ''
  };

  pageResult.audit = scorePage(pageResult);
  return pageResult;
}
