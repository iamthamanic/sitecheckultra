/**
 * Normalizes crawl/network failures into concrete German UI messages.
 * Used by analyzer/crawler at the boundary where errors are set; UI can also
 * re-humanize legacy English undici strings from older crawl JSON.
 */

const HTTP_REASON_PHRASES = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  407: 'Proxy Authentication Required',
  408: 'Request Timeout',
  410: 'Gone',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout'
};

/** True for timeout messages we emit (and legacy "Timeout"). */
export function isTimeoutErrorMessage(msg) {
  return typeof msg === 'string' && /^Timeout\b/i.test(msg.trim());
}

export function formatHttpStatusError(status) {
  const code = Number(status) || 0;
  if (!code) return 'HTTP-Fehler';
  const phrase = HTTP_REASON_PHRASES[code];
  return phrase ? `HTTP ${code} ${phrase}` : `HTTP ${code}`;
}

export function formatNonHtmlError(contentType) {
  const ct = (contentType || '').trim() || 'unbekannt';
  return `Kein HTML (content-type: ${ct})`;
}

export function formatRobotsBlockedError(rule) {
  if (rule) return `Durch robots.txt blockiert: Disallow ${rule}`;
  return 'Durch robots.txt blockiert';
}

export function formatRedirectLoopError(hops = 0) {
  if (hops > 0) return `Zu viele Redirects (${hops}+)`;
  return 'Zu viele Redirects';
}

/**
 * Map Node/undici/Abort errors (or raw strings) to a German reason.
 * @param {Error|string|null|undefined} err
 * @param {{ timeoutMs?: number }} [opts]
 */
export function formatNetworkError(err, opts = {}) {
  if (err == null || err === '') return null;

  const name = typeof err === 'object' ? (err.name || '') : '';
  const code = typeof err === 'object'
    ? (err.code || err.cause?.code || err.cause?.cause?.code || '')
    : '';
  const raw = typeof err === 'string'
    ? err
    : String(err.message || err.cause?.message || 'Netzwerkfehler');

  if (name === 'TimeoutError' || name === 'AbortError' || isTimeoutErrorMessage(raw)) {
    const sec = opts.timeoutMs ? Math.max(1, Math.round(opts.timeoutMs / 1000)) : null;
    return sec ? `Timeout nach ${sec}s` : 'Timeout';
  }

  return humanizeCrawlErrorMessage(raw, { code });
}

/**
 * Re-humanize a stored error string (new DE messages pass through; EN/codes map to DE).
 * @param {string|null|undefined} raw
 * @param {{ code?: string, timeoutMs?: number, contentType?: string, robotsDisallowRule?: string }} [ctx]
 */
export function humanizeCrawlErrorMessage(raw, ctx = {}) {
  if (raw == null || raw === '') return null;
  const msg = String(raw).trim();
  if (!msg) return null;

  // Already German / already formatted — keep concrete messages
  if (/^(Timeout nach \d+s|DNS nicht auflösbar|SSL-Zertifikat ungültig|Verbindung abgelehnt|Zu viele Redirects|Kein HTML|Durch robots\.txt|HTTP \d{3}\b)/i.test(msg)) {
    return msg;
  }
  if (msg === 'Timeout' || /^The operation was aborted/i.test(msg) || /^This operation was aborted/i.test(msg)) {
    const sec = ctx.timeoutMs ? Math.max(1, Math.round(ctx.timeoutMs / 1000)) : null;
    return sec ? `Timeout nach ${sec}s` : 'Timeout';
  }

  const blob = `${ctx.code || ''} ${msg}`;

  if (/ENOTFOUND|getaddrinfo|ERR_NAME_NOT_RESOLVED|DNS/i.test(blob)) {
    return 'DNS nicht auflösbar';
  }
  if (/ECONNREFUSED|ERR_CONNECTION_REFUSED/i.test(blob)) {
    return 'Verbindung abgelehnt';
  }
  if (/ECONNRESET|ERR_CONNECTION_RESET|socket hang up/i.test(blob)) {
    return 'Verbindung zurückgesetzt';
  }
  if (/ETIMEDOUT|ESOCKETTIMEDOUT|ERR_CONNECTION_TIMED_OUT|Connect Timeout/i.test(blob)) {
    const sec = ctx.timeoutMs ? Math.max(1, Math.round(ctx.timeoutMs / 1000)) : null;
    return sec ? `Timeout nach ${sec}s` : 'Verbindungs-Timeout';
  }
  if (/ENETUNREACH|EHOSTUNREACH|ERR_ADDRESS_UNREACHABLE/i.test(blob)) {
    return 'Host nicht erreichbar';
  }
  if (/CERT|SSL|TLS|UNABLE_TO_VERIFY|ERR_TLS|ERR_SSL|certificate/i.test(blob)) {
    return 'SSL-Zertifikat ungültig';
  }
  if (/redirect|ERR_TOO_MANY_REDIRECTS/i.test(blob) && /many|zu viele|loop/i.test(blob)) {
    return 'Zu viele Redirects';
  }
  if (/EAI_AGAIN/i.test(blob)) {
    return 'DNS vorübergehend nicht verfügbar';
  }
  if (/EPROTO|protocol/i.test(blob) && /SSL|TLS|HTTPS/i.test(blob)) {
    return 'SSL/TLS-Protokollfehler';
  }
  if (/fetch failed/i.test(msg) && ctx.code) {
    return humanizeCrawlErrorMessage(ctx.code, ctx) || 'Netzwerkfehler';
  }
  if (/^Netzwerkfehler$/i.test(msg) || /^network error$/i.test(msg) || /^fetch failed$/i.test(msg)) {
    return 'Netzwerkfehler';
  }

  // Strip noisy undici prefixes but keep short technical detail if unknown
  const cleaned = msg
    .replace(/^Error:\s*/i, '')
    .replace(/^fetch failed:\s*/i, '')
    .trim();
  if (cleaned.length > 120) return `${cleaned.slice(0, 117)}…`;
  return cleaned || 'Netzwerkfehler';
}

/**
 * Best human-readable crawl-failure reason for a page object (UI + exports).
 * Returns null when the page was successfully fetched as HTML.
 */
export function describePageCrawlFailure(page) {
  if (!page) return null;

  if (page.error) {
    return humanizeCrawlErrorMessage(page.error, {
      contentType: page.contentType,
      robotsDisallowRule: page.robotsDisallowRule
    });
  }

  const status = Number(page.status || page.finalStatus || 0);
  if (status === 0) return 'Verbindungsfehler';

  const ct = (page.contentType || '').toLowerCase();
  const hasHtmlHint = !ct || ct.includes('html') || ct.includes('xhtml');
  if (!hasHtmlHint && !(page.title || page.h1Text || (page.headings || []).length)) {
    return formatNonHtmlError(page.contentType);
  }

  if (status === 401 || status === 403) {
    return formatHttpStatusError(status);
  }

  if (page.blockedByRobotsTxt) {
    return formatRobotsBlockedError(page.robotsDisallowRule);
  }

  return null;
}
