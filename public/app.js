// Site Check Ultra Frontend Application
import {
  t,
  initLanguage,
  setLanguage,
  getLanguage,
  applyDomI18n
} from './i18n.js';

function colHeader(col) {
  if (col.headerKey) return t(col.headerKey);
  const slot = /^h(\d+)_(\d+)$/.exec(col.id);
  if (slot) return t('col.slotH', { index: slot[2], level: slot[1] });
  const lvl = /^h(\d+)$/.exec(col.id);
  if (lvl) return `H${lvl[1]}`;
  return col.header;
}

function colLabel(col) {
  if (col.labelKey) return t(col.labelKey);
  const slot = /^h(\d+)_(\d+)$/.exec(col.id);
  if (slot) return t('col.slotH', { index: slot[2], level: slot[1] });
  const lvl = /^h(\d+)$/.exec(col.id);
  if (lvl) return t('col.allHLevel', { level: lvl[1] });
  return col.label;
}

function colGroupTitle(col) {
  if (col.groupKey === 'col.group.headings') {
    return t('col.group.headingsRange', { max: getMaxHeadingLevelInCrawl() });
  }
  if (col.groupKey === 'col.group.headingSlots') return t('col.group.headingSlots');
  if (col.groupKey) return t(col.groupKey);
  return col.group;
}

function syncPageSizeOptions() {
  const sel = $('pageSizeSelect');
  if (!sel) return;
  [...sel.options].forEach((opt) => {
    opt.textContent = t('pagination.perPage', { n: opt.value });
  });
  sel.setAttribute('title', t('pagination.pageSizeTitle'));
}

// Only HTTP(S) assets are allowed in externally sourced branding images.
function safeSiteAsset(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : '';
}

const STORAGE_COLS_KEY = 'site_checker_visible_columns_v6';
const STORAGE_WIDTHS_KEY = 'site_checker_column_widths_v1';

// ==================== ROUTING SYSTEM ====================
const routes = {
  '/': { name: 'welcome', title: 'Site Check Ultra', mode: 'audit' },
  '/crawl/:id': { name: 'dashboard', title: 'Crawl Dashboard', mode: 'audit' },
  '/crawl/:id/audit': { name: 'audit', title: 'Audit & Scores', mode: 'audit' },
  '/crawl/:id/links': { name: 'crawl_links', title: 'Link Check', mode: 'audit' },
  '/crawl/:id/redirects': { name: 'redirects', title: 'Redirect Check', mode: 'audit' },
  '/links': { name: 'link_analyzer', title: 'Link Analyzer', mode: 'links', linkView: 'outbound' },
  '/links/outbound': { name: 'link_analyzer', title: 'Link Analyzer · Outbound', mode: 'links', linkView: 'outbound' },
  '/links/backlinks': { name: 'link_analyzer', title: 'Link Analyzer · Backlinks', mode: 'links', linkView: 'backlinks' },
  '/links/disavow': { name: 'link_analyzer', title: 'Link Analyzer · Disavow', mode: 'links', linkView: 'disavow' },
  '/paid': { name: 'paid', title: 'Paid Competitor', mode: 'paid', paidView: 'google' },
  '/paid/google': { name: 'paid', title: 'Paid · Google Ads', mode: 'paid', paidView: 'google' },
  '/paid/meta': { name: 'paid', title: 'Paid · Meta Ads', mode: 'paid', paidView: 'meta' },
  '/paid/tiktok': { name: 'paid', title: 'Paid · TikTok Ads', mode: 'paid', paidView: 'tiktok' },
  '/settings': { name: 'settings', title: 'Einstellungen', mode: 'audit' },
};

let currentRoute = { path: '/', params: {} };

function parseRoute(hash) {
  const path = hash.replace(/^#/, '') || '/';

  for (const [pattern, route] of Object.entries(routes)) {
    const paramNames = [];
    const regexPattern = pattern.replace(/:([^/]+)/g, (_, name) => {
      paramNames.push(name);
      return '([^/]+)';
    });
    const regex = new RegExp(`^${regexPattern}$`);
    const match = path.match(regex);

    if (match) {
      const params = {};
      paramNames.forEach((name, i) => {
        params[name] = match[i + 1];
      });
      return { path, route, params };
    }
  }

  return { path: '/', route: routes['/'], params: {} };
}

function navigate(path) {
  window.location.hash = path;
}

function applyModeFromRoute(route) {
  if (route?.mode) state.appMode = route.mode;
  if (route?.linkView) state.linkAnalyzerView = route.linkView;
  if (route?.paidView) state.paidView = route.paidView;
}

function handleRouteChange() {
  currentRoute = parseRoute(window.location.hash);
  const { route, params } = currentRoute;

  document.title = `${route.title} - Site Check Ultra`;
  applyModeFromRoute(route);

  if (route.name === 'welcome') {
    state.appMode = 'audit';
    state.showWelcome = true;
    state.currentCrawl = null;
    renderAll();
  } else if (route.name === 'dashboard' || route.name === 'audit' || route.name === 'crawl_links' || route.name === 'redirects') {
    state.appMode = 'audit';
    state.showWelcome = false;
    if (params.id) {
      loadCrawlById(params.id).then(() => {
        if (route.name === 'audit') state.activeTab = 'audit';
        else if (route.name === 'crawl_links') state.activeTab = 'links';
        else if (route.name === 'redirects') state.activeTab = 'redirects';
        else state.activeTab = 'pages';
        renderAll();
      });
    }
  } else if (route.name === 'link_analyzer') {
    state.appMode = 'links';
    state.showWelcome = false;
    state.linkAnalyzerView = route.linkView || 'outbound';
    renderAll();
  } else if (route.name === 'paid') {
    state.appMode = 'paid';
    state.showWelcome = false;
    state.paidView = route.paidView || 'google';
    renderAll();
  } else if (route.name === 'settings') {
    openSettingsModal();
  }
}

window.addEventListener('hashchange', handleRouteChange);

const state = {
  crawlsList: [],
  currentCrawl: null,
  showWelcome: true,
  appMode: 'audit', // audit | links | paid
  linkAnalyzerView: 'outbound', // outbound | backlinks | disavow
  paidView: 'google', // google | meta | tiktok
  paidResult: null,
  paidAnalyzing: false,
  paidSuggesting: false,
  paidSuggestions: null, // { ownDomain, keywords, suggestions, warnings }
  paidCompetitors: [], // chip list (max 5)
  paidProgress: null, // { domain, channel, done, total, steps: { 'domain|channel': pending|running|done|error }, doneLabel }
  activeTab: 'pages',
  activeFilter: 'all',
  searchQuery: '',
  columnFilters: {},
  sortKey: 'path',
  sortDir: 'asc',
  page: 1,
  pageSize: 50,
  visibleColumns: new Set(),
  columnWidths: {},
  justResized: false,
  expandAllTableHeadings: false,
  expandedCellKeys: new Set(),
  headingFilter: 'all',
  headingSearch: '',
  headingsExpandedAll: false,
  expandedHeadingPaths: new Set(),
  linkFilter: 'all',
  linkSearch: '',
  redirectFilter: 'all',
  redirectSearch: '',
  scriptSearch: '',
  drawerPageUrl: null,
  drawerTab: 'headings',
  drawerFocus: null,
  sse: null,
  settings: { trackers: [] },
  lastAuth: null,
  sessionId: null,
  sessionMeta: null,
  ultraCheck: null
};

function crawlModeLabel(mode) {
  if (mode === 'single') return t('mode.single');
  if (mode === 'path') return t('mode.path');
  return t('mode.site');
}

function syncSessionUi() {
  const active = Boolean(state.sessionId);
  const label = state.sessionMeta?.domain
    ? t('session.pill', { domain: state.sessionMeta.domain })
    : t('session.pillShort');
  for (const id of ['quickSessionPill', 'modalSessionPill']) {
    const el = $(id);
    if (!el) continue;
    el.textContent = label;
    el.classList.toggle('hidden', !active);
  }
  for (const id of ['btnQuickSessionClear', 'btnModalSessionClear']) {
    $(id)?.classList.toggle('hidden', !active);
  }
  const statusText = active
    ? t('session.active', { n: state.sessionMeta?.cookieCount || '?' })
    : '';
  for (const id of ['quickSessionStatus', 'modalSessionStatus']) {
    const el = $(id);
    if (el && !el.dataset.busy) el.textContent = statusText;
  }
}

function ensureHttpsUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  return `https://${value}`;
}

function normalizeLoginUrlInput(inputEl) {
  if (!inputEl) return '';
  const next = ensureHttpsUrl(inputEl.value);
  if (next && next !== inputEl.value.trim()) inputEl.value = next;
  return next || inputEl.value.trim();
}

function bindPasswordToggles(root = document) {
  root.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    if (btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => {
      const input = $(btn.dataset.togglePassword);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-label', show ? t('password.hide') : t('password.show'));
      btn.setAttribute('title', show ? t('password.hide') : t('password.show'));
      btn.querySelector('.eye-open')?.classList.toggle('hidden', show);
      btn.querySelector('.eye-off')?.classList.toggle('hidden', !show);
    });
  });
}

async function startSessionFromUi(prefix) {
  const loginInput = $(`${prefix}SessionLoginUrl`);
  const loginUrl =
    normalizeLoginUrlInput(loginInput)
    || ensureHttpsUrl($('topUrlInput')?.value)
    || ensureHttpsUrl($('quickUrlInput')?.value)
    || ensureHttpsUrl($('modalUrlInput')?.value)
    || '';
  const username = $(`${prefix}SessionUser`)?.value || '';
  const password = $(`${prefix}SessionPass`)?.value || '';
  const statusEl = $(`${prefix}SessionStatus`);
  const btn = prefix === 'quick' ? $('btnQuickSessionStart') : $('btnModalSessionStart');
  const basicUser = prefix === 'quick' ? $('quickAuthUser')?.value : $('modalAuthUser')?.value;
  const basicPass = prefix === 'quick' ? $('quickAuthPass')?.value : $('modalAuthPass')?.value;

  if (!loginUrl) {
    showToast(t('session.needLoginUrl'));
    return;
  }
  if (!username || !password) {
    showToast(t('session.needCredentials'));
    return;
  }

  if (statusEl) {
    statusEl.dataset.busy = '1';
    statusEl.textContent = t('session.loggingIn');
  }
  if (btn) btn.disabled = true;
  try {
    const body = { loginUrl, username, password };
    if (basicUser || basicPass) {
      body.basicAuth = { username: basicUser || '', password: basicPass || '' };
    }
    const data = await api('/api/session/login', {
      method: 'POST',
      body: JSON.stringify(body)
    });
    state.sessionId = data.sessionId;
    state.sessionMeta = {
      domain: data.domain,
      finalUrl: data.finalUrl,
      cookieCount: data.cookieCount
    };
    syncSessionUi();
    showToast(t('session.started', { domain: data.domain }));
  } catch (err) {
    showToast(err.message || t('session.loginFailed'));
    if (statusEl) statusEl.textContent = err.message || t('session.loginFailed');
  } finally {
    if (statusEl) delete statusEl.dataset.busy;
    if (btn) btn.disabled = false;
    syncSessionUi();
  }
}

async function clearSessionFromUi() {
  const id = state.sessionId;
  state.sessionId = null;
  state.sessionMeta = null;
  syncSessionUi();
  if (id) {
    try {
      await api(`/api/session/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      /* ignore */
    }
  }
  showToast(t('session.ended'));
}

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* Humanize crawl/network errors for the UI (mirrors lib/crawl-error.js for legacy crawls). */
const ERR_LEGACY_TEXT = {
  'DNS nicht auflösbar': 'err.dns',
  'DNS vorübergehend nicht verfügbar': 'err.dnsTemporary',
  'Verbindung abgelehnt': 'err.connectionRefused',
  'Verbindung zurückgesetzt': 'err.connectionReset',
  'Verbindungs-Timeout': 'err.connectionTimeout',
  'Host nicht erreichbar': 'err.hostUnreachable',
  'SSL-Zertifikat ungültig': 'err.ssl',
  'Zu viele Redirects': 'err.tooManyRedirects',
  'Netzwerkfehler': 'err.network',
  'Kein HTML': 'err.noHtml',
  'Timeout': 'err.timeout',
  'Verbindungsfehler': 'err.connection',
};

function humanizeCrawlErrorMessage(raw) {
  if (raw == null || raw === '') return null;
  const msg = String(raw).trim();
  if (!msg) return null;
  if (ERR_LEGACY_TEXT[msg]) return t(ERR_LEGACY_TEXT[msg]);
  const timeoutMatch = /^Timeout nach (\d+)s$/i.exec(msg);
  if (timeoutMatch) return t('err.timeoutAfter', { n: timeoutMatch[1] });
  if (/^Durch robots\.txt blockiert/i.test(msg)) {
    const ruleMatch = /Disallow (.+)$/.exec(msg);
    return ruleMatch ? t('err.robotsDisallow', { rule: ruleMatch[1] }) : t('err.robotsBlocked');
  }
  if (/^Kein HTML \(content-type:/i.test(msg)) {
    const typeMatch = /content-type:\s*([^)]+)\)/i.exec(msg);
    return t('err.noHtmlContentType', { type: (typeMatch?.[1] || '').trim() || '?' });
  }
  if (/^HTTP 401\b/i.test(msg)) return t('err.http401');
  if (/^HTTP 403\b/i.test(msg)) return t('err.http403');
  if (msg === 'Timeout' || /^The operation was aborted/i.test(msg) || /^This operation was aborted/i.test(msg)) {
    return t('err.timeout');
  }
  if (/ENOTFOUND|getaddrinfo|ERR_NAME_NOT_RESOLVED/i.test(msg)) return t('err.dns');
  if (/ECONNREFUSED|ERR_CONNECTION_REFUSED/i.test(msg)) return t('err.connectionRefused');
  if (/ECONNRESET|ERR_CONNECTION_RESET|socket hang up/i.test(msg)) return t('err.connectionReset');
  if (/ETIMEDOUT|ESOCKETTIMEDOUT|ERR_CONNECTION_TIMED_OUT|Connect Timeout/i.test(msg)) return t('err.connectionTimeout');
  if (/ENETUNREACH|EHOSTUNREACH|ERR_ADDRESS_UNREACHABLE/i.test(msg)) return t('err.hostUnreachable');
  if (/CERT|UNABLE_TO_VERIFY|ERR_TLS|ERR_SSL|certificate/i.test(msg) || (/SSL|TLS/i.test(msg) && /error|fail|invalid/i.test(msg))) {
    return t('err.ssl');
  }
  if (/ERR_TOO_MANY_REDIRECTS|too many redirects/i.test(msg)) return t('err.tooManyRedirects');
  if (/EAI_AGAIN/i.test(msg)) return t('err.dnsTemporary');
  if (/^Netzwerkfehler$/i.test(msg) || /^network error$/i.test(msg) || /^fetch failed$/i.test(msg)) return t('err.network');
  const cleaned = msg.replace(/^Error:\s*/i, '').replace(/^fetch failed:\s*/i, '').trim();
  return cleaned.length > 120 ? `${cleaned.slice(0, 117)}…` : (cleaned || t('err.network'));
}

function pageCrawlFailureReason(page) {
  if (!page) return null;
  if (page.error) return humanizeCrawlErrorMessage(page.error);
  const status = Number(page.status || page.finalStatus || 0);
  if (status === 0) return t('err.connection');
  const ct = (page.contentType || '').toLowerCase();
  const hasHtmlHint = !ct || ct.includes('html') || ct.includes('xhtml');
  if (!hasHtmlHint && !(page.title || page.h1Text || (page.headings || []).length)) {
    return t('err.noHtmlContentType', { type: (page.contentType || '').trim() || '?' });
  }
  if (status === 401) return t('err.http401');
  if (status === 403) return t('err.http403');
  if (page.blockedByRobotsTxt) {
    return page.robotsDisallowRule
      ? t('err.robotsDisallow', { rule: page.robotsDisallowRule })
      : t('err.robotsBlocked');
  }
  return null;
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

/* Fehler-Detail-Modal: zeigt Status + Phase des fehlgeschlagenen Crawls */
let errorModalEl = null;
async function showErrorDetailModal(crawlId) {
  try {
    const data = await api(`/api/crawls/${encodeURIComponent(crawlId)}`);
    const c = data?.crawl;
    if (!c) { showToast(t('toast.crawlNotFound')); return; }
    if (errorModalEl) errorModalEl.remove();

    const pages = c.pages?.length || 0;
    const progressLine = c.progress
      ? `${c.progress.crawled || 0} Seiten geladen · ${c.progress.pagesPerSec || 0} S./Sek.`
      : `${pages} Seiten gespeichert`;

    errorModalEl = document.createElement('div');
    errorModalEl.className = 'modal-backdrop';
    errorModalEl.style.zIndex = '300';
    errorModalEl.innerHTML = `
      <div class="modal-card error-detail-card" role="dialog" aria-modal="true" aria-label="Fehlerdetails">
        <div class="modal-header">
          <strong>Fehler beim Crawl</strong>
          <button type="button" class="btn-close" aria-label="Schließen">&times;</button>
        </div>
        <div class="error-detail-body">
          <div class="error-detail-row">
            <span class="error-detail-label">Website</span>
            <a href="${escapeHtml(c.startUrl)}" target="_blank" rel="noopener" class="error-detail-value">${escapeHtml(c.startUrl)}</a>
          </div>
          <div class="error-detail-row">
            <span class="error-detail-label">Fehler</span>
            <span class="error-detail-value error-detail-message">${escapeHtml(c.phase || 'Unbekannter Fehler')}</span>
          </div>
          <div class="error-detail-row">
            <span class="error-detail-label">Fortschritt</span>
            <span class="error-detail-value">${escapeHtml(progressLine)}</span>
          </div>
          <div class="error-detail-row">
            <span class="error-detail-label">Gestartet</span>
            <span class="error-detail-value">${formatDate(c.createdAt)} · ${formatClock(c.createdAt)}</span>
          </div>
          <div class="error-detail-row">
            <span class="error-detail-label">Ende</span>
            <span class="error-detail-value">${c.finishedAt ? formatDate(c.finishedAt) + ' · ' + formatClock(c.finishedAt) : '–'}</span>
          </div>
        </div>
        <div class="error-detail-footer">
          <button type="button" class="btn btn-outline btn-xs" data-error-retry>Erneut versuchen</button>
          <button type="button" class="btn btn-primary btn-xs" data-error-close>Verstanden</button>
        </div>
      </div>`;

    const close = () => { errorModalEl?.remove(); errorModalEl = null; };
    errorModalEl.querySelector('.btn-close').addEventListener('click', close);
    errorModalEl.querySelector('[data-error-close]').addEventListener('click', close);
    errorModalEl.addEventListener('click', (e) => { if (e.target === errorModalEl) close(); });
    errorModalEl.querySelector('[data-error-retry]').addEventListener('click', () => {
      close();
      startNewCrawl({
        url: c.startUrl,
        mode: c.mode,
        renderMode: c.renderMode,
        maxPages: c.maxPages,
        concurrency: c.concurrency || 'auto',
        useSitemap: c.useSitemap,
        followLinks: c.followLinks,
        auth: state.lastAuth
      });
    });
    document.body.appendChild(errorModalEl);
  } catch (err) {
    console.error('Fehlerdetails konnten nicht geladen werden:', err);
    showToast(t('toast.errorDetailsFailed'));
  }
}

/* ==================== Audit Issue Modal ====================
 * Öffnet die Liste aller von einem Top-Issue betroffenen Seiten
 * und bietet einen CSV-Download (Excel-kompatibel, inkl. Beschreibung).
 */
let issueModalEl = null;

function pagesForAuditIssue(crawl, code) {
  return (crawl.pages || []).filter((p) => (p.audit?.issues || []).some((iss) => iss.code === code));
}

function issueCsvEscape(value) {
  const s = String(value ?? '');
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildAuditIssueCsv(issue, pages) {
  const header = ['URL', 'Pfad', 'HTTP-Status', 'Gesamt-Score', 'Note', 'Problem', 'Beschreibung'];
  const rows = pages.map((p) => [
    p.url || '',
    p.path || '',
    p.finalStatus || p.status || '',
    p.audit?.overall ?? '',
    p.audit?.grade || '',
    issue.title || '',
    issue.reason || ''
  ]);
  return '\uFEFF' + [header, ...rows].map((r) => r.map(issueCsvEscape).join(';')).join('\r\n');
}

function downloadAuditIssueCsv(issue, pages) {
  const csv = buildAuditIssueCsv(issue, pages);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const issueSlug = String(issue.code || 'issue').replace(/[^a-z0-9_-]/gi, '_').slice(0, 40);
  const hostSlug = (() => {
    try { return new URL(state.currentCrawl.origin).host.replace(/[^a-zA-Z0-9.-]/g, '_'); } catch { return 'crawl'; }
  })();
  a.href = url;
  a.download = `sitecheck-${issueSlug}-${hostSlug}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function showAuditIssueModal(issueCode) {
  const crawl = state.currentCrawl;
  if (!crawl) return;
  const issue = (crawl.auditSummary?.topIssues || []).find((i) => i.code === issueCode)
    || computeClientAuditSummary(crawl).topIssues.find((i) => i.code === issueCode);
  if (!issue) { showToast(t('toast.issueNotFound')); return; }

  const pages = pagesForAuditIssue(crawl, issueCode);
  if (issueModalEl) issueModalEl.remove();

  issueModalEl = document.createElement('div');
  issueModalEl.className = 'modal-backdrop';
  issueModalEl.style.zIndex = '300';
  issueModalEl.innerHTML = `
    <div class="modal-card issue-detail-card" role="dialog" aria-modal="true" aria-label="Betroffene Seiten">
      <div class="modal-header">
        <strong>${escapeHtml(issue.title)}</strong>
        <button type="button" class="btn-close" aria-label="Schließen">&times;</button>
      </div>
      <div class="issue-detail-body">
        <div class="issue-detail-reason muted">${escapeHtml(issue.reason)}</div>
        <div class="issue-detail-meta"><strong>${pages.length}</strong> betroffene Seite${pages.length === 1 ? '' : 'n'} · Schwere: ${issue.severity === 'critical' ? 'Kritisch' : issue.severity === 'warning' ? 'Warnung' : 'Hinweis'}</div>
        <div class="issue-pages-list table-container">
          <table class="data-table">
            <thead>
              <tr>
                <th>Seite</th>
                <th class="num">HTTP</th>
                <th class="num">Score</th>
              </tr>
            </thead>
            <tbody>
              ${pages.map((p) => `
                <tr data-issue-page-url="${escapeHtml(p.url || '')}">
                  <td style="font-family:monospace;font-size:11.5px;max-width:420px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(p.url || '')}">${escapeHtml(p.path || p.url || '-')}</td>
                  <td class="num">${p.finalStatus || p.status || '–'}</td>
                  <td class="num">${renderScorePill(p.audit?.overall ?? 0, p.audit?.grade || '–')}</td>
                </tr>
              `).join('') || '<tr><td colspan="3" class="empty-table">Keine Seiten betroffen.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
      <div class="issue-detail-footer">
        <button type="button" class="btn btn-outline btn-xs" data-issue-download>CSV herunterladen</button>
        <button type="button" class="btn btn-primary btn-xs" data-issue-close>Schließen</button>
      </div>
    </div>`;

  const close = () => { issueModalEl?.remove(); issueModalEl = null; };
  issueModalEl.querySelector('.btn-close').addEventListener('click', close);
  issueModalEl.querySelector('[data-issue-close]').addEventListener('click', close);
  issueModalEl.addEventListener('click', (e) => { if (e.target === issueModalEl) close(); });
  issueModalEl.querySelector('[data-issue-download]').addEventListener('click', () => downloadAuditIssueCsv(issue, pages));

  issueModalEl.querySelectorAll('tr[data-issue-page-url]').forEach((tr) => {
    const pageUrl = tr.dataset.issuePageUrl;
    if (!pageUrl) return;
    tr.style.cursor = 'pointer';
    tr.addEventListener('click', () => { close(); openDrawer(pageUrl, 'audit'); });
  });

  document.body.appendChild(issueModalEl);
}

function formatDate(raw) {
  if (!raw) return '-';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw).slice(0, 10);
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatClock(raw) {
  const date = raw ? new Date(raw) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : 'läuft';
}

// Compact square UI glyphs: locally inlined Tabler Icons, MIT license.
const UI_ICONS = {
  title: '<path d="M6 4l12 0M18 4v16M6 20l12 0M9 4v16" />',
  description: '<path d="M4 6l16 0M4 12l16 0M4 18l10 0" />',
  link: '<path d="M10 14a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 10a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.2 7.4-8 9-4.8-1.6-8-4.5-8-9V6zM9 12l2 2 4-4" />',
  image: '<path d="M4 4h16v16H4zM4 15l4-4c.93-.93 2.07-.93 3 0l4 4M14 14l1-1c.93-.93 2.07-.93 3 0l2 2M14 8h.01" />',
  external: '<path d="M12 6H6v12h12v-6M11 13l9-9M15 4h5v5" />',
  tracking: '<path d="M4 4h16v16H4zM8 16v-3M12 16V8M16 16v-6" />',
  schema: '<path d="M8 4l-4 8 4 8M16 4l4 8-4 8M13 5l-2 14" />',
  code: '<path d="M5 4h14v16H5zM8 8h8M8 12h5M8 16h3" />',
  clipboard: '<path d="M9 5H6v16h12V5h-3M9 3h6v4H9zM9 12h6M9 16h4" />',
  // Audit badges
  alert: '<path d="M12 3L2 20h20zM12 10v4M12 17h.01" />',
  warn: '<path d="M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v5M12 16h.01" />',
  info: '<path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8h.01M12 11v6" />',
  search: '<circle cx="11" cy="11" r="6" /><path d="M20 20l-4.8-4.8" />',
  bolt: '<path d="M13 2L5 13h5l-1 9 8-11h-5z" />'
};

function uiIcon(name) {
  return `<svg class="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${UI_ICONS[name] || UI_ICONS.code}</svg>`;
}

/** Help tip keys for crawl option labels (Welcome + Options modal). */
const SETTING_TIP_KEYS = {
  mode: 'tip.mode',
  rendering: 'tip.rendering',
  maxPages: 'tip.maxPages',
  speed: 'tip.speed',
  pagespeed: 'tip.pagespeed',
  basicAuth: 'tip.basicAuth',
  session: 'tip.session'
};

const SETTING_TIP_LABEL_KEYS = {
  mode: 'welcome.mode',
  rendering: 'welcome.rendering',
  maxPages: 'welcome.maxPages',
  speed: 'welcome.speed',
  pagespeed: 'welcome.pagespeed',
  basicAuth: 'welcome.basicAuth',
  session: 'welcome.session'
};

function remountSettingTips(root = document) {
  root.querySelectorAll('[data-setting-tip]').forEach((el) => {
    el.querySelectorAll('.help-tip').forEach((btn) => btn.remove());
    delete el.dataset.tipMounted;
  });
  mountSettingTips(root);
}

function mountSettingTips(root = document) {
  root.querySelectorAll('[data-setting-tip]').forEach((el) => {
    if (el.dataset.tipMounted === '1') return;
    const key = el.getAttribute('data-setting-tip');
    const tipKey = SETTING_TIP_KEYS[key];
    if (!tipKey) return;
    const text = t(tipKey);
    el.dataset.tipMounted = '1';
    el.classList.add('field-label-with-tip');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'help-tip';
    btn.dataset.tip = text;
    const labelKey = SETTING_TIP_LABEL_KEYS[key];
    btn.setAttribute('aria-label', `${t('tip.help')}: ${labelKey ? t(labelKey) : key}`);
    btn.innerHTML = uiIcon('info');
    const stop = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    btn.addEventListener('click', stop);
    btn.addEventListener('mousedown', stop);
    el.appendChild(btn);
  });
}

const LANG_META = {
  de: { flag: '🇩🇪', code: 'DE' },
  en: { flag: '🇬🇧', code: 'EN' },
  tr: { flag: '🇹🇷', code: 'TR' }
};

function closeLangDropdown() {
  const wrap = $('langSwitcher');
  const btn = $('langDdBtn');
  const menu = $('langDdMenu');
  if (!wrap || !btn || !menu) return;
  wrap.classList.remove('is-open');
  btn.setAttribute('aria-expanded', 'false');
  menu.classList.add('hidden');
}

function openLangDropdown() {
  const wrap = $('langSwitcher');
  const btn = $('langDdBtn');
  const menu = $('langDdMenu');
  if (!wrap || !btn || !menu) return;
  wrap.classList.add('is-open');
  btn.setAttribute('aria-expanded', 'true');
  menu.classList.remove('hidden');
  const selected = menu.querySelector(`[data-lang="${getLanguage()}"]`);
  selected?.focus?.();
}

function syncLangSwitcher() {
  const lang = getLanguage();
  const meta = LANG_META[lang] || LANG_META.de;
  const wrap = $('langSwitcher');
  const btn = $('langDdBtn');
  const flag = $('langDdFlag');
  const code = $('langDdCode');
  const menu = $('langDdMenu');
  if (btn) {
    btn.setAttribute('aria-label', t('lang.label'));
    btn.title = t(`lang.${lang}`);
  }
  if (flag) flag.textContent = meta.flag;
  if (code) code.textContent = meta.code;
  menu?.querySelectorAll('.lang-dd-option').forEach((opt) => {
    const active = opt.dataset.lang === lang;
    opt.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  // Keep names translated without wiping flags
  menu?.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });
  if (wrap && !wrap.classList.contains('is-open')) closeLangDropdown();
}

function refreshUiLanguage() {
  applyDomI18n(document);
  remountSettingTips();
  syncLangSwitcher();
  syncPageSizeOptions();
  const crawlOpt = $('crawlSelect')?.querySelector('option[value=""]');
  if (crawlOpt) crawlOpt.textContent = t('top.crawlsCount', { n: state.crawlsList.length });
  if (state.currentCrawl) {
    renderPagesTable({ rebuildHeader: true });
    if (state.activeTab === 'audit') renderAuditTab();
    else if (state.activeTab === 'headings') renderHeadingsTab();
    else if (state.activeTab === 'links') renderLinksTab();
    else if (state.activeTab === 'redirects') renderRedirectsTab();
  }
  if (state.showWelcome) renderRecentCrawlsOnWelcome();
  if (window.__SCU_VERSION_INFO__) setBrandVersion(window.__SCU_VERSION_INFO__);
  renderHeaderState();
  bindPasswordToggles(document);
}

function crawlPercent(crawl) {
  const crawled = Math.max(0, Number(crawl.progress?.crawled) || 0);
  const queued = Math.max(1, Number(crawl.progress?.queued) || 0);
  const total = Math.max(1, crawled + queued);
  return Math.min(100, Math.round((crawled / total) * 100));
}

function shortenUrl(urlStr, origin) {
  if (!urlStr) return '';
  try {
    const u = new URL(urlStr);
    if (origin && u.origin === origin) return `${u.pathname}${u.search}`;
    return urlStr.replace(/^https?:\/\//i, '');
  } catch {
    return urlStr;
  }
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function parsePageSpeedSelect(raw) {
  const value = String(raw || 'sample-10');
  if (value === 'all') return { pageSpeedMode: 'all', pageSpeedSampleSize: 0 };
  const match = /^sample-(\d+)$/.exec(value);
  if (match) {
    return {
      pageSpeedMode: 'sample',
      pageSpeedSampleSize: Math.min(50, Math.max(1, Number(match[1]) || 10))
    };
  }
  // Legacy: "sample" ohne Zahl
  if (value === 'sample') return { pageSpeedMode: 'sample', pageSpeedSampleSize: 10 };
  return { pageSpeedMode: 'sample', pageSpeedSampleSize: 10 };
}

function pageSpeedSelectValue(mode, sampleSize) {
  if (mode === 'all') return 'all';
  const n = Number(sampleSize) || 10;
  if (n <= 5) return 'sample-5';
  if (n <= 10) return 'sample-10';
  return 'sample-20';
}

function getTopbarCrawlPayload() {
  const pageSpeed = parsePageSpeedSelect($('modalPageSpeedMode')?.value);
  return {
    url: $('topUrlInput').value.trim(),
    mode: $('modalMode').value || 'site',
    renderMode: $('modalRenderMode').value || 'auto',
    maxPages: getSelectedMaxPages('modalMaxPages', 'modalMaxPagesCustom'),
    concurrency: getSelectedConcurrency('modalConcurrency'),
    useSitemap: $('modalUseSitemap').checked,
    followLinks: $('modalFollowLinks').checked,
    ...pageSpeed,
    auth: ($('modalAuthUser').value || $('modalAuthPass').value)
      ? { username: $('modalAuthUser').value, password: $('modalAuthPass').value }
      : state.lastAuth,
    sessionId: state.sessionId || undefined
  };
}

function crawlPageSpeedMeta() {
  const c = state.currentCrawl;
  const mode = c?.pageSpeedSummary?.mode || c?.pageSpeedMode || 'sample';
  const configured = Number(c?.pageSpeedSampleSize);
  const measured = Number(c?.pageSpeedSummary?.pageCount || c?.pageSpeedSummary?.sampleCount);
  // Prefer configured sample size (e.g. 10), not “how many finished measuring”
  const sampleSize = (Number.isFinite(configured) && configured > 0)
    ? configured
    : (Number.isFinite(measured) && measured > 0 ? measured : 10);
  return { mode, sampleSize: Math.max(1, sampleSize) };
}

function pageSpeedSampleLabel(sampleSize) {
  return t('ps.sampleMark', { n: sampleSize });
}

function renderPageSpeedSampleMark(tip, label) {
  return `<span class="ps-cell-with-tip">
    <span class="pill pill-gray">${escapeHtml(label)}</span>
    <button type="button" class="help-tip" data-tip="${escapeHtml(tip)}" aria-label="Hilfe: ${escapeHtml(label)}" data-stop-row="1">${uiIcon('info')}</button>
  </span>`;
}

function renderPageSpeedCell(page, kind) {
  const { mode, sampleSize } = crawlPageSpeedMeta();
  const sampleLabel = pageSpeedSampleLabel(sampleSize);
  const sampleTip = t('ps.sampleTip', { n: sampleSize });
  const pendingSampleTip = t('ps.pendingSample', { n: sampleSize });
  const pendingAllTip = t('ps.pendingAll');

  const ps = page?.pageSpeed;
  const hasScore = ps && (
    Number.isFinite(Number(ps.overall))
    || Number.isFinite(Number(ps.mobile?.score))
    || Number.isFinite(Number(ps.desktop?.score))
  );

  // No measurement yet (crawl läuft / PS-Phase steht noch aus)
  if (!ps || (!hasScore && ps.measured !== true && ps.measured !== false)) {
    if (mode === 'sample') return renderPageSpeedSampleMark(pendingSampleTip, sampleLabel);
    return renderPageSpeedSampleMark(pendingAllTip, '…');
  }

  // Sample-Crawl: Seite nicht in der Stichprobe
  if (ps.measured === false || (mode === 'sample' && !hasScore)) {
    return renderPageSpeedSampleMark(sampleTip, sampleLabel);
  }

  let score = null;
  if (kind === 'mobile') score = ps.mobile?.score;
  else if (kind === 'desktop') score = ps.desktop?.score;
  else score = ps.overall;
  if (score == null || !Number.isFinite(Number(score))) {
    if (mode === 'sample' || ps.mode === 'sample') {
      return renderPageSpeedSampleMark(sampleTip, sampleLabel);
    }
    return '<span class="muted">–</span>';
  }
  const pill = renderScorePill(score, null, page.url);
  if ((ps.mode === 'sample' || mode === 'sample') && ps.measured) {
    return `<span title="${escapeHtml(t('ps.measuredSample'))}">${pill}</span>`;
  }
  return pill;
}

function renderImageWeightCell(page, kind) {
  const { mode, sampleSize } = crawlPageSpeedMeta();
  const ps = page?.pageSpeed;
  if (!ps || ps.measured === false) {
    const tip = ps?.measured === false
      ? `Keine Image-Weight-Messung: Seite nicht im PageSpeed-Sample (${sampleSize}).`
      : `Bild-KB erscheinen nach der PageSpeed-Phase${mode === 'sample' ? ` (Sample ${sampleSize})` : ''}.`;
    return renderPageSpeedSampleMark(tip, mode === 'sample' ? pageSpeedSampleLabel(sampleSize) : '…');
  }
  const kb = kind === 'desktop' ? ps.desktop?.imageKbTotal : ps.mobile?.imageKbTotal;
  if (kb == null || !Number.isFinite(Number(kb))) return '<span class="muted">–</span>';
  const n = Number(kb);
  const cls = n > 1500 ? 'pill-amber' : n > 1000 ? 'pill-blue' : 'pill-green';
  const heavy = kind === 'desktop'
    ? (ps.desktop?.heavyImages?.length || 0)
    : (ps.mobile?.heavyImages?.length || 0);
  const tip = `Tatsächlich geladene Bild-Bytes (${kind === 'desktop' ? 'Desktop' : 'Mobile'}-Viewport). srcset-Stufen ohne Load zählen nicht.${heavy ? ` ${heavy} Datei(en) ≥100 KB.` : ''}`;
  return `<span class="pill ${cls} tabular" title="${escapeHtml(tip)}">${n.toLocaleString('de-DE')} KB</span>`;
}

function imageFileLabel(url) {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || '');
    return name || url;
  } catch {
    return String(url || '');
  }
}

/** HTML inventory image sizes (every page) — not PageSpeed loaded bytes. */
function renderImagesSizesCell(page) {
  const list = Array.isArray(page?.images) ? page.images : [];
  if (!list.length) {
    return `<span class="dash-muted" title="${escapeHtml(t('col.imagesSizesEmpty'))}">–</span>`;
  }
  const heavy = Number(page.imagesHeavyCount) || list.filter((i) => i.heavy).length;
  const items = list.slice(0, 24).map((img) => {
    const label = imageFileLabel(img.url);
    const size = img.kb == null ? '?' : `${Number(img.kb).toLocaleString('de-DE')} KB`;
    const cls = img.heavy ? 'img-size-item is-heavy' : 'img-size-item';
    return `<span class="${cls}" title="${escapeHtml(img.url || '')}">${escapeHtml(label)} <strong class="tabular">${escapeHtml(size)}</strong></span>`;
  }).join('');
  const more = list.length > 24 ? `<span class="muted small">+${list.length - 24}</span>` : '';
  const badge = heavy
    ? `<span class="pill pill-amber tabular" title="${escapeHtml(t('col.imagesSizesHeavyTip', { n: heavy }))}">≥100 KB: ${heavy}</span>`
    : `<span class="pill pill-green tabular">${list.length}</span>`;
  return `<div class="img-sizes-cell">${badge}<div class="img-sizes-list">${items}${more}</div></div>`;
}

function syncUltraRedirectInputsFromMain() {
  $('ultraRedirectUrlsInput').value = $('redirectUrlsInput').value || '';
  $('ultraOldSitemapUrlInput').value = $('oldSitemapUrlInput').value || '';
}

function syncMainRedirectInputs({ redirectText = '', oldSitemapUrl = '' }) {
  $('redirectUrlsInput').value = redirectText;
  $('oldSitemapUrlInput').value = oldSitemapUrl;
}

function openUltraCheckModal() {
  syncUltraRedirectInputsFromMain();
  $('ultraCheckModal').classList.remove('hidden');
}

function resetUltraCheckState(crawlId = null) {
  if (!state.ultraCheck) return;
  if (!crawlId || state.ultraCheck.crawlId === crawlId) {
    state.ultraCheck = null;
  }
}

/* ==================== UNIFIED TABLE COLUMN REGISTRY ==================== */
function scoreClass(score) {
  if (score >= 88) return 's-high';
  if (score >= 70) return 's-good';
  if (score >= 50) return 's-mid';
  return 's-low';
}

function scoreColorHex(score) {
  if (score >= 88) return '#62c073';
  if (score >= 70) return '#52a8ff';
  if (score >= 50) return '#999999';
  return '#ededed';
}

function renderScorePill(score, grade = null, pageUrl = null) {
  const s = Number(score ?? 0);
  const label = grade ? `${s} · ${grade}` : `${s}`;
  const attr = pageUrl ? ` data-open-audit="${escapeHtml(pageUrl)}"` : '';
  return `<span class="score-badge ${scoreClass(s)}"${attr} title="Score: ${s}/100 – Klicken für Detail-Begründung">${label}</span>`;
}

function renderStatusPill(status, error) {
  const reason = humanizeCrawlErrorMessage(error) || (status === 0 ? t('err.connection') : null);
  if (reason || status === 0) {
    return `<span class="pill pill-red" title="${escapeHtml(reason || 'Fehler')}">ERR</span>`;
  }
  if (status >= 200 && status < 300) return `<span class="pill pill-green">${status}</span>`;
  if (status >= 300 && status < 400) return `<span class="pill pill-amber">${status}</span>`;
  return `<span class="pill pill-red" title="${escapeHtml(`HTTP ${status}`)}">${status}</span>`;
}

function renderHeadingSummaryCell(p) {
  const c = p.headingCounts || { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  const h1Cls = c.h1 === 1 ? 'ok' : (c.h1 === 0 ? 'err' : 'warn');
  const pills = [`<span class="h-mini ${h1Cls}">H1:${c.h1 || 0}</span>`];
  const extraLevels = Object.keys(c)
    .filter((k) => /^h\d+$/.test(k) && k !== 'h1' && c[k] > 0)
    .map((k) => Number(k.slice(1)))
    .sort((a, b) => a - b);
  for (const lvl of extraLevels) {
    pills.push(`<span class="h-mini">H${lvl}:${c[`h${lvl}`]}</span>`);
  }
  if (p.headingIssues?.skippedLevels?.length) {
    pills.push(`<span class="h-mini warn" title="Übersprungene Überschriften-Ebene">⚠ Sprung</span>`);
  }
  return `<div class="h-summary" data-open-headings="${escapeHtml(p.url)}">${pills.join('')}</div>`;
}

function getNumberedHeadings(headings = []) {
  const seen = {};
  return headings.map((h) => {
    seen[h.level] = (seen[h.level] || 0) + 1;
    return { ...h, ordinal: seen[h.level] };
  });
}

function renderFullHOutlineCell(p) {
  if (p.error || p.status === 0) {
    const reason = pageCrawlFailureReason(p) || 'Seite nicht geladen';
    return `<span class="pill pill-red" title="${escapeHtml(reason)}">⚠ ${escapeHtml(reason)}</span>`;
  }
  const headings = getNumberedHeadings(p.headings || []);
  if (!headings.length) {
    return `<span class="pill pill-red">Keine H-Tags</span>`;
  }
  const cellKey = `${p.url}::outline`;
  const expanded = state.expandAllTableHeadings || state.expandedCellKeys.has(cellKey);
  const limit = expanded ? headings.length : 3;
  const skippedMap = new Map((p.headingIssues?.skippedLevels || []).map((s) => [s.index, s]));

  const items = headings.slice(0, limit).map((h, idx) => {
    const jump = skippedMap.get(idx);
    const jumpTag = jump ? ` <span class="pill pill-amber" style="font-size:9.5px;padding:0 4px">⚠ ${jump.from}→${jump.to}</span>` : '';
    const txt = h.empty
      ? `<span class="mini-h-text" style="color:var(--red-text);font-style:italic">(leer)</span>`
      : `<span class="mini-h-text">${escapeHtml(h.text)}</span>`;
    const lvlCls = h.level <= 6 ? h.level : 'deep';
    return `<div class="mini-h-item lvl-${lvlCls}"><span class="h-tag l${lvlCls}">${h.ordinal}. ${h.tag}</span>${txt}${jumpTag}</div>`;
  }).join('');

  const remaining = headings.length - limit;
  const toggleBtn = headings.length > 3
    ? `<button type="button" class="mini-h-more" data-toggle-cell="${escapeHtml(cellKey)}">${expanded ? 'Weniger anzeigen' : `+ ${remaining} weitere (${headings.length} ges.)`}</button>`
    : '';

  return `<div class="mini-h-tree">${items}${toggleBtn}</div>`;
}

function renderSingleLevelHCell(p, level) {
  if (p.error || p.status === 0) {
    return `<span class="dash-muted" title="${escapeHtml(pageCrawlFailureReason(p) || 'Nicht geladen')}">–</span>`;
  }
  const items = (p.headings || []).filter((h) => h.level === level);
  if (!items.length) {
    if (level === 1) return `<span class="pill pill-red">⚠ Keine H1</span>`;
    return `<span class="dash-muted">–</span>`;
  }
  const cellKey = `${p.url}::h${level}`;
  const expanded = state.expandAllTableHeadings || state.expandedCellKeys.has(cellKey);
  const limit = expanded ? items.length : 3;

  const warningBadge = level === 1 && items.length > 1
    ? `<div style="margin-bottom:3px"><span class="pill pill-amber">${items.length}× H1</span></div>`
    : '';

  const lvlCls = level <= 6 ? level : 'deep';
  const lines = items.slice(0, limit).map((h, idx) => {
    return `<div class="h-col-line l${lvlCls}"><span class="h-ord-tag">${idx + 1}. H${level}</span><span class="h-col-text">${h.empty ? '<em>(leer)</em>' : escapeHtml(h.text)}</span></div>`;
  }).join('');

  const remaining = items.length - limit;
  const toggleBtn = items.length > 3
    ? `<button type="button" class="mini-h-more" data-toggle-cell="${escapeHtml(cellKey)}">${expanded ? 'Weniger' : `+ ${remaining} weitere`}</button>`
    : '';

  return `${warningBadge}<div class="h-col-list">${lines}${toggleBtn}</div>`;
}

function getHeadingSlotText(p, level, index) {
  let seen = 0;
  const hs = p.headings || [];
  for (let i = 0; i < hs.length; i++) {
    if (hs[i].level === level) {
      seen += 1;
      if (seen === index) return hs[i];
    }
  }
  return null;
}

function renderIndividualHSlotCell(p, level, index) {
  if (p.error || p.status === 0) {
    return `<span class="dash-muted" title="${escapeHtml(pageCrawlFailureReason(p) || 'Nicht geladen')}">–</span>`;
  }
  const h = getHeadingSlotText(p, level, index);
  if (!h) {
    if (level === 1 && index === 1) return `<span class="pill pill-red">⚠ Keine H1</span>`;
    return `<span class="dash-muted">–</span>`;
  }
  const lvlCls = level <= 6 ? level : 'deep';
  return `<div class="h-col-line l${lvlCls}"><span class="h-col-text">${h.empty ? '<em>(leer)</em>' : escapeHtml(h.text)}</span></div>`;
}

/* Tracker logo badges: shows automatically detected tools (Wappalyzer DB)
 * as brand SVG chips + manual rule badges. Only active ones render a logo. */
function trackerLogoSrc(icon) {
  return `/trackers/${icon}.svg`;
}

function renderTrackingBadges(p) {
  const tools = p.tracking?.tools || [];
  const rules = state.currentCrawl?.trackerRules || state.settings.trackers || [];
  const badgeMap = p.tracking?.badgeMap || {};

  const chips = [];

  // Automatic tools first: square brand-logo chips
  for (const t of tools) {
    const tip = `${t.name} · ${t.category}`;
    if (t.icon) {
      chips.push(
        `<span class="t-logo" title="${escapeHtml(tip)}"><img src="${trackerLogoSrc(t.icon)}" alt="${escapeHtml(t.name)}" loading="lazy" onerror="this.parentElement.classList.add('fallback');this.remove()" /></span>`
      );
    } else {
      chips.push(`<span class="t-badge active" title="${escapeHtml(tip)}">${escapeHtml(t.name.charAt(0))}</span>`);
    }
  }

  // Manual rules: letter badge only when active and tool not already covered by name
  for (const r of rules) {
    const info = badgeMap[r.id];
    if (!info?.active) continue;
    const covered = tools.some((t) => r.name && t.name && (t.name.toLowerCase().includes(r.name.toLowerCase()) || r.name.toLowerCase().includes(t.name.toLowerCase())));
    if (covered) continue;
    const tip = `${r.name} erkannt (${(info.matchedPatterns || []).slice(0, 3).join(', ')})`;
    chips.push(`<span class="t-badge active manual" title="${escapeHtml(tip)}">${escapeHtml(r.badge)}</span>`);
  }

  if (!chips.length) return `<span class="dash-muted">–</span>`;
  return `<div class="tracking-badges">${chips.join('')}</div>`;
}

const getHeadingsOfLevel = (p, lvl) =>
  (p.headings || []).filter((h) => h.level === lvl).map((h) => h.text || '').join(' | ').toLowerCase();

const TABLE_COLUMNS = [
  // Gruppe 1: Basis & Crawlability
  {
    id: 'site',
    group: 'Basis & Indexierung',
    label: 'Seite (Titel & H1)',
    labelKey: 'col.siteTitleH1',
    header: 'SEITE',
    headerKey: 'col.hdr.site',
    defaultVisible: true,
    defaultWidth: 240,
    sortable: true,
    sortValue: (p) => (p.title || '').toLowerCase(),
    cellClass: 'cell-site',
    render: (p) => {
      const failReason = pageCrawlFailureReason(p);
      if (p.error || p.status === 0) {
        return `<div class="site-title" style="color:var(--red-text)">Seite nicht crawlbar</div><div class="site-sub warn" title="${escapeHtml(failReason || '')}">⚠ ${escapeHtml(failReason || t('err.connection'))}</div>`;
      }
      const h1Sub = p.h1Text
        ? `<div class="site-sub" title="H1: ${escapeHtml(p.h1Text)}">H1: ${escapeHtml(p.h1Text)}</div>`
        : `<div class="site-sub warn">⚠ Keine H1 gesetzt</div>`;
      return `<div class="site-title" title="${escapeHtml(p.title || '(Kein Title)')}">${escapeHtml(p.title || '(Kein Title)')}</div>${h1Sub}`;
    }
  },
  {
    id: 'full_url',
    group: 'Basis & Indexierung',
    label: 'Seite URL (Vollständig)',
    labelKey: 'col.fullUrl',
    header: 'SEITE URL',
    headerKey: 'col.hdr.fullUrl',
    defaultVisible: true,
    defaultWidth: 340,
    sortable: true,
    sortValue: (p) => (p.url || p.finalUrl || '').toLowerCase(),
    cellClass: 'cell-full-url',
    render: (p) => {
      const displayUrl = p.url || p.finalUrl || '';
      const diffFinal = p.finalUrl && p.finalUrl !== p.url
        ? `<div class="full-url-final" title="Finale Ziel-URL: ${escapeHtml(p.finalUrl)}">→ ${escapeHtml(p.finalUrl)}</div>`
        : '';
      return `<a class="full-url-link" href="${escapeHtml(displayUrl)}" target="_blank" rel="noopener noreferrer" data-stop-row="1" title="${escapeHtml(displayUrl)}">${escapeHtml(displayUrl)}</a>${diffFinal}`;
    }
  },
  {
    id: 'path',
    group: 'Basis & Indexierung',
    label: 'Real Path (Pfad)',
    labelKey: 'col.path',
    header: 'REAL PATH',
    headerKey: 'col.hdr.path',
    defaultVisible: true,
    defaultWidth: 190,
    sortable: true,
    sortValue: (p) => (p.path || '').toLowerCase(),
    cellClass: 'cell-path',
    render: (p) => `<span title="${escapeHtml(p.url)}">${escapeHtml(p.path)}</span>${p.renderedWithJs ? ' <span class="pill pill-indigo" style="font-size:9.5px;padding:1px 4px">JS</span>' : ''}`
  },
  {
    id: 'status',
    group: 'Basis & Indexierung',
    label: 'HTTP Status',
    labelKey: 'col.status',
    header: 'STATUS',
    headerKey: 'col.hdr.status',
    defaultVisible: true,
    defaultWidth: 85,
    sortable: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-score',
    sortValue: (p) => Number(p.status || 0),
    render: (p) => renderStatusPill(p.status, p.error)
  },
  {
    id: 'audit_score',
    group: 'Audit Score (SEO · AEO · Hygiene)',
    label: 'Gesamt-Score (0–100)',
    labelKey: 'col.score',
    header: 'SCORE',
    headerKey: 'col.hdr.score',
    defaultVisible: true,
    defaultWidth: 96,
    sortable: true,
    numeric: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-score',
    sortValue: (p) => Number(p.audit?.overall ?? 0),
    render: (p) => renderScorePill(p.audit?.overall ?? 0, p.audit?.grade || '–', p.url)
  },
  {
    id: 'audit_seo',
    group: 'Audit Score (SEO · AEO · Hygiene)',
    label: 'SEO Score',
    header: 'SEO',
    headerKey: 'col.hdr.seo',
    defaultVisible: false,
    defaultWidth: 74,
    sortable: true,
    numeric: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-score',
    sortValue: (p) => Number(p.audit?.categories?.seo ?? 0),
    render: (p) => renderScorePill(p.audit?.categories?.seo ?? 0, null, p.url)
  },
  {
    id: 'audit_aeo',
    group: 'Audit Score (SEO · AEO · Hygiene)',
    label: 'AEO / KI Score',
    header: 'AEO',
    headerKey: 'col.hdr.aeo',
    defaultVisible: false,
    defaultWidth: 74,
    sortable: true,
    numeric: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-score',
    sortValue: (p) => Number(p.audit?.categories?.aeo ?? 0),
    render: (p) => renderScorePill(p.audit?.categories?.aeo ?? 0, null, p.url)
  },
  {
    id: 'audit_hygiene',
    group: 'Audit Score (SEO · AEO · Hygiene · Speed · Mobile · WCAG 2.2)',
    label: 'Hygiene Score',
    header: 'HYGIENE',
    headerKey: 'col.hdr.hygiene',
    defaultVisible: false,
    defaultWidth: 84,
    sortable: true,
    numeric: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-score',
    sortValue: (p) => Number(p.audit?.categories?.hygiene ?? 0),
    render: (p) => renderScorePill(p.audit?.categories?.hygiene ?? 0, null, p.url)
  },
  {
    id: 'audit_speed',
    group: 'Audit Score (SEO · AEO · Hygiene · Speed · Mobile · WCAG 2.2)',
    label: 'PageSpeed Gesamt',
    labelKey: 'col.psOverall',
    header: 'PS GESAMT',
    headerKey: 'col.hdr.psOverall',
    defaultVisible: true,
    defaultWidth: 88,
    sortable: true,
    numeric: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-score',
    sortValue: (p) => Number(p.pageSpeed?.overall ?? (p.pageSpeed?.measured === false ? -2 : p.audit?.categories?.speed ?? -1)),
    render: (p) => renderPageSpeedCell(p, 'overall')
  },
  {
    id: 'pagespeed_mobile',
    group: 'Audit Score (SEO · AEO · Hygiene · Speed · Mobile · WCAG 2.2)',
    label: 'PageSpeed Mobile',
    labelKey: 'col.psMobile',
    header: 'PS MOBILE',
    headerKey: 'col.hdr.psMobile',
    defaultVisible: true,
    defaultWidth: 88,
    sortable: true,
    numeric: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-score',
    sortValue: (p) => Number(p.pageSpeed?.mobile?.score ?? (p.pageSpeed?.measured === false ? -2 : -1)),
    render: (p) => renderPageSpeedCell(p, 'mobile')
  },
  {
    id: 'pagespeed_desktop',
    group: 'Audit Score (SEO · AEO · Hygiene · Speed · Mobile · WCAG 2.2)',
    label: 'PageSpeed Desktop',
    labelKey: 'col.psDesktop',
    header: 'PS DESKTOP',
    headerKey: 'col.hdr.psDesktop',
    defaultVisible: true,
    defaultWidth: 96,
    sortable: true,
    numeric: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-score',
    sortValue: (p) => Number(p.pageSpeed?.desktop?.score ?? (p.pageSpeed?.measured === false ? -2 : -1)),
    render: (p) => renderPageSpeedCell(p, 'desktop')
  },
  {
    id: 'pagespeed_mobile_img',
    group: 'Audit Score (SEO · AEO · Hygiene · Speed · Mobile · WCAG 2.2)',
    label: 'Bilder Mobile KB (geladen)',
    labelKey: 'col.imgMobile',
    header: 'IMG M KB',
    headerKey: 'col.hdr.imgMobile',
    defaultVisible: false,
    defaultWidth: 92,
    sortable: true,
    numeric: true,
    drawerTab: 'seo',
    drawerFocus: 'images-weight',
    sortValue: (p) => Number(p.pageSpeed?.mobile?.imageKbTotal ?? (p.pageSpeed?.measured === false ? -2 : -1)),
    render: (p) => renderImageWeightCell(p, 'mobile')
  },
  {
    id: 'pagespeed_desktop_img',
    group: 'Audit Score (SEO · AEO · Hygiene · Speed · Mobile · WCAG 2.2)',
    label: 'Bilder Desktop KB (geladen)',
    labelKey: 'col.imgDesktop',
    header: 'IMG D KB',
    headerKey: 'col.hdr.imgDesktop',
    defaultVisible: false,
    defaultWidth: 92,
    sortable: true,
    numeric: true,
    drawerTab: 'seo',
    drawerFocus: 'images-weight',
    sortValue: (p) => Number(p.pageSpeed?.desktop?.imageKbTotal ?? (p.pageSpeed?.measured === false ? -2 : -1)),
    render: (p) => renderImageWeightCell(p, 'desktop')
  },
  {
    id: 'audit_mobile',
    group: 'Audit Score (SEO · AEO · Hygiene · Speed · Mobile · WCAG 2.2)',
    label: 'Mobile Score',
    header: 'MOBILE',
    headerKey: 'col.hdr.mobile',
    defaultVisible: false,
    defaultWidth: 78,
    sortable: true,
    numeric: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-score',
    sortValue: (p) => Number(p.audit?.categories?.mobile ?? 0),
    render: (p) => renderScorePill(p.audit?.categories?.mobile ?? 0, null, p.url)
  },
  {
    id: 'audit_wcag',
    group: 'Audit Score (SEO · AEO · Hygiene · Speed · Mobile · WCAG 2.2)',
    label: 'WCAG 2.2 Score',
    header: 'WCAG 2.2',
    headerKey: 'col.hdr.wcag',
    defaultVisible: false,
    defaultWidth: 88,
    sortable: true,
    numeric: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-score',
    sortValue: (p) => Number(p.audit?.categories?.wcag ?? 0),
    render: (p) => renderScorePill(p.audit?.categories?.wcag ?? 0, null, p.url)
  },
  {
    id: 'audit_reason',
    group: 'Audit Score (SEO · AEO · Hygiene · Speed · Mobile · WCAG 2.2)',
    label: 'Score-Begründung',
    labelKey: 'col.reason',
    header: 'BEGRÜNDUNG',
    headerKey: 'col.hdr.reason',
    defaultVisible: true,
    defaultWidth: 270,
    sortable: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-issues',
    sortValue: (p) => (p.audit?.summary || '').toLowerCase(),
    cellClass: 'cell-reason',
    render: (p) => `<div data-open-audit="${escapeHtml(p.url)}" title="Klicken für vollständige Auswertung">${escapeHtml(p.audit?.summary || '–')}</div>`
  },
  {
    id: 'index',
    group: 'Basis & Indexierung',
    label: 'Index / Noindex',
    header: 'INDEX',
    defaultVisible: true,
    defaultWidth: 95,
    sortable: true,
    drawerTab: 'seo',
    drawerFocus: 'meta-robots',
    sortValue: (p) => (p.indexable ? 1 : 0),
    render: (p) => `<span class="pill ${p.indexable ? 'pill-green' : 'pill-amber'}">${p.indexable ? 'Index' : 'Noindex'}</span>`
  },
  {
    id: 'follow',
    group: 'Basis & Indexierung',
    label: 'Follow / Nofollow',
    header: 'FOLLOW',
    defaultVisible: true,
    defaultWidth: 95,
    sortable: true,
    drawerTab: 'seo',
    drawerFocus: 'meta-robots',
    sortValue: (p) => (p.followable ? 1 : 0),
    render: (p) => `<span class="pill ${p.followable ? 'pill-green' : 'pill-amber'}">${p.followable ? 'Follow' : 'Nofollow'}</span>`
  },
  {
    id: 'robots_txt',
    group: 'Basis & Indexierung',
    label: 'Robots.txt Status',
    header: 'ROBOTS.TXT',
    defaultVisible: true,
    defaultWidth: 145,
    sortable: true,
    drawerTab: 'seo',
    drawerFocus: 'meta-robots',
    sortValue: (p) => {
      const st = p.robotsTxtStatus ?? state.currentCrawl?.robotsTxtStatus;
      if (p.blockedByRobotsTxt) return `0_blockiert_${p.robotsDisallowRule || ''}`;
      if (st === 404) return '1_keine_404';
      if (st !== null && st !== undefined && (st === 0 || st >= 400)) return `1_fehler_${st}`;
      return `2_erlaubt_${st || 200}`;
    },
    cellClass: 'cell-nowrap',
    render: (p) => {
      const st = p.robotsTxtStatus ?? state.currentCrawl?.robotsTxtStatus;
      const stLabel = st !== null && st !== undefined ? ` (${st})` : '';
      if (p.blockedByRobotsTxt) {
        const ruleTip = p.robotsDisallowRule
          ? `Durch robots.txt blockiert: Disallow ${p.robotsDisallowRule}`
          : 'Durch robots.txt blockiert';
        return `<span class="pill pill-red" title="${escapeHtml(ruleTip)} – robots.txt HTTP ${st || 200}">Blockiert${escapeHtml(stLabel)}</span>`;
      }
      if (st === 404) {
        return `<span class="pill pill-gray" title="Keine robots.txt vorhanden (HTTP 404)">Keine (404)</span>`;
      }
      if (st !== null && st !== undefined && (st === 0 || st >= 400)) {
        return `<span class="pill pill-red" title="robots.txt nicht abrufbar (HTTP ${st || 'ERR'})">Fehler (${st || 'ERR'})</span>`;
      }
      return `<span class="pill pill-green" title="Erlaubt laut robots.txt${st ? ` (HTTP ${st})` : ''}">Erlaubt${escapeHtml(stLabel)}</span>`;
    }
  },
  {
    id: 'sitemap',
    group: 'Basis & Indexierung',
    label: 'In Sitemap',
    header: 'SITEMAP',
    defaultVisible: true,
    defaultWidth: 95,
    sortable: true,
    drawerTab: 'seo',
    drawerFocus: 'meta-robots',
    sortValue: (p) => (p.inSitemap ? 1 : 0),
    render: (p) => `<span class="pill ${p.inSitemap ? 'pill-green' : 'pill-gray'}">${p.inSitemap ? 'Ja' : 'Nein'}</span>`
  },
  {
    id: 'sitemap_lastmod',
    group: 'Basis & Indexierung',
    label: 'Sitemap Lastmod',
    header: 'SITEMAP LASTMOD',
    defaultVisible: true,
    defaultWidth: 145,
    sortable: true,
    drawerTab: 'seo',
    drawerFocus: 'meta-robots',
    sortValue: (p) => {
      if (!p.inSitemap) return '0_nicht_in_sitemap';
      if (!p.sitemapLastmod) return '1_kein_lastmod';
      return `2_${p.sitemapLastmod}`;
    },
    cellClass: 'cell-nowrap',
    render: (p) => {
      if (!p.inSitemap) {
        return `<span class="pill pill-gray" title="URL steht nicht in der Sitemap">Nicht in Sitemap</span>`;
      }
      if (!p.sitemapLastmod) {
        return `<span class="pill pill-amber" title="URL ist in der Sitemap, hat aber keinen &lt;lastmod&gt;-Eintrag">Kein lastmod</span>`;
      }
      return `<span class="pill pill-green" title="Sitemap &lt;lastmod&gt;: ${escapeHtml(p.sitemapLastmod)}">${formatDate(p.sitemapLastmod)}</span>`;
    }
  },
  {
    id: 'canonical',
    group: 'Basis & Indexierung',
    label: 'Canonical',
    header: 'CANONICAL',
    defaultVisible: true,
    defaultWidth: 160,
    sortable: true,
    drawerTab: 'seo',
    drawerFocus: 'meta-canonical',
    sortValue: (p) => (p.canonicalType === 'other' ? `2_${p.canonical || ''}` : p.canonicalType === 'self' ? '1_self' : '0_none').toLowerCase(),
    cellClass: 'cell-nowrap',
    render: (p) => p.canonicalType === 'other'
      ? `<span class="pill pill-blue" title="${escapeHtml(p.canonical)}">${escapeHtml(p.canonical)}</span>`
      : p.canonicalType === 'self'
        ? `<span class="dash-muted" title="Self-Canonical: ${escapeHtml(p.canonical)}">Self</span>`
        : `<span class="dash-muted">–</span>`
  },
  {
    id: 'redirect',
    group: 'Basis & Indexierung',
    label: 'Redirect 301',
    header: 'REDIRECT',
    defaultVisible: true,
    defaultWidth: 180,
    sortable: true,
    drawerTab: 'links',
    drawerFocus: 'redirect-chain',
    sortValue: (p) => (p.hasRedirect ? `${p.redirectStatus}_${p.redirectTarget || ''}` : '').toLowerCase(),
    cellClass: 'cell-nowrap',
    render: (p) => p.hasRedirect
      ? `<span class="pill pill-amber" title="${escapeHtml(p.redirectTarget)}">${p.redirectStatus} → ${escapeHtml(p.redirectTarget)}</span>`
      : `<span class="dash-muted">–</span>`
  },

  // Gruppe 2: Gesamte H-Struktur (direkt in der Tabelle!)
  {
    id: 'h_outline',
    group: 'H-Struktur',
    label: 'H-Struktur (komplett)',
    header: 'H-STRUKTUR (KOMPLETT)',
    defaultVisible: true,
    defaultWidth: 340,
    sortable: true,
    drawerTab: 'headings',
    drawerFocus: 'headings-tree',
    sortValue: (p) => Number(p.headingCounts?.total || 0),
    cellClass: 'cell-h-outline',
    render: (p) => renderFullHOutlineCell(p)
  },
  {
    id: 'h_counts',
    group: 'H-Struktur',
    label: 'H-Zähler',
    header: 'H ZÄHLER',
    defaultVisible: false,
    defaultWidth: 190,
    sortable: true,
    drawerTab: 'headings',
    drawerFocus: 'headings-tree',
    sortValue: (p) => Number(p.headingCounts?.total || 0),
    render: (p) => renderHeadingSummaryCell(p)
  },
  {
    id: 'h1',
    group: 'H-Struktur',
    label: 'H1 (Texte)',
    header: 'H1',
    defaultVisible: false,
    defaultWidth: 230,
    sortable: true,
    drawerTab: 'headings',
    drawerFocus: 'headings-tree',
    sortValue: (p) => getHeadingsOfLevel(p, 1),
    cellClass: 'cell-h-level',
    render: (p) => renderSingleLevelHCell(p, 1)
  },
  {
    id: 'h2',
    group: 'H-Struktur',
    label: 'H2 (Texte)',
    header: 'H2',
    defaultVisible: false,
    defaultWidth: 220,
    sortable: true,
    drawerTab: 'headings',
    drawerFocus: 'headings-tree',
    sortValue: (p) => getHeadingsOfLevel(p, 2),
    cellClass: 'cell-h-level',
    render: (p) => renderSingleLevelHCell(p, 2)
  },
  {
    id: 'h3',
    group: 'H-Struktur',
    label: 'H3 (Texte)',
    header: 'H3',
    defaultVisible: false,
    defaultWidth: 220,
    sortable: true,
    drawerTab: 'headings',
    drawerFocus: 'headings-tree',
    sortValue: (p) => getHeadingsOfLevel(p, 3),
    cellClass: 'cell-h-level',
    render: (p) => renderSingleLevelHCell(p, 3)
  },
  {
    id: 'h4',
    group: 'H-Struktur',
    label: 'H4 (Texte)',
    header: 'H4',
    defaultVisible: false,
    defaultWidth: 200,
    sortable: true,
    drawerTab: 'headings',
    drawerFocus: 'headings-tree',
    sortValue: (p) => getHeadingsOfLevel(p, 4),
    cellClass: 'cell-h-level',
    render: (p) => renderSingleLevelHCell(p, 4)
  },
  {
    id: 'h5',
    group: 'H-Struktur',
    label: 'H5 (Texte)',
    header: 'H5',
    defaultVisible: false,
    defaultWidth: 180,
    sortable: true,
    drawerTab: 'headings',
    drawerFocus: 'headings-tree',
    sortValue: (p) => getHeadingsOfLevel(p, 5),
    cellClass: 'cell-h-level',
    render: (p) => renderSingleLevelHCell(p, 5)
  },
  {
    id: 'h6',
    group: 'H-Struktur',
    label: 'H6 (Texte)',
    header: 'H6',
    defaultVisible: false,
    defaultWidth: 180,
    sortable: true,
    drawerTab: 'headings',
    drawerFocus: 'headings-tree',
    sortValue: (p) => getHeadingsOfLevel(p, 6),
    cellClass: 'cell-h-level',
    render: (p) => renderSingleLevelHCell(p, 6)
  },

  // Gruppe 3: Meta, Schema, Tracking & Technik
  {
    id: 'meta_title',
    group: 'SEO, Schema & Technik',
    label: 'Meta Title (+ Länge)',
    header: 'META TITLE',
    defaultVisible: false,
    defaultWidth: 240,
    sortable: true,
    drawerTab: 'seo',
    drawerFocus: 'meta-title',
    sortValue: (p) => Number(p.titleLength || 0),
    cellClass: 'cell-meta-text',
    render: (p) => {
      const cls = p.titleLength === 0 ? 'pill-red' : p.titleLength <= 60 ? 'pill-green' : 'pill-amber';
      return `<div>${escapeHtml(p.title || '–')}</div><span class="pill ${cls}" style="font-size:10px;margin-top:3px">${p.titleLength} Z.</span>`;
    }
  },
  {
    id: 'meta_desc',
    group: 'SEO, Schema & Technik',
    label: 'Meta Description (+ Länge)',
    header: 'META DESCRIPTION',
    defaultVisible: false,
    defaultWidth: 260,
    sortable: true,
    drawerTab: 'seo',
    drawerFocus: 'meta-desc',
    sortValue: (p) => Number(p.metaDescriptionLength || 0),
    cellClass: 'cell-meta-text',
    render: (p) => {
      const cls = p.metaDescriptionLength === 0 ? 'pill-red' : p.metaDescriptionLength <= 160 ? 'pill-green' : 'pill-amber';
      return `<div>${escapeHtml(p.metaDescription || '–')}</div><span class="pill ${cls}" style="font-size:10px;margin-top:3px">${p.metaDescriptionLength} Z.</span>`;
    }
  },
  {
    id: 'schema',
    group: 'SEO, Schema & Technik',
    label: 'Schema (JSON-LD)',
    header: 'SCHEMA',
    defaultVisible: true,
    defaultWidth: 150,
    sortable: true,
    drawerTab: 'schema',
    drawerFocus: 'schema-jsonld',
    sortValue: (p) => (p.schemaTypes || []).join(', ').toLowerCase(),
    cellClass: 'cell-nowrap',
    render: (p) => p.schemaTypes?.length
      ? `<span class="pill pill-schema" title="${escapeHtml(p.schemaTypes.join(', '))}">${escapeHtml(p.schemaTypes.slice(0, 2).join(', '))}${p.schemaTypes.length > 2 ? ` +${p.schemaTypes.length - 2}` : ''}</span>`
      : `<span class="dash-muted">–</span>`
  },
  {
    id: 'tracking',
    group: 'SEO, Schema & Technik',
    label: 'Tracking-Logos',
    header: 'TRACKING',
    defaultVisible: true,
    defaultWidth: 155,
    sortable: true,
    drawerTab: 'schema',
    drawerFocus: 'tracking',
    sortValue: (p) => Number(p.tracking?.tools?.length || 0) || Number(p.tracking?.detectedIds?.length || 0),
    render: (p) => renderTrackingBadges(p)
  },
  {
    id: 'links',
    group: 'SEO, Schema & Technik',
    label: 'Links (+ Fehler)',
    header: 'LINKS',
    defaultVisible: true,
    defaultWidth: 85,
    sortable: true,
    drawerTab: 'links',
    drawerFocus: 'internal-links',
    sortValue: (p) => Number(p.linkCount || 0),
    numeric: true,
    render: (p) => p.brokenLinksCount > 0
      ? `<strong>${p.linkCount}</strong> <span class="pill pill-red" title="${p.brokenLinksCount} defekte Links">${p.brokenLinksCount}!</span>`
      : `${p.linkCount}`
  },
  {
    id: 'missing_alt',
    group: 'SEO, Schema & Technik',
    label: 'Bilder ohne Alt-Attribut',
    header: 'OHNE ALT',
    defaultVisible: false,
    defaultWidth: 105,
    sortable: true,
    drawerTab: 'seo',
    drawerFocus: 'images-alt',
    sortValue: (p) => Number(p.imagesMissingAltCount || 0),
    numeric: true,
    render: (p) => p.imagesMissingAltCount > 0
      ? `<span class="pill pill-amber">${p.imagesMissingAltCount} / ${p.imageCount}</span>`
      : `<span class="dash-muted">0 / ${p.imageCount}</span>`
  },
  {
    id: 'images_sizes',
    group: 'SEO, Schema & Technik',
    label: 'Bilder Größe',
    labelKey: 'col.imagesSizes',
    header: 'BILDER GRÖSSE',
    headerKey: 'col.hdr.imagesSizes',
    defaultVisible: true,
    defaultWidth: 280,
    sortable: true,
    drawerTab: 'seo',
    drawerFocus: 'images-sizes',
    sortValue: (p) => Number(p.imagesHeavyCount || 0) * 1e6 + Number(p.imagesKbTotal || 0),
    numeric: true,
    render: (p) => renderImagesSizesCell(p)
  },
  {
    id: 'words',
    group: 'SEO, Schema & Technik',
    label: 'Wortanzahl',
    header: 'WÖRTER',
    defaultVisible: false,
    defaultWidth: 90,
    sortable: true,
    drawerTab: 'seo',
    drawerFocus: 'meta-robots',
    sortValue: (p) => Number(p.wordCount || 0),
    numeric: true,
    render: (p) => `${p.wordCount || 0}`
  },
  {
    id: 'response_time',
    group: 'SEO, Schema & Technik',
    label: 'Crawlzeit (ms)',
    header: 'CRAWLZEIT',
    defaultVisible: false,
    defaultWidth: 100,
    sortable: true,
    drawerTab: 'audit',
    drawerFocus: 'audit-score',
    sortValue: (p) => Number(p.responseTimeMs || 0),
    numeric: true,
    render: (p) => `<span class="muted">${p.responseTimeMs || 0} ms</span>`
  },
  {
    id: 'note',
    group: 'SEO, Schema & Technik',
    label: 'Notiz',
    header: 'NOTIZ',
    defaultVisible: true,
    defaultWidth: 150,
    sortable: true,
    drawerTab: 'note',
    drawerFocus: 'note-editor',
    sortValue: (p) => (p.note || '').toLowerCase(),
    cellClass: 'cell-nowrap',
    render: (p) => `<div class="note-preview" title="${escapeHtml(p.note || '')}">${p.note ? escapeHtml(p.note) : '<span class="dash-muted">–</span>'}</div>`
  },
  {
    id: 'last_modified',
    group: 'SEO, Schema & Technik',
    label: 'Geändert',
    header: 'GEÄNDERT',
    defaultVisible: true,
    defaultWidth: 120,
    sortable: true,
    sortValue: (p) => p.lastModified || '',
    cellClass: 'cell-nowrap',
    render: (p) => `<span style="white-space:nowrap;color:var(--text-muted)">${formatDate(p.lastModified)}</span>`
  }
];

const COL_GROUP_KEYS = {
  'Basis & Indexierung': 'col.group.basis',
  'H-Struktur': 'col.group.headings',
  'Einzelne H-Tags (1. H1, 1. H2, 2. H2…)': 'col.group.headingSlots',
  'SEO, Schema & Technik': 'col.group.seo',
  'Audit Score (SEO · AEO · Hygiene)': 'col.group.audit',
  'Audit Score (SEO · AEO · Hygiene · Speed · Mobile · WCAG 2.2)': 'col.group.auditFull',
};

const COL_I18N_BY_ID = {
  audit_seo: { labelKey: 'col.lbl.seoScore' },
  audit_aeo: { labelKey: 'col.lbl.aeoScore' },
  audit_hygiene: { labelKey: 'col.lbl.hygieneScore' },
  audit_mobile: { labelKey: 'col.lbl.mobileScore' },
  audit_wcag: { labelKey: 'col.lbl.wcagScore' },
  index: { labelKey: 'col.lbl.index', headerKey: 'col.hdr.index' },
  follow: { labelKey: 'col.lbl.follow', headerKey: 'col.hdr.follow' },
  robots_txt: { labelKey: 'col.lbl.robotsTxt', headerKey: 'col.hdr.robotsTxt' },
  sitemap: { labelKey: 'col.lbl.sitemap', headerKey: 'col.hdr.sitemap' },
  sitemap_lastmod: { labelKey: 'col.lbl.sitemapLastmod', headerKey: 'col.hdr.sitemapLastmod' },
  canonical: { labelKey: 'col.lbl.canonical', headerKey: 'col.hdr.canonical' },
  redirect: { labelKey: 'col.lbl.redirect', headerKey: 'col.hdr.redirect' },
  h_outline: { labelKey: 'col.lbl.hOutline', headerKey: 'col.hdr.hOutline' },
  h_counts: { labelKey: 'col.lbl.hCounts', headerKey: 'col.hdr.hCounts' },
  h1: { labelKey: 'col.lbl.h1', headerKey: 'col.hdr.h1' },
  h2: { labelKey: 'col.lbl.h2', headerKey: 'col.hdr.h2' },
  h3: { labelKey: 'col.lbl.h3', headerKey: 'col.hdr.h3' },
  h4: { labelKey: 'col.lbl.h4', headerKey: 'col.hdr.h4' },
  h5: { labelKey: 'col.lbl.h5', headerKey: 'col.hdr.h5' },
  h6: { labelKey: 'col.lbl.h6', headerKey: 'col.hdr.h6' },
  meta_title: { labelKey: 'col.lbl.metaTitle', headerKey: 'col.hdr.metaTitle' },
  meta_desc: { labelKey: 'col.lbl.metaDesc', headerKey: 'col.hdr.metaDesc' },
  schema: { labelKey: 'col.lbl.schema', headerKey: 'col.hdr.schema' },
  tracking: { labelKey: 'col.lbl.tracking', headerKey: 'col.hdr.tracking' },
  links: { labelKey: 'col.lbl.linksCol', headerKey: 'col.hdr.linksCol' },
  missing_alt: { labelKey: 'col.lbl.missingAlt', headerKey: 'col.hdr.missingAlt' },
  images_sizes: { labelKey: 'col.imagesSizes', headerKey: 'col.hdr.imagesSizes' },
  words: { labelKey: 'col.lbl.words', headerKey: 'col.hdr.words' },
  response_time: { labelKey: 'col.lbl.responseTime', headerKey: 'col.hdr.responseTime' },
  note: { labelKey: 'col.lbl.note', headerKey: 'col.hdr.note' },
  last_modified: { labelKey: 'col.lbl.lastModified', headerKey: 'col.hdr.lastModified' },
};

for (const col of TABLE_COLUMNS) {
  const extra = COL_I18N_BY_ID[col.id];
  if (extra) {
    if (extra.labelKey && !col.labelKey) col.labelKey = extra.labelKey;
    if (extra.headerKey && !col.headerKey) col.headerKey = extra.headerKey;
  }
  if (!col.groupKey && COL_GROUP_KEYS[col.group]) col.groupKey = COL_GROUP_KEYS[col.group];
}

const discoveredDynamicHCols = new Set();

function getMaxHeadingLevelInCrawl() {
  let max = 6;
  const pages = state.currentCrawl?.pages || [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (p.maxHeadingLevel && p.maxHeadingLevel > max) max = p.maxHeadingLevel;
    const hs = p.headings || [];
    for (let j = 0; j < hs.length; j++) {
      if (hs[j].level > max) max = hs[j].level;
    }
  }
  return Math.min(max, 30);
}

function getDetectedHeadingSlots(maxSlotsPerLevel = 30) {
  const maxByLevel = new Map();
  const pages = state.currentCrawl?.pages || [];
  for (let i = 0; i < pages.length; i++) {
    const hs = pages[i].headings || [];
    const counts = {};
    for (let j = 0; j < hs.length; j++) {
      const lvl = hs[j].level;
      counts[lvl] = (counts[lvl] || 0) + 1;
      const prev = maxByLevel.get(lvl) || 0;
      if (counts[lvl] > prev) maxByLevel.set(lvl, Math.min(counts[lvl], maxSlotsPerLevel));
    }
  }
  const levels = [...maxByLevel.keys()].sort((a, b) => a - b);
  return { levels, maxByLevel };
}

function buildDynamicHColumn(level) {
  return {
    id: `h${level}`,
    group: 'H-Struktur',
    groupKey: 'col.group.headings',
    label: `Alle H${level}`,
    header: `H${level}`,
    defaultVisible: level > 6,
    defaultWidth: 200,
    sortable: true,
    drawerTab: 'headings',
    drawerFocus: 'headings-tree',
    sortValue: (p) => getHeadingsOfLevel(p, level),
    cellClass: 'cell-h-level',
    render: (p) => renderSingleLevelHCell(p, level)
  };
}

function buildIndividualHSlotColumn(level, index) {
  return {
    id: `h${level}_${index}`,
    group: 'Einzelne H-Tags (1. H1, 1. H2, 2. H2…)',
    groupKey: 'col.group.headingSlots',
    label: `${index}. H${level}`,
    header: `${index}. H${level}`,
    defaultVisible: false,
    defaultWidth: 210,
    sortable: true,
    drawerTab: 'headings',
    drawerFocus: 'headings-tree',
    sortValue: (p) => (getHeadingSlotText(p, level, index)?.text || '').toLowerCase(),
    cellClass: 'cell-h-level',
    render: (p) => renderIndividualHSlotCell(p, level, index)
  };
}

function getAllTableColumns() {
  const maxLvl = getMaxHeadingLevelInCrawl();
  const h6Idx = TABLE_COLUMNS.findIndex((c) => c.id === 'h6');

  const extraLevelCols = [];
  for (let lvl = 7; lvl <= maxLvl; lvl++) {
    extraLevelCols.push(buildDynamicHColumn(lvl));
  }

  // Individual numbered H-tag columns for EVERY heading slot detected in the crawl (e.g. 1. H1, 1. H2, 2. H2, 3. H2, ...)
  const { levels, maxByLevel } = getDetectedHeadingSlots(30);
  const slotCols = [];
  for (const lvl of levels) {
    const count = maxByLevel.get(lvl) || 0;
    for (let idx = 1; idx <= count; idx++) {
      slotCols.push(buildIndividualHSlotColumn(lvl, idx));
    }
  }

  return [
    ...TABLE_COLUMNS.slice(0, h6Idx + 1),
    ...extraLevelCols,
    ...slotCols,
    ...TABLE_COLUMNS.slice(h6Idx + 1)
  ];
}

function syncDynamicHeadingColumns() {
  const maxLvl = getMaxHeadingLevelInCrawl();
  let added = false;
  for (let lvl = 7; lvl <= maxLvl; lvl++) {
    const id = `h${lvl}`;
    if (!discoveredDynamicHCols.has(id)) {
      discoveredDynamicHCols.add(id);
      state.visibleColumns.add(id);
      added = true;
    }
  }
  if (added) {
    renderColumnPicker();
  }
}

function getColumnPresetIds(presetName) {
  const allCols = getAllTableColumns();
  const hIds = allCols.filter((c) => /^h\d+$/.test(c.id)).map((c) => c.id);
  const slotIds = allCols.filter((c) => /^h\d+_\d+$/.test(c.id)).map((c) => c.id);
  if (presetName === 'audit') return ['site', 'full_url', 'status', 'audit_score', 'audit_seo', 'audit_aeo', 'audit_hygiene', 'audit_speed', 'pagespeed_mobile', 'pagespeed_desktop', 'audit_mobile', 'audit_wcag', 'audit_reason'];
  if (presetName === 'headings') return ['full_url', 'path', 'status', 'h_outline', ...hIds];
  if (presetName === 'headings_slots') return ['full_url', 'path', 'status', ...(slotIds.length ? slotIds : hIds)];
  if (presetName === 'compact') return ['site', 'full_url', 'path', 'status', 'index', 'follow', 'robots_txt', 'sitemap', 'sitemap_lastmod', 'canonical', 'redirect', 'h_counts', 'schema', 'tracking', 'links', 'last_modified'];
  if (presetName === 'all') return allCols.map((c) => c.id);
  return allCols.filter((c) => c.defaultVisible).map((c) => c.id);
}

function loadVisibleColumns() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_COLS_KEY) || 'null');
    if (Array.isArray(saved) && saved.length > 0) {
      const validIds = new Set(getAllTableColumns().map((c) => c.id));
      const filtered = saved.filter((id) => validIds.has(id) || /^h\d+(_\d+)?$/.test(id));
      if (filtered.length > 0) {
        state.visibleColumns = new Set(filtered);
        return;
      }
    }
  } catch {
    // ignore storage errors
  }
  state.visibleColumns = new Set(getColumnPresetIds('default'));
}

function saveVisibleColumns() {
  try {
    localStorage.setItem(STORAGE_COLS_KEY, JSON.stringify([...state.visibleColumns]));
  } catch {
    // ignore
  }
}

function loadColumnWidths() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_WIDTHS_KEY) || '{}');
    if (saved && typeof saved === 'object') {
      state.columnWidths = saved;
    }
  } catch {
    state.columnWidths = {};
  }
}

function saveColumnWidths() {
  try {
    localStorage.setItem(STORAGE_WIDTHS_KEY, JSON.stringify(state.columnWidths));
  } catch {
    // ignore
  }
}

function getColumnWidth(col) {
  const custom = Number(state.columnWidths[col.id]);
  if (custom >= 60) return custom;
  return col.defaultWidth || 140;
}

function autoFitColumnWidth(colId) {
  const activeCols = getActiveColumns();
  const colIndex = activeCols.findIndex((c) => c.id === colId);
  if (colIndex === -1) return;
  const rows = [...document.querySelectorAll('#pagesTableBody tr')];
  let maxNeeded = 120;
  for (const row of rows) {
    const td = row.children[colIndex];
    if (!td) continue;
    // Measure natural single-line width using a temporary clone or scrollWidth
    const link = td.querySelector('a, span, div');
    const textLen = (link ? link.textContent : td.textContent || '').trim().length;
    const est = Math.min(950, Math.max(td.scrollWidth + 24, textLen * 7.4 + 28));
    if (est > maxNeeded) maxNeeded = est;
  }
  state.columnWidths[colId] = Math.round(maxNeeded);
  saveColumnWidths();
  const colEl = document.querySelector(`#pagesTableColGroup col[data-col-id="${colId}"]`);
  if (colEl) colEl.style.width = `${state.columnWidths[colId]}px`;
}

function getActiveColumns() {
  return getAllTableColumns().filter((c) => state.visibleColumns.has(c.id));
}

function renderColumnPicker() {
  const allCols = getAllTableColumns();
  const activeCount = allCols.filter((c) => state.visibleColumns.has(c.id)).length;
  $('columnCountBadge').textContent = `${activeCount}/${allCols.length}`;

  const groups = new Map();
  for (const col of allCols) {
    const groupTitle = colGroupTitle(col);
    if (!groups.has(groupTitle)) groups.set(groupTitle, []);
    groups.get(groupTitle).push(col);
  }

  const container = $('columnPickerGroups');
  container.innerHTML = [...groups.entries()].map(([groupName, cols]) => {
    const isSlotGroup = cols[0]?.groupKey === 'col.group.headingSlots';
    return `
      <div>
        <div class="col-group-title">${escapeHtml(groupName)} (${cols.length})</div>
        <div class="col-group-grid ${isSlotGroup ? 'slots-grid' : ''}">
          ${cols.map((col) => `
            <label class="col-toggle-item">
              <input type="checkbox" data-col-toggle="${col.id}" ${state.visibleColumns.has(col.id) ? 'checked' : ''} />
              <span>${escapeHtml(colLabel(col))}</span>
            </label>
          `).join('')}
        </div>
      </div>
    `;
  }).join('');
}

/* ==================== FILTER DEFINITIONS ==================== */
const PAGE_FILTERS = [
  { id: 'all', labelKey: 'filter.all', test: () => true },
  { id: 'low_score', labelKey: 'filter.lowScore', test: (p) => (p.audit?.overall ?? 100) < 60 },
  { id: 'noindex', labelKey: 'filter.noindex', test: (p) => !p.indexable },
  { id: 'nofollow', labelKey: 'filter.nofollow', test: (p) => !p.followable },
  { id: 'robots_blocked', labelKey: 'filter.robotsBlocked', test: (p) => Boolean(p.blockedByRobotsTxt) },
  { id: 'not_in_sitemap', labelKey: 'filter.notInSitemap', test: (p) => !p.inSitemap },
  { id: 'missing_lastmod', labelKey: 'filter.missingLastmod', test: (p) => p.inSitemap && !p.sitemapLastmod },
  { id: 'with_canonical', labelKey: 'filter.withCanonical', test: (p) => p.canonicalType === 'other' },
  { id: 'missing_h1', labelKey: 'filter.missingH1', test: (p) => p.headingIssues?.missingH1 },
  { id: 'multiple_h1', labelKey: 'filter.multipleH1', test: (p) => p.headingIssues?.multipleH1 },
  { id: 'heading_issues', labelKey: 'filter.headingIssues', test: (p) => p.headingIssues?.hasIssues },
  { id: 'with_redirect', labelKey: 'filter.withRedirect', test: (p) => p.hasRedirect },
  { id: 'status_error', labelKey: 'filter.statusError', test: (p) => p.status === 0 || p.status >= 400 },
  { id: 'tracking_off', labelKey: 'filter.trackingOff', test: (p) => !p.tracking?.hasAnyTracking },
  { id: 'broken_links', labelKey: 'filter.brokenLinks', test: (p) => (p.brokenLinksCount || 0) > 0 },
  { id: 'with_schema', labelKey: 'filter.withSchema', test: (p) => (p.schemaTypes?.length || 0) > 0 },
  { id: 'missing_alt', labelKey: 'filter.missingAlt', test: (p) => (p.imagesMissingAltCount || 0) > 0 },
  { id: 'heavy_images', labelKey: 'filter.heavyImages', test: (p) => (p.imagesHeavyCount || 0) > 0 }
];

/* ==================== INITIALIZATION ==================== */
/** Formats npm ISO publish time for German tooltip (e.g. „15. März 2025“). */
function formatPublishedDe(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/**
 * German hover text for #brandVersion from /api/version payload.
 * Offline / unpublished / unknown statuses stay informative without breaking the badge.
 */
function buildVersionTooltip(info) {
  const version = info?.version ? String(info.version) : null;
  if (!version) return t('version.tooltip.none');

  const lines = [t('version.tooltip.version', { version })];
  const onNpm = info?.onNpm;
  const published = formatPublishedDe(info?.publishedAt);

  if (onNpm === false) {
    lines.push(t('version.tooltip.localDev'));
  } else if (published) {
    lines.push(t('version.tooltip.published', { date: published }));
  } else {
    lines.push(t('version.tooltip.publishedUnknown'));
  }

  if (onNpm === false) {
    if (info?.latest) lines.push(t('version.tooltip.npmLatest', { version: info.latest }));
  } else if (info?.isLatest === true) {
    lines.push(t('version.tooltip.isLatest'));
  } else if (info?.isLatest === false && info?.latest) {
    lines.push(t('version.tooltip.newerAvailable', { version: info.latest }));
  } else {
    lines.push(t('version.tooltip.statusUnknown'));
  }

  return lines.join('\n');
}

/** Sets topbar version label from package.json via /api/version (single source of truth). */
function setBrandVersion(infoOrVersion) {
  const el = $('brandVersion');
  const info = typeof infoOrVersion === 'string'
    ? { version: infoOrVersion }
    : (infoOrVersion || {});
  const version = info.version;
  if (!el || !version) return;
  el.textContent = String(version);
  el.hidden = false;
  el.title = buildVersionTooltip(info);
  el.setAttribute('aria-label', `Version ${version}`);
  window.__SCU_VERSION__ = String(version);
  window.__SCU_VERSION_INFO__ = info;
}

async function loadAppVersion() {
  try {
    const v = await api('/api/version');
    setBrandVersion(v);
    return v;
  } catch {
    return null;
  }
}

async function init() {
  initLanguage();
  applyDomI18n(document);
  syncLangSwitcher();
  syncPageSizeOptions();
  mountSettingTips();
  loadVisibleColumns();
  loadColumnWidths();
  bindEvents();
  renderColumnPicker();
  await Promise.all([loadSettings(), refreshCrawlsList(), loadAppVersion()]);
  renderHeaderState();
  applyDomI18n(document);
  syncLangSwitcher();

  // Auto-Reload bei Server-Update: prüfe alle 60s, ob der Server neu gestartet
  // wurde oder eine andere Version hat (z. B. nach npm-Update). Dann lädt der
  // Tab einmalig selbst neu — kein manuelles Cmd+R mehr nötig.
  let lastVersionInfo = null;
  const checkServerVersion = async () => {
    try {
      const v = await api('/api/version');
      if (v?.version) setBrandVersion(v);
      const info = `${v.version}|${v.startedAt}`;
      if (lastVersionInfo === null) lastVersionInfo = info;
      else if (info !== lastVersionInfo) {
        showToast(t('toast.versionReloading'));
        setTimeout(() => window.location.reload(), 900);
        return;
      }
    } catch { /* Server offline — nichts tun, SSE zeigt Verbindungsfehler */ }
    setTimeout(checkServerVersion, 60000);
  };
  checkServerVersion();
}

async function loadSettings() {
  try {
    state.settings = await api('/api/settings');
  } catch {
    state.settings = { trackers: [] };
  }
}

async function refreshCrawlsList(selectId = null) {
  try {
    const { crawls } = await api('/api/crawls');
    state.crawlsList = crawls || [];
    const sel = $('crawlSelect');
    sel.innerHTML = `<option value="">${escapeHtml(t('top.crawlsCount', { n: state.crawlsList.length }))}</option>` +
      state.crawlsList.map((c) => {
        const host = c.origin.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
        return `<option value="${escapeHtml(c.id)}">${escapeHtml(host)} (${c.pageCount})</option>`;
      }).join('');

    if (selectId) {
      sel.value = selectId;
    } else if (state.currentCrawl) {
      sel.value = state.currentCrawl.id;
    }

    const legacyCrawls = state.crawlsList.filter((c) => !c.siteIcon && !c.siteLogo);
    // Resolve old crawl branding through the local server; no browser CORS dependency.
    // Wichtig: jeder Legacy-Crawl wird nur EINMAL pro Session aufgelöst — frühere
    // Endlos-Retries (alle 3s pro Crawl) haben den API-Rate-Limiter aufgefressen.
    if (!state.brandingAttempted) state.brandingAttempted = new Set();
    const pending = legacyCrawls.filter((c) => !state.brandingAttempted.has(c.id));
    pending.forEach((c) => state.brandingAttempted.add(c.id));
    void Promise.all(pending.map(async (c) => {
      try {
        const assets = await api(`/api/crawls/${encodeURIComponent(c.id)}/branding`);
        Object.assign(c, assets);
        if (assets.siteIcon || assets.siteLogo) renderRecentCrawlsOnWelcome();
      } catch { /* Letter fallback remains available for unreachable sites. */ }
    }));
    renderRecentCrawlsOnWelcome();
  } catch (err) {
    console.error(err);
  }
  // The welcome view has no active SSE session; refresh its real progress periodically.
  if (!state.sse) {
    clearTimeout(state.recentCrawlsTimer);
    state.recentCrawlsTimer = setTimeout(() => {
      state.recentCrawlsTimer = null;
      if (state.showWelcome && !document.hidden) void refreshCrawlsList();
    }, 3000);
  }
}

function crawlStatusLabel(status) {
  if (status === 'completed') return t('crawl.status.completed');
  if (status === 'running') return t('crawl.status.running');
  if (status === 'stopped') return t('crawl.status.stopped');
  if (status === 'error') return t('crawl.status.error');
  return status || '–';
}

function avatarImageFallback(img) {
  const fallbacks = (img.dataset.fallbacks || '').split('|').filter(Boolean);
  const currentIndex = Number(img.dataset.fallbackIndex) || 0;
  if (currentIndex < fallbacks.length) {
    img.dataset.fallbackIndex = String(currentIndex + 1);
    img.src = fallbacks[currentIndex];
    return;
  }
  const avatar = img.parentElement;
  img.remove();
  avatar.textContent = avatar.dataset.initial || 'W';
}

// Inline image error handlers resolve globals, not module-local functions.
window.avatarImageFallback = avatarImageFallback;

async function discoverSiteAssets(origin) {
  const page = await fetchWithRedirects(origin, null, 4500);
  if (page.error || page.finalStatus < 200 || page.finalStatus >= 400 || !page.html) {
    return { siteIcon: null, siteLogo: null };
  }
  const parsed = analyzePage({ ...page, origin });
  return { siteIcon: parsed.siteIcon || null, siteLogo: parsed.siteLogo || null };
}

function crawlAvatarHtml(c) {
  const host = (c.origin || c.startUrl || '').replace(/^https?:\/\//i, '');
  const initial = host.replace(/^www\./i, '').charAt(0).toUpperCase() || 'W';
  const sources = [safeSiteAsset(c.siteIcon), safeSiteAsset(c.siteLogo)]
    .filter((url, index, all) => url && all.indexOf(url) === index);
  // Older crawls use favicon discovery first; stored site assets take priority once resolved.
  if (!sources.length) sources.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`);
  const primary = sources.shift();
  return `<div class="recent-avatar" data-initial="${escapeHtml(initial)}">
    <img src="${escapeHtml(primary)}" alt="" loading="lazy"
         data-fallbacks="${escapeHtml(sources.join('|'))}"
         onerror="avatarImageFallback(this)" />
  </div>`;
}

function renderRecentCrawlsOnWelcome() {
  const box = $('recentCrawlsBox');
  const list = $('recentCrawlsList');
  if (!state.crawlsList.length) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  list.innerHTML = state.crawlsList.slice(0, 8).map((c) => {
    const host = (c.origin || c.startUrl || '').replace(/^https?:\/\//i, '');
    const running = c.status === 'running';
    const pct = crawlPercent(c);
    /* Live-Seitenzahl: laufende Crawls nutzen progress.crawled (alle 250ms aktuell),
     * da pageCount auf Disk nur alle 15s per Autosave gespeichert wird. */
    const liveCount = running && c.progress ? Math.max(c.progress.crawled || 0, c.pageCount || 0) : (c.pageCount || 0);
    const pillCls = running ? 'pill-blue' : c.status === 'completed' ? 'pill-green' : c.status === 'error' ? 'pill-red' : 'pill-gray';
    const timeLabel = c.status === 'completed' ? t('recent.timeDone') : t('recent.timeEnd');
    const pageWord = liveCount === 1 ? t('recent.pageOne') : t('recent.pageMany');
    const totalProg = (c.progress?.crawled || 0) + (c.progress?.queued || 0);
    return `
      <div class="recent-crawl-item ${running ? 'is-running' : ''}" data-load-crawl="${escapeHtml(c.id)}">
        <div class="recent-crawl-left">
          ${crawlAvatarHtml(c)}
          <div class="recent-crawl-content">
            <strong class="recent-crawl-url" title="${escapeHtml(c.startUrl)}">${escapeHtml(c.startUrl)}</strong>
            <div class="recent-crawl-meta">${liveCount.toLocaleString(getLanguage() === 'tr' ? 'tr-TR' : getLanguage() === 'de' ? 'de-DE' : 'en-US')} ${pageWord} · ${crawlModeLabel(c.mode)} · ${t('recent.renderLabel')}: ${escapeHtml(c.renderMode)}</div>
            <div class="recent-crawl-times">
              <span title="${t('recent.startedTitle')}">${formatDate(c.createdAt)} · ${formatClock(c.createdAt)}</span>
              <span title="${t('recent.finishedTitle')}">${timeLabel} ${formatClock(c.finishedAt)}</span>
            </div>
            ${running ? `
              <div class="recent-crawl-progress" role="progressbar" aria-label="${escapeHtml(t('recent.progressAria'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
                <span class="recent-crawl-spinner" aria-hidden="true"></span>
                <span data-crawl-progress-text>${escapeHtml(t('recent.progress', { crawled: c.progress?.crawled || 0, total: totalProg, pct }))}</span>
              </div>
              <div class="recent-crawl-progress-track" aria-hidden="true"><span data-crawl-progress-fill style="width:${pct}%"></span></div>
            ` : ''}
          </div>
        </div>
        <div class="toolbar-actions">
          <button type="button" class="pill ${pillCls}${c.status === 'error' ? ' pill-clickable' : ''}"
            ${c.status === 'error' ? `data-error-detail="${escapeHtml(c.id)}" title="${escapeHtml(t('recent.errorDetailTitle'))}"` : ''}
          >${escapeHtml(crawlStatusLabel(c.status))}${running ? ` ${pct}%` : ''}</button>
          ${!running ? `
          <a href="/api/crawls/${escapeHtml(c.id)}/report.html"
             class="btn btn-outline btn-xs" 
             title="${escapeHtml(t('recent.downloadReport'))}" 
             download="sitecheck-${escapeHtml(host)}-${Date.now()}.html"
             onclick="event.stopPropagation()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>
            </svg>
          </a>
          <button class="btn btn-outline btn-xs" data-delete-crawl="${escapeHtml(c.id)}" title="${escapeHtml(t('recent.deleteCrawl'))}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"/>
            </svg>
          </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
}

async function loadCrawlById(id) {
  if (!id) return;
  closeSse();
  try {
    const { crawl } = await api(`/api/crawls/${encodeURIComponent(id)}`);
    state.currentCrawl = crawl;
    const summary = state.crawlsList.find((item) => item.id === crawl.id);
    if (summary) {
      Object.assign(summary, {
        status: crawl.status,
        createdAt: crawl.createdAt,
        finishedAt: crawl.finishedAt,
        progress: crawl.progress,
        pageCount: crawl.pages?.length || 0
      });
    }
    state.appMode = 'audit';
    state.showWelcome = false;
    state.page = 1;
    state.activeFilter = 'all';
    state.searchQuery = '';
    state.columnFilters = {};
    $('searchInput').value = '';
    $('topUrlInput').value = crawl.startUrl || '';
    $('crawlSelect').value = crawl.id;

    $('welcomePanel').classList.add('hidden');
    if (crawl.status === 'running') {
      attachSse(crawl.id);
    } else {
      $('progressBanner').classList.add('hidden');
    }
    renderAll();
  } catch (err) {
    showToast(t('toast.loadError', { message: err.message }));
  }
}

/* ==================== START / STREAM CRAWL ==================== */
async function startNewCrawl(payload) {
  closeSse();
  state.lastAuth = payload.auth || null;
  try {
    const { crawl } = await api('/api/crawls', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    state.currentCrawl = crawl;
    state.appMode = 'audit';
    state.showWelcome = false;
    state.activeTab = 'pages';
    state.activeFilter = 'all';
    state.page = 1;
    $('topUrlInput').value = crawl.startUrl || payload.url;
    $('welcomePanel').classList.add('hidden');
    $('newCrawlModal').classList.add('hidden');
    navigate(`/crawl/${crawl.id}`);
    await refreshCrawlsList(crawl.id);
    renderAll();
    attachSse(crawl.id);
    showToast(t('toast.crawlStarted'));
    return crawl;
  } catch (err) {
    showToast(err.message);
    return null;
  }
}

function closeSse() {
  if (state.sse) {
    state.sse.close();
    state.sse = null;
  }
}

function attachSse(crawlId) {
  closeSse();
  const banner = $('progressBanner');
  banner.classList.remove('hidden');

  const sse = new EventSource(`/api/crawls/${encodeURIComponent(crawlId)}/stream`);
  state.sse = sse;

  let renderTimer = null;
  let lastRenderAt = 0;
  const scheduleRender = () => {
    const now = Date.now();
    const wait = Math.max(0, 450 - (now - lastRenderAt));
    if (renderTimer) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      lastRenderAt = Date.now();
      renderAll();
    }, wait);
  };
  const updateRecentProgress = (crawl) => {
    const summary = state.crawlsList.find((item) => item.id === crawlId);
    const liveCount = Array.isArray(crawl.pages) ? crawl.pages.length : null;
    if (summary) {
      summary.progress = { ...crawl.progress };
      if (liveCount !== null) summary.pageCount = liveCount;
    }
    const card = document.querySelector(`[data-load-crawl="${CSS.escape(crawlId)}"]`);
    if (!card?.classList.contains('is-running')) return;
    const pct = crawlPercent(crawl);
    const total = (crawl.progress?.crawled || 0) + (crawl.progress?.queued || 0);
    card.querySelector('[data-crawl-progress-text]').textContent = `${crawl.progress?.crawled || 0} / ${total} Seiten · ${pct}%`;
    card.querySelector('[data-crawl-progress-fill]').style.width = `${pct}%`;
    card.querySelector('[role="progressbar"]').setAttribute('aria-valuenow', String(pct));
    // Meta-Zeile mit der LIVE erfassten Seitenzahl aktualisieren (statt 0 während des Laufs)
    const meta = card.querySelector('.recent-crawl-meta');
    if (meta && liveCount !== null) {
      meta.textContent = `${liveCount.toLocaleString('de-DE')} ${liveCount === 1 ? 'Seite' : 'Seiten'} · ${crawlModeLabel(crawl.mode)} · Render: ${escapeHtml(crawl.renderMode || 'auto')}`;
    }
    const badge = card.querySelector('.toolbar-actions > .pill');
    if (badge) badge.textContent = t('crawl.status.runningPct', { pct });
  };

  sse.onmessage = async (ev) => {
    const data = JSON.parse(ev.data);
    if (!state.currentCrawl || state.currentCrawl.id !== crawlId) return;

    if (data.type === 'snapshot' || data.type === 'progress') {
      if (data.phase) state.currentCrawl.phase = data.phase;
      if (data.progress) state.currentCrawl.progress = data.progress;
      if (data.sitemapCount !== undefined) state.currentCrawl.sitemapCount = data.sitemapCount;
      updateRecentProgress(state.currentCrawl);
      updateProgressBanner();
    } else if (data.type === 'pages_batch') {
      if (Array.isArray(data.pages) && data.pages.length > 0) {
        state.currentCrawl.pages.push(...data.pages);
      }
      if (data.progress) state.currentCrawl.progress = data.progress;
      updateRecentProgress(state.currentCrawl);
      updateProgressBanner();
      renderHeaderState();
      scheduleRender();
    } else if (data.type === 'page') {
      state.currentCrawl.pages.push(data.page);
      if (data.progress) state.currentCrawl.progress = data.progress;
      updateRecentProgress(state.currentCrawl);
      updateProgressBanner();
      scheduleRender();
    } else if (data.type === 'done') {
      if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
      closeSse();
      document.body.classList.remove('crawl-running');
      banner.classList.add('hidden');
      const stayedOnWelcome = state.showWelcome;
      await loadCrawlById(crawlId);
      if (stayedOnWelcome) {
        state.showWelcome = true;
        renderAll();
      }
      await refreshCrawlsList(crawlId);
      showToast(data.phase || t('toast.crawlComplete'));
      if (state.ultraCheck?.crawlId === crawlId && state.ultraCheck.pendingLinkCheck) {
        state.ultraCheck.pendingLinkCheck = false;
        state.activeTab = 'links';
        renderAll();
        showToast(t('toast.crawlLinkCheckAuto'));
        void triggerLinkCheck('all', crawlId);
      }
    }
  };

  sse.onerror = () => {
    closeSse();
  };
}

function updateProgressBanner() {
  const c = state.currentCrawl;
  const running = Boolean(c && c.status === 'running');
  if (!c || c.status !== 'running') {
    $('progressBanner').classList.add('hidden');
    return;
  }
  $('progressBanner').classList.remove('hidden');
  const crawled = c.progress?.crawled || 0;
  const pct = crawlPercent(c);
  const speed = c.progress?.pagesPerSec || 0;
  const remaining = Math.max(0, (c.progress?.queued || 0));
  const etaText = speed > 0 && remaining > 0 ? ` · ~${Math.ceil(remaining / speed)}s Rest` : '';
  const speedText = speed > 0 ? ` · ${speed} S./Sek.` : '';

  $('progressPhase').textContent = c.phase || 'Crawle…';
  const jsNote = c.progress?.jsRenderedCount ? ` · JS: ${c.progress.jsRenderedCount}` : '';
  $('progressMeta').textContent = `${crawled} / ${crawled + remaining} Seiten (${pct}%)${speedText}${etaText}${jsNote}`;
  $('progressCurrentUrl').textContent = c.progress?.currentUrl || '';
  $('progressBarFill').style.width = `${pct}%`;
}

/* ==================== RENDER ORCHESTRATION ==================== */
function hideAuditWorkspaceViews() {
  $('welcomePanel')?.classList.add('hidden');
  $('crawlSubnav')?.classList.add('hidden');
  $('pagesFilterBar')?.classList.add('hidden');
  ['viewPages', 'viewAudit', 'viewHeadings', 'viewLinks', 'viewRedirects', 'viewScripts'].forEach((id) => $(id)?.classList.add('hidden'));
}

function placeLinksView(hostId) {
  const host = $(hostId);
  const view = $('viewLinks');
  if (!host || !view) return;
  if (view.parentElement !== host) host.appendChild(view);
}

function renderModeBar() {
  document.querySelectorAll('#appModeBar .mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === state.appMode);
  });
}

function renderLinkAnalyzerMode() {
  hideAuditWorkspaceViews();
  $('paidCompetitorShell')?.classList.add('hidden');
  const shell = $('linkAnalyzerShell');
  shell?.classList.remove('hidden');
  placeLinksView('linkOutboundMount');

  document.querySelectorAll('#linkAnalyzerSubnav .mode-sub-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.linkView === state.linkAnalyzerView);
  });

  const view = state.linkAnalyzerView || 'outbound';
  $('viewLinkBacklinks')?.classList.toggle('hidden', view !== 'backlinks');
  $('viewLinkDisavow')?.classList.toggle('hidden', view !== 'disavow');
  $('linkNeedCrawlPanel')?.classList.add('hidden');
  $('viewLinks')?.classList.add('hidden');

  if (view === 'outbound') {
    if (state.currentCrawl && !state.showWelcome) {
      $('viewLinks')?.classList.remove('hidden');
      renderLinksTab();
    } else {
      $('linkNeedCrawlPanel')?.classList.remove('hidden');
    }
  }
}

const PAID_CHANNELS = [
  { id: 'google', labelKey: 'paid.sub.google' },
  { id: 'meta', labelKey: 'paid.sub.meta' },
  { id: 'tiktok', labelKey: 'paid.sub.tiktok' }
];
const PAID_MAX_COMPETITORS = 5;

function normalizePaidDomainClient(input) {
  let raw = String(input || '').trim().toLowerCase();
  if (!raw) return '';
  raw = raw.replace(/^https?:\/\//, '').replace(/^\/\//, '');
  raw = raw.split('/')[0].split('?')[0].split('#')[0];
  raw = raw.replace(/^www\./, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(raw)) return '';
  return raw;
}

function paidStepKey(domain, channel) {
  return `${domain}|${channel}`;
}

/** Classify progress chip: empty (no ads) = gray, hard failure = red, else done. */
function classifyPaidStep(chResult) {
  if (!chResult) {
    return { status: 'error', tip: t('paid.channelError', { error: 'unknown' }) };
  }
  const ads = Array.isArray(chResult.ads) ? chResult.ads : [];
  const note = String(chResult.summary?.note || '');
  const err = String(chResult.error || '');
  const blob = `${note} ${err}`;
  const hardFail = /chrome|timeout|ECONN|network|Zu viele|HTTP\s*[45]|fetch failed|503|429/i.test(err);
  const noAds =
    ads.length === 0 ||
    chResult.summary?.adCountApprox === 0 ||
    /no_results|empty|captcha/i.test(blob);

  if (!chResult.ok && hardFail) {
    return { status: 'error', tip: t('paid.channelError', { error: err || 'unknown' }) };
  }
  if (noAds) {
    return { status: 'empty', tip: t('paid.stepNoAds') };
  }
  if (!chResult.ok) {
    return { status: 'error', tip: t('paid.channelError', { error: err || 'unknown' }) };
  }
  return { status: 'done', tip: '' };
}

function renderPaidCompetitorChips() {
  const wrap = $('paidCompetitorChips');
  if (!wrap) return;
  wrap.innerHTML = state.paidCompetitors
    .map(
      (d) =>
        `<span class="paid-chip">${escapeHtml(d)}` +
        `<button type="button" data-remove-domain="${escapeHtml(d)}" aria-label="${escapeHtml(t('paid.chipRemove'))}">×</button>` +
        `</span>`
    )
    .join('');
}

function addPaidCompetitorChip(raw) {
  const parts = String(raw || '').split(/[\s,;]+/).filter(Boolean);
  for (const part of parts) {
    const d = normalizePaidDomainClient(part);
    if (!d) continue;
    if (state.paidCompetitors.includes(d)) continue;
    if (state.paidCompetitors.length >= PAID_MAX_COMPETITORS) break;
    state.paidCompetitors.push(d);
  }
  renderPaidCompetitorChips();
}

function paidDisplayAdText(ad) {
  const raw = String(ad?.text || '').trim();
  if (raw && !/Bibliotheks-ID|Library ID|Kategorien|Dropdown|Bestätigt$/i.test(raw) && raw.length >= 20) {
    return raw;
  }
  if (ad?.headline) return ad.headline;
  const bits = [ad?.topic, ad?.format].filter(Boolean);
  if (bits.length) return bits.join(' · ');
  return raw || '—';
}

function renderPaidCreativeCard(ad) {
  const preview = ad.previewUrl
    ? `<a class="paid-creative-preview" href="${escapeHtml(ad.detailUrl || ad.previewUrl)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(ad.previewUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></a>`
    : `<div class="paid-creative-preview is-empty">${escapeHtml(t('paid.noPreview'))}</div>`;
  const link = ad.detailUrl
    ? `<a href="${escapeHtml(ad.detailUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('paid.openAd'))}</a>`
    : '';
  const headline = ad.headline && ad.headline !== paidDisplayAdText(ad)
    ? `<div class="paid-creative-headline">${escapeHtml(ad.headline)}</div>`
    : '';
  return (
    `<article class="paid-creative-card">` +
    preview +
    `<div class="paid-creative-body">` +
    `<div class="paid-creative-adv">${escapeHtml(ad.advertiser || ad.advertiserId || '—')}</div>` +
    headline +
    `<div class="paid-creative-text">${escapeHtml(paidDisplayAdText(ad))}</div>` +
    `<div class="paid-creative-meta">` +
    (ad.startedAt ? `<span>${escapeHtml(ad.startedAt)}</span>` : '') +
    (ad.format ? `<span>${escapeHtml(ad.format)}</span>` : '') +
    (ad.landingPage ? `<span>${escapeHtml(ad.landingPage)}</span>` : '') +
    link +
    `</div></div></article>`
  );
}

function renderPaidChannelPanel(channelKey, containerId) {
  const el = $(containerId);
  if (!el) return;
  const result = state.paidResult;
  const domains = result?.allDomains || [];
  if (!result || !domains.length) {
    el.innerHTML = `<p class="paid-empty muted">${escapeHtml(t('paid.emptyHint'))}</p>`;
    return;
  }

  const ownDomain = result.ownDomain || null;
  const blocks = [];

  for (const domain of domains) {
    const ch = result.results?.[domain]?.[channelKey];
    const isOwn = ownDomain && domain === ownDomain;
    const badge = isOwn
      ? `<span class="paid-badge is-own">${escapeHtml(t('paid.badgeOwn'))}</span>`
      : `<span class="paid-badge">${escapeHtml(t('paid.badgeCompetitor'))}</span>`;

    if (!ch) {
      blocks.push(
        `<div class="paid-domain-block">` +
          `<div class="paid-domain-heading">${escapeHtml(domain)} ${badge}</div>` +
          `<p class="paid-empty">${escapeHtml(t('paid.emptyHint'))}</p>` +
        `</div>`
      );
      continue;
    }

    if (!ch.ok) {
      const warn = (ch.warnings || []).map((w) => `<p class="paid-warn">${escapeHtml(w)}</p>`).join('');
      const src = ch.sourceUrl
        ? `<p class="paid-results-meta"><a href="${escapeHtml(ch.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('paid.openSource'))}</a></p>`
        : '';
      blocks.push(
        `<div class="paid-domain-block">` +
          `<div class="paid-domain-heading">${escapeHtml(domain)} ${badge}</div>` +
          src +
          `<p class="paid-error">${escapeHtml(t('paid.channelError', { error: ch.error || 'unknown' }))}</p>${warn}` +
        `</div>`
      );
      continue;
    }

    const summaryBits = [];
    if (ch.summary?.adCountApprox != null) {
      summaryBits.push(escapeHtml(t('paid.summaryAds', { count: ch.summary.adCountApprox })));
    }
    if (ch.summary?.advertiserCount) {
      summaryBits.push(escapeHtml(t('paid.summaryAdvertisers', { count: ch.summary.advertiserCount })));
    }
    const meta =
      `<div class="paid-results-meta">` +
      summaryBits.map((b) => `<span>${b}</span>`).join('') +
      (ch.sourceUrl
        ? `<a href="${escapeHtml(ch.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('paid.openSource'))}</a>`
        : '') +
      `</div>`;
    const warns = (ch.warnings || [])
      .map((w) => `<p class="paid-warn">${escapeHtml(t('paid.warnings', { text: w }))}</p>`)
      .join('');
    const ads = Array.isArray(ch.ads) ? ch.ads : [];
    const grid = ads.length
      ? `<div class="paid-creative-grid">${ads.slice(0, 40).map(renderPaidCreativeCard).join('')}</div>`
      : `<p class="paid-empty">${escapeHtml(t('paid.noAds'))}</p>`;

    blocks.push(
      `<div class="paid-domain-block">` +
        `<div class="paid-domain-heading">${escapeHtml(domain)} ${badge}</div>` +
        meta +
        warns +
        grid +
      `</div>`
    );
  }

  el.innerHTML = blocks.join('');
}

function renderPaidOverlapPanel() {
  const panel = $('paidOverlapPanel');
  const el = $('paidOverlapResults');
  if (!panel || !el) return;
  const overlap = state.paidResult?.overlap;
  const ownDomain = state.paidResult?.ownDomain;
  if (!ownDomain || !Array.isArray(overlap)) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  if (!overlap.length) {
    el.innerHTML = `<p class="paid-empty muted">${escapeHtml(t('paid.overlapEmpty'))}</p>`;
    return;
  }
  const sideHtml = (domain, advertiser, text, previewUrl, detailUrl, badge) => {
    const img = previewUrl
      ? `<a class="paid-overlap-thumb" href="${escapeHtml(detailUrl || previewUrl)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(previewUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></a>`
      : `<div class="paid-overlap-thumb is-empty">${escapeHtml(t('paid.noPreview'))}</div>`;
    const open = detailUrl
      ? `<a href="${escapeHtml(detailUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('paid.openAd'))}</a>`
      : '';
    return (
      `<div class="paid-overlap-side">` +
      img +
      `<div class="paid-overlap-copy">` +
      `<div class="paid-overlap-domain">${escapeHtml(domain)} <span class="paid-badge${badge === 'own' ? ' is-own' : ''}">${escapeHtml(badge === 'own' ? t('paid.badgeOwn') : t('paid.badgeCompetitor'))}</span></div>` +
      (advertiser ? `<div class="paid-creative-adv">${escapeHtml(advertiser)}</div>` : '') +
      `<p>${escapeHtml(text || '—')}</p>` +
      open +
      `</div></div>`
    );
  };

  el.innerHTML =
    `<ul class="paid-overlap-list">` +
    overlap
      .slice(0, 16)
      .map((hit) => {
        const chLabel = PAID_CHANNELS.find((c) => c.id === hit.channel);
        return (
          `<li class="paid-overlap-item">` +
          `<div class="paid-overlap-score">${Math.round((hit.score || 0) * 100)}%` +
          `<span>${escapeHtml(t('paid.overlapScore'))} · ${escapeHtml(chLabel ? t(chLabel.labelKey) : hit.channel)}</span></div>` +
          sideHtml(ownDomain, hit.ownAdvertiser, hit.ownText, hit.ownPreviewUrl, hit.ownDetailUrl, 'own') +
          sideHtml(hit.competitor, hit.competitorAdvertiser, hit.competitorText, hit.competitorPreviewUrl, hit.competitorDetailUrl, 'comp') +
          `</li>`
        );
      })
      .join('') +
    `</ul>`;
}

function renderPaidProgressUI() {
  const wrap = $('paidAnalyzeStatus');
  if (!wrap) return;
  const progress = state.paidProgress;
  const analyzing = state.paidAnalyzing;

  if (!progress) {
    wrap.classList.add('hidden');
    wrap.setAttribute('aria-busy', 'false');
    return;
  }

  wrap.classList.remove('hidden');
  wrap.setAttribute('aria-busy', analyzing ? 'true' : 'false');

  const labelEl = $('paidProgressLabel');
  const countEl = $('paidProgressCount');
  const fillEl = $('paidProgressFill');
  const stepsEl = $('paidProgressSteps');

  const done = progress.done || 0;
  const total = progress.total || 1;
  const partial = analyzing && progress.channel && done < total ? 0.45 : 0;
  const pct = Math.min(100, Math.round(((done + partial) / Math.max(total, 1)) * 100));

  if (labelEl) {
    if (analyzing && progress.domain && progress.channel) {
      const chMeta = PAID_CHANNELS.find((c) => c.id === progress.channel);
      labelEl.textContent = t('paid.progressStep', {
        domain: progress.domain,
        channel: chMeta ? t(chMeta.labelKey) : progress.channel
      });
    } else if (progress.doneLabel) {
      labelEl.textContent = progress.doneLabel;
    } else if (analyzing) {
      labelEl.textContent = t('paid.analyzing');
    }
  }
  if (countEl) {
    countEl.textContent = t('paid.progressOf', { done, total });
  }
  if (fillEl) {
    fillEl.classList.toggle('is-active', !!analyzing);
    fillEl.style.width = `${Math.max(pct, analyzing ? 6 : 0)}%`;
  }
  if (stepsEl) {
    const keys = progress.stepOrder || Object.keys(progress.steps || {});
    if (!stepsEl.dataset.built || stepsEl.dataset.built !== keys.join(',')) {
      stepsEl.innerHTML = keys
        .map((key) => {
          const [domain, channel] = key.split('|');
          const chMeta = PAID_CHANNELS.find((c) => c.id === channel);
          const label = `${domain} · ${chMeta ? t(chMeta.labelKey) : channel}`;
          return (
            `<li data-step="${escapeHtml(key)}" class="is-pending">` +
            `<span class="paid-step-icon" aria-hidden="true"></span>` +
            `<span class="paid-step-label">${escapeHtml(label)}</span>` +
            `<span class="paid-step-chip hidden"></span>` +
            `</li>`
          );
        })
        .join('');
      stepsEl.dataset.built = keys.join(',');
    }
    stepsEl.querySelectorAll('[data-step]').forEach((li) => {
      const key = li.dataset.step;
      const st = progress.steps?.[key] || 'pending';
      li.classList.remove('is-pending', 'is-running', 'is-done', 'is-empty', 'is-error');
      li.classList.add(`is-${st}`);
      const tip = progress.stepTips?.[key] || '';
      if (tip) li.setAttribute('title', tip);
      else li.removeAttribute('title');
      const chip = li.querySelector('.paid-step-chip');
      if (chip) {
        if (st === 'empty') {
          chip.textContent = t('paid.stepNoAdsChip');
          chip.classList.remove('hidden');
        } else {
          chip.textContent = '';
          chip.classList.add('hidden');
        }
      }
    });
  }
}

function paidHasAnalyzedResults() {
  const domains = state.paidResult?.allDomains;
  if (!Array.isArray(domains) || !domains.length) return false;
  // Show channel tabs once any domain×channel result exists (during or after run)
  return domains.some((d) => {
    const ch = state.paidResult?.results?.[d];
    return ch && (ch.google || ch.meta || ch.tiktok);
  });
}

function renderPaidCompetitorMode() {
  hideAuditWorkspaceViews();
  $('linkAnalyzerShell')?.classList.add('hidden');
  const shell = $('paidCompetitorShell');
  shell?.classList.remove('hidden');

  // Channel tabs only after a finished run (not while analyzing)
  const showResults = !state.paidAnalyzing && paidHasAnalyzedResults();
  const resultsShell = $('paidResultsShell');
  resultsShell?.classList.toggle('hidden', !showResults);

  document.querySelectorAll('#paidCompetitorSubnav .mode-sub-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.paidView === state.paidView);
    btn.setAttribute('aria-selected', btn.dataset.paidView === state.paidView ? 'true' : 'false');
  });

  const view = state.paidView || 'google';
  $('viewPaidGoogle')?.classList.toggle('hidden', !showResults || view !== 'google');
  $('viewPaidMeta')?.classList.toggle('hidden', !showResults || view !== 'meta');
  $('viewPaidTiktok')?.classList.toggle('hidden', !showResults || view !== 'tiktok');

  const busy = !!(state.paidAnalyzing || state.paidSuggesting);
  const btn = $('btnPaidAnalyze');
  if (btn) {
    btn.disabled = busy;
    btn.textContent = state.paidAnalyzing ? t('paid.analyzing') : t('paid.analyze');
  }
  const suggestBtn = $('btnPaidSuggest');
  if (suggestBtn) {
    suggestBtn.disabled = busy;
    suggestBtn.textContent = state.paidSuggesting ? t('paid.suggesting') : t('paid.suggest');
  }

  renderPaidCompetitorChips();
  renderPaidSuggestPanel();
  renderPaidProgressUI();
  renderPaidOverlapPanel();
  if (showResults) {
    renderPaidChannelPanel('google', 'paidResultsGoogle');
    renderPaidChannelPanel('meta', 'paidResultsMeta');
    renderPaidChannelPanel('tiktok', 'paidResultsTiktok');
  }
}

function renderPaidSuggestPanel() {
  const panel = $('paidSuggestPanel');
  const list = $('paidSuggestList');
  const meta = $('paidSuggestMeta');
  const applyBtn = $('btnPaidSuggestApply');
  if (!panel || !list) return;

  const data = state.paidSuggestions;
  if (!data) {
    panel.classList.add('hidden');
    return;
  }

  panel.classList.remove('hidden');
  const suggestions = Array.isArray(data.suggestions) ? data.suggestions : [];
  const keywords = Array.isArray(data.keywords) ? data.keywords : [];
  if (meta) {
    meta.textContent = t('paid.suggestMeta', {
      n: suggestions.length,
      keywords: keywords.join(', ') || '—'
    });
  }

  if (!suggestions.length) {
    const warn = Array.isArray(data.warnings) && data.warnings[0] ? data.warnings[0] : '';
    const emptyMsg = data.emptyReason === 'need_own'
      ? t('paid.suggestNeedOwn')
      : warn
        ? t('paid.statusError', { error: warn })
        : t('paid.suggestEmpty');
    list.innerHTML = `<div class="paid-suggest-empty">${escapeHtml(emptyMsg)}</div>`;
    if (applyBtn) applyBtn.disabled = true;
    return;
  }

  list.innerHTML = suggestions
    .map((s, i) => {
      const checked = i < 3 ? ' checked' : '';
      const sources = Array.isArray(s.sources) ? s.sources.join(', ') : '';
      return (
        `<div class="paid-suggest-item">` +
        `<label><input type="checkbox" data-suggest-domain="${escapeHtml(s.domain)}"${checked} />` +
        `<span>${escapeHtml(s.domain)}</span></label>` +
        `<span class="paid-suggest-meta">${escapeHtml(t('paid.suggestSources', { sources: sources || '—' }))}` +
        (s.count ? ` · ${escapeHtml(String(s.count))}×` : '') +
        `</span>` +
        `<span class="paid-suggest-score">${escapeHtml(String(s.score ?? ''))}</span>` +
        `</div>`
      );
    })
    .join('');
  if (applyBtn) applyBtn.disabled = false;
}

function applyPaidSuggestions() {
  const list = $('paidSuggestList');
  if (!list) return;
  const boxes = [...list.querySelectorAll('input[data-suggest-domain]:checked')];
  for (const box of boxes) {
    addPaidCompetitorChip(box.getAttribute('data-suggest-domain') || '');
  }
  renderPaidCompetitorMode();
}

async function runPaidSuggest() {
  if (state.paidAnalyzing || state.paidSuggesting) return;

  const ownInput = $('paidOwnDomainInput');
  let ownDomain = normalizePaidDomainClient(ownInput?.value || '');
  if (!ownDomain && state.currentCrawl?.origin) {
    try {
      ownDomain = normalizePaidDomainClient(new URL(state.currentCrawl.origin).hostname);
      if (ownInput && ownDomain) ownInput.value = ownDomain;
    } catch {
      /* ignore */
    }
  }
  if (!ownDomain) {
    state.paidSuggestions = { suggestions: [], keywords: [], emptyReason: 'need_own' };
    const panel = $('paidSuggestPanel');
    const list = $('paidSuggestList');
    panel?.classList.remove('hidden');
    if (list) list.innerHTML = `<div class="paid-suggest-empty">${escapeHtml(t('paid.suggestNeedOwn'))}</div>`;
    ownInput?.focus();
    return;
  }

  state.paidSuggesting = true;
  state.paidSuggestions = null;
  renderPaidCompetitorMode();

  try {
    const res = await fetch('/api/paid/suggest-competitors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownDomain,
        crawlId: state.currentCrawl?.id || undefined,
        region: 'DE'
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    state.paidSuggestions = data;
  } catch (err) {
    state.paidSuggestions = {
      suggestions: [],
      keywords: [],
      warnings: [err?.message || String(err)]
    };
  } finally {
    state.paidSuggesting = false;
    renderPaidCompetitorMode();
  }
}

async function runPaidAnalyze() {
  if (state.paidAnalyzing) return;

  // Flush pending chip input
  const pending = ($('paidDomainInput')?.value || '').trim();
  if (pending) {
    addPaidCompetitorChip(pending);
    if ($('paidDomainInput')) $('paidDomainInput').value = '';
  }

  const ownDomain = normalizePaidDomainClient($('paidOwnDomainInput')?.value || '');
  const competitors = [...state.paidCompetitors];
  if (!ownDomain && !competitors.length) {
    const statusEl = $('paidAnalyzeStatus');
    if (statusEl) {
      statusEl.classList.remove('hidden');
      state.paidProgress = {
        domain: null,
        channel: null,
        done: 0,
        total: 1,
        steps: {},
        stepOrder: [],
        doneLabel: t('paid.needDomains')
      };
      renderPaidProgressUI();
    }
    ($('paidOwnDomainInput') || $('paidDomainInput'))?.focus();
    return;
  }

  const allDomains = [];
  if (ownDomain) allDomains.push(ownDomain);
  for (const d of competitors) {
    if (!allDomains.includes(d)) allDomains.push(d);
  }

  const channels = PAID_CHANNELS.map((c) => c.id);
  const stepOrder = [];
  for (const domain of allDomains) {
    for (const channel of channels) stepOrder.push(paidStepKey(domain, channel));
  }

  state.paidAnalyzing = true;
  state.paidResult = {
    ownDomain: ownDomain || null,
    domains: competitors,
    allDomains,
    region: 'DE',
    fetchedAt: null,
    results: {},
    overlap: ownDomain ? [] : null
  };
  state.paidProgress = {
    domain: allDomains[0],
    channel: channels[0],
    done: 0,
    total: stepOrder.length,
    steps: Object.fromEntries(stepOrder.map((k) => [k, 'pending'])),
    stepTips: {},
    stepOrder,
    doneLabel: null
  };
  renderPaidCompetitorMode();

  let fatalError = null;
  let finished = 0;

  try {
    for (const domain of allDomains) {
      if (!state.paidResult.results[domain]) state.paidResult.results[domain] = {};
      for (const channel of channels) {
        const key = paidStepKey(domain, channel);
        state.paidProgress = {
          ...state.paidProgress,
          domain,
          channel,
          done: finished,
          steps: { ...state.paidProgress.steps, [key]: 'running' },
          stepTips: { ...state.paidProgress.stepTips, [key]: '' }
        };
        renderPaidProgressUI();

        try {
          const data = await api('/api/paid/analyze', {
            method: 'POST',
            body: JSON.stringify({
              domain,
              channels: [channel],
              region: 'DE'
            })
          });
          const chResult = data.channels?.[channel] || data.results?.[domain]?.[channel];
          if (chResult) state.paidResult.results[domain][channel] = chResult;
          state.paidResult.region = data.region || 'DE';
          state.paidResult.fetchedAt = data.fetchedAt || state.paidResult.fetchedAt;
          const classified = classifyPaidStep(chResult);
          finished += 1;
          state.paidProgress = {
            ...state.paidProgress,
            done: finished,
            steps: { ...state.paidProgress.steps, [key]: classified.status },
            stepTips: { ...state.paidProgress.stepTips, [key]: classified.tip }
          };
        } catch (err) {
          state.paidResult.results[domain][channel] = {
            channel,
            ok: false,
            error: err?.message || String(err),
            sourceUrl: null,
            summary: { adCountApprox: null, advertiserCount: 0, note: null },
            advertisers: [],
            ads: [],
            warnings: []
          };
          finished += 1;
          const tip = t('paid.channelError', { error: err?.message || String(err) });
          state.paidProgress = {
            ...state.paidProgress,
            done: finished,
            steps: { ...state.paidProgress.steps, [key]: 'error' },
            stepTips: { ...state.paidProgress.stepTips, [key]: tip }
          };
          if (/chrome|Chrome|Zu viele Anfragen/i.test(err?.message || '')) {
            fatalError = err;
            break;
          }
        }

        renderPaidChannelPanel(channel, {
          google: 'paidResultsGoogle',
          meta: 'paidResultsMeta',
          tiktok: 'paidResultsTiktok'
        }[channel]);
        renderPaidProgressUI();
      }
      if (fatalError) break;
    }

    if (ownDomain && !fatalError) {
      try {
        const overlapRes = await api('/api/paid/overlap', {
          method: 'POST',
          body: JSON.stringify({
            ownDomain,
            results: state.paidResult.results
          })
        });
        state.paidResult.overlap = overlapRes.overlap || [];
      } catch {
        state.paidResult.overlap = [];
      }
      renderPaidOverlapPanel();
    }

    if (fatalError && finished === 0) throw fatalError;

    state.paidProgress = {
      ...state.paidProgress,
      domain: null,
      channel: null,
      done: stepOrder.length,
      doneLabel: fatalError
        ? t('paid.statusError', { error: fatalError.message || String(fatalError) })
        : t('paid.statusDone', {
            count: allDomains.length,
            region: state.paidResult.region || 'DE'
          })
    };
  } catch (err) {
    state.paidProgress = {
      ...(state.paidProgress || { done: 0, total: stepOrder.length, steps: {}, stepOrder }),
      domain: null,
      channel: null,
      doneLabel: t('paid.statusError', { error: err?.message || String(err) })
    };
  } finally {
    state.paidAnalyzing = false;
    renderPaidCompetitorMode();
  }
}

function renderAll() {
  renderHeaderState();
  renderModeBar();
  updateProgressBanner();

  if (state.appMode === 'links') {
    renderLinkAnalyzerMode();
    return;
  }
  if (state.appMode === 'paid') {
    renderPaidCompetitorMode();
    return;
  }

  // Site Audit mode
  $('linkAnalyzerShell')?.classList.add('hidden');
  $('paidCompetitorShell')?.classList.add('hidden');
  placeLinksView('linksAuditSlot');

  if (!state.currentCrawl || state.showWelcome) {
    $('welcomePanel').classList.remove('hidden');
    $('crawlSubnav').classList.add('hidden');
    $('pagesFilterBar').classList.add('hidden');
    ['viewPages', 'viewAudit', 'viewHeadings', 'viewLinks', 'viewRedirects', 'viewScripts'].forEach((id) => $(id).classList.add('hidden'));
    document.querySelectorAll('#mainTabs .tab-btn').forEach((btn) => btn.classList.remove('active'));
    renderRecentCrawlsOnWelcome();
    return;
  }

  $('welcomePanel').classList.add('hidden');
  $('crawlSubnav').classList.remove('hidden');

  $('pagesFilterBar').classList.toggle('hidden', state.activeTab !== 'pages');

  $('viewPages').classList.toggle('hidden', state.activeTab !== 'pages');
  $('viewAudit').classList.toggle('hidden', state.activeTab !== 'audit');
  $('viewHeadings').classList.toggle('hidden', state.activeTab !== 'headings');
  $('viewLinks').classList.toggle('hidden', state.activeTab !== 'links');
  $('viewRedirects').classList.toggle('hidden', state.activeTab !== 'redirects');
  $('viewScripts').classList.toggle('hidden', state.activeTab !== 'scripts');

  document.querySelectorAll('#mainTabs .tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });

  if (state.activeTab === 'pages') {
    syncDynamicHeadingColumns();
    renderColumnPicker();
    renderFilterPills();
    renderPagesTable();
  } else if (state.activeTab === 'audit') {
    renderAuditTab();
  } else if (state.activeTab === 'headings') {
    renderHeadingsTab();
  } else if (state.activeTab === 'links') {
    renderLinksTab();
  } else if (state.activeTab === 'redirects') {
    renderRedirectsTab();
  } else if (state.activeTab === 'scripts') {
    renderScriptsTab();
  }
}

function downloadDisavowStub() {
  const body = `# Disavow file created by Site Check Ultra
# https://support.google.com/webmasters/answer/2648487
# Add one entry per line:
#   domain:example.com
#   https://spam.example.com/bad-page
#
# No domains selected yet — import backlinks first, then mark for disavow.
`;
  const blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'disavow.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function navigateAppMode(mode) {
  if (mode === 'links') {
    navigate(`/links/${state.linkAnalyzerView || 'outbound'}`);
    return;
  }
  if (mode === 'paid') {
    navigate('/paid');
    return;
  }
  // Site Audit
  if (state.currentCrawl && !state.showWelcome) {
    const tab = state.activeTab;
    if (tab === 'audit') navigate(`/crawl/${state.currentCrawl.id}/audit`);
    else if (tab === 'links') navigate(`/crawl/${state.currentCrawl.id}/links`);
    else if (tab === 'redirects') navigate(`/crawl/${state.currentCrawl.id}/redirects`);
    else navigate(`/crawl/${state.currentCrawl.id}`);
  } else {
    navigate('/');
  }
}

function renderHeaderState() {
  const c = state.currentCrawl;
  const hasCrawl = Boolean(c);

  $('btnCheckLinks').disabled = !hasCrawl || c.status === 'running';
  $('btnExportCsv').disabled = !hasCrawl;
  $('btnExportXlsx').disabled = !hasCrawl;
  $('btnDownloadReport').disabled = !hasCrawl;
  $('btnRecrawl').disabled = !hasCrawl || c.status === 'running';

  if (!hasCrawl) {
    $('tabCountPages').textContent = '0';
    $('tabCountAudit').textContent = '–';
    $('tabCountHeadings').textContent = '0';
    $('tabCountLinks').textContent = '0';
    $('tabCountRedirects').textContent = '0';
    $('tabCountScripts').textContent = '0/0';
    $('linkStatusLabel').textContent = t('links.ready');
    $('pagesFilterBar').classList.add('hidden');
    return;
  }

  const pages = c.pages || [];
  const headingIssuesCount = pages.filter((p) => p.headingIssues?.hasIssues).length;
  const brokenLinks = c.linkCheck?.brokenCount || 0;
  const crawlRedirects = pages.filter((p) => p.hasRedirect).length;
  const totalRedirects = (c.redirectChecks?.length || 0) + crawlRedirects;
  const detTrackers = c.scriptsSummary?.detectedTrackerCount ?? 0;
  const confTrackers = c.scriptsSummary?.configuredTrackerCount ?? (c.trackerRules?.length || 0);
  const avgScore = c.auditSummary?.overall ?? (pages.length ? Math.round(pages.reduce((s, p) => s + (p.audit?.overall ?? 0), 0) / pages.length) : 0);

  $('tabCountPages').textContent = pages.length;
  $('tabCountAudit').textContent = pages.length ? `${avgScore}` : '–';
  $('tabCountHeadings').textContent = headingIssuesCount;
  $('tabCountLinks').textContent = brokenLinks;
  $('tabCountRedirects').textContent = totalRedirects;
  $('tabCountScripts').textContent = `${detTrackers}/${confTrackers}`;

  if (c.linkCheck?.status === 'completed') {
    $('linkStatusLabel').textContent = brokenLinks > 0
      ? t('links.status.broken', { broken: brokenLinks, total: c.linkCheck.total })
      : t('links.status.ok', { total: c.linkCheck.total });
  } else {
    $('linkStatusLabel').textContent = t('links.status.notChecked');
  }
}

function getColumnSearchText(colId, p) {
  const slotMatch = /^h(\d+)_(\d+)$/.exec(colId);
  if (slotMatch) {
    const lvl = Number(slotMatch[1]);
    const idx = Number(slotMatch[2]);
    const h = getHeadingSlotText(p, lvl, idx);
    if (!h) return lvl === 1 && idx === 1 ? 'keine h1' : '';
    return `${idx}. h${lvl} ${h.text || ''}`;
  }
  const hMatch = /^h(\d+)$/.exec(colId);
  if (hMatch) {
    const lvl = Number(hMatch[1]);
    const t = getHeadingsOfLevel(p, lvl);
    return lvl === 1 ? (t || 'keine h1') : t;
  }
  switch (colId) {
    case 'site': return `${p.title || ''} ${p.h1Text || ''}`;
    case 'full_url': return `${p.url || ''} ${p.finalUrl || ''}`;
    case 'path': return `${p.path || ''}${p.renderedWithJs ? ' js' : ''}`;
    case 'status': return `${p.status || ''} ${p.error || ''}`;
    case 'audit_score': return `${p.audit?.overall ?? 0} ${p.audit?.grade || ''}`;
    case 'audit_seo': return `${p.audit?.categories?.seo ?? 0}`;
    case 'audit_aeo': return `${p.audit?.categories?.aeo ?? 0}`;
    case 'audit_hygiene': return `${p.audit?.categories?.hygiene ?? 0}`;
    case 'audit_speed': return `${p.audit?.categories?.speed ?? 0}`;
    case 'audit_mobile': return `${p.audit?.categories?.mobile ?? 0}`;
    case 'audit_wcag': return `${p.audit?.categories?.wcag ?? 0}`;
    case 'audit_reason': return `${p.audit?.summary || ''} ${(p.audit?.issues || []).map((i) => `${i.category} ${i.title} ${i.reason}`).join(' ')}`;
    case 'index': return p.indexable ? 'index' : 'noindex';
    case 'follow': return p.followable ? 'follow' : 'nofollow';
    case 'robots_txt': {
      const st = p.robotsTxtStatus ?? state.currentCrawl?.robotsTxtStatus ?? '';
      if (p.blockedByRobotsTxt) return `blockiert disallow ${p.robotsDisallowRule || ''} ${st}`;
      if (st === 404) return 'keine 404';
      if (st && (st === 0 || st >= 400)) return `fehler ${st}`;
      return `erlaubt ok ${st}`;
    }
    case 'sitemap': return p.inSitemap ? 'ja sitemap' : 'nein';
    case 'sitemap_lastmod': {
      if (!p.inSitemap) return 'nicht in sitemap';
      if (!p.sitemapLastmod) return 'kein lastmod fehlt';
      return `${formatDate(p.sitemapLastmod)} ${p.sitemapLastmod} vorhanden ok`;
    }
    case 'canonical': return p.canonicalType === 'other' ? `${p.canonical || ''}` : p.canonicalType === 'self' ? `self ${p.canonical || ''}` : '-';
    case 'redirect': return p.hasRedirect ? `${p.redirectStatus} ${p.redirectTarget || ''}` : '-';
    case 'h_outline': return (p.headings || []).map((h) => `${h.tag} ${h.text || ''}`).join(' ');
    case 'h_counts': {
      const c = p.headingCounts || {};
      const parts = Object.keys(c).filter((k) => /^h\d+$/.test(k)).map((k) => `${k}:${c[k] || 0}`);
      return `${parts.join(' ')} ${p.headingIssues?.skippedLevels?.length ? 'sprung' : ''}`;
    }
    case 'meta_title': return `${p.title || ''} ${p.titleLength || 0}`;
    case 'meta_desc': return `${p.metaDescription || ''} ${p.metaDescriptionLength || 0}`;
    case 'schema': return (p.schemaTypes || []).join(' ');
    case 'tracking': return (p.tracking?.detected || []).map((t) => `${t.badge} ${t.name} ${(t.matchedPatterns || []).join(' ')}`).join(' ');
    case 'links': return `${p.linkCount || 0} ${p.brokenLinksCount > 0 ? `defekt fehler ${p.brokenLinksCount}` : ''}`;
    case 'missing_alt': return `${p.imagesMissingAltCount || 0}/${p.imageCount || 0}`;
    case 'images_sizes': {
      const list = Array.isArray(p.images) ? p.images : [];
      return `${p.imagesHeavyCount || 0} heavy ${p.imagesKbTotal || 0}kb ${list.map((i) => `${i.url || ''} ${i.kb ?? '?'}kb`).join(' ')}`;
    }
    case 'words': return `${p.wordCount || 0}`;
    case 'response_time': return `${p.responseTimeMs || 0} ms`;
    case 'note': return p.note || '';
    case 'last_modified': return `${formatDate(p.lastModified)} ${p.lastModified || ''}`;
    default: return '';
  }
}

function matchesColumnQuery(haystackRaw, queryRaw) {
  const haystack = String(haystackRaw || '').toLowerCase();
  const tokens = String(queryRaw || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (token.startsWith('!') && token.length > 1) {
      if (haystack.includes(token.slice(1))) return false;
    } else {
      if (!haystack.includes(token)) return false;
    }
  }
  return true;
}

/* ==================== TAB 1: ALLE SEITEN (UNIFIED TABLE) ==================== */
function getFilteredPages() {
  const pages = state.currentCrawl?.pages || [];
  const filterDef = PAGE_FILTERS.find((f) => f.id === state.activeFilter) || PAGE_FILTERS[0];
  const q = state.searchQuery.trim().toLowerCase();
  const activeColFilters = Object.entries(state.columnFilters).filter(([, val]) => String(val || '').trim().length > 0);

  const list = pages.filter((p) => {
    if (!filterDef.test(p)) return false;
    if (q) {
      const globalMatch =
        (p.url || '').toLowerCase().includes(q) ||
        (p.finalUrl || '').toLowerCase().includes(q) ||
        (p.path || '').toLowerCase().includes(q) ||
        (p.title || '').toLowerCase().includes(q) ||
        (p.h1Text || '').toLowerCase().includes(q) ||
        (p.canonical || '').toLowerCase().includes(q) ||
        (p.note || '').toLowerCase().includes(q) ||
        (p.headings || []).some((h) => h.text.toLowerCase().includes(q));
      if (!globalMatch) return false;
    }
    for (const [colId, colQuery] of activeColFilters) {
      if (!matchesColumnQuery(getColumnSearchText(colId, p), colQuery)) return false;
    }
    return true;
  });

  const dir = state.sortDir === 'asc' ? 1 : -1;
  const allCols = getAllTableColumns();
  const sortCol = allCols.find((c) => c.id === state.sortKey) || allCols.find((c) => c.id === 'path');
  list.sort((a, b) => {
    const va = sortCol?.sortValue ? sortCol.sortValue(a) : (a.path || '').toLowerCase();
    const vb = sortCol?.sortValue ? sortCol.sortValue(b) : (b.path || '').toLowerCase();
    if (typeof va === 'number' && typeof vb === 'number') {
      return (va - vb) * dir;
    }
    const sa = String(va ?? '');
    const sb = String(vb ?? '');
    return sa.localeCompare(sb, 'de', { numeric: true, sensitivity: 'base' }) * dir;
  });

  return list;
}

function renderFilterPills() {
  const pages = state.currentCrawl?.pages || [];
  const container = $('filterPills');
  container.innerHTML = PAGE_FILTERS.map((f) => {
    const count = f.id === 'all' ? pages.length : pages.filter(f.test).length;
    const active = state.activeFilter === f.id ? 'active' : '';
    const zero = count === 0 && f.id !== 'all' ? 'zero' : '';
    return `<button class="filter-pill ${active} ${zero}" data-filter="${f.id}">${escapeHtml(t(f.labelKey))} <span class="pill-count">${count}</span></button>`;
  }).join('');
}

function updateColumnFilterResetButton() {
  const activeCount = Object.values(state.columnFilters).filter((v) => String(v || '').trim().length > 0).length;
  $('activeColFiltersCount').textContent = activeCount;
  $('btnClearColumnFilters').classList.toggle('hidden', activeCount === 0);
}

function renderPagesTable({ rebuildHeader = true } = {}) {
  const activeCols = getActiveColumns();
  const colGroup = $('pagesTableColGroup');
  const thead = $('pagesTableHead');
  const focusInHeader = Boolean(document.activeElement && thead?.contains(document.activeElement));

  if (rebuildHeader && !focusInHeader) {
    colGroup.innerHTML = activeCols.map((col) =>
      `<col data-col-id="${col.id}" style="width:${getColumnWidth(col)}px" />`
    ).join('');

    const headerRow = `<tr>${activeCols.map((col) => {
      const classes = ['sortable'];
      if (col.numeric) classes.push('num');
      const isSorted = state.sortKey === col.id;
      const arrow = isSorted
        ? `<span class="sort-arrow">${state.sortDir === 'asc' ? '↑' : '↓'}</span>`
        : `<span class="sort-arrow inactive">↕</span>`;
      return `<th class="${classes.join(' ')}" data-sort="${col.id}" title="${escapeHtml(t('table.sortTitle'))}">${escapeHtml(colHeader(col))}${arrow}<span class="col-resizer" data-resize-col="${col.id}"></span></th>`;
    }).join('')}</tr>`;

    const filterRow = `<tr class="col-filter-row">${activeCols.map((col) => {
      const val = state.columnFilters[col.id] || '';
      const hasVal = val.trim().length > 0;
      return `<th>
        <div class="col-filter-wrap">
          <input type="text" class="col-filter-input ${hasVal ? 'has-value' : ''}" data-col-filter="${col.id}" value="${escapeHtml(val)}" placeholder="${escapeHtml(t('table.colFilterPlaceholder'))}" autocomplete="off" title="${escapeHtml(t('table.colFilterTitle', { label: colLabel(col) }))}" />
          <button type="button" class="col-filter-clear ${hasVal ? '' : 'hidden'}" data-col-filter-clear="${col.id}" title="${escapeHtml(t('table.colFilterClear'))}">×</button>
        </div>
      </th>`;
    }).join('')}</tr>`;

    thead.innerHTML = headerRow + filterRow;
  }

  updateColumnFilterResetButton();

  const expandBtn = $('btnExpandAllTableHeadings');
  expandBtn.classList.toggle('active', state.expandAllTableHeadings);
  expandBtn.textContent = state.expandAllTableHeadings ? t('filter.hListsCollapse') : t('filter.hLists');

  const filtered = getFilteredPages();
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / state.pageSize));
  if (state.page > totalPages) state.page = totalPages;

  const start = (state.page - 1) * state.pageSize;
  const slice = filtered.slice(start, start + state.pageSize);
  const origin = state.currentCrawl?.origin;

  const tbody = $('pagesTableBody');
  if (!slice.length) {
    tbody.innerHTML = '';
    $('emptyPagesState').classList.remove('hidden');
  } else {
    $('emptyPagesState').classList.add('hidden');
    tbody.innerHTML = slice.map((p) => {
      const cells = activeCols.map((col) => {
        const cls = [col.cellClass || '', col.numeric ? 'num' : ''].filter(Boolean).join(' ');
        const drawerAttrs = col.drawerTab
          ? ` data-drawer-tab="${escapeHtml(col.drawerTab)}"${col.drawerFocus ? ` data-drawer-focus="${escapeHtml(col.drawerFocus)}"` : ''}`
          : '';
        return `<td${cls ? ` class="${cls}"` : ''}${drawerAttrs}>${col.render(p, origin)}</td>`;
      }).join('');
      return `<tr data-page-url="${escapeHtml(p.url)}">${cells}</tr>`;
    }).join('');
  }

  const from = total === 0 ? 0 : start + 1;
  const to = Math.min(start + state.pageSize, total);
  $('paginationInfo').textContent = t('pagination.range', { from, to, total });
  $('paginationPageLabel').textContent = t('pagination.page', { cur: state.page, total: totalPages });
  $('btnPrevPage').disabled = state.page <= 1;
  $('btnNextPage').disabled = state.page >= totalPages;
}

/* ==================== TAB 1B: AUDIT REPORT ==================== */
function computeClientAuditSummary(crawl) {
  if (crawl?.auditSummary && crawl.auditSummary.totalPages === (crawl.pages?.length || 0)) {
    return crawl.auditSummary;
  }
  const pages = crawl?.pages || [];
  if (!pages.length) {
    return { totalPages: 0, overall: 0, grade: '–', categories: { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0 }, distribution: { excellent: 0, good: 0, fair: 0, critical: 0 }, topIssues: [], weakestPages: [] };
  }
  const sum = { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0 };
  let sO = 0;
  const dist = { excellent: 0, good: 0, fair: 0, critical: 0 };
  const agg = new Map();
  for (const p of pages) {
    const a = p.audit || { overall: 0, grade: '–', categories: { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0 }, issues: [], summary: '' };
    a.categories = { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0, ...(a.categories || {}) };
    sO += a.overall;
    for (const key of Object.keys(sum)) sum[key] += a.categories[key];
    if (a.overall >= 90) dist.excellent++;
    else if (a.overall >= 75) dist.good++;
    else if (a.overall >= 50) dist.fair++;
    else dist.critical++;
    for (const iss of a.issues || []) {
      const cur = agg.get(iss.code) || { ...iss, title: iss.title.replace(/\s*\([^)]*\)$/, ''), count: 0, impactSum: 0 };
      cur.count += 1;
      cur.impactSum += Math.abs(iss.points || 0);
      agg.set(iss.code, cur);
    }
  }
  const n = pages.length;
  const overall = Math.round(sO / n);
  const grade = overall >= 95 ? 'A+' : overall >= 88 ? 'A' : overall >= 76 ? 'B' : overall >= 62 ? 'C' : overall >= 45 ? 'D' : 'F';
  const sevRank = { critical: 0, warning: 1, info: 2 };
  const categories = {};
  for (const key of Object.keys(sum)) categories[key] = Math.round(sum[key] / n);
  return {
    totalPages: n,
    overall,
    grade,
    categories,
    distribution: dist,
    topIssues: [...agg.values()].map((x) => ({ ...x, pct: Math.round((x.count / n) * 100) })).sort((a, b) => (sevRank[a.severity] - sevRank[b.severity]) || (b.impactSum - a.impactSum)).slice(0, 15),
    weakestPages: [...pages].sort((a, b) => (a.audit?.overall ?? 0) - (b.audit?.overall ?? 0)).slice(0, 20).map((p) => ({
      url: p.url, path: p.path, status: p.status, overall: p.audit?.overall ?? 0, grade: p.audit?.grade || '–', categories: p.audit?.categories || { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0 }, summary: p.audit?.summary || ''
    }))
  };
}

function renderAuditTab() {
  const c = state.currentCrawl;
  if (!c) return;
  const sum = computeClientAuditSummary(c);
  const catNames = {
    seo: t('audit.cat.seo').replace(/\s*\([^)]*\)\s*$/, '').trim() || 'SEO',
    aeo: 'AEO',
    hygiene: t('audit.cat.hygiene').replace(/\s*\([^)]*\)\s*$/, '').trim() || 'Hygiene',
    speed: t('audit.cat.speed').replace(/\s*\([^)]*\)\s*$/, '').trim() || 'Speed',
    mobile: t('audit.cat.mobile').replace(/\s*\([^)]*\)\s*$/, '').trim() || 'Mobile',
    wcag: 'WCAG 2.2'
  };

  const host = c.origin.replace(/^https?:\/\//i, '');
  const locale = getLanguage() === 'tr' ? 'tr-TR' : getLanguage() === 'de' ? 'de-DE' : 'en-US';
  $('auditSubtitle').textContent = t('audit.subtitleStats', {
    pages: sum.totalPages.toLocaleString(locale),
    host,
    score: sum.overall,
    grade: sum.grade
  });

  const ps = c.pageSpeedSummary;
  const psMode = ps?.mode || c.pageSpeedMode || 'all';
  const sampleSize = c.pageSpeedSampleSize || ps?.pageCount || ps?.sampleCount || 10;
  const psModeLabel = psMode === 'sample'
    ? t('audit.ps.samplePages', {
      size: sampleSize,
      n: ps?.pageCount || ps?.sampleCount || 0,
      eligible: ps?.eligibleCount ?? '–'
    })
    : t('audit.ps.allPages', { n: ps?.pageCount || ps?.sampleCount || 0 });
  const imgM = ps?.mobileImageKb;
  const imgD = ps?.desktopImageKb;
  const kb = (n) => (Number.isFinite(n) ? `${n.toLocaleString(locale)} KB` : '–');
  const imgHint = (Number.isFinite(imgM) || Number.isFinite(imgD))
    ? `<span title="${escapeHtml(t('audit.ps.hint'))}">${escapeHtml(t('audit.ps.imagesLoaded', { mobile: kb(imgM), desktop: kb(imgD) }))}</span>`
    : '';
  const pageSpeedBanner = ps
    ? `<div class="audit-pagespeed-banner" style="margin:0 0 14px;padding:10px 12px;border:1px solid var(--border);display:flex;flex-wrap:wrap;gap:14px;align-items:center">
        <strong>${escapeHtml(t('audit.ps.bannerTitle'))}</strong>
        <span class="pill ${psMode === 'sample' ? 'pill-gray' : 'pill-blue'}">${escapeHtml(psModeLabel)}</span>
        <span>${escapeHtml(t('audit.ps.overall'))} <b class="tabular" style="color:${scoreColorHex(ps.overall)}">${ps.overall}</b></span>
        <span>${escapeHtml(t('col.psMobile'))} <b class="tabular" style="color:${scoreColorHex(ps.mobile)}">${ps.mobile}</b></span>
        <span>${escapeHtml(t('col.psDesktop'))} <b class="tabular" style="color:${scoreColorHex(ps.desktop)}">${ps.desktop}</b></span>
        ${imgHint}
        <span class="muted small">${escapeHtml(t('audit.ps.hint'))}</span>
      </div>`
    : '';

  const cats = [
    { key: 'seo', label: t('audit.cat.seo'), desc: t('audit.cat.seoDesc'), val: sum.categories.seo },
    { key: 'aeo', label: t('audit.cat.aeo'), desc: t('audit.cat.aeoDesc'), val: sum.categories.aeo },
    { key: 'hygiene', label: t('audit.cat.hygiene'), desc: t('audit.cat.hygieneDesc'), val: sum.categories.hygiene },
    { key: 'speed', label: t('audit.cat.speed'), desc: c.pageSpeedSummary
      ? t('audit.cat.speedDescDone', {
        mode: psModeLabel,
        overall: c.pageSpeedSummary.overall,
        mobile: c.pageSpeedSummary.mobile,
        desktop: c.pageSpeedSummary.desktop
      })
      : t('audit.cat.speedDescPending'), val: sum.categories.speed },
    { key: 'mobile', label: t('audit.cat.mobile'), desc: t('audit.cat.mobileDesc'), val: sum.categories.mobile },
    { key: 'wcag', label: t('audit.cat.wcag'), desc: t('audit.cat.wcagDesc'), val: sum.categories.wcag }
  ];

  $('auditHeroGrid').innerHTML = `
    ${pageSpeedBanner}
    <div class="audit-overall-box">
      <div class="kpi-label">${escapeHtml(t('audit.overallScore'))}</div>
      <div class="audit-big-num" style="color:${scoreColorHex(sum.overall)}">${sum.overall}</div>
      <div class="audit-grade-pill" style="background:${scoreColorHex(sum.overall)}">${escapeHtml(t('audit.grade', { grade: sum.grade }))}</div>
      <div class="audit-dist-row tabular">
        <span class="dist-badge dist-excellent"><span class="dist-dot"></span>${escapeHtml(t('audit.dist.excellent'))} <b>${sum.distribution.excellent}</b></span>
        <span class="dist-badge dist-good"><span class="dist-dot"></span>${escapeHtml(t('audit.dist.good'))} <b>${sum.distribution.good}</b></span>
        <span class="dist-badge dist-fair"><span class="dist-dot"></span>${escapeHtml(t('audit.dist.fair'))} <b>${sum.distribution.fair}</b></span>
        <span class="dist-badge dist-critical"><span class="dist-dot"></span>${escapeHtml(t('audit.dist.critical'))} <b>${sum.distribution.critical}</b></span>
      </div>
    </div>
    <div class="audit-cats-grid">
      ${cats.map((cat) => `
        <div class="audit-cat-card">
          <div class="audit-cat-top">
            <strong>${cat.label}</strong>
            <strong class="tabular" style="color:${scoreColorHex(cat.val)}">${cat.val} / 100</strong>
          </div>
          <div class="audit-bar"><div class="audit-bar-fill" style="width:${cat.val}%;background:${scoreColorHex(cat.val)}"></div></div>
          <div class="muted small">${cat.desc}</div>
        </div>
      `).join('')}
    </div>
  `;

  const issuesBody = $('auditTopIssuesBody');
  if (!sum.topIssues.length) {
    issuesBody.innerHTML = `<tr><td colspan="4" class="empty-table">${escapeHtml(t('audit.emptyIssues'))}</td></tr>`;
  } else {
    const catIcon = { seo: 'search', aeo: 'schema', hygiene: 'clipboard', speed: 'bolt', mobile: 'image', wcag: 'shield' };
    issuesBody.innerHTML = sum.topIssues.map((iss) => {
      const sevCls = iss.severity === 'critical' ? 'sev-crit' : iss.severity === 'warning' ? 'sev-warn' : 'sev-info';
      const sevTxt = iss.severity === 'critical' ? t('audit.sev.critical') : iss.severity === 'warning' ? t('audit.sev.warning') : t('audit.sev.info');
      const sevIcon = iss.severity === 'critical' ? 'alert' : iss.severity === 'warning' ? 'warn' : 'info';
      const catKey = iss.category || 'seo';
      const catCls = `cat-${['seo', 'aeo', 'hygiene', 'speed', 'mobile', 'wcag'].includes(catKey) ? catKey : 'seo'}`;
      return `
        <tr class="issue-row-clickable" data-audit-issue="${escapeHtml(iss.code)}" title="${escapeHtml(t('audit.issueRowTitle'))}">
          <td><span class="sev-badge ${sevCls}">${uiIcon(sevIcon)}${sevTxt}</span></td>
          <td><span class="cat-badge ${catCls}">${uiIcon(catIcon[catKey] || 'code')}${escapeHtml(catNames[catKey] || catKey)}</span></td>
          <td><strong>${escapeHtml(iss.title)}</strong><div class="muted small" style="margin-top:2px">${escapeHtml(iss.reason)}</div></td>
          <td class="num"><strong>${iss.count}</strong> <span class="muted">(${iss.pct} %)</span></td>
        </tr>
      `;
    }).join('');
  }

  const weakBody = $('auditWeakestPagesBody');
  weakBody.innerHTML = (sum.weakestPages || []).map((w) => `
    <tr data-audit-page="${escapeHtml(w.url)}">
      <td style="font-family:monospace;font-size:11.5px;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(w.url)}">${escapeHtml(w.path)}</td>
      <td class="num">${renderScorePill(w.overall, w.grade)}</td>
      <td class="num">${renderScorePill(w.categories.seo)}</td>
      <td class="num">${renderScorePill(w.categories.aeo)}</td>
      <td class="num">${renderScorePill(w.categories.hygiene)}</td>
      <td class="num">${renderScorePill(w.categories.speed)}</td>
      <td class="num">${renderScorePill(w.categories.mobile)}</td>
      <td class="num">${renderScorePill(w.categories.wcag)}</td>
      <td class="cell-reason">${escapeHtml(w.summary || '–')}</td>
    </tr>
  `).join('');
}

/* ==================== TAB 2: H-BAUM ==================== */
function renderHeadingTreeHtml(page) {
  const headings = page.headings || [];
  if (!headings.length) {
    return `<div class="issue-callout err">Auf dieser Seite wurden keine Überschriften gefunden.</div>`;
  }

  const skippedIndexes = new Set((page.headingIssues?.skippedLevels || []).map((s) => s.index));
  const skippedMap = new Map((page.headingIssues?.skippedLevels || []).map((s) => [s.index, s]));

  const warnings = [];
  if (page.headingIssues?.missingH1) warnings.push(`<div class="issue-callout err"><strong>Fehlende H1:</strong> Diese Seite hat keine H1-Überschrift.</div>`);
  if (page.headingIssues?.multipleH1) warnings.push(`<div class="issue-callout warn"><strong>Mehrere H1 (${page.headingCounts.h1}):</strong> Idealerweise sollte pro Seite genau eine H1 gesetzt sein.</div>`);
  if (page.headingIssues?.firstNotH1 && !page.headingIssues?.missingH1) {
    warnings.push(`<div class="issue-callout warn"><strong>Erste Überschrift ist ${escapeHtml(headings[0].tag)}:</strong> Die Dokumentstruktur beginnt nicht mit H1.</div>`);
  }
  if (page.headingIssues?.skippedLevels?.length) {
    const list = page.headingIssues.skippedLevels.map((s) => `${s.from} → ${s.to}`).join(', ');
    warnings.push(`<div class="issue-callout warn"><strong>Übersprungene Ebenen:</strong> ${escapeHtml(list)}</div>`);
  }

  const numbered = getNumberedHeadings(headings);
  const nodes = numbered.map((h, idx) => {
    const jump = skippedMap.get(idx);
    const jumpBadge = jump ? `<span class="pill pill-amber" style="font-size:10px">⚠ Sprung ${jump.from}→${jump.to}</span>` : '';
    const textHtml = h.empty
      ? `<span class="h-text empty">(Leerer ${h.tag}-Tag)</span>`
      : `<span class="h-text">${escapeHtml(h.text)}</span>`;
    const lvlCls = h.level <= 6 ? h.level : 'deep';
    return `
      <div class="h-node level-${lvlCls} ${skippedIndexes.has(idx) ? 'has-jump' : ''}">
        <span class="h-tag l${lvlCls}">${h.ordinal}. ${h.tag}</span>
        ${textHtml}
        ${jumpBadge}
      </div>
    `;
  }).join('');

  return `${warnings.join('')}<div class="heading-tree">${nodes}</div>`;
}

function renderHeadingsTab() {
  const pages = state.currentCrawl?.pages || [];
  const missingH1 = pages.filter((p) => p.headingIssues?.missingH1).length;
  const multipleH1 = pages.filter((p) => p.headingIssues?.multipleH1).length;
  const skipped = pages.filter((p) => (p.headingIssues?.skippedLevels?.length || 0) > 0).length;
  const empty = pages.filter((p) => (p.headingIssues?.emptyCount || 0) > 0).length;
  const clean = pages.filter((p) => !p.headingIssues?.hasIssues).length;

  $('headingKpis').innerHTML = `
    <div class="kpi-card"><div class="kpi-label">${escapeHtml(t('headings.kpi.clean'))}</div><div class="kpi-val ok">${clean}</div></div>
    <div class="kpi-card"><div class="kpi-label">${escapeHtml(t('headings.kpi.noH1'))}</div><div class="kpi-val ${missingH1 ? 'err' : 'ok'}">${missingH1}</div></div>
    <div class="kpi-card"><div class="kpi-label">${escapeHtml(t('headings.kpi.multiH1'))}</div><div class="kpi-val ${multipleH1 ? 'warn' : 'ok'}">${multipleH1}</div></div>
    <div class="kpi-card"><div class="kpi-label">${escapeHtml(t('headings.kpi.skipped'))}</div><div class="kpi-val ${skipped ? 'warn' : 'ok'}">${skipped}</div></div>
    <div class="kpi-card"><div class="kpi-label">${escapeHtml(t('headings.kpi.emptyTags'))}</div><div class="kpi-val ${empty ? 'warn' : 'ok'}">${empty}</div></div>
  `;

  const headingFilterDefs = [
    { id: 'all', key: 'filter.pill.all', n: pages.length },
    { id: 'issues', key: 'filter.pill.issues', n: pages.length - clean },
    { id: 'missing_h1', key: 'filter.pill.missingH1', n: missingH1 },
    { id: 'multiple_h1', key: 'filter.pill.multipleH1', n: multipleH1 },
    { id: 'skipped', key: 'filter.pill.skipped', n: skipped },
    { id: 'empty', key: 'filter.pill.emptyTags', n: empty }
  ];

  $('headingFilterPills').innerHTML = headingFilterDefs.map((f) =>
    `<button class="inline-pill ${state.headingFilter === f.id ? 'active' : ''}" data-hfilter="${f.id}">${escapeHtml(t(f.key, { n: f.n }))}</button>`
  ).join('');

  const q = state.headingSearch.trim().toLowerCase();
  const list = pages.filter((p) => {
    if (state.headingFilter === 'issues' && !p.headingIssues?.hasIssues) return false;
    if (state.headingFilter === 'missing_h1' && !p.headingIssues?.missingH1) return false;
    if (state.headingFilter === 'multiple_h1' && !p.headingIssues?.multipleH1) return false;
    if (state.headingFilter === 'skipped' && !(p.headingIssues?.skippedLevels?.length > 0)) return false;
    if (state.headingFilter === 'empty' && !(p.headingIssues?.emptyCount > 0)) return false;
    if (!q) return true;
    return (
      (p.path || '').toLowerCase().includes(q) ||
      (p.headings || []).some((h) => h.text.toLowerCase().includes(q))
    );
  });

  $('btnToggleAllHeadings').textContent = state.headingsExpandedAll ? t('headings.collapseAll') : t('headings.expandAll');

  const container = $('headingsList');
  if (!list.length) {
    container.innerHTML = `<div class="empty-table">${escapeHtml(t('headings.emptyFilter'))}</div>`;
    return;
  }

  container.innerHTML = list.slice(0, 200).map((p) => {
    const c = p.headingCounts || { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
    const isExpanded = state.headingsExpandedAll || state.expandedHeadingPaths.has(p.url);
    const issueTag = p.headingIssues?.missingH1
      ? `<span class="pill pill-red">Fehlende H1</span>`
      : p.headingIssues?.multipleH1
        ? `<span class="pill pill-amber">${c.h1}× H1</span>`
        : p.headingIssues?.skippedLevels?.length
          ? `<span class="pill pill-amber">Sprung</span>`
          : `<span class="pill pill-green">OK</span>`;

    return `
      <div class="heading-page-card">
        <div class="heading-page-head" data-toggle-heading-card="${escapeHtml(p.url)}">
          <div class="heading-page-left">
            <span class="heading-page-path">${escapeHtml(p.path)}</span>
            <span class="heading-page-h1">${p.h1Text ? escapeHtml(p.h1Text) : '<span style="color:var(--red-text)">⚠ Keine H1 gefunden</span>'}</span>
          </div>
          <div class="heading-counts-row">
            ${issueTag}
            <span class="h-mini ${c.h1 === 1 ? 'ok' : c.h1 === 0 ? 'err' : 'warn'}">H1: ${c.h1}</span>
            <span class="h-mini">H2: ${c.h2}</span>
            <span class="h-mini">H3: ${c.h3}</span>
            <span class="h-mini">H4: ${c.h4}</span>
            <span class="h-mini">H5: ${c.h5}</span>
            <span class="h-mini">H6: ${c.h6}</span>
            <button class="btn btn-outline btn-sm" data-open-drawer="${escapeHtml(p.url)}">${escapeHtml(t('headings.details'))}</button>
          </div>
        </div>
        ${isExpanded ? `<div class="heading-tree-body">${renderHeadingTreeHtml(p)}</div>` : ''}
      </div>
    `;
  }).join('') + (list.length > 200 ? `<div class="empty-table">${escapeHtml(t('headings.emptyTruncated', { n: list.length }))}</div>` : '');
}

/* ==================== TAB 3: LINK CHECK ==================== */
function renderLinksTab() {
  const lc = state.currentCrawl?.linkCheck || { status: 'idle', results: [] };
  const results = lc.results || [];

  const broken = results.filter((r) => r.broken).length;
  const external = results.filter((r) => r.type === 'external').length;
  const internal = results.filter((r) => r.type === 'internal').length;

  $('linkCheckSubtitle').textContent = lc.status === 'completed'
    ? t('links.subtitleDone', {
      date: formatDate(lc.checkedAt),
      total: lc.total,
      broken,
      external,
      internal
    })
    : t('links.viewSubtitle');

  const linkFilterDefs = [
    { id: 'all', key: 'filter.pill.all', n: results.length },
    { id: 'broken', key: 'filter.pill.broken', n: broken },
    { id: 'external', key: 'filter.pill.external', n: external },
    { id: 'internal', key: 'filter.pill.internal', n: internal },
    { id: 'ok', key: 'filter.pill.ok', n: results.length - broken }
  ];
  $('linkFilterPills').innerHTML = linkFilterDefs.map((f) =>
    `<button class="inline-pill ${state.linkFilter === f.id ? 'active' : ''}" data-lfilter="${f.id}">${escapeHtml(t(f.key, { n: f.n }))}</button>`
  ).join('');

  const q = state.linkSearch.trim().toLowerCase();
  const filtered = results.filter((r) => {
    if (state.linkFilter === 'broken' && !r.broken) return false;
    if (state.linkFilter === 'ok' && r.broken) return false;
    if (state.linkFilter === 'external' && r.type !== 'external') return false;
    if (state.linkFilter === 'internal' && r.type !== 'internal') return false;
    if (!q) return true;
    return (
      r.url.toLowerCase().includes(q) ||
      (r.sampleText || '').toLowerCase().includes(q) ||
      (r.sources || []).some((s) => s.toLowerCase().includes(q))
    );
  });

  const tbody = $('linksTableBody');
  if (!filtered.length) {
    tbody.innerHTML = '';
    $('emptyLinksState').classList.remove('hidden');
    return;
  }
  $('emptyLinksState').classList.add('hidden');
  tbody.innerHTML = filtered.slice(0, 300).map((r) => `
    <tr>
      <td>${renderStatusPill(r.status, r.error)}</td>
      <td><span class="pill ${r.type === 'external' ? 'pill-blue' : 'pill-gray'}">${r.type === 'external' ? 'Extern' : 'Intern'}</span></td>
      <td style="max-width:340px;word-break:break-all"><a href="${escapeHtml(r.url)}" target="_blank" rel="noopener" style="color:var(--accent)">${escapeHtml(r.url)}</a>${r.error ? `<div class="small" style="color:var(--red-text)">${escapeHtml(r.error)}</div>` : ''}</td>
      <td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(r.sampleText || '–')}</td>
      <td style="max-width:260px">
        ${renderLinkSourcesCell(r)}
      </td>
      <td class="num muted">${r.responseTimeMs} ms</td>
    </tr>
  `).join('');
}

/* ==================== LINK-QUELLEN (Herkunft) ====================
 * "Gefunden auf"-Zelle: klickbare Quelle(n) mit Sektions-Überschrift.
 * Klick auf eine Quelle öffnet den Seiten-Drawer dieser Seite.
 */
let openLinkSourcesPopover = null;

function closeLinkSourcesPopover() {
  openLinkSourcesPopover?.remove();
  openLinkSourcesPopover = null;
  document.removeEventListener('click', onLinkSourcesOutsideClick, true);
}

function onLinkSourcesOutsideClick(e) {
  if (openLinkSourcesPopover && !openLinkSourcesPopover.contains(e.target)) closeLinkSourcesPopover();
}

function renderLinkSourcesCell(r) {
  const count = r.sources?.length || 0;
  if (!count) return '<span class="muted">–</span>';

  const label = escapeHtml(r.sources.slice(0, 3).join(', '));
  const more = r.sources.length > 3 ? ` <span class="muted">+${r.sources.length - 3}</span>` : '';
  return `<button type="button" class="link-source-btn" data-link-source="${escapeHtml(r.url)}" title="Klicken: alle Herkunftsorte dieser Links ansehen">
    <span class="mono-src">${label}</span>${more}
    ${r.sourceDetails?.length ? '<span class="src-hint">📍</span>' : ''}
  </button>`;
}

function showLinkSourcesPopover(anchorBtn, resultUrl) {
  closeLinkSourcesPopover();
  const crawl = state.currentCrawl;
  if (!crawl) return;
  const result = (crawl.linkCheck?.results || []).find((x) => x.url === resultUrl);
  if (!result) return;

  // sourceDetails mit Sektion + vollständiger URL für Drawer-Sprung
  const details = result.sourceDetails || [];
  const rows = details.map((d) => `
    <button type="button" class="link-source-row" data-jump-page="${escapeHtml(d.url || '')}">
      <span class="link-src-path">${escapeHtml(d.path || d.url || '-')}</span>
      ${d.section ? `<span class="link-src-section">${d.sectionTag ? `<b>${escapeHtml(d.sectionTag.toUpperCase())}</b> ` : ''}${escapeHtml(d.section)}</span>` : '<span class="link-src-section muted">–</span>'}
    </button>
  `).join('');

  openLinkSourcesPopover = document.createElement('div');
  openLinkSourcesPopover.className = 'link-sources-popover';
  openLinkSourcesPopover.innerHTML = `
    <div class="link-sources-head">
      <strong>Herkunft (${details.length || (result.sources || []).length})</strong>
      <button type="button" class="btn-close" aria-label="Schließen">×</button>
    </div>
    <div class="link-sources-list">${rows || '<div class="empty-table">Keine Detail-Infos gespeichert (alter Crawl).</div>'}</div>
  `;

  // Positionierung am Anchor-Button
  const rect = anchorBtn.getBoundingClientRect();
  document.body.appendChild(openLinkSourcesPopover);
  const popRect = openLinkSourcesPopover.getBoundingClientRect();
  let top = rect.bottom + 6;
  let left = Math.min(rect.left, window.innerWidth - popRect.width - 12);
  if (top + popRect.height > window.innerHeight - 10) {
    top = Math.max(10, rect.top - popRect.height - 6);
  }
  openLinkSourcesPopover.style.top = `${top}px`;
  openLinkSourcesPopover.style.left = `${Math.max(12, left)}px`;

  openLinkSourcesPopover.querySelector('.btn-close').addEventListener('click', closeLinkSourcesPopover);
  openLinkSourcesPopover.querySelectorAll('[data-jump-page]').forEach((btn) => {
    const pageUrl = btn.dataset.jumpPage;
    if (!pageUrl) return;
    btn.addEventListener('click', () => {
      closeLinkSourcesPopover();
      openDrawer(pageUrl, 'headings');
    });
  });
  openLinkSourcesPopover.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', onLinkSourcesOutsideClick, true);
}

function setJobProgressUi(kind, { visible, phase, checked = 0, total = 0, indeterminate = false }) {
  const wrap = $(kind === 'links' ? 'linkCheckProgress' : 'redirectCheckProgress');
  const phaseEl = $(kind === 'links' ? 'linkCheckPhase' : 'redirectCheckPhase');
  const metaEl = $(kind === 'links' ? 'linkCheckMeta' : 'redirectCheckMeta');
  const fillEl = $(kind === 'links' ? 'linkCheckBarFill' : 'redirectCheckBarFill');
  const barEl = $(kind === 'links' ? 'linkCheckBar' : 'redirectCheckBar');
  if (!wrap || !phaseEl || !metaEl || !fillEl) return;

  wrap.classList.toggle('hidden', !visible);
  phaseEl.textContent = phase || '';
  const pct = indeterminate || total <= 0
    ? (indeterminate ? 12 : 0)
    : Math.min(100, Math.round((checked / total) * 100));
  metaEl.textContent = total > 0 ? `${checked} / ${total} geprüft · ${pct}%` : (indeterminate ? 'Wird vorbereitet…' : '');
  fillEl.style.width = `${Math.max(indeterminate ? 12 : 0, pct)}%`;
  if (barEl) barEl.setAttribute('aria-valuenow', String(pct));
}

function startCheckProgressPoll(crawlId, type, onTick) {
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    try {
      const data = await api(`/api/crawls/${encodeURIComponent(crawlId)}/check-progress?type=${encodeURIComponent(type)}`);
      if (!stopped && data?.progress) onTick(data.progress);
    } catch {
      // ignore transient poll errors while the POST is still running
    }
  };
  tick();
  const timer = setInterval(tick, 350);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

async function triggerLinkCheck(scope = 'all', crawlId = state.currentCrawl?.id) {
  if (!crawlId) return;
  const btn1 = $('btnCheckLinks');
  const btn2 = $('btnRunLinkCheck');
  btn1.disabled = true;
  btn2.disabled = true;
  btn1.textContent = t('links.checking');
  btn2.textContent = t('links.checkingLong');
  setJobProgressUi('links', { visible: true, phase: t('links.phase'), checked: 0, total: 0, indeterminate: true });
  const stopPoll = startCheckProgressPoll(crawlId, 'links', (p) => {
    setJobProgressUi('links', {
      visible: true,
      phase: p.phase || t('links.phase'),
      checked: p.checked || 0,
      total: p.total || 0,
      indeterminate: !(p.total > 0)
    });
  });
  try {
    const { linkCheck } = await api(`/api/crawls/${encodeURIComponent(crawlId)}/check-links`, {
      method: 'POST',
      body: JSON.stringify({ scope, auth: state.lastAuth })
    });
    if (state.currentCrawl?.id === crawlId) {
      state.currentCrawl.linkCheck = linkCheck;
    }
    setJobProgressUi('links', {
      visible: true,
      phase: t('job.done'),
      checked: linkCheck.checked || linkCheck.total || 0,
      total: linkCheck.total || 0
    });
    if (state.currentCrawl?.id === crawlId) {
      await loadCrawlById(crawlId);
    }
    showToast(t('toast.linkCheckDone', { broken: linkCheck.brokenCount }));
    resetUltraCheckState(crawlId);
  } catch (err) {
    setJobProgressUi('links', { visible: true, phase: t('job.error', { message: err.message }), checked: 0, total: 0 });
    showToast(t('toast.linkCheckError', { message: err.message }));
    resetUltraCheckState(crawlId);
  } finally {
    stopPoll();
    btn1.disabled = false;
    btn2.disabled = false;
    btn1.textContent = t('links.check');
    btn2.textContent = t('links.run');
    setTimeout(() => setJobProgressUi('links', { visible: false, phase: '' }), 1800);
  }
}

/* ==================== TAB 4: REDIRECTS ==================== */
function renderRedirectsTab() {
  const checks = state.currentCrawl?.redirectChecks || [];
  const broken = checks.filter((r) => r.verdict === 'broken').length;
  const ok = checks.filter((r) => r.verdict === 'ok_redirect').length;
  const chains = checks.filter((r) => r.verdict === 'chain').length;
  const temp = checks.filter((r) => r.verdict === 'temp_redirect').length;
  const wrong = checks.filter((r) => r.verdict === 'wrong_target').length;

  const redirectFilterDefs = [
    { id: 'all', key: 'filter.pill.all', n: checks.length },
    { id: 'broken', key: 'filter.pill.redirectBroken', n: broken },
    { id: 'ok_redirect', key: 'filter.pill.redirectOk', n: ok },
    { id: 'chain', key: 'filter.pill.redirectChain', n: chains },
    { id: 'temp_redirect', key: 'filter.pill.redirectTemp', n: temp },
    { id: 'wrong_target', key: 'filter.pill.redirectWrong', n: wrong }
  ];
  $('redirectFilterPills').innerHTML = redirectFilterDefs.map((f) =>
    `<button class="inline-pill ${state.redirectFilter === f.id ? 'active' : ''}" data-rfilter="${f.id}">${escapeHtml(t(f.key, { n: f.n }))}</button>`
  ).join('');

  const q = state.redirectSearch.trim().toLowerCase();
  const filtered = checks.filter((r) => {
    if (state.redirectFilter !== 'all' && r.verdict !== state.redirectFilter) return false;
    if (!q) return true;
    return r.oldUrl.toLowerCase().includes(q) || (r.finalUrl || '').toLowerCase().includes(q);
  });

  const tbody = $('redirectChecksTableBody');
  if (!filtered.length) {
    tbody.innerHTML = '';
    $('emptyRedirectChecksState').classList.remove('hidden');
  } else {
    $('emptyRedirectChecksState').classList.add('hidden');
    tbody.innerHTML = filtered.map((r) => {
      const pillCls = r.verdict === 'ok_redirect' ? 'pill-green'
        : r.verdict === 'no_redirect' ? 'pill-blue'
          : r.verdict === 'broken' || r.verdict === 'wrong_target' ? 'pill-red'
            : 'pill-amber';
      const chainText = r.redirectChain?.length
        ? r.redirectChain.map((h) => h.status).join(' → ') + ` → ${r.finalStatus}`
        : `${r.finalStatus || 'ERR'}`;
      return `
        <tr>
          <td><span class="pill ${pillCls}">${escapeHtml(r.verdictLabel)}</span></td>
          <td style="font-family:monospace;font-size:11.5px;max-width:260px;word-break:break-all">${escapeHtml(r.oldUrl)}</td>
          <td><code>${escapeHtml(chainText)}</code></td>
          <td style="font-family:monospace;font-size:11.5px;max-width:260px;word-break:break-all">${escapeHtml(r.finalUrl || '–')}</td>
          <td style="font-family:monospace;font-size:11.5px;max-width:220px;word-break:break-all">${escapeHtml(r.expectedUrl || '–')}</td>
          <td class="num">${r.hops}</td>
        </tr>
      `;
    }).join('');
  }

  const crawlRedirects = (state.currentCrawl?.pages || []).filter((p) => p.hasRedirect);
  $('crawlRedirectsCount').textContent = crawlRedirects.length;
  const ctbody = $('crawlRedirectsTableBody');
  if (!crawlRedirects.length) {
    ctbody.innerHTML = '';
    $('emptyCrawlRedirectsState').classList.remove('hidden');
  } else {
    $('emptyCrawlRedirectsState').classList.add('hidden');
    ctbody.innerHTML = crawlRedirects.map((p) => `
      <tr data-page-url="${escapeHtml(p.url)}">
        <td><span class="pill pill-amber">${p.redirectStatus} → ${p.finalStatus}</span></td>
        <td style="font-family:monospace">${escapeHtml(p.path)}</td>
        <td style="font-family:monospace">${escapeHtml(p.redirectTarget)}</td>
        <td>${(p.redirectChain || []).map((h) => `${h.status}`).join(' → ')} → ${p.finalStatus}</td>
      </tr>
    `).join('');
  }
}

function parseRedirectLines(text) {
  const entries = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^(old[_\s-]?url|alte[_\s-]?url|source|quelle)[;,]/i.test(line)) continue;
    const sep = line.includes(';') ? ';' : (line.includes('\t') ? '\t' : (line.includes(',') ? ',' : null));
    if (sep) {
      const parts = line.split(sep).map((s) => s.trim().replace(/^"|"$/g, ''));
      if (parts[0]) entries.push({ oldUrl: parts[0], expectedUrl: parts[1] || '' });
    } else {
      entries.push({ oldUrl: line, expectedUrl: '' });
    }
  }
  return entries;
}

function bytesToBase64(bytes) {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function loadRedirectListFile(file, textareaId) {
  const textarea = $(textareaId);
  if (!file || !textarea) return;
  if (file.size > 8 * 1024 * 1024) {
    showToast(t('toast.fileTooLarge'));
    return;
  }
  try {
    const buffer = new Uint8Array(await file.arrayBuffer());
    const res = await fetch('/api/redirects/parse-file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: file.name,
        contentBase64: bytesToBase64(buffer)
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.error || t('toast.fileReadError'));
      return;
    }
    textarea.value = data.text || '';
    const count = parseRedirectLines(textarea.value).length;
    showToast(t('toast.fileLoaded', { name: file.name, count }));
  } catch (err) {
    console.error('[redirect-import]', err);
    showToast(t('toast.fileReadError'));
  }
}

async function runRedirectCheck(options = {}) {
  const crawlId = options.crawlId || state.currentCrawl?.id;
  if (!crawlId) return;
  const redirectText = options.redirectText ?? $('redirectUrlsInput').value;
  const entries = options.entries ?? parseRedirectLines(redirectText);
  const oldSitemapUrl = options.oldSitemapUrl ?? $('oldSitemapUrlInput').value.trim();
  if (!entries.length && !oldSitemapUrl) {
    showToast(t('toast.redirectNeedInput'));
    return;
  }
  const btn = $('btnRunRedirectCheck');
  btn.disabled = true;
  $('redirectCheckStatus').textContent = t('redirects.phase');
  setJobProgressUi('redirects', {
    visible: true,
    phase: oldSitemapUrl ? t('redirects.loadSitemap') : t('redirects.phase'),
    checked: 0,
    total: entries.length || 0,
    indeterminate: !entries.length
  });
  const stopPoll = startCheckProgressPoll(crawlId, 'redirects', (p) => {
    setJobProgressUi('redirects', {
      visible: true,
      phase: p.phase || t('redirects.phase'),
      checked: p.checked || 0,
      total: p.total || 0,
      indeterminate: !(p.total > 0)
    });
  });
  try {
    const { redirectChecks } = await api(`/api/crawls/${encodeURIComponent(crawlId)}/check-redirects`, {
      method: 'POST',
      body: JSON.stringify({ entries, oldSitemapUrl, auth: state.lastAuth })
    });
    if (state.currentCrawl?.id === crawlId) {
      state.currentCrawl.redirectChecks = redirectChecks;
      renderHeaderState();
      renderRedirectsTab();
    }
    setJobProgressUi('redirects', {
      visible: true,
      phase: t('job.done'),
      checked: redirectChecks.length,
      total: redirectChecks.length
    });
    $('redirectCheckStatus').textContent = `${redirectChecks.length} URLs geprüft.`;
    showToast(t('toast.redirectsChecked', { count: redirectChecks.length }));
  } catch (err) {
    setJobProgressUi('redirects', { visible: true, phase: t('job.error', { message: err.message }), checked: 0, total: 0 });
    $('redirectCheckStatus').textContent = t('job.error', { message: err.message });
    showToast(err.message);
  } finally {
    stopPoll();
    btn.disabled = false;
    setTimeout(() => setJobProgressUi('redirects', { visible: false, phase: '' }), 1800);
  }
}

/* ==================== TAB 5: SCRIPTS & TRACKING ==================== */
function renderScriptsTab() {
  const summary = state.currentCrawl?.scriptsSummary || { trackers: [], externalScripts: [], totalHtmlPages: 0 };
  const grid = $('trackerCardsGrid');

  grid.innerHTML = (summary.autoTools || []).map((t) => `
    <div class="tracker-card">
      <div class="tracker-card-top">
        ${t.icon
          ? `<span class="t-logo" title="${escapeHtml(t.name)} · ${escapeHtml(t.category)}" style="width:26px;height:26px"><img src="/trackers/${escapeHtml(t.icon)}.svg" alt="${escapeHtml(t.name)}" onerror="this.parentElement.classList.add('fallback');this.remove()" /></span>`
          : `<span class="t-badge active" style="width:26px;height:26px;font-size:12px">${escapeHtml(t.name.charAt(0))}</span>`}
        <div>
          <strong>${escapeHtml(t.name)}</strong>
          <div class="muted small">${escapeHtml(t.category)} · ${t.foundOn} / ${t.totalPages} Seiten (${t.coverage}%)</div>
        </div>
      </div>
      <div class="tracker-coverage-bar"><div class="tracker-coverage-fill" style="width:${t.coverage}%"></div></div>
    </div>
  `).join('') + (summary.trackers || []).map((t) => `
    <div class="tracker-card">
      <div class="tracker-card-top">
        <span class="t-badge ${t.foundOn > 0 ? 'active manual' : ''}" style="width:26px;height:26px;font-size:12px">${escapeHtml(t.badge)}</span>
        <div>
          <strong>${escapeHtml(t.name)}</strong>
          <div class="muted small">${t.foundOn} / ${t.totalPages} Seiten (${t.coverage}%)</div>
        </div>
      </div>
      <div class="tracker-coverage-bar"><div class="tracker-coverage-fill" style="width:${t.coverage}%"></div></div>
      <div class="small muted">Muster: <code>${escapeHtml((t.patterns || []).slice(0, 3).join(', '))}</code></div>
      ${t.missingPaths?.length && t.foundOn > 0 ? `
        <details style="margin-top:6px">
          <summary class="small" style="cursor:pointer;color:var(--amber-text)">Fehlt auf ${t.totalPages - t.foundOn} Seiten</summary>
          <div class="small" style="font-family:monospace;max-height:110px;overflow:auto;margin-top:4px">${t.missingPaths.map(escapeHtml).join('<br>')}</div>
        </details>
      ` : ''}
    </div>
  `).join('');

  const q = state.scriptSearch.trim().toLowerCase();
  const scripts = (summary.externalScripts || []).filter((s) =>
    !q || s.src.toLowerCase().includes(q) || s.host.toLowerCase().includes(q)
  );
  $('externalScriptsTotal').textContent = scripts.length;

  const tbody = $('scriptsTableBody');
  if (!scripts.length) {
    tbody.innerHTML = '';
    $('emptyScriptsState').classList.remove('hidden');
  } else {
    $('emptyScriptsState').classList.add('hidden');
    tbody.innerHTML = scripts.map((s) => `
      <tr>
        <td style="font-family:monospace;font-size:11.5px;max-width:420px;word-break:break-all">${escapeHtml(s.src)}</td>
        <td><span class="pill pill-gray">${escapeHtml(s.host)}</span></td>
        <td class="num"><strong>${s.count}</strong> / ${summary.totalHtmlPages}</td>
        <td style="font-family:monospace;font-size:11px;color:var(--text-muted)">${escapeHtml((s.samplePages || []).join(', '))}</td>
      </tr>
    `).join('');
  }
}

/* ==================== DETAIL DRAWER ==================== */
function highlightDrawerFocus(focusId) {
  const body = $('drawerBody');
  if (!body || !focusId) return;
  body.querySelectorAll('.drawer-focus-flash').forEach((el) => el.classList.remove('drawer-focus-flash'));
  const target = body.querySelector(`[data-drawer-focus="${CSS.escape(focusId)}"]`);
  if (!target) return;
  target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  void target.offsetWidth;
  target.classList.add('drawer-focus-flash');
  clearTimeout(highlightDrawerFocus._t);
  highlightDrawerFocus._t = setTimeout(() => target.classList.remove('drawer-focus-flash'), 1300);
}

function openDrawer(pageUrl, initialTab = 'headings', focusId = null) {
  const page = (state.currentCrawl?.pages || []).find((p) => p.url === pageUrl);
  if (!page) return;
  state.drawerPageUrl = pageUrl;
  state.drawerTab = initialTab;
  state.drawerFocus = focusId || null;
  state.drawerTrigger = state.drawerPageUrl === null ? document.activeElement : state.drawerTrigger;

  const failReason = pageCrawlFailureReason(page);
  $('drawerTitle').textContent = (page.error || page.status === 0)
    ? (failReason || 'Seite nicht crawlbar')
    : (page.title || page.path);
  $('drawerUrlLink').textContent = page.url;
  $('drawerUrlLink').href = page.url;
  $('drawerStatusBadges').innerHTML = `
    ${renderStatusPill(page.status, page.error)}
    ${failReason && (page.error || page.status === 0) ? `<span class="pill pill-red" title="${escapeHtml(failReason)}">${escapeHtml(failReason)}</span>` : ''}
    <span class="pill ${page.indexable ? 'pill-green' : 'pill-amber'}">${page.indexable ? 'Index' : 'Noindex'}</span>
    <span class="pill ${page.followable ? 'pill-green' : 'pill-amber'}">${page.followable ? 'Follow' : 'Nofollow'}</span>
    <span class="pill ${page.inSitemap ? 'pill-green' : 'pill-gray'}">Sitemap: ${page.inSitemap ? 'Ja' : 'Nein'}</span>
    ${page.renderedWithJs ? '<span class="pill pill-indigo">JS-gerendert</span>' : ''}
    <span class="pill pill-gray">${page.responseTimeMs} ms</span>
  `;

  $('drawerBackdrop').classList.remove('hidden');
  $('detailDrawer').classList.remove('hidden');
  $('detailDrawer').setAttribute('aria-hidden', 'false');
  renderDrawerBody();
  if (focusId) requestAnimationFrame(() => highlightDrawerFocus(focusId));
  $('btnCloseDrawer').focus();
}

function closeDrawer() {
  state.drawerPageUrl = null;
  $('drawerBackdrop').classList.add('hidden');
  $('detailDrawer').classList.add('hidden');
  $('detailDrawer').setAttribute('aria-hidden', 'true');
  if (state.drawerTrigger?.isConnected) state.drawerTrigger.focus();
  state.drawerTrigger = null;
}

/* ==================== BILD-VORSCHAU (ALT-FEHLER) ====================
 * Thumbnail im Drawer; Klick öffnet Seitenvorschau (HTML re-fetch + scroll/highlight).
 * Optional: reines Bild in Lightbox. */
const IMG_THUMB_FALLBACK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56"><rect width="56" height="56" rx="8" fill="#1f1f1f"/><path d="M20 36 L26 28 L32 34 L36 30 L44 38" stroke="#777" stroke-width="2" fill="none"/><circle cx="24" cy="22" r="3" fill="#777"/></svg>';

function resolveImgSrc(page, src) {
  if (!src) return '';
  try {
    return new URL(src, page.finalUrl || page.url || state.currentCrawl?.origin).href;
  } catch {
    return '';
  }
}

function openImageLightbox(src, label) {
  let box = $('imgLightbox');
  if (!box) {
    box = document.createElement('div');
    box.id = 'imgLightbox';
    box.className = 'modal-backdrop img-lightbox-backdrop';
    box.innerHTML = `
      <div class="img-lightbox-card" role="dialog" aria-modal="true" aria-label="Bild-Vorschau">
        <div class="img-lightbox-head">
          <span class="img-lightbox-label mono-src"></span>
          <button type="button" class="btn-close" aria-label="Schließen">×</button>
        </div>
        <img class="img-lightbox-img" alt="" />
        <div class="img-lightbox-foot muted small">
          <a class="img-lightbox-open" href="#" target="_blank" rel="noopener">Original öffnen ↗</a>
        </div>
      </div>`;
    box.querySelector('.btn-close').addEventListener('click', () => box.classList.add('hidden'));
    box.addEventListener('click', (e) => { if (e.target === box) box.classList.add('hidden'); });
    document.body.appendChild(box);
  }
  const img = box.querySelector('.img-lightbox-img');
  img.classList.remove('img-thumb-fail');
  img.src = src;
  box.querySelector('.img-lightbox-label').textContent = label || '';
  const origLink = box.querySelector('.img-lightbox-open');
  origLink.href = src;
  origLink.textContent = 'Original öffnen ↗';
  box.classList.remove('hidden');
}

/** Close in-page image preview modal (iframe srcdoc). */
function closePageImagePreview() {
  const box = $('pageImgPreview');
  if (!box) return;
  const frame = box.querySelector('.page-img-preview-frame');
  if (frame) {
    frame.removeAttribute('srcdoc');
    frame.src = 'about:blank';
  }
  box.classList.add('hidden');
  if (closePageImagePreview._onMsg) {
    window.removeEventListener('message', closePageImagePreview._onMsg);
    closePageImagePreview._onMsg = null;
  }
}

/**
 * Opens a same-origin HTML preview of the crawled page, scrolls to the
 * matching <img>, and briefly highlights it. Fallback: German miss message
 * + open page / image-only lightbox.
 */
function openPageImagePreview(page, imgEntry) {
  const crawlId = state.currentCrawl?.id;
  if (!crawlId || !page) return;

  const pageUrl = page.url;
  const rawSrc = imgEntry?.src || '';
  const resolvedSrc = resolveImgSrc(page, rawSrc);
  if (!resolvedSrc || resolvedSrc.startsWith('data:')) {
    openImageLightbox(resolvedSrc || '', `${rawSrc || '(inline/data)'} — Kein alt-Attribut`);
    return;
  }

  let box = $('pageImgPreview');
  if (!box) {
    box = document.createElement('div');
    box.id = 'pageImgPreview';
    box.className = 'modal-backdrop page-img-preview-backdrop';
    box.innerHTML = `
      <div class="page-img-preview-card" role="dialog" aria-modal="true" aria-label="Bild auf der Seite">
        <div class="page-img-preview-head">
          <div class="page-img-preview-titles">
            <strong>Bild auf der Seite</strong>
            <span class="page-img-preview-url mono-src"></span>
          </div>
          <button type="button" class="btn-close" aria-label="Schließen">×</button>
        </div>
        <div class="page-img-preview-status muted small" hidden></div>
        <div class="page-img-preview-frame-wrap">
          <div class="page-img-preview-loading">Lade Seitenvorschau…</div>
          <iframe class="page-img-preview-frame" title="Seitenvorschau" sandbox="allow-scripts allow-same-origin allow-popups"></iframe>
        </div>
        <div class="page-img-preview-foot">
          <a class="btn btn-outline btn-xs page-img-preview-open-page" href="#" target="_blank" rel="noopener">Seite öffnen ↗</a>
          <button type="button" class="btn btn-outline btn-xs page-img-preview-only-img">Nur Bild</button>
          <button type="button" class="btn btn-primary btn-xs page-img-preview-close">Schließen</button>
        </div>
      </div>`;
    box.querySelector('.btn-close').addEventListener('click', closePageImagePreview);
    box.querySelector('.page-img-preview-close').addEventListener('click', closePageImagePreview);
    box.addEventListener('click', (e) => { if (e.target === box) closePageImagePreview(); });
    box.querySelector('.page-img-preview-only-img').addEventListener('click', () => {
      const src = box.dataset.imgSrc || '';
      const label = box.dataset.imgLabel || '';
      openImageLightbox(src, label);
    });
    document.body.appendChild(box);
  }

  box.dataset.imgSrc = resolvedSrc;
  box.dataset.imgLabel = `${rawSrc || resolvedSrc} — Kein alt-Attribut`;
  box.querySelector('.page-img-preview-url').textContent = pageUrl;
  const openPage = box.querySelector('.page-img-preview-open-page');
  openPage.href = pageUrl;
  const statusEl = box.querySelector('.page-img-preview-status');
  statusEl.hidden = true;
  statusEl.textContent = '';
  statusEl.classList.remove('is-miss', 'is-ok');
  const loading = box.querySelector('.page-img-preview-loading');
  loading.hidden = false;
  loading.textContent = 'Lade Seitenvorschau…';
  const frame = box.querySelector('.page-img-preview-frame');
  frame.removeAttribute('srcdoc');
  frame.src = 'about:blank';
  box.classList.remove('hidden');

  if (closePageImagePreview._onMsg) {
    window.removeEventListener('message', closePageImagePreview._onMsg);
  }
  closePageImagePreview._onMsg = (ev) => {
    const data = ev?.data;
    if (!data || data.type !== 'scu-img-preview') return;
    if (data.found) {
      statusEl.hidden = true;
      statusEl.classList.remove('is-miss');
    } else {
      statusEl.hidden = false;
      statusEl.classList.add('is-miss');
      statusEl.textContent = 'Bild im geladenen HTML nicht gefunden (oft lazy/JS-gerendert). Seite oder Einzelbild öffnen.';
    }
  };
  window.addEventListener('message', closePageImagePreview._onMsg);

  const headers = {};
  const needsClientAuth = Boolean(state.lastAuth && (state.lastAuth.username || state.lastAuth.password));
  if (needsClientAuth) {
    try {
      headers.Authorization = `Basic ${btoa(`${state.lastAuth.username || ''}:${state.lastAuth.password || ''}`)}`;
    } catch {
      /* ignore btoa failures on unusual credentials */
    }
  }

  const qs = new URLSearchParams({
    url: pageUrl,
    targetSrc: resolvedSrc
  });
  const previewApi = `/api/crawls/${encodeURIComponent(crawlId)}/pages/preview?${qs}`;

  const showPreviewError = (msg) => {
    loading.hidden = false;
    loading.textContent = msg;
    statusEl.hidden = false;
    statusEl.classList.add('is-miss');
    statusEl.textContent = `${msg} Du kannst die Originalseite oder nur das Bild öffnen.`;
  };

  // Prefer iframe src=API (response CSP allows remote CSS/imgs). Use srcdoc only
  // when Basic auth must be sent as a request header (navigations cannot).
  if (!needsClientAuth) {
    frame.addEventListener('load', () => {
      loading.hidden = true;
      try {
        const doc = frame.contentDocument;
        const raw = (doc?.body?.innerText || '').trim();
        if (raw.startsWith('{') && raw.includes('"error"')) {
          const parsed = JSON.parse(raw);
          frame.src = 'about:blank';
          showPreviewError(parsed.error || 'Vorschau fehlgeschlagen.');
        }
      } catch {
        /* cross-read should not fail for same-origin API iframe */
      }
    }, { once: true });
    frame.src = previewApi;
    return;
  }

  (async () => {
    try {
      const res = await fetch(previewApi, { headers });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok) {
        let msg = `Vorschau fehlgeschlagen (HTTP ${res.status}).`;
        if (ct.includes('application/json')) {
          const body = await res.json().catch(() => null);
          if (body?.error) msg = body.error;
        }
        showPreviewError(msg);
        return;
      }
      const html = await res.text();
      loading.hidden = true;
      frame.srcdoc = html;
    } catch (err) {
      showPreviewError(`Netzwerkfehler: ${err.message || err}`);
    }
  })();
}

function renderDrawerBody() {
  const page = (state.currentCrawl?.pages || []).find((p) => p.url === state.drawerPageUrl);
  if (!page) return;

  document.querySelectorAll('#drawerTabs .drawer-tab').forEach((btn) => {
    const active = btn.dataset.dtab === state.drawerTab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
  });

  const body = $('drawerBody');

  if (state.drawerTab === 'audit') {
    const a = page.audit || { overall: 0, grade: '–', categories: { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0 }, issues: [], passedCount: 0 };
    a.categories = { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0, ...(a.categories || {}) };
    const catNames = { seo: 'SEO', aeo: 'AEO / KI', hygiene: 'Hygiene', speed: 'Speed', mobile: 'Mobile', wcag: 'WCAG 2.2' };
    const catMeta = [
      { k: 'seo', label: 'SEO (25 %)', v: a.categories.seo },
      { k: 'aeo', label: 'AEO / KI (15 %)', v: a.categories.aeo },
      { k: 'hygiene', label: 'Hygiene (15 %)', v: a.categories.hygiene },
      { k: 'speed', label: 'Speed (15 %)', v: a.categories.speed },
      { k: 'mobile', label: 'Mobile (15 %)', v: a.categories.mobile },
      { k: 'wcag', label: 'WCAG 2.2 (15 %)', v: a.categories.wcag }
    ];
    body.innerHTML = `
      <div class="detail-section" data-drawer-focus="audit-score">
        <div class="audit-hero-grid" style="margin-top:0;grid-template-columns:150px 1fr">
          <div class="audit-overall-box" style="padding:14px">
            <div class="kpi-label">Score</div>
            <div class="audit-big-num" style="font-size:38px;color:${scoreColorHex(a.overall)}">${a.overall}</div>
            <div class="audit-grade-pill" style="background:${scoreColorHex(a.overall)}">Note ${escapeHtml(a.grade)}</div>
            <div class="muted small" style="margin-top:8px">${a.passedCount || 0} Checks OK</div>
          </div>
          <div class="audit-cats-grid">
            ${catMeta.map((cm) => `
              <div class="audit-cat-card" style="padding:10px 12px">
                <div class="audit-cat-top" style="font-size:12px"><span>${cm.label}</span><strong style="color:${scoreColorHex(cm.v)}">${cm.v}/100</strong></div>
                <div class="audit-bar"><div class="audit-bar-fill" style="width:${cm.v}%;background:${scoreColorHex(cm.v)}"></div></div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>

      <div class="detail-section" data-drawer-focus="audit-issues">
        <h3>Begründungen &amp; Punktabzüge (${a.issues?.length || 0})</h3>
        ${a.issues?.length ? a.issues.map((iss) => {
          const boxCls = iss.severity === 'critical' ? 'err' : iss.severity === 'warning' ? 'warn' : '';
          const badgeCls = iss.severity === 'critical' ? 'pill-red' : iss.severity === 'warning' ? 'pill-amber' : 'pill-blue';
          return `
            <div class="meta-box" style="margin-bottom:8px;${boxCls === 'err' ? 'border-color:var(--red-border);background:var(--red-bg)' : boxCls === 'warn' ? 'border-color:var(--amber-border);background:var(--amber-bg)' : ''}">
              <div class="meta-box-label">
                <span><span class="pill ${badgeCls}" style="margin-right:6px">${escapeHtml(catNames[iss.category] || iss.category)} ${iss.points}</span><strong>${escapeHtml(iss.title)}</strong></span>
              </div>
              <div class="small" style="color:var(--text-secondary)">${escapeHtml(iss.reason)}</div>
            </div>
          `;
        }).join('') : `<div class="issue-callout ok">Keine Abzüge – diese Seite erfüllt alle geprüften SEO-, AEO-, Hygiene-, Speed-, Mobile- und WCAG 2.2-Kriterien!</div>`}
      </div>
    `;
  } else if (state.drawerTab === 'headings') {
    const c = page.headingCounts || { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0, total: 0 };
    body.innerHTML = `
      <div class="detail-section" data-drawer-focus="headings-tree">
        <div class="toolbar-row" style="margin-bottom:10px">
          <div class="heading-counts-row">
            <span class="h-mini ${c.h1 === 1 ? 'ok' : c.h1 === 0 ? 'err' : 'warn'}">H1: ${c.h1}</span>
            <span class="h-mini">H2: ${c.h2}</span>
            <span class="h-mini">H3: ${c.h3}</span>
            <span class="h-mini">H4: ${c.h4}</span>
            <span class="h-mini">H5: ${c.h5}</span>
            <span class="h-mini">H6: ${c.h6}</span>
            <span class="muted small">Gesamt: ${c.total}</span>
          </div>
          <button class="btn btn-outline btn-sm" id="btnCopyHeadingsOutline">Struktur kopieren</button>
        </div>
        ${renderHeadingTreeHtml(page)}
      </div>
    `;
    $('btnCopyHeadingsOutline')?.addEventListener('click', () => {
      const md = (page.headings || []).map((h) => `${'#'.repeat(h.level)} ${h.text || '(leer)'}`).join('\n');
      navigator.clipboard?.writeText(md);
      showToast(t('toast.headingsCopied'));
    });
  } else if (state.drawerTab === 'seo') {
    const titleStatus = page.titleLength === 0 ? 'pill-red' : (page.titleLength <= 60 ? 'pill-green' : 'pill-amber');
    const descStatus = page.metaDescriptionLength === 0 ? 'pill-red' : (page.metaDescriptionLength <= 160 ? 'pill-green' : 'pill-amber');
    const robotsBlockedLabel = page.blockedByRobotsTxt
      ? (page.robotsDisallowRule
        ? `Durch robots.txt blockiert: Disallow ${page.robotsDisallowRule}`
        : 'Durch robots.txt blockiert')
      : null;
    body.innerHTML = `
      <div class="detail-section meta-grid">
        <div class="meta-box" data-drawer-focus="meta-title">
          <div class="meta-box-label"><span>${uiIcon('title')}Meta Title</span><span class="pill ${titleStatus}">${page.titleLength} Zeichen</span></div>
          <div>${escapeHtml(page.title || '- Fehlt -')}</div>
        </div>
        <div class="meta-box" data-drawer-focus="meta-desc">
          <div class="meta-box-label"><span>${uiIcon('description')}Meta Description</span><span class="pill ${descStatus}">${page.metaDescriptionLength} Zeichen</span></div>
          <div>${escapeHtml(page.metaDescription || '- Fehlt -')}</div>
        </div>
        <div class="meta-box" data-drawer-focus="meta-canonical">
          <div class="meta-box-label"><span>${uiIcon('link')}Canonical</span><span class="pill ${page.canonicalType === 'self' ? 'pill-green' : page.canonicalType === 'other' ? 'pill-blue' : 'pill-amber'}">${escapeHtml(page.canonicalType)}</span></div>
          <div style="font-family:monospace;font-size:12px;word-break:break-all">${escapeHtml(page.canonical || 'Kein Canonical-Tag gesetzt')}</div>
        </div>
        <div class="meta-box" data-drawer-focus="meta-robots">
          <div class="meta-box-label"><span>${uiIcon('shield')}Robots &amp; Crawlability</span><span>${robotsBlockedLabel ? `<span class="pill pill-red" title="${escapeHtml(robotsBlockedLabel)}">In robots.txt blockiert</span>` : '<span class="pill pill-green">robots.txt OK</span>'}</span></div>
          <div class="meta-box-facts"><span>Robots <code>${escapeHtml(page.robotsRaw || 'index, follow')}</code></span><span>Sprache <code>${escapeHtml(page.lang || '-')}</code></span><span>Wörter <strong>${page.wordCount}</strong></span></div>
          ${robotsBlockedLabel ? `<div class="small" style="color:var(--red-text);margin-top:6px">${escapeHtml(robotsBlockedLabel)}</div>` : ''}
        </div>
        <div class="meta-box" data-drawer-focus="meta-og">
          <div class="meta-box-label"><span>${uiIcon('image')}Open Graph (Social Preview)</span><span>${escapeHtml(page.og?.type || '')}</span></div>
          <div><strong>${escapeHtml(page.og?.title || '–')}</strong></div>
          <div class="muted small">${escapeHtml(page.og?.description || '–')}</div>
          ${page.og?.image ? `<div class="small" style="font-family:monospace;margin-top:4px;word-break:break-all">og:image: ${escapeHtml(page.og.image)}</div>` : ''}
        </div>
      </div>

      <div class="detail-section" data-drawer-focus="images-alt">
        <h3>Bilder &amp; Alt-Texte (${page.imageCount} Bilder · ${page.imagesMissingAltCount} ohne Alt-Attribut)</h3>
        ${page.imagesMissingAlt?.length ? `
          <div class="meta-grid">
            ${page.imagesMissingAlt.map((img, i) => `
              <button type="button" class="meta-box img-issue-box" data-img-issue="${i}" title="Klicken: Bild auf der Seite anzeigen">
                <span class="img-issue-left">
                  <span class="pill pill-red">Kein alt-Attribut</span>
                  <img class="img-issue-thumb" src="${escapeHtml(resolveImgSrc(page, img.src))}" alt="" loading="lazy"
                       onerror="this.classList.add('img-thumb-fail')" />
                </span>
                <span class="small img-issue-src" style="font-family:monospace;word-break:break-all">${escapeHtml(img.src || '(inline/data)')}</span>
              </button>
            `).join('')}
          </div>
        ` : `<div class="issue-callout ok">Keine fehlenden Alt-Attribute (dekorative alt="" sind OK). ${page.imageCount} Bilder geprüft.</div>`}
      </div>

      ${(() => {
        const list = Array.isArray(page.images) ? page.images : [];
        const heavy = Number(page.imagesHeavyCount) || list.filter((i) => i.heavy).length;
        return `<div class="detail-section" data-drawer-focus="images-sizes">
          <h3>${escapeHtml(t('drawer.imagesSizesTitle'))} (${list.length}${heavy ? ` · ${heavy} ≥100 KB` : ''})</h3>
          <p class="muted small" style="margin:0 0 10px">${escapeHtml(t('drawer.imagesSizesHint'))}</p>
          ${list.length ? `
            <div class="img-sizes-detail">
              ${list.map((img) => `
                <div class="img-size-row ${img.heavy ? 'is-heavy' : ''}">
                  <span class="pill ${img.heavy ? 'pill-amber' : 'pill-green'} tabular">${img.kb == null ? '?' : `${Number(img.kb).toLocaleString('de-DE')} KB`}</span>
                  <a class="small mono-src" href="${escapeHtml(img.url || '#')}" target="_blank" rel="noopener" title="${escapeHtml(img.url || '')}">${escapeHtml(imageFileLabel(img.url))}</a>
                </div>
              `).join('')}
            </div>
          ` : `<div class="issue-callout">${escapeHtml(t('col.imagesSizesEmpty'))}</div>`}
        </div>`;
      })()}

      ${(() => {
        const ps = page.pageSpeed;
        if (!ps || ps.measured === false) {
          return `<div class="detail-section" data-drawer-focus="images-weight">
            <h3>Bild-Gewicht (geladen)</h3>
            <div class="issue-callout">${ps?.mode === 'sample' ? 'Diese Seite war nicht im PageSpeed-Sample – keine Image-Weight-Messung.' : 'Noch keine PageSpeed-Messung für diese Seite.'}</div>
          </div>`;
        }
        const m = ps.mobile || {};
        const d = ps.desktop || {};
        const heavy = Array.isArray(m.heavyImages) ? m.heavyImages : [];
        return `<div class="detail-section" data-drawer-focus="images-weight">
          <h3>Bild-Gewicht (geladen)</h3>
          <p class="muted small" style="margin:0 0 10px">Zählt nur Dateien, die der Browser im Viewport wirklich geladen hat – nicht jede srcset-Stufe.</p>
          <div class="meta-grid">
            <div class="meta-box">
              <div class="meta-box-label"><span>Mobile</span><span class="pill ${(m.imageKbTotal || 0) > 1500 ? 'pill-amber' : 'pill-green'}">${Number(m.imageKbTotal || 0).toLocaleString('de-DE')} KB</span></div>
              <div class="small muted">${m.imageCount || 0} Requests · ${(m.heavyImages || []).length} ≥100 KB</div>
            </div>
            <div class="meta-box">
              <div class="meta-box-label"><span>Desktop</span><span class="pill ${(d.imageKbTotal || 0) > 2500 ? 'pill-amber' : 'pill-green'}">${Number(d.imageKbTotal || 0).toLocaleString('de-DE')} KB</span></div>
              <div class="small muted">${d.imageCount || 0} Requests · ${(d.heavyImages || []).length} ≥100 KB</div>
            </div>
          </div>
          ${heavy.length ? `
            <h4 style="margin:12px 0 8px;font-size:13px">Schwere Mobile-Bilder (≥100 KB)</h4>
            <div class="meta-grid">
              ${heavy.slice(0, 12).map((img) => `
                <div class="meta-box">
                  <div class="meta-box-label"><span class="pill pill-amber">${img.kb} KB</span></div>
                  <div class="small" style="font-family:monospace;word-break:break-all">${escapeHtml(img.url || '')}</div>
                </div>
              `).join('')}
            </div>
          ` : `<div class="issue-callout ok" style="margin-top:10px">Keine geladenen Mobile-Bilder ≥100 KB.</div>`}
        </div>`;
      })()}
    `;
  } else if (state.drawerTab === 'schema') {
    const detected = page.tracking?.detected || [];
    const autoTools = page.tracking?.tools || [];
    const seenToolNames = new Set(autoTools.map((t) => t.name));
    const manualRows = detected.filter((t) => !seenToolNames.has(t.name));
    const totalRows = autoTools.length + manualRows.length;
    body.innerHTML = `
      <div class="detail-section" data-drawer-focus="tracking">
        <h3>${uiIcon('tracking')}Erkanntes Tracking (${totalRows})</h3>
        ${totalRows ? (
          autoTools.map((t) => `
          <div class="meta-box tracking-detail-row">
            <span class="t-logo drawer-logo" title="${escapeHtml(t.name)}"><img src="/trackers/${escapeHtml(t.icon || '')}.svg" alt="" onerror="this.parentElement.classList.add('fallback');this.remove()" /></span>
            <div class="tracking-detail-copy"><strong>${escapeHtml(t.name)}</strong><span>${escapeHtml(t.category)}${t.matchedPattern ? ` · Muster: ${escapeHtml(t.matchedPattern)}` : ''}</span></div>
          </div>
          `).join('') +
          manualRows.map((t) => `
          <div class="meta-box tracking-detail-row">
            <span class="t-badge active manual" title="${escapeHtml(t.name)}">${escapeHtml(t.badge)}</span>
            <div class="tracking-detail-copy"><strong>${escapeHtml(t.name)}</strong><span>Treffer: ${escapeHtml((t.matchedPatterns || []).join(', '))}</span></div>
          </div>
          `).join('')
        ) : `<div class="issue-callout warn">Kein bekanntes Tracking-Script auf dieser Seite erkannt.</div>`}
      </div>

      <div class="detail-section" data-drawer-focus="schema-jsonld">
        <h3>${uiIcon('schema')}JSON-LD Schema (${page.schemas?.length || 0})</h3>
        ${page.schemas?.length ? page.schemas.map((s) => `
          <div style="margin-bottom:12px">
            <div style="margin-bottom:5px">
              <span class="pill ${s.valid ? 'pill-green' : 'pill-red'}">${escapeHtml((s.types || []).join(', ') || 'Schema')}</span>
              ${s.error ? `<span class="small" style="color:var(--red-text);margin-left:6px">${escapeHtml(s.error)}</span>` : ''}
            </div>
            <pre class="code-block">${escapeHtml(typeof s.raw === 'string' ? s.raw : JSON.stringify(s.raw, null, 2))}</pre>
          </div>
        `).join('') : `<div class="muted">Kein JSON-LD Schema gefunden.</div>`}
      </div>

      <div class="detail-section" data-drawer-focus="external-scripts">
        <h3>Externe Scripts auf dieser Seite (${page.externalScripts?.length || 0})</h3>
        ${page.externalScripts?.length ? `
          <div class="meta-box" style="font-family:monospace;font-size:11.5px;line-height:1.7;word-break:break-all">
            ${page.externalScripts.map(escapeHtml).join('<br>')}
          </div>
        ` : `<div class="muted">Keine externen Scripts.</div>`}
      </div>
    `;
  } else if (state.drawerTab === 'links') {
    const chain = page.redirectChain || [];
    const linkStatusMap = new Map((state.currentCrawl?.linkCheck?.results || []).map((r) => [r.url, r]));
    const renderLinkList = (links) => {
      if (!links.length) return `<div class="muted">Keine Links.</div>`;
      return `<div class="meta-grid">${links.slice(0, 120).map((l) => {
        const checked = linkStatusMap.get(l.url);
        const statusBadge = checked ? renderStatusPill(checked.status, checked.error) : '';
        /* Sektions-Herkunft + Sprung zur Ursprungsstelle */
        const detail = (checked?.sourceDetails || [])[0];
        const ownSection = checked ? null : (l.fromSection ? { path: page.path, url: page.url, section: l.fromSection, sectionTag: l.sectionTag || '' } : null);
        const srcDetail = detail || ownSection;
        return `
          <div class="link-detail-row">
            <div class="link-detail-main">
              ${uiIcon('external')}<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener" title="${escapeHtml(l.url)}">${escapeHtml(l.path || l.url)}</a>
              ${l.text ? `<span class="link-detail-anchor">Ankertext: ${escapeHtml(l.text)}</span>` : ''}
              ${srcDetail ? `<button type="button" class="link-origin-btn" data-jump-drawer-page="${escapeHtml(srcDetail.url || '')}" title="Springen zur Herkunftsstelle: ${escapeHtml(srcDetail.section || '')}">📍 ${srcDetail.sectionTag ? `<b>${escapeHtml(srcDetail.sectionTag.toUpperCase())}</b> ` : ''}${escapeHtml(srcDetail.section || 'Sektion')}</button>` : ''}
            </div>
            <div class="link-detail-status">${l.nofollow ? '<span class="pill pill-amber">nofollow</span> ' : ''}${statusBadge}</div>
          </div>
        `;
      }).join('')}</div>`;
    };

    body.innerHTML = `
      ${chain.length ? `
        <div class="detail-section" data-drawer-focus="redirect-chain">
          <h3>Redirect-Kette (${chain.length} Hop${chain.length > 1 ? 's' : ''})</h3>
          <div class="meta-box" style="font-family:monospace;font-size:12px">
            ${chain.map((h) => `<div><span class="pill pill-amber">${h.status}</span> ${escapeHtml(h.url)} → ${escapeHtml(h.location)}</div>`).join('')}
            <div style="margin-top:4px"><span class="pill pill-green">${page.finalStatus}</span> ${escapeHtml(page.finalUrl)}</div>
          </div>
        </div>
      ` : `<div class="detail-section" data-drawer-focus="redirect-chain" hidden></div>`}
      <div class="detail-section" data-drawer-focus="external-links">
        <h3>Externe Links (${page.externalLinks?.length || 0})</h3>
        ${renderLinkList(page.externalLinks || [])}
      </div>
      <div class="detail-section" data-drawer-focus="internal-links">
        <h3>Interne Links (${page.internalLinks?.length || 0})</h3>
        ${renderLinkList(page.internalLinks || [])}
      </div>
    `;
  } else if (state.drawerTab === 'note') {
    body.innerHTML = `
      <div class="detail-section" data-drawer-focus="note-editor">
        <h3>Persönliche Notiz für ${escapeHtml(page.path)}</h3>
        <label class="sr-only" for="drawerNoteInput">Persönliche Notiz für ${escapeHtml(page.path)}</label>
        <textarea id="drawerNoteInput" class="drawer-note-input" rows="6" placeholder="z. B. H1 anpassen, Canonical prüfen, Redirect fehlt...">${escapeHtml(page.note || '')}</textarea>
        <div style="margin-top:10px">
          <button class="btn btn-primary" id="btnSaveNote">Notiz speichern</button>
        </div>
      </div>
    `;
    $('btnSaveNote').addEventListener('click', async () => {
      const note = $('drawerNoteInput').value;
      try {
        await api(`/api/crawls/${encodeURIComponent(state.currentCrawl.id)}/note`, {
          method: 'PATCH',
          body: JSON.stringify({ url: page.url, note })
        });
        page.note = note;
        renderPagesTable();
        showToast(t('toast.noteSaved'));
      } catch (err) {
        showToast(err.message);
      }
    });
  }
}

/* ==================== SETTINGS MODAL ==================== */
function openSettingsModal() {
  renderTrackerRulesEditor(state.settings.trackers || []);
  $('settingsModal').classList.remove('hidden');
}

function renderTrackerRulesEditor(rules) {
  const container = $('trackerRulesEditor');
  container.innerHTML = rules.map((r, idx) => `
    <div class="rule-row" data-rule-idx="${idx}">
      <input type="text" class="rule-badge" maxlength="2" value="${escapeHtml(r.badge)}" placeholder="G" title="Badge (1-2 Buchstaben)" />
      <input type="text" class="rule-name" value="${escapeHtml(r.name)}" placeholder="Name (z. B. Google Tag)" />
      <input type="text" class="rule-patterns" value="${escapeHtml((r.patterns || []).join(', '))}" placeholder="Muster kommagetrennt (z. B. googletagmanager.com, GTM-)" />
      <button type="button" class="btn-close" data-remove-rule="${idx}" title="Entfernen">×</button>
    </div>
  `).join('');
}

function collectTrackerRulesFromEditor() {
  const rows = [...document.querySelectorAll('#trackerRulesEditor .rule-row')];
  return rows.map((row, idx) => {
    const badge = row.querySelector('.rule-badge').value.trim().toUpperCase() || '?';
    const name = row.querySelector('.rule-name').value.trim() || `Tracker ${idx + 1}`;
    const patterns = row.querySelector('.rule-patterns').value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const id = `${badge.toLowerCase()}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${idx}`;
    return { id, badge, name, patterns };
  }).filter((r) => r.patterns.length > 0);
}

function getSelectedMaxPages(selectId, customInputId) {
  const val = $(selectId)?.value;
  if (val === 'custom') {
    return Math.max(Number($(customInputId)?.value) || 1, 1);
  }
  return Number(val) || 0; // 0 = Alle (ohne Limit)
}

function getSelectedConcurrency(selectId) {
  const val = $(selectId)?.value;
  if (!val || val === 'auto') return 'auto';
  return Number(val) || 'auto';
}

/* ==================== EVENT BINDINGS ==================== */
function bindEvents() {
  $('langDdBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const wrap = $('langSwitcher');
    if (wrap?.classList.contains('is-open')) closeLangDropdown();
    else openLangDropdown();
  });
  $('langDdMenu')?.addEventListener('click', (e) => {
    const opt = e.target.closest('.lang-dd-option');
    if (!opt?.dataset.lang) return;
    e.stopPropagation();
    const next = opt.dataset.lang;
    closeLangDropdown();
    if (next === getLanguage()) return;
    setLanguage(next);
    refreshUiLanguage();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#langSwitcher')) closeLangDropdown();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeLangDropdown();
  });

  // Toggle custom max-pages input when "Custom number…" is chosen
  const bindMaxPagesToggle = (selectId, customId) => {
    $(selectId).addEventListener('change', (e) => {
      const isCustom = e.target.value === 'custom';
      $(customId).classList.toggle('hidden', !isCustom);
      if (isCustom) $(customId).focus();
    });
  };
  bindMaxPagesToggle('quickMaxPages', 'quickMaxPagesCustom');
  bindMaxPagesToggle('modalMaxPages', 'modalMaxPagesCustom');

  // Topbar form: Enter / Ultra Check both open the ultra orchestration flow
  const triggerUltraCheckFromTopbar = () => {
    const url = $('topUrlInput').value.trim() || state.currentCrawl?.startUrl || '';
    if (!url) {
      showToast(t('toast.needUrl'));
      $('topUrlInput')?.focus();
      return;
    }
    $('topUrlInput').value = url;
    openUltraCheckModal();
  };

  $('topCrawlForm').addEventListener('submit', (e) => {
    e.preventDefault();
    triggerUltraCheckFromTopbar();
  });

  $('btnCrawlOptions').addEventListener('click', () => {
    const currentUrl = $('topUrlInput').value.trim() || state.currentCrawl?.startUrl || '';
    if (currentUrl) $('modalUrlInput').value = currentUrl;
    $('newCrawlModal').classList.remove('hidden');
  });

  // Brand Logo -> navigate to Start / Welcome screen ("URL eingeben – alle Seiten & H-Struktur in einer Tabelle")
  $('btnBrandHome').addEventListener('click', () => {
    closeDrawer();
    state.appMode = 'audit';
    navigate('/');
    setTimeout(() => $('quickUrlInput')?.focus(), 40);
  });

  // Top-level product modes
  $('appModeBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-btn');
    if (!btn?.dataset.mode) return;
    navigateAppMode(btn.dataset.mode);
  });

  $('linkAnalyzerSubnav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-sub-btn');
    if (!btn?.dataset.linkView) return;
    navigate(`/links/${btn.dataset.linkView}`);
  });

  $('paidCompetitorSubnav')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-sub-btn');
    if (!btn?.dataset.paidView) return;
    navigate(`/paid/${btn.dataset.paidView}`);
  });

  $('btnLinksGoAudit')?.addEventListener('click', () => navigateAppMode('audit'));
  $('btnDownloadDisavowStub')?.addEventListener('click', downloadDisavowStub);
  $('btnPaidAnalyze')?.addEventListener('click', () => {
    runPaidAnalyze();
  });
  $('btnPaidSuggest')?.addEventListener('click', () => {
    runPaidSuggest();
  });
  $('btnPaidSuggestApply')?.addEventListener('click', () => {
    applyPaidSuggestions();
  });
  $('btnPaidSuggestDismiss')?.addEventListener('click', () => {
    state.paidSuggestions = null;
    $('paidSuggestPanel')?.classList.add('hidden');
  });
  $('paidCompetitorChips')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-domain]');
    if (!btn) return;
    const domain = btn.getAttribute('data-remove-domain');
    state.paidCompetitors = state.paidCompetitors.filter((d) => d !== domain);
    renderPaidCompetitorChips();
  });
  $('paidDomainInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addPaidCompetitorChip(e.target.value);
      e.target.value = '';
    } else if (e.key === 'Backspace' && !e.target.value && state.paidCompetitors.length) {
      state.paidCompetitors.pop();
      renderPaidCompetitorChips();
    }
  });
  $('paidDomainInput')?.addEventListener('blur', (e) => {
    if (e.target.value.trim()) {
      addPaidCompetitorChip(e.target.value);
      e.target.value = '';
    }
  });
  $('paidOwnDomainInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runPaidAnalyze();
    }
  });

  // Tabs
  $('mainTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (!btn) return;
    const tab = btn.dataset.tab;
    state.appMode = 'audit';
    if (state.currentCrawl) {
      if (tab === 'pages') navigate(`/crawl/${state.currentCrawl.id}`);
      else if (tab === 'audit') navigate(`/crawl/${state.currentCrawl.id}/audit`);
      else if (tab === 'links') navigate(`/crawl/${state.currentCrawl.id}/links`);
      else if (tab === 'redirects') navigate(`/crawl/${state.currentCrawl.id}/redirects`);
      else {
        state.activeTab = tab;
        renderAll();
      }
    } else {
      state.activeTab = tab;
      renderAll();
    }
  });

  // Column Picker Popover
  $('btnColumnPicker').addEventListener('click', (e) => {
    e.stopPropagation();
    $('columnPickerPopover').classList.toggle('hidden');
  });
  $('btnCloseColumnPicker').addEventListener('click', () => {
    $('columnPickerPopover').classList.add('hidden');
  });
  $('columnPickerPopover').addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => {
    $('columnPickerPopover').classList.add('hidden');
  });

  $('columnPickerGroups').addEventListener('change', (e) => {
    const cb = e.target.closest('[data-col-toggle]');
    if (!cb) return;
    const colId = cb.dataset.colToggle;
    if (cb.checked) {
      state.visibleColumns.add(colId);
    } else {
      if (state.visibleColumns.size <= 1) {
        cb.checked = true;
        showToast(t('toast.columnMinOne'));
        return;
      }
      state.visibleColumns.delete(colId);
    }
    saveVisibleColumns();
    renderColumnPicker();
    renderPagesTable();
  });

  document.querySelectorAll('[data-col-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = getColumnPresetIds(btn.dataset.colPreset);
      if (!preset) return;
      state.visibleColumns = new Set(preset);
      saveVisibleColumns();
      renderColumnPicker();
      renderPagesTable();
      const presetName = btn.dataset.i18n ? t(btn.dataset.i18n) : btn.textContent;
      showToast(t('toast.columnPreset', { name: presetName }));
    });
  });

  $('btnResetColWidths').addEventListener('click', () => {
    state.columnWidths = {};
    saveColumnWidths();
    renderPagesTable();
    showToast(t('toast.columnWidthsReset'));
  });

  // Expand/collapse all inline H-lists inside the unified table
  $('btnExpandAllTableHeadings').addEventListener('click', () => {
    state.expandAllTableHeadings = !state.expandAllTableHeadings;
    if (!state.expandAllTableHeadings) state.expandedCellKeys.clear();
    renderPagesTable();
  });

  // Search
  $('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    state.page = 1;
    $('searchClear').classList.toggle('hidden', !state.searchQuery);
    renderPagesTable();
  });
  $('searchClear').addEventListener('click', () => {
    state.searchQuery = '';
    $('searchInput').value = '';
    $('searchClear').classList.add('hidden');
    state.page = 1;
    renderPagesTable();
  });

  // Filter pills
  $('filterPills').addEventListener('click', (e) => {
    const pill = e.target.closest('.filter-pill');
    if (!pill) return;
    state.activeFilter = pill.dataset.filter;
    state.page = 1;
    renderFilterPills();
    renderPagesTable();
  });

  // Column Drag-to-Resize + Double-Click Auto-Fit
  $('pagesTableHead').addEventListener('mousedown', (e) => {
    const handle = e.target.closest('.col-resizer');
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();

    const colId = handle.dataset.resizeCol;
    const colDef = getAllTableColumns().find((c) => c.id === colId);
    const colEl = document.querySelector(`#pagesTableColGroup col[data-col-id="${colId}"]`);
    if (!colDef || !colEl) return;

    const startX = e.clientX;
    const startWidth = colEl.getBoundingClientRect().width || getColumnWidth(colDef);

    handle.classList.add('resizing');
    document.body.classList.add('is-col-resizing');
    state.justResized = true;

    const onMove = (moveEvent) => {
      const delta = moveEvent.clientX - startX;
      const newWidth = Math.max(60, Math.min(1400, Math.round(startWidth + delta)));
      colEl.style.width = `${newWidth}px`;
      state.columnWidths[colId] = newWidth;
    };

    const onUp = () => {
      handle.classList.remove('resizing');
      document.body.classList.remove('is-col-resizing');
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      saveColumnWidths();
      setTimeout(() => { state.justResized = false; }, 120);
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  $('pagesTableHead').addEventListener('dblclick', (e) => {
    const handle = e.target.closest('.col-resizer');
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();
    autoFitColumnWidth(handle.dataset.resizeCol);
  });

  // Clear all per-column filters
  $('btnClearColumnFilters').addEventListener('click', () => {
    state.columnFilters = {};
    state.page = 1;
    renderPagesTable({ rebuildHeader: true });
  });

  // Per-column full-text search input (updates tbody only so input never loses focus!)
  $('pagesTableHead').addEventListener('input', (e) => {
    const input = e.target.closest('.col-filter-input');
    if (!input) return;
    const colId = input.dataset.colFilter;
    const val = input.value;
    if (val.trim()) {
      state.columnFilters[colId] = val;
    } else {
      delete state.columnFilters[colId];
    }
    const hasVal = val.trim().length > 0;
    input.classList.toggle('has-value', hasVal);
    const clearBtn = input.parentElement?.querySelector('.col-filter-clear');
    if (clearBtn) clearBtn.classList.toggle('hidden', !hasVal);
    state.page = 1;
    renderPagesTable({ rebuildHeader: false });
  });

  // Dynamic Header Sorting & Per-Column Clear Button
  $('pagesTableHead').addEventListener('click', (e) => {
    const clearBtn = e.target.closest('.col-filter-clear');
    if (clearBtn) {
      e.stopPropagation();
      const colId = clearBtn.dataset.colFilterClear;
      delete state.columnFilters[colId];
      const input = clearBtn.parentElement?.querySelector('.col-filter-input');
      if (input) {
        input.value = '';
        input.classList.remove('has-value');
        input.focus();
      }
      clearBtn.classList.add('hidden');
      state.page = 1;
      renderPagesTable({ rebuildHeader: false });
      return;
    }
    if (e.target.closest('.col-filter-row')) return;
    if (state.justResized || e.target.closest('.col-resizer')) return;
    const th = e.target.closest('th.sortable');
    if (!th) return;
    const key = th.dataset.sort;
    if (state.sortKey === key) {
      state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
    } else {
      state.sortKey = key;
      state.sortDir = 'asc';
    }
    renderPagesTable({ rebuildHeader: true });
  });

  // Table body click -> external URL link, inline expand button OR open detail drawer
  $('pagesTableBody').addEventListener('click', (e) => {
    if (e.target.closest('.help-tip, [data-stop-row]')) return;
    const toggleBtn = e.target.closest('[data-toggle-cell]');
    if (toggleBtn) {
      e.stopPropagation();
      const key = toggleBtn.dataset.toggleCell;
      if (state.expandedCellKeys.has(key)) state.expandedCellKeys.delete(key);
      else state.expandedCellKeys.add(key);
      renderPagesTable();
      return;
    }
    const deepCell = e.target.closest('td[data-drawer-tab]');
    if (deepCell) {
      const tr = deepCell.closest('tr[data-page-url]');
      if (tr) {
        openDrawer(tr.dataset.pageUrl, deepCell.dataset.drawerTab, deepCell.dataset.drawerFocus || null);
        return;
      }
    }
    const auditCell = e.target.closest('[data-open-audit]');
    if (auditCell) {
      openDrawer(auditCell.dataset.openAudit, 'audit', 'audit-score');
      return;
    }
    const hCell = e.target.closest('[data-open-headings]');
    if (hCell) {
      openDrawer(hCell.dataset.openHeadings, 'headings', 'headings-tree');
      return;
    }
    const tr = e.target.closest('tr[data-page-url]');
    if (tr) openDrawer(tr.dataset.pageUrl, 'headings');
  });

  $('crawlRedirectsTableBody').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-page-url]');
    if (tr) openDrawer(tr.dataset.pageUrl, 'links');
  });

  // Pagination
  $('btnPrevPage').addEventListener('click', () => {
    if (state.page > 1) { state.page -= 1; renderPagesTable(); }
  });
  $('btnNextPage').addEventListener('click', () => {
    state.page += 1;
    renderPagesTable();
  });
  $('pageSizeSelect').addEventListener('change', (e) => {
    state.pageSize = Number(e.target.value) || 50;
    state.page = 1;
    renderPagesTable();
  });

  // Quick Crawl form (welcome screen)
  $('quickCrawlForm').addEventListener('submit', (e) => {
    e.preventDefault();
    startNewCrawl({
      url: $('quickUrlInput').value,
      mode: $('quickMode').value,
      renderMode: $('quickRenderMode').value,
      maxPages: getSelectedMaxPages('quickMaxPages', 'quickMaxPagesCustom'),
      concurrency: getSelectedConcurrency('quickConcurrency'),
      useSitemap: $('quickUseSitemap').checked,
      followLinks: $('quickFollowLinks').checked,
      ...parsePageSpeedSelect($('quickPageSpeedMode')?.value),
      auth: ($('quickAuthUser').value || $('quickAuthPass').value)
        ? { username: $('quickAuthUser').value, password: $('quickAuthPass').value }
        : null,
      sessionId: state.sessionId || undefined
    });
  });

  // Modal Crawl form
  $('modalCrawlForm').addEventListener('submit', (e) => {
    e.preventDefault();
    startNewCrawl({
      url: $('modalUrlInput').value,
      mode: $('modalMode').value,
      renderMode: $('modalRenderMode').value,
      maxPages: getSelectedMaxPages('modalMaxPages', 'modalMaxPagesCustom'),
      concurrency: getSelectedConcurrency('modalConcurrency'),
      useSitemap: $('modalUseSitemap').checked,
      followLinks: $('modalFollowLinks').checked,
      ...parsePageSpeedSelect($('modalPageSpeedMode')?.value),
      auth: ($('modalAuthUser').value || $('modalAuthPass').value)
        ? { username: $('modalAuthUser').value, password: $('modalAuthPass').value }
        : null,
      sessionId: state.sessionId || undefined
    });
  });

  $('btnQuickSessionStart')?.addEventListener('click', () => startSessionFromUi('quick'));
  $('btnModalSessionStart')?.addEventListener('click', () => startSessionFromUi('modal'));
  $('btnQuickSessionClear')?.addEventListener('click', () => clearSessionFromUi());
  $('btnModalSessionClear')?.addEventListener('click', () => clearSessionFromUi());
  bindPasswordToggles();
  for (const id of ['quickSessionLoginUrl', 'modalSessionLoginUrl']) {
    $(id)?.addEventListener('blur', (e) => normalizeLoginUrlInput(e.target));
  }

  $('ultraCheckForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = getTopbarCrawlPayload();
    const redirectText = $('ultraRedirectUrlsInput').value;
    const oldSitemapUrl = $('ultraOldSitemapUrlInput').value.trim();
    const entries = parseRedirectLines(redirectText);

    if (!payload.url) {
      showToast(t('toast.needUrl'));
      return;
    }
    if (!entries.length && !oldSitemapUrl) {
      showToast(t('toast.ultraRedirectNeed'));
      return;
    }

    syncMainRedirectInputs({ redirectText, oldSitemapUrl });
    $('ultraCheckModal').classList.add('hidden');

    const crawl = await startNewCrawl(payload);
    if (!crawl?.id) return;

    state.ultraCheck = {
      crawlId: crawl.id,
      pendingLinkCheck: true
    };

    state.activeTab = 'redirects';
    renderAll();
    showToast(t('toast.ultraStarted'));
    void runRedirectCheck({ crawlId: crawl.id, entries, oldSitemapUrl, redirectText });
  });

  // Crawl switcher & Welcome recent crawls
  $('crawlSelect').addEventListener('change', (e) => {
    if (e.target.value) loadCrawlById(e.target.value);
  });

  $('recentCrawlsList').addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-delete-crawl]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.dataset.deleteCrawl;
      await api(`/api/crawls/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (state.currentCrawl?.id === id) state.currentCrawl = null;
      await refreshCrawlsList();
      showToast(t('toast.crawlDeleted'));
      return;
    }
    // Fehler-Pill: Fehlerdetails des Crawls in einem Modal anzeigen
    const errBtn = e.target.closest('[data-error-detail]');
    if (errBtn) {
      e.stopPropagation();
      await showErrorDetailModal(errBtn.dataset.errorDetail);
      return;
    }
    const item = e.target.closest('[data-load-crawl]');
    if (item) navigate(`/crawl/${item.dataset.loadCrawl}`);
  });

  // Stop & Re-crawl
  $('btnStopCrawl').addEventListener('click', async () => {
    if (!state.currentCrawl) return;
    await api(`/api/crawls/${encodeURIComponent(state.currentCrawl.id)}/stop`, { method: 'POST' });
    showToast(t('toast.crawlStopping'));
  });

  $('btnRecrawl').addEventListener('click', () => {
    if (!state.currentCrawl) return;
    startNewCrawl({
      url: state.currentCrawl.startUrl,
      mode: state.currentCrawl.mode,
      renderMode: state.currentCrawl.renderMode,
      maxPages: state.currentCrawl.maxPages,
      concurrency: state.currentCrawl.concurrency || 'auto',
      useSitemap: state.currentCrawl.useSitemap,
      followLinks: state.currentCrawl.followLinks,
      ...parsePageSpeedSelect(
        pageSpeedSelectValue(state.currentCrawl.pageSpeedMode, state.currentCrawl.pageSpeedSampleSize)
      ),
      auth: state.lastAuth,
      sessionId: state.sessionId || undefined
    });
  });

  $('auditWeakestPagesBody').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-audit-page]');
    if (tr) openDrawer(tr.dataset.auditPage, 'audit');
  });

  // Top-Issues: Klick öffnet Liste der betroffenen Seiten + CSV-Download
  $('auditTopIssuesBody').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-audit-issue]');
    if (tr) showAuditIssueModal(tr.dataset.auditIssue);
  });

  // Audit Report & CSV / Excel (.xlsx) Exports
  const openHtmlReport = (download = false) => {
    if (!state.currentCrawl) return;
    const url = `/api/crawls/${encodeURIComponent(state.currentCrawl.id)}/report.html${download ? '?download=1' : ''}`;
    if (download) {
      window.location.href = url;
    } else {
      window.open(url, '_blank', 'noopener');
    }
  };
  $('btnDownloadReport').addEventListener('click', () => openHtmlReport(false));
  $('btnOpenHtmlReport').addEventListener('click', () => openHtmlReport(false));
  $('btnDownloadHtmlReport').addEventListener('click', () => openHtmlReport(true));
  $('btnExportAuditXlsx').addEventListener('click', () => downloadFile('xlsx', 'audit'));
  $('btnExportAuditCsv').addEventListener('click', () => downloadFile('csv', 'audit'));

  // CSV & Excel (.xlsx) Exports — pages/all respect visible column picker
  const downloadFile = (ext, type, withColumns = false) => {
    if (!state.currentCrawl) return;
    const params = new URLSearchParams({ type });
    if (withColumns && state.visibleColumns.size > 0) {
      params.set('cols', [...state.visibleColumns].join(','));
    }
    window.location.href = `/api/crawls/${encodeURIComponent(state.currentCrawl.id)}/export.${ext}?${params}`;
  };
  const currentExportType = () => (
    state.activeTab === 'audit' ? 'audit'
      : state.activeTab === 'headings' ? 'headings'
        : state.activeTab === 'links' ? 'links'
          : state.activeTab === 'redirects' ? 'redirects'
            : state.activeTab === 'scripts' ? 'scripts'
              : 'pages'
  );
  $('btnExportCsv').addEventListener('click', () => {
    const type = currentExportType();
    downloadFile('csv', type, type === 'pages');
  });
  $('btnExportXlsx').addEventListener('click', () => {
    const type = state.activeTab === 'pages' ? 'all' : currentExportType();
    downloadFile('xlsx', type, type === 'all' || type === 'pages');
  });
  $('btnExportHeadingsCsv').addEventListener('click', () => downloadFile('csv', 'headings'));
  $('btnExportHeadingsXlsx').addEventListener('click', () => downloadFile('xlsx', 'headings'));
  $('btnExportLinksCsv').addEventListener('click', () => downloadFile('csv', 'links'));
  $('btnExportLinksXlsx').addEventListener('click', () => downloadFile('xlsx', 'links'));
  $('btnExportRedirectsCsv').addEventListener('click', () => downloadFile('csv', 'redirects'));
  $('btnExportRedirectsXlsx').addEventListener('click', () => downloadFile('xlsx', 'redirects'));

  // Headings Tab interactions
  $('headingFilterPills').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-hfilter]');
    if (!pill) return;
    state.headingFilter = pill.dataset.hfilter;
    renderHeadingsTab();
  });
  $('headingSearchInput').addEventListener('input', (e) => {
    state.headingSearch = e.target.value;
    renderHeadingsTab();
  });
  $('btnToggleAllHeadings').addEventListener('click', () => {
    state.headingsExpandedAll = !state.headingsExpandedAll;
    if (!state.headingsExpandedAll) state.expandedHeadingPaths.clear();
    renderHeadingsTab();
  });
  $('headingsList').addEventListener('click', (e) => {
    const detailBtn = e.target.closest('[data-open-drawer]');
    if (detailBtn) {
      e.stopPropagation();
      openDrawer(detailBtn.dataset.openDrawer, 'headings');
      return;
    }
    const cardHead = e.target.closest('[data-toggle-heading-card]');
    if (cardHead) {
      const url = cardHead.dataset.toggleHeadingCard;
      if (state.expandedHeadingPaths.has(url)) state.expandedHeadingPaths.delete(url);
      else state.expandedHeadingPaths.add(url);
      renderHeadingsTab();
    }
  });

  // Links Tab
  $('btnCheckLinks').addEventListener('click', () => {
    state.activeTab = 'links';
    renderAll();
    triggerLinkCheck('all');
  });
  $('btnRunLinkCheck').addEventListener('click', () => {
    triggerLinkCheck($('linkCheckScope').value);
  });
  $('linkFilterPills').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-lfilter]');
    if (!pill) return;
    state.linkFilter = pill.dataset.lfilter;
    renderLinksTab();
  });
  $('linkSearchInput').addEventListener('input', (e) => {
    state.linkSearch = e.target.value;
    renderLinksTab();
  });

  // Link-Quellen: Klick auf "Gefunden auf" öffnet Herkunfts-Popover
  $('linksTableBody').addEventListener('click', (e) => {
    const srcBtn = e.target.closest('[data-link-source]');
    if (srcBtn) {
      e.stopPropagation();
      if (openLinkSourcesPopover && openLinkSourcesPopover.dataset.sourceUrl === srcBtn.dataset.linkSource) {
        closeLinkSourcesPopover();
      } else {
        showLinkSourcesPopover(srcBtn, srcBtn.dataset.linkSource);
      }
      return;
    }
  });

  // Redirects Tab
  $('redirectCsvFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await loadRedirectListFile(file, 'redirectUrlsInput');
    e.target.value = '';
  });
  $('ultraRedirectFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await loadRedirectListFile(file, 'ultraRedirectUrlsInput');
    e.target.value = '';
  });
  $('btnRunRedirectCheck').addEventListener('click', runRedirectCheck);
  $('redirectFilterPills').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-rfilter]');
    if (!pill) return;
    state.redirectFilter = pill.dataset.rfilter;
    renderRedirectsTab();
  });
  $('redirectSearchInput').addEventListener('input', (e) => {
    state.redirectSearch = e.target.value;
    renderRedirectsTab();
  });

  // Scripts Tab
  $('scriptSearchInput').addEventListener('input', (e) => {
    state.scriptSearch = e.target.value;
    renderScriptsTab();
  });
  $('btnOpenSettingsFromScripts').addEventListener('click', openSettingsModal);

  // Drawer
  $('btnCloseDrawer').addEventListener('click', closeDrawer);
  $('drawerBackdrop').addEventListener('click', closeDrawer);
  // Alt-Fehler-Eintrag: Klick → Seitenvorschau mit Scroll/Highlight (Lightbox optional)
  $('drawerBody').addEventListener('click', (e) => {
    const imgBox = e.target.closest('[data-img-issue]');
    if (!imgBox) return;
    const page = (state.currentCrawl?.pages || []).find((p) => p.url === state.drawerPageUrl);
    if (!page) return;
    const img = (page.imagesMissingAlt || [])[Number(imgBox.dataset.imgIssue)];
    if (!img) return;
    openPageImagePreview(page, img);
  });
  // Link-Herkunft im Drawer: Klick springt zur Ursprungsseite (öffnet deren Drawer)
  $('drawerBody').addEventListener('click', (e) => {
    const jumpBtn = e.target.closest('[data-jump-drawer-page]');
    if (!jumpBtn) return;
    const pageUrl = jumpBtn.dataset.jumpDrawerPage;
    if (!pageUrl) return;
    e.stopPropagation();
    if (pageUrl === state.drawerPageUrl) {
      showToast(t('toast.linkOnSamePage'));
      return;
    }
    openDrawer(pageUrl, 'headings');
  });
  $('drawerTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.drawer-tab');
    if (!tab) return;
    state.drawerTab = tab.dataset.dtab;
    state.drawerFocus = null;
    renderDrawerBody();
  });
  $('drawerTabs').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const tabs = [...$('drawerTabs').querySelectorAll('.drawer-tab')];
    const current = tabs.findIndex((tab) => tab.dataset.dtab === state.drawerTab);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1
      : (current + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    state.drawerTab = tabs[next].dataset.dtab;
    renderDrawerBody();
    tabs[next].focus();
    tabs[next].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  $('detailDrawer').addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const focusable = [...$('detailDrawer').querySelectorAll('button:not([disabled]), a[href], input, textarea, select, [tabindex="0"]')]
      .filter((el) => !el.closest('.hidden') && el.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  // Settings Modal
  $('btnSettings').addEventListener('click', openSettingsModal);
  $('btnAddTrackerRule').addEventListener('click', () => {
    const current = collectTrackerRulesFromEditor();
    current.push({ id: `custom_${Date.now()}`, badge: 'C', name: 'Neuer Tracker', patterns: ['example.com'] });
    renderTrackerRulesEditor(current);
  });
  $('trackerRulesEditor').addEventListener('click', (e) => {
    const rm = e.target.closest('[data-remove-rule]');
    if (!rm) return;
    const idx = Number(rm.dataset.removeRule);
    const current = collectTrackerRulesFromEditor();
    current.splice(idx, 1);
    renderTrackerRulesEditor(current);
  });
  $('btnSaveSettings').addEventListener('click', async () => {
    const trackers = collectTrackerRulesFromEditor();
    try {
      state.settings = await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ trackers })
      });
      $('settingsModal').classList.add('hidden');
      showToast(t('toast.trackingRulesSaved'));
    } catch (err) {
      showToast(err.message);
    }
  });

  // Generic modal close
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.closeModal).classList.add('hidden'));
  });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      if (!$('pagesFilterBar').classList.contains('hidden')) {
        e.preventDefault();
        $('searchInput')?.focus();
        $('searchInput')?.select();
      }
      return;
    }
    if (e.key === 'Escape') {
      const pagePreview = $('pageImgPreview');
      const imgLb = $('imgLightbox');
      if (pagePreview && !pagePreview.classList.contains('hidden')) {
        closePageImagePreview();
        return;
      }
      if (imgLb && !imgLb.classList.contains('hidden')) {
        imgLb.classList.add('hidden');
        return;
      }
      closeDrawer();
      $('newCrawlModal').classList.add('hidden');
      $('ultraCheckModal').classList.add('hidden');
      $('settingsModal').classList.add('hidden');
      $('columnPickerPopover').classList.add('hidden');
    }
  });
}

init();
handleRouteChange();
