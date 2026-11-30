import * as cheerio from 'cheerio';

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'msclkid',
  'mc_cid',
  'mc_eid'
]);

const SKIPPED_EXTENSIONS = /\.(jpg|jpeg|png|gif|webp|svg|ico|avif|bmp|pdf|zip|rar|7z|gz|tar|mp4|mp3|wav|ogg|webm|mov|avi|woff|woff2|ttf|eot|otf|css|js|mjs|map|json|xml|rss|atom|dmg|exe|apk|doc|docx|xls|xlsx|ppt|pptx)$/i;

export function buildAuthHeaders(auth) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 SiteChecker/2.0',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br'
  };
  if (auth && (auth.username || auth.password)) {
    const token = Buffer.from(`${auth.username || ''}:${auth.password || ''}`).toString('base64');
    headers.Authorization = `Basic ${token}`;
  }
  if (auth?.cookie) {
    headers.Cookie = String(auth.cookie);
  }
  return headers;
}

export function normalizeUrl(rawUrl, baseUrl) {
  try {
    const u = baseUrl ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) {
      u.port = '';
    }
    if (u.search) {
      let modified = false;
      for (const key of [...u.searchParams.keys()]) {
        if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
          u.searchParams.delete(key);
          modified = true;
        }
      }
      if (modified || u.search.includes('&')) {
        u.searchParams.sort();
      }
    }
    if (!u.pathname) u.pathname = '/';
    return u.toString();
  } catch {
    return null;
  }
}

export function isLikelyPageUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (SKIPPED_EXTENSIONS.test(u.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function canonicalCompareKey(urlStr) {
  try {
    const u = new URL(urlStr);
    let p = u.pathname || '/';
    if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
    return `${u.origin.toLowerCase()}${p}${u.search}`;
  } catch {
    return urlStr;
  }
}

export function createRobotsMatcher(disallowRules = []) {
  const compiled = disallowRules.map((rule) => {
    if (rule === '/') return { type: 'all', rule };
    if (!rule.includes('*')) return { type: 'prefix', prefix: rule, rule };
    const escaped = rule
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*');
    return { type: 'regex', regex: new RegExp(`^${escaped}`), rule };
  });

  const matchDisallow = (pathname) => {
    for (let i = 0; i < compiled.length; i++) {
      const r = compiled[i];
      if (r.type === 'all') return r.rule;
      if (r.type === 'prefix') {
        if (pathname.startsWith(r.prefix)) return r.rule;
      } else if (r.regex.test(pathname)) {
        return r.rule;
      }
    }
    return null;
  };

  return {
    matchDisallow,
    isDisallowed: (pathname) => Boolean(matchDisallow(pathname))
  };
}

export async function fetchRobotsTxt(origin, auth) {
  const sitemaps = [];
  const disallowRules = [];
  let raw = '';
  let status = 0;
  let error = null;

  try {
    const res = await fetch(`${origin}/robots.txt`, {
      headers: buildAuthHeaders(auth),
      signal: AbortSignal.timeout(8000)
    });
    status = res.status;
    if (res.ok) {
      raw = await res.text();
      let currentAgents = [];
      for (const line of raw.split(/\r?\n/)) {
        const clean = line.split('#')[0].trim();
        if (!clean) continue;
        const colonIdx = clean.indexOf(':');
        if (colonIdx === -1) continue;
        const key = clean.slice(0, colonIdx).trim().toLowerCase();
        const value = clean.slice(colonIdx + 1).trim();

        if (key === 'sitemap' && value) {
          sitemaps.push(value);
        } else if (key === 'user-agent') {
          currentAgents = [value.toLowerCase()];
        } else if (key === 'disallow' && value) {
          if (currentAgents.includes('*') || currentAgents.includes('googlebot')) {
            disallowRules.push(value);
          }
        }
      }
    } else {
      await res.body?.cancel().catch(() => {});
    }
  } catch (err) {
    error = err.name === 'TimeoutError' ? 'Timeout' : (err.message || 'Netzwerkfehler');
  }

  const uniqueRules = [...new Set(disallowRules)];
  const matcher = createRobotsMatcher(uniqueRules);
  return {
    status,
    exists: status >= 200 && status < 300,
    error,
    raw,
    sitemaps: [...new Set(sitemaps)],
    disallowRules: uniqueRules,
    isDisallowed: matcher.isDisallowed,
    matchDisallow: matcher.matchDisallow
  };
}

export async function discoverSitemap(origin, auth, extraSitemaps = [], maxUrls = 0) {
  const hasCap = Number.isFinite(maxUrls) && maxUrls > 0;
  const sitemapMap = new Map(); // normalizedUrl -> { url, lastmod, priority, changefreq }
  const sitemapByKey = new Map(); // O(1) lookup by canonicalCompareKey!
  const sitemapsFound = [];
  const errors = [];
  const visitedSitemaps = new Set();

  const queue = [
    ...extraSitemaps,
    `${origin}/sitemap.xml`,
    `${origin}/sitemap_index.xml`,
    `${origin}/wp-sitemap.xml`
  ];

  const headers = buildAuthHeaders(auth);

  async function processSitemap(smUrl, depth = 0) {
    if (depth > 5 || visitedSitemaps.has(smUrl) || (hasCap && sitemapMap.size >= maxUrls)) return;
    visitedSitemaps.add(smUrl);

    try {
      const res = await fetch(smUrl, {
        headers,
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok) return;
      const text = await res.text();
      if (!text || (!text.includes('<urlset') && !text.includes('<sitemapindex'))) return;

      sitemapsFound.push(smUrl);
      const $ = cheerio.load(text, { xmlMode: true });

      // Nested sitemap index — fetch sub-sitemaps in parallel (batches of 10)!
      const nestedSitemaps = [];
      $('sitemap > loc').each((_, el) => {
        const loc = $(el).text().trim();
        if (loc) nestedSitemaps.push(loc);
      });
      for (let i = 0; i < nestedSitemaps.length; i += 10) {
        if (hasCap && sitemapMap.size >= maxUrls) break;
        const batch = nestedSitemaps.slice(i, i + 10);
        await Promise.all(batch.map((nested) => processSitemap(nested, depth + 1)));
      }

      // Direct URL entries
      $('url').each((_, el) => {
        if (hasCap && sitemapMap.size >= maxUrls) return false;
        const loc = $(el).find('loc').first().text().trim();
        const lastmod = $(el).find('lastmod').first().text().trim() || null;
        const priority = $(el).find('priority').first().text().trim() || null;
        const changefreq = $(el).find('changefreq').first().text().trim() || null;
        if (!loc) return;
        const normalized = normalizeUrl(loc);
        if (!normalized) return;
        const entry = { url: normalized, lastmod, priority, changefreq };
        sitemapMap.set(normalized, entry);
        sitemapByKey.set(canonicalCompareKey(normalized), entry);
      });
    } catch (err) {
      errors.push(`${smUrl}: ${err.message}`);
    }
  }

  for (const sm of [...new Set(queue)]) {
    if (sitemapsFound.length > 0 && !extraSitemaps.includes(sm)) continue;
    await processSitemap(sm, 0);
  }

  return {
    sitemapMap,
    sitemapByKey,
    sitemapsFound,
    errors,
    lookup(urlStr) {
      if (!urlStr) return null;
      return sitemapMap.get(urlStr) || sitemapByKey.get(canonicalCompareKey(urlStr)) || null;
    }
  };
}
