import { ensureCrawlScores } from './scorer.js';

function csvEscape(val) {
  if (val === null || val === undefined) return '';
  const str = String(val).replace(/\r?\n/g, ' ');
  if (str.includes(';') || str.includes('"') || str.includes(',')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function excelCellSafe(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  const str = String(val);
  // Excel hard limit per cell is 32,767 characters
  return str.length > 32000 ? `${str.slice(0, 31990)}…` : str;
}

export function getMaxHeadingLevel(crawl) {
  let max = 6;
  for (const p of crawl.pages || []) {
    if (p.maxHeadingLevel && p.maxHeadingLevel > max) {
      max = p.maxHeadingLevel;
    }
    for (const h of p.headings || []) {
      if (h.level > max) max = h.level;
    }
  }
  return Math.min(max, 30);
}

export function getHeadingSlotSummary(crawl, maxSlotsPerLevel = 30) {
  const maxByLevel = new Map();
  for (const p of crawl.pages || []) {
    const counts = {};
    for (const h of p.headings || []) {
      const lvl = h.level;
      counts[lvl] = (counts[lvl] || 0) + 1;
      const cur = maxByLevel.get(lvl) || 0;
      if (counts[lvl] > cur) maxByLevel.set(lvl, Math.min(counts[lvl], maxSlotsPerLevel));
    }
  }
  const levels = [...maxByLevel.keys()].sort((a, b) => a - b);
  return { levels, maxByLevel };
}

export function formatNumberedOutline(headings = []) {
  const seen = {};
  return headings
    .map((h) => {
      seen[h.level] = (seen[h.level] || 0) + 1;
      return `[${seen[h.level]}. ${h.tag}] ${h.text || '(leer)'}`;
    })
    .join(' | ');
}

function parseColumnFilter(columns) {
  if (!columns) return null;
  if (columns instanceof Set) return columns.size > 0 ? columns : null;
  if (Array.isArray(columns)) return columns.length > 0 ? new Set(columns) : null;
  if (typeof columns === 'string') {
    const ids = columns.split(',').map((s) => s.trim()).filter(Boolean);
    return ids.length > 0 ? new Set(ids) : null;
  }
  return null;
}

export function buildIndividualHeadingsMatrixSheet(crawl, options = {}) {
  const colFilter = parseColumnFilter(options.columns);
  const { levels, maxByLevel } = getHeadingSlotSummary(crawl, 30);
  const slotDefs = [];
  for (const lvl of levels) {
    const count = maxByLevel.get(lvl) || 0;
    for (let idx = 1; idx <= count; idx++) {
      const id = `h${lvl}_${idx}`;
      if (colFilter && !colFilter.has(id)) continue;
      slotDefs.push({ id, level: lvl, index: idx, header: `${idx}. H${lvl}` });
    }
  }

  // When filtering and no individual H slots are visible, skip this sheet.
  if (colFilter && slotDefs.length === 0) {
    return { name: 'Einzel-H-Spalten', headers: [], rows: [], skip: true };
  }

  const headers = ['Seite URL', 'Real Path', 'Status', ...slotDefs.map((s) => s.header)];
  const rows = (crawl.pages || []).map((p) => {
    const byLevel = new Map();
    for (const h of p.headings || []) {
      if (!byLevel.has(h.level)) byLevel.set(h.level, []);
      byLevel.get(h.level).push(h.text || '(leer)');
    }
    const vals = slotDefs.map((s) => {
      const list = byLevel.get(s.level);
      return list && list[s.index - 1] !== undefined ? list[s.index - 1] : '';
    });
    return [p.url || '', p.path || '', p.status || 0, ...vals];
  });

  return { name: 'Einzel-H-Spalten', headers, rows };
}

export function buildAuditSheet(crawl) {
  ensureCrawlScores(crawl);
  const headers = [
    'Seite URL',
    'Real Path',
    'Status',
    'Gesamt-Score',
    'Note',
    'SEO (25%)',
    'AEO (15%)',
    'Hygiene (15%)',
    'Speed (15%)',
    'Mobile (15%)',
    'WCAG 2.2 (15%)',
    'Kritisch',
    'Warnungen',
    'Kurz-Begründung',
    'Alle Begründungen im Detail'
  ];

  const rows = (crawl.pages || []).map((p) => {
    const a = p.audit || { overall: 0, grade: 'F', categories: { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0 }, criticalCount: 0, warningCount: 0, summary: '', issues: [] };
    const cats = { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0, ...(a.categories || {}) };
    const details = (a.issues || [])
      .map((i) => `[${i.category.toUpperCase()} ${i.points}] ${i.title}: ${i.reason}`)
      .join(' | ');
    return [
      p.url || '',
      p.path || '',
      p.status || 0,
      a.overall,
      a.grade,
      cats.seo,
      cats.aeo,
      cats.hygiene,
      cats.speed,
      cats.mobile,
      cats.wcag,
      a.criticalCount || 0,
      a.warningCount || 0,
      a.summary || '',
      details || 'Keine Probleme gefunden.'
    ];
  });

  return { name: 'Audit Score & Begründung', headers, rows };
}

/** Build export column defs aligned with UI TABLE_COLUMNS ids (public/app.js). */
function buildPagesColumnDefs(crawl, maxLvl) {
  const robotsStatus = (p) =>
    p.blockedByRobotsTxt
      ? `Blockiert (HTTP ${p.robotsTxtStatus ?? crawl.robotsTxtStatus ?? ''})`
      : (p.robotsTxtStatus === 404 || crawl.robotsTxtStatus === 404)
        ? 'Keine (404)'
        : ((p.robotsTxtStatus ?? crawl.robotsTxtStatus) >= 400)
          ? `Fehler (${p.robotsTxtStatus ?? crawl.robotsTxtStatus})`
          : `Erlaubt (HTTP ${p.robotsTxtStatus ?? crawl.robotsTxtStatus ?? 200})`;

  const byLevel = (p, lvl) =>
    (p.headings || [])
      .filter((h) => h.level === lvl)
      .map((h, i) => `${i + 1}. H${lvl}: ${h.text || '(leer)'}`)
      .join(' | ');

  const auditOf = (p) => {
    const a = p.audit || { overall: 0, grade: '–', categories: {}, summary: '' };
    const cats = { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0, ...(a.categories || {}) };
    return { a, cats };
  };

  const defs = [
    { id: 'site', header: 'Seite (Title)', value: (p) => p.title || '' },
    { id: 'full_url', header: 'Seite URL (Vollständig)', value: (p) => p.url || '' },
    { id: 'full_url', header: 'Finale URL', value: (p) => p.finalUrl || p.url || '' },
    { id: 'path', header: 'Real Path', value: (p) => p.path || '' },
    { id: 'status', header: 'Status', value: (p) => p.status || 0 },
    { id: 'audit_score', header: 'Gesamt-Score', value: (p) => auditOf(p).a.overall },
    { id: 'audit_score', header: 'Note', value: (p) => auditOf(p).a.grade },
    { id: 'audit_seo', header: 'SEO Score', value: (p) => auditOf(p).cats.seo },
    { id: 'audit_aeo', header: 'AEO Score', value: (p) => auditOf(p).cats.aeo },
    { id: 'audit_hygiene', header: 'Hygiene Score', value: (p) => auditOf(p).cats.hygiene },
    {
      id: 'audit_speed',
      header: 'PageSpeed Gesamt',
      value: (p) => (p.pageSpeed?.measured === false
        ? `Sample (${crawl.pageSpeedSampleSize || crawl.pageSpeedSummary?.sampleCount || 10})`
        : (p.pageSpeed?.overall ?? auditOf(p).cats.speed))
    },
    {
      id: 'pagespeed_mobile',
      header: 'PageSpeed Mobile',
      value: (p) => (p.pageSpeed?.measured === false
        ? `Sample (${crawl.pageSpeedSampleSize || crawl.pageSpeedSummary?.sampleCount || 10})`
        : (p.pageSpeed?.mobile?.score ?? ''))
    },
    {
      id: 'pagespeed_desktop',
      header: 'PageSpeed Desktop',
      value: (p) => (p.pageSpeed?.measured === false
        ? `Sample (${crawl.pageSpeedSampleSize || crawl.pageSpeedSummary?.sampleCount || 10})`
        : (p.pageSpeed?.desktop?.score ?? ''))
    },
    {
      id: 'pagespeed_mobile_img',
      header: 'Bilder Mobile KB (geladen)',
      value: (p) => (p.pageSpeed?.measured === false
        ? `Sample (${crawl.pageSpeedSampleSize || crawl.pageSpeedSummary?.sampleCount || 10})`
        : (p.pageSpeed?.mobile?.imageKbTotal ?? ''))
    },
    {
      id: 'pagespeed_desktop_img',
      header: 'Bilder Desktop KB (geladen)',
      value: (p) => (p.pageSpeed?.measured === false
        ? `Sample (${crawl.pageSpeedSampleSize || crawl.pageSpeedSummary?.sampleCount || 10})`
        : (p.pageSpeed?.desktop?.imageKbTotal ?? ''))
    },
    { id: 'audit_mobile', header: 'Mobile Score', value: (p) => auditOf(p).cats.mobile },
    { id: 'audit_wcag', header: 'WCAG 2.2 Score', value: (p) => auditOf(p).cats.wcag },
    { id: 'audit_reason', header: 'Score-Begründung', value: (p) => auditOf(p).a.summary || '' },
    { id: 'index', header: 'Index', value: (p) => (p.indexable ? 'Index' : 'Noindex') },
    { id: 'follow', header: 'Follow', value: (p) => (p.followable ? 'Follow' : 'Nofollow') },
    { id: 'robots_txt', header: 'Robots.txt Status', value: (p) => robotsStatus(p) },
    { id: 'robots_txt', header: 'Robots.txt Regel', value: (p) => p.robotsDisallowRule || '' },
    { id: 'sitemap', header: 'Sitemap', value: (p) => (p.inSitemap ? 'Ja' : 'Nein') },
    { id: 'sitemap_lastmod', header: 'Sitemap Lastmod Status', value: (p) => (!p.inSitemap ? 'Nicht in Sitemap' : (p.sitemapLastmod ? 'Vorhanden' : 'Kein lastmod')) },
    { id: 'sitemap_lastmod', header: 'Sitemap Lastmod', value: (p) => p.sitemapLastmod || '' },
    { id: 'canonical', header: 'Canonical', value: (p) => p.canonical || '' },
    { id: 'canonical', header: 'Canonical Typ', value: (p) => p.canonicalType || '' },
    { id: 'redirect', header: 'Redirect', value: (p) => (p.hasRedirect ? `${p.redirectStatus} -> ${p.redirectTarget}` : '') },
  ];

  for (let lvl = 1; lvl <= maxLvl; lvl++) {
    defs.push({ id: `h${lvl}`, header: `H${lvl}`, value: (p) => byLevel(p, lvl) });
  }

  defs.push(
    { id: 'h_outline', header: 'H-Struktur Komplett', value: (p) => formatNumberedOutline(p.headings || []) },
    { id: 'h_counts', header: 'H-Probleme', value: (p) => (p.headingIssues?.hasIssues ? 'Ja' : 'Nein') },
    { id: 'meta_title', header: 'Meta Title', value: (p) => p.title || '' },
    { id: 'meta_desc', header: 'Meta Description', value: (p) => p.metaDescription || '' },
    { id: 'schema', header: 'Schema', value: (p) => (p.schemaTypes || []).join(', ') },
    { id: 'tracking', header: 'Tracking', value: (p) => (p.tracking?.detected || []).map((t) => `${t.badge}:${t.name}`).join(', ') },
    { id: 'links', header: 'Links', value: (p) => p.linkCount || 0 },
    { id: 'links', header: 'Defekte Links', value: (p) => p.brokenLinksCount || 0 },
    { id: 'missing_alt', header: 'Bilder ohne Alt', value: (p) => p.imagesMissingAltCount || 0 },
    {
      id: 'images_sizes',
      header: 'Bilder Größe',
      value: (p) => {
        const list = Array.isArray(p.images) ? p.images : [];
        if (!list.length) return '';
        const heavy = p.imagesHeavyCount || list.filter((i) => i.heavy).length;
        const parts = list.map((img) => {
          let name = '';
          try { name = decodeURIComponent(new URL(img.url).pathname.split('/').pop() || img.url); } catch { name = img.url || ''; }
          const size = img.kb == null ? '?' : `${img.kb}KB`;
          return `${name} ${size}${img.heavy ? '*' : ''}`;
        });
        return `${heavy ? `≥100KB:${heavy} | ` : ''}${parts.join('; ')}`;
      }
    },
    { id: 'words', header: 'Wörter', value: (p) => p.wordCount || 0 },
    { id: 'response_time', header: 'Crawlzeit (ms)', value: (p) => p.responseTimeMs || 0 },
    { id: 'last_modified', header: 'Geändert', value: (p) => p.lastModified || '' },
    { id: 'note', header: 'Notiz', value: (p) => p.note || '' }
  );

  return defs;
}

export function buildPagesSheet(crawl, options = {}) {
  ensureCrawlScores(crawl);
  const maxLvl = getMaxHeadingLevel(crawl);
  const colFilter = parseColumnFilter(options.columns);
  const allDefs = buildPagesColumnDefs(crawl, maxLvl);

  // Without filter: keep legacy columns (exclude meta_title which is UI-only duplicate of site title).
  const defs = colFilter
    ? allDefs.filter((d) => colFilter.has(d.id))
    : allDefs.filter((d) => d.id !== 'meta_title');

  // Fallback: if filter matched no page columns (e.g. only H-slot ids), keep identity columns.
  const activeDefs = defs.length > 0
    ? defs
    : colFilter
      ? allDefs.filter((d) => d.id === 'full_url' || d.id === 'path' || d.id === 'status')
      : allDefs.filter((d) => d.id !== 'meta_title');

  const headers = activeDefs.map((d) => d.header);
  const rows = (crawl.pages || []).map((p) => activeDefs.map((d) => d.value(p)));

  return { name: 'Alle Seiten', headers, rows };
}

export function buildHeadingsSheet(crawl) {
  const maxLvl = getMaxHeadingLevel(crawl);
  const hCountHeaders = Array.from({ length: maxLvl }, (_, i) => `H${i + 1} Anzahl`);
  const headers = ['Seite URL', 'Pfad', 'Status', 'H1 Text', ...hCountHeaders, 'Gesamt', 'Probleme', 'Vollständige H-Struktur'];

  const rows = (crawl.pages || []).map((p) => {
    const issues = [];
    if (p.headingIssues?.missingH1) issues.push('Fehlende H1');
    if (p.headingIssues?.multipleH1) issues.push(`Mehrere H1 (${p.headingCounts?.h1 || 0})`);
    if (p.headingIssues?.skippedLevels?.length) {
      issues.push(`Sprünge: ${p.headingIssues.skippedLevels.map((s) => `${s.from}→${s.to}`).join(', ')}`);
    }
    if (p.headingIssues?.emptyCount) issues.push(`${p.headingIssues.emptyCount} leer`);
    const outline = (p.headings || []).map((h) => `[${h.tag}] ${h.text || '(leer)'}`).join(' | ');
    const counts = Array.from({ length: maxLvl }, (_, i) => p.headingCounts?.[`h${i + 1}`] ?? 0);

    return [
      p.url || '',
      p.path || '',
      p.status || 0,
      p.h1Text || '',
      ...counts,
      p.headingCounts?.total ?? 0,
      issues.join('; '),
      outline
    ];
  });

  return { name: 'H-Struktur', headers, rows };
}

export function buildLinksSheet(crawl) {
  const headers = ['Ziel-URL', 'Typ', 'Status', 'Defekt', 'Fehler', 'Linktext', 'Gefunden auf', 'Sektion (Überschrift)'];
  const rows = (crawl.linkCheck?.results || []).map((l) => [
    l.url,
    l.type === 'external' ? 'Extern' : 'Intern',
    l.status || 0,
    l.broken ? 'Ja' : 'Nein',
    l.error || '',
    l.sampleText || '',
    (l.sources || []).join(', '),
    (l.sourceDetails || []).map((d) => `${d.path} → ${d.sectionTag ? d.sectionTag.toUpperCase() + ': ' : ''}${d.section || '–'}`).join(' | ')
  ]);
  return { name: 'Link Check', headers, rows };
}

export function buildRedirectsSheet(crawl) {
  const headers = ['Alte URL', 'Initial Status', 'Final Status', 'Ziel-URL', 'Erwartetes Ziel', 'Hops', 'Ergebnis'];
  const rows = [];
  for (const r of crawl.redirectChecks || []) {
    rows.push([r.oldUrl, r.initialStatus || 0, r.finalStatus || 0, r.finalUrl || '', r.expectedUrl || '', r.hops || 0, r.verdictLabel || '']);
  }
  for (const p of crawl.pages || []) {
    if (!p.hasRedirect) continue;
    rows.push([p.url, p.redirectStatus || 0, p.finalStatus || 0, p.redirectTarget || '', '', p.redirectChain?.length || 1, 'Crawl-Redirect']);
  }
  return { name: 'Redirects', headers, rows };
}

export function buildScriptsSheet(crawl) {
  const headers = ['Script URL', 'Host', 'Anzahl Seiten', 'Beispiel-Seiten'];
  const rows = (crawl.scriptsSummary?.externalScripts || []).map((s) => [
    s.src,
    s.host,
    s.count,
    (s.samplePages || []).join(', ')
  ]);
  return { name: 'Scripts', headers, rows };
}

export function buildCsvContent(crawl, type = 'pages', options = {}) {
  const sheet =
    type === 'audit' ? buildAuditSheet(crawl)
      : type === 'headings' ? buildHeadingsSheet(crawl)
        : type === 'links' ? buildLinksSheet(crawl)
          : type === 'redirects' ? buildRedirectsSheet(crawl)
            : type === 'scripts' ? buildScriptsSheet(crawl)
              : buildPagesSheet(crawl, options);

  const allRows = [sheet.headers, ...sheet.rows];
  return '\uFEFF' + allRows.map((r) => r.map(csvEscape).join(';')).join('\r\n');
}

export async function buildExcelBuffer(crawl, type = 'all', options = {}) {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Site Check Ultra';
  workbook.created = new Date();

  const sheetsToAdd = [];
  if (type === 'audit') {
    sheetsToAdd.push(buildAuditSheet(crawl));
  } else if (type === 'headings') {
    sheetsToAdd.push(buildHeadingsSheet(crawl));
  } else if (type === 'links') {
    sheetsToAdd.push(buildLinksSheet(crawl));
  } else if (type === 'redirects') {
    sheetsToAdd.push(buildRedirectsSheet(crawl));
  } else if (type === 'scripts') {
    sheetsToAdd.push(buildScriptsSheet(crawl));
  } else if (type === 'pages') {
    sheetsToAdd.push(buildPagesSheet(crawl, options));
    const matrix = buildIndividualHeadingsMatrixSheet(crawl, options);
    if (!matrix.skip) sheetsToAdd.push(matrix);
  } else {
    sheetsToAdd.push(buildAuditSheet(crawl));
    sheetsToAdd.push(buildPagesSheet(crawl, options));
    const matrix = buildIndividualHeadingsMatrixSheet(crawl, options);
    if (!matrix.skip) sheetsToAdd.push(matrix);
    sheetsToAdd.push(buildHeadingsSheet(crawl));
    const linksSheet = buildLinksSheet(crawl);
    if (linksSheet.rows.length > 0) sheetsToAdd.push(linksSheet);
    const redirectsSheet = buildRedirectsSheet(crawl);
    if (redirectsSheet.rows.length > 0) sheetsToAdd.push(redirectsSheet);
    const scriptsSheet = buildScriptsSheet(crawl);
    if (scriptsSheet.rows.length > 0) sheetsToAdd.push(scriptsSheet);
  }

  for (const s of sheetsToAdd) {
    const ws = workbook.addWorksheet(s.name, {
      views: [{ state: 'frozen', ySplit: 1 }]
    });

    ws.columns = s.headers.map((header) => ({
      header,
      width: header.includes('URL') ? 44 : header.includes('Struktur') ? 54 : header.startsWith('H') && header.length <= 3 ? 30 : Math.max(14, header.length + 5)
    }));

    // Style header row
    const headerRow = ws.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
    headerRow.height = 24;

    for (const r of s.rows) {
      ws.addRow(r.map(excelCellSafe));
    }

    if (s.headers.length > 0) {
      ws.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: s.headers.length }
      };
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function scoreColorHex(score) {
  if (score >= 88) return '#15803d';
  if (score >= 70) return '#2563eb';
  if (score >= 50) return '#b45309';
  return '#b91c1c';
}

export function buildHtmlAuditReport(crawl) {
  ensureCrawlScores(crawl);
  const sum = crawl.auditSummary;
  const host = (crawl.origin || crawl.startUrl || '').replace(/^https?:\/\//i, '');
  const dateStr = new Date(crawl.createdAt || Date.now()).toLocaleString('de-DE');
  const catLabels = { seo: 'SEO', aeo: 'AEO / KI', hygiene: 'Hygiene', speed: 'Speed', mobile: 'Mobile', wcag: 'WCAG 2.2' };

  const catCards = [
    { key: 'seo', title: 'SEO (25 %)', desc: 'Indexierung, Meta-Daten, Canonical, Sitemap, H1, Inhalt', val: sum.categories.seo },
    { key: 'aeo', title: 'AEO / KI (15 %)', desc: 'JSON-LD Schema, H2-Gliederung, Frage-Überschriften, Tiefe', val: sum.categories.aeo },
    { key: 'hygiene', title: 'Hygiene (15 %)', desc: 'H-Hierarchie, Redirect-Ketten, JSON-LD Gültigkeit, Tracking', val: sum.categories.hygiene },
    {
      key: 'speed',
      title: 'Speed (15 %)',
      desc: crawl.pageSpeedSummary
        ? `PageSpeed ${crawl.pageSpeedSummary.mode === 'sample' ? 'Sample' : 'alle Seiten'}: Gesamt ${crawl.pageSpeedSummary.overall} (M ${crawl.pageSpeedSummary.mobile} / D ${crawl.pageSpeedSummary.desktop})`
        : 'PageSpeed Mobile/Desktop bzw. TTFB/HTML/Scripts',
      val: sum.categories.speed
    },
    { key: 'mobile', title: 'Mobile (15 %)', desc: 'Viewport, responsive Bilder, Touch-Icon, Open Graph', val: sum.categories.mobile },
    { key: 'wcag', title: 'WCAG 2.2 (15 %)', desc: 'lang, Alt-Attribute, H-Struktur, Linktexte/Namen, iframe-title, main, tabindex', val: sum.categories.wcag }
  ].map((c) => `
    <div class="cat-card">
      <div class="cat-top"><span>${c.title}</span><strong style="color:${scoreColorHex(c.val)}">${c.val} / 100</strong></div>
      <div class="bar"><div class="bar-fill" style="width:${c.val}%;background:${scoreColorHex(c.val)}"></div></div>
      <div class="cat-desc">${c.desc}</div>
    </div>
  `).join('');

  const topIssueRows = (sum.topIssues || []).map((iss) => `
    <tr>
      <td><span class="badge ${iss.severity}">${iss.severity === 'critical' ? 'Kritisch' : iss.severity === 'warning' ? 'Warnung' : 'Hinweis'}</span></td>
      <td><span class="badge cat">${catLabels[iss.category] || iss.category}</span></td>
      <td><strong>${escHtml(iss.title)}</strong><div class="muted">${escHtml(iss.reason)}</div></td>
      <td class="num"><strong>${iss.count}</strong> (${iss.pct} %)</td>
    </tr>
  `).join('');

  const formatPsCell = (p, kind) => {
    const ps = p.pageSpeed;
    if (!ps) return '–';
    if (ps.measured === false) {
      const n = crawl.pageSpeedSampleSize || crawl.pageSpeedSummary?.sampleCount || 10;
      return `<span class="badge cat">Sample (${n})</span>`;
    }
    const score = kind === 'mobile' ? ps.mobile?.score : kind === 'desktop' ? ps.desktop?.score : ps.overall;
    return score == null ? '–' : String(score);
  };

  const pageRows = [...(crawl.pages || [])]
    .sort((a, b) => (a.audit?.overall ?? 0) - (b.audit?.overall ?? 0))
    .map((p) => {
      const a = p.audit;
      const reasons = (a.issues || []).length
        ? a.issues.map((i) => `<li><span class="badge sm ${i.severity}">${i.category.toUpperCase()} ${i.points}</span> <strong>${escHtml(i.title)}:</strong> ${escHtml(i.reason)}</li>`).join('')
        : '<li class="ok-txt">Alle geprüften Kriterien erfüllt.</li>';
      return `
        <tr>
          <td class="url-cell">
            <div><strong>${escHtml(p.path)}</strong></div>
            <div class="muted small">${escHtml(p.url)}</div>
          </td>
          <td class="num"><span class="score-pill" style="background:${scoreColorHex(a.overall)}">${a.overall} · ${a.grade}</span></td>
          ${['seo', 'aeo', 'hygiene', 'speed', 'mobile', 'wcag'].map((k) => `<td class="num">${a.categories?.[k] ?? 0}</td>`).join('')}
          <td class="num">${formatPsCell(p, 'mobile')}</td>
          <td class="num">${formatPsCell(p, 'desktop')}</td>
          <td class="num">${formatPsCell(p, 'overall')}</td>
          <td><ul class="reason-list">${reasons}</ul></td>
        </tr>
      `;
    }).join('');

  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8" />
<title>Site Check Ultra Audit Report – ${escHtml(host)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif; color: #0f172a; background: #f8fafc; font-size: 13px; line-height: 1.5; padding: 28px; }
  .wrap { max-width: 1180px; margin: 0 auto; }
  .header { display: flex; justify-content: space-between; align-items: center; background: #0f172a; color: #fff; padding: 24px 28px; border-radius: 14px; margin-bottom: 22px; }
  .header h1 { font-size: 22px; margin-bottom: 4px; }
  .header .sub { color: #94a3b8; font-size: 12.5px; }
  .print-btn { background: #2563eb; color: #fff; border: none; border-radius: 8px; padding: 9px 16px; font-weight: 600; cursor: pointer; font-size: 13px; }
  .hero-grid { display: grid; grid-template-columns: 240px 1fr; gap: 18px; margin-bottom: 22px; }
  .score-box { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 22px; text-align: center; display: flex; flex-direction: column; justify-content: center; align-items: center; }
  .score-big { font-size: 48px; font-weight: 800; line-height: 1; }
  .grade-badge { margin-top: 8px; padding: 4px 12px; border-radius: 999px; font-weight: 700; font-size: 13px; color: #fff; }
  .dist { margin-top: 12px; font-size: 11.5px; color: #64748b; }
  .cats-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; }
  .cat-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; }
  .cat-top { display: flex; justify-content: space-between; font-size: 13.5px; margin-bottom: 8px; }
  .bar { height: 7px; background: #e2e8f0; border-radius: 999px; overflow: hidden; margin-bottom: 8px; }
  .bar-fill { height: 100%; border-radius: 999px; }
  .cat-desc { font-size: 11.5px; color: #64748b; }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 20px 22px; margin-bottom: 20px; }
  .card h2 { font-size: 16px; margin-bottom: 12px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { text-align: left; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; padding: 9px 10px; border-bottom: 2px solid #e2e8f0; background: #f8fafc; }
  td { padding: 9px 10px; border-bottom: 1px solid #eef2f6; vertical-align: top; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .muted { color: #64748b; }
  .small { font-size: 11px; }
  .url-cell { max-width: 260px; word-break: break-all; }
  .badge { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 10.5px; font-weight: 700; }
  .badge.sm { font-size: 9.5px; padding: 1px 5px; }
  .badge.critical { background: #fee2e2; color: #b91c1c; }
  .badge.warning { background: #fef3c7; color: #b45309; }
  .badge.info { background: #e0f2fe; color: #0369a1; }
  .badge.cat { background: #f1f5f9; color: #334155; }
  .score-pill { display: inline-block; color: #fff; font-weight: 700; padding: 3px 9px; border-radius: 999px; font-size: 11.5px; }
  .reason-list { margin-left: 14px; display: flex; flex-direction: column; gap: 3px; }
  .ok-txt { color: #15803d; font-weight: 600; list-style: none; margin-left: -14px; }
  @media print { body { background: #fff; padding: 0; } .print-btn { display: none; } .card, .score-box, .cat-card { break-inside: avoid; } }
</style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div>
        <h1>Site Check Ultra Audit Report – ${escHtml(host)}</h1>
        <div class="sub">Erstellt am ${escHtml(dateStr)} · ${sum.totalPages} geprüfte Seiten · Bewertet nach SEO, AEO/KI, Hygiene, Speed, Mobile &amp; WCAG 2.2</div>
      </div>
      <button class="print-btn" onclick="window.print()">Als PDF drucken</button>
    </div>

    ${crawl.pageSpeedSummary ? `
    <div class="card" style="margin-bottom:18px">
      <h2>PageSpeed (${crawl.pageSpeedSummary.mode === 'sample' ? 'Sample' : 'alle Seiten'})</h2>
      <p class="muted" style="margin-bottom:10px">
        ${crawl.pageSpeedSummary.mode === 'sample'
          ? `Sample-Messung: ${crawl.pageSpeedSummary.pageCount || crawl.pageSpeedSummary.sampleCount} von ${crawl.pageSpeedSummary.eligibleCount || '–'} Seiten einzeln gemessen. Nicht gemessene Seiten sind in der Tabelle mit „Sample“ gekennzeichnet.`
          : `Jede HTML-Seite wurde einzeln gemessen (${crawl.pageSpeedSummary.pageCount || crawl.pageSpeedSummary.sampleCount} Seiten).`}
        Gesamt = 60 % Mobile + 40 % Desktop.
      </p>
      <div style="display:flex;gap:18px;flex-wrap:wrap">
        <div><span class="muted">Gesamt</span> <strong style="color:${scoreColorHex(crawl.pageSpeedSummary.overall)}">${crawl.pageSpeedSummary.overall}</strong></div>
        <div><span class="muted">Mobile</span> <strong style="color:${scoreColorHex(crawl.pageSpeedSummary.mobile)}">${crawl.pageSpeedSummary.mobile}</strong></div>
        <div><span class="muted">Desktop</span> <strong style="color:${scoreColorHex(crawl.pageSpeedSummary.desktop)}">${crawl.pageSpeedSummary.desktop}</strong></div>
        ${Number.isFinite(crawl.pageSpeedSummary.mobileImageKb) ? `<div><span class="muted">Bilder geladen M</span> <strong>${crawl.pageSpeedSummary.mobileImageKb} KB</strong></div>` : ''}
        ${Number.isFinite(crawl.pageSpeedSummary.desktopImageKb) ? `<div><span class="muted">Bilder geladen D</span> <strong>${crawl.pageSpeedSummary.desktopImageKb} KB</strong></div>` : ''}
      </div>
      <p class="muted" style="margin-top:8px;font-size:12px">Bild-KB = im Viewport wirklich geladene Dateien (nicht jede srcset-Stufe wie bei SEO-Crawlern).</p>
    </div>` : ''}

    <div class="hero-grid">
      <div class="score-box">
        <div class="muted" style="font-size:11px;font-weight:700;text-transform:uppercase;margin-bottom:6px">Gesamt-Score</div>
        <div class="score-big" style="color:${scoreColorHex(sum.overall)}">${sum.overall}</div>
        <div class="grade-badge" style="background:${scoreColorHex(sum.overall)}">Note ${sum.grade}</div>
        <div class="dist">Exzellent: ${sum.distribution.excellent} · Gut: ${sum.distribution.good} · Mittel: ${sum.distribution.fair} · Kritisch: ${sum.distribution.critical}</div>
      </div>
      <div class="cats-grid">${catCards}</div>
    </div>

    <div class="card">
      <h2>Priorisierte Handlungsempfehlungen (Top-Probleme)</h2>
      <table>
        <thead><tr><th>Priorität</th><th>Bereich</th><th>Problem &amp; Begründung</th><th class="num">Betroffene Seiten</th></tr></thead>
        <tbody>${topIssueRows || '<tr><td colspan="4" class="ok-txt">Keine relevanten Probleme gefunden!</td></tr>'}</tbody>
      </table>
    </div>

    <div class="card">
      <h2>Detail-Auswertung aller ${sum.totalPages} Seiten (schwächste zuerst)</h2>
      <table>
        <thead><tr><th>Seite</th><th class="num">Score</th><th class="num">SEO</th><th class="num">AEO</th><th class="num">Hygiene</th><th class="num">Speed</th><th class="num">Mobile</th><th class="num">WCAG 2.2</th><th class="num">PS Mobile</th><th class="num">PS Desktop</th><th class="num">PS Gesamt</th><th>Begründung im Detail</th></tr></thead>
        <tbody>${pageRows}</tbody>
      </table>
    </div>
  </div>
</body>
</html>`;
}
