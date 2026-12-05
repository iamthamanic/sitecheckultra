const AEO_SCHEMA_TYPES = new Set([
  'FAQPage',
  'HowTo',
  'QAPage',
  'Service',
  'Product',
  'LocalBusiness',
  'Organization',
  'Article',
  'NewsArticle',
  'BlogPosting',
  'BreadcrumbList',
  'Review',
  'AggregateRating',
  'WebPage'
]);

const QUESTION_HEADING_REGEX = /(\?$|^(wie|was|warum|wann|wo|wer|welche[rs]?|kosten|preis|faq|häufige fragen|anleitung|schritt)\b)/i;

// Score categories & weights (must sum up to 1.0)
export const SCORE_CATEGORIES = {
  seo: 0.25,      // SEO (25 %)
  aeo: 0.15,      // AEO / KI (15 %)
  hygiene: 0.15,  // Hygiene (15 %)
  speed: 0.15,    // Geschwindigkeit (15 %)
  mobile: 0.15,   // Mobile Optimierung (15 %)
  wcag: 0.15      // WCAG 2.2 Barrierefreiheit (15 %)
};

function clamp(n, min = 0, max = 100) {
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function scoreToGrade(score) {
  if (score >= 95) return 'A+';
  if (score >= 88) return 'A';
  if (score >= 76) return 'B';
  if (score >= 62) return 'C';
  if (score >= 45) return 'D';
  return 'F';
}

// Shared category bookkeeping: creates the 6-category score tracker
function createCategoryTracker() {
  const scores = { seo: 100, aeo: 100, hygiene: 100, speed: 100, mobile: 100, wcag: 100 };
  const issues = [];
  let passedCount = 0;

  const addIssue = (category, severity, points, code, title, reason) => {
    issues.push({ category, severity, points, code, title, reason });
    if (category in scores) scores[category] += points;
  };
  const pass = () => { passedCount += 1; };

  return { scores, issues, addIssue, pass, getPassedCount: () => passedCount };
}

export function scorePage(page) {
  if (!page) return null;

  // Hard failure if page could not be fetched or returned 4xx/5xx
  if (page.error || page.status === 0 || page.status >= 400) {
    const label = page.error || (page.status ? `HTTP ${page.status}` : 'Verbindungsfehler');
    const issue = {
      category: 'seo',
      severity: 'critical',
      points: -100,
      code: 'http_error',
      title: `Seite nicht crawlbar (${label})`,
      reason: `Die URL konnte nicht als HTML-Seite geladen werden: ${label}. Suchmaschinen und Nutzer erhalten keinen gültigen Inhalt.`
    };
    return {
      overall: 0,
      grade: 'F',
      categories: { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0 },
      summary: issue.title,
      issues: [issue],
      passedCount: 0,
      warningCount: 0,
      criticalCount: 1
    };
  }

  const t = createCategoryTracker();
  const { addIssue, pass } = t;

  const isRedirect = Boolean(page.hasRedirect);
  const counts = page.headingCounts || { h1: 0, h2: 0, h3: 0, total: 0 };
  const hIssues = page.headingIssues || {};
  const headings = page.headings || [];

  /* ==================== 1. SEO (25 %) ==================== */
  if (isRedirect) {
    addIssue('seo', 'warning', -12, 'page_redirect', `Weiterleitung (${page.redirectStatus})`, `Die URL leitet per ${page.redirectStatus} auf ${page.redirectTarget || 'ein anderes Ziel'} weiter.`);
  } else {
    pass();
  }

  if (page.blockedByRobotsTxt) {
    addIssue('seo', 'critical', -35, 'robots_blocked', 'In robots.txt blockiert', `Pfad wird durch robots.txt (${page.robotsDisallowRule || 'Disallow'}) für Crawler gesperrt.`);
  } else {
    pass();
  }

  if (!page.indexable) {
    addIssue('seo', 'info', -8, 'noindex', 'Auf Noindex gesetzt', 'Die Seite ist per Meta-Robots/Header auf noindex gesetzt und erscheint nicht im Google-Index.');
  } else {
    pass();
  }

  // Meta Title
  if (!page.title || page.titleLength === 0) {
    addIssue('seo', 'critical', -20, 'missing_title', 'Meta Title fehlt', 'Ohne <title> fehlt das wichtigste Ranking- und Snippet-Element in den Suchergebnissen.');
  } else if (page.titleLength < 25) {
    addIssue('seo', 'warning', -8, 'short_title', `Meta Title zu kurz (${page.titleLength} Z.)`, 'Empfohlen sind 30–60 Zeichen, um relevante Keywords sauber abzudecken.');
  } else if (page.titleLength > 65) {
    addIssue('seo', 'warning', -6, 'long_title', `Meta Title zu lang (${page.titleLength} Z.)`, 'Titel über 65 Zeichen werden in den Google-Suchergebnissen oft abgeschnitten.');
  } else {
    pass();
  }

  // Meta Description
  if (!page.metaDescription || page.metaDescriptionLength === 0) {
    addIssue('seo', 'warning', -12, 'missing_desc', 'Meta Description fehlt', 'Ohne Meta Description wählt Google beliebige Textausschnitte als Snippet.');
  } else if (page.metaDescriptionLength < 70) {
    addIssue('seo', 'warning', -5, 'short_desc', `Meta Description kurz (${page.metaDescriptionLength} Z.)`, 'Ideal sind 120–160 Zeichen für eine überzeugende Vorschau.');
  } else if (page.metaDescriptionLength > 165) {
    addIssue('seo', 'info', -4, 'long_desc', `Meta Description lang (${page.metaDescriptionLength} Z.)`, 'Über 165 Zeichen wird der Text im Suchergebnis meist gekürzt.');
  } else {
    pass();
  }

  // Canonical
  if (page.canonicalType === 'none') {
    addIssue('seo', 'warning', -10, 'missing_canonical', 'Kein Canonical-Tag', 'Ein Self-Canonical schützt vor Duplicate Content (z. B. durch Parameter oder Trailing Slashes).');
  } else if (page.canonicalType === 'other') {
    addIssue('seo', 'info', -5, 'other_canonical', 'Abweichendes Canonical', `Canonical verweist auf eine andere URL (${page.canonical}).`);
  } else {
    pass();
  }

  // Sitemap & lastmod (only penalize indexable non-redirect pages)
  if (page.indexable && !isRedirect) {
    if (!page.inSitemap) {
      addIssue('seo', 'warning', -10, 'not_in_sitemap', 'Nicht in Sitemap', 'Indexierbare Seiten sollten in der sitemap.xml stehen, damit Suchmaschinen sie schnell erfassen.');
    } else if (!page.sitemapLastmod) {
      addIssue('seo', 'info', -3, 'missing_lastmod', 'Kein <lastmod> in Sitemap', 'Mit einem <lastmod>-Datum erkennen Crawler sofort, wann Inhalte aktualisiert wurden.');
    } else {
      pass();
    }
  }

  // H1 Presence
  if (hIssues.missingH1 || counts.h1 === 0) {
    addIssue('seo', 'critical', -18, 'missing_h1', 'Keine H1-Überschrift', 'Jede Seite benötigt genau eine eindeutige H1 für das Hauptthema.');
  } else {
    pass();
  }

  // Word count
  if ((page.wordCount || 0) < 60) {
    addIssue('seo', 'warning', -12, 'very_thin_content', `Sehr wenig Text (${page.wordCount || 0} Wörter)`, 'Seiten mit unter 60 Wörtern gelten oft als Thin Content.');
  } else if ((page.wordCount || 0) < 180) {
    addIssue('seo', 'info', -5, 'thin_content', `Wenig Text (${page.wordCount || 0} Wörter)`, 'Mehr kontextreicher Text stärkt die thematische Relevanz.');
  } else {
    pass();
  }

  /* ==================== 2. AEO / KI-OPTIMIERUNG (15 %) ==================== */
  const schemaTypes = page.schemaTypes || [];
  const hasValidSchema = (page.schemas || []).some((s) => s.valid);
  const hasAeoSchema = schemaTypes.some((t) => AEO_SCHEMA_TYPES.has(t));

  if (!hasValidSchema || schemaTypes.length === 0) {
    addIssue('aeo', 'warning', -28, 'no_schema', 'Kein JSON-LD Schema', 'Strukturierte Daten (z. B. FAQPage, LocalBusiness, Service, Organization) helfen KI-Systemen (ChatGPT, Perplexity, Google AI Overviews), Fakten sicher zuzuordnen.');
  } else if (!hasAeoSchema) {
    addIssue('aeo', 'info', -10, 'basic_schema', 'Nur Basis-Schema', `Vorhanden: ${schemaTypes.join(', ')}. Spezifische Typen wie FAQPage, Service oder LocalBusiness erhöhen die AEO-Sichtbarkeit.`);
  } else {
    pass();
  }

  // Semantic H2+ sub-structure for chunk extraction
  if ((counts.h2 || 0) === 0) {
    addIssue('aeo', 'warning', -20, 'no_h2_structure', 'Keine H2-Gliederung', 'Ohne H2-Abschnitte können Antwortmaschinen den Inhalt schlechter in zitierbare Themenblöcke zerlegen.');
  } else {
    pass();
  }

  // Question / Direct-Answer headings
  const hasQuestionHeading = headings.some((h) => h.level >= 2 && QUESTION_HEADING_REGEX.test(h.text || ''));
  if (!hasQuestionHeading) {
    addIssue('aeo', 'info', -12, 'no_question_headings', 'Keine Frage-/FAQ-Überschriften', 'H2/H3-Überschriften als konkrete Nutzerfragen (z. B. „Was kostet…?" / „Wie funktioniert…?") steigern die Chance auf KI-Zitate deutlich.');
  } else {
    pass();
  }

  // Substantive answerable text
  if ((page.wordCount || 0) < 250) {
    addIssue('aeo', 'warning', -16, 'low_aeo_depth', `Geringe Inhaltstiefe (${page.wordCount || 0} Wörter)`, 'Für KI-Antworten sind mindestens ~250 Wörter mit klaren Fakten, Preisen oder Erklärungen ideal.');
  } else {
    pass();
  }

  // Summary via Meta Description
  if (!page.metaDescription) {
    addIssue('aeo', 'info', -8, 'aeo_no_summary', 'Keine Zusammenfassung (Meta Description)', 'Eine prägnante Meta Description dient oft als Kurzantwort.');
  } else {
    pass();
  }

  /* ==================== 3. HYGIENE & STRUKTUR (15 %) ==================== */
  if (hIssues.multipleH1) {
    addIssue('hygiene', 'warning', -14, 'multiple_h1', `Mehrere H1 (${counts.h1}×)`, 'Pro Seite sollte möglichst nur eine einzige H1 verwendet werden.');
  } else {
    pass();
  }

  if ((hIssues.skippedLevels?.length || 0) > 0) {
    const jumps = hIssues.skippedLevels.slice(0, 3).map((s) => `${s.from}→${s.to}`).join(', ');
    addIssue('hygiene', 'warning', -12, 'skipped_h_levels', `Übersprungene H-Ebenen (${jumps})`, 'Eine lückenlose Hierarchie (H1 → H2 → H3) verbessert Semantik und Verständlichkeit.');
  } else {
    pass();
  }

  if (hIssues.firstNotH1 && !hIssues.missingH1) {
    addIssue('hygiene', 'info', -6, 'first_not_h1', 'Erste Überschrift ist nicht H1', `Die Seite beginnt mit ${headings[0]?.tag || 'H2'} statt mit H1.`);
  }

  // Broken links (if link check ran)
  if ((page.brokenLinksCount || 0) > 0) {
    addIssue('hygiene', 'critical', -22, 'broken_links', `${page.brokenLinksCount} defekte Links`, 'Defekte ausgehende oder interne Links verschlechtern Nutzererlebnis und Crawl-Qualität.');
  }

  // Redirect chains
  if ((page.redirectChain?.length || 0) > 1) {
    addIssue('hygiene', 'warning', -14, 'redirect_chain', `Redirect-Kette (${page.redirectChain.length} Hops)`, 'Mehrfache Weiterleitungen kosten Ladezeit und Link-Power – direkt auf das Endziel weiterleiten.');
  }

  // Invalid JSON-LD
  const invalidSchemas = (page.schemas || []).filter((s) => !s.valid).length;
  if (invalidSchemas > 0) {
    addIssue('hygiene', 'critical', -18, 'invalid_jsonld', `${invalidSchemas} fehlerhafte JSON-LD Blöcke`, 'Syntaxfehler im JSON-LD verhindern, dass Google & KI-Systeme das Schema lesen können.');
  }

  // URL hygiene
  if ((page.url || '').length > 115) {
    addIssue('hygiene', 'info', -5, 'long_url', `Sehr lange URL (${page.url.length} Z.)`, 'Kurze, sprechende URLs sind benutzerfreundlicher und besser teilbar.');
  }

  // Tracking / Messung aktiv? (ehem. Technik-Kategorie)
  if (!page.tracking?.hasAnyTracking) {
    addIssue('hygiene', 'info', -12, 'no_tracking', 'Kein Tracking erkannt', 'Kein konfiguriertes Tracking-/Analytics-Script gefunden – nach Relaunch prüfen, ob Messung aktiv sein soll.');
  } else {
    pass();
  }

  /* ==================== 4. GESCHWINDIGKEIT (15 %) ==================== */
  // PageSpeed Mobile/Desktop (lokal gemessen) hat Vorrang vor TTFB-Heuristik
  if (page.pageSpeed && Number.isFinite(page.pageSpeed.overall)) {
    const ps = page.pageSpeed;
    const overall = clamp(ps.overall);
    const mobile = Number.isFinite(ps.mobile?.score) ? clamp(ps.mobile.score) : null;
    const desktop = Number.isFinite(ps.desktop?.score) ? clamp(ps.desktop.score) : null;
    t.scores.speed = overall;
    if (mobile != null && mobile < 50) {
      addIssue('speed', 'critical', 0, 'pagespeed_mobile_low', `PageSpeed Mobile niedrig (${mobile})`, `Mobile Score ${mobile}/100 – LCP/FCP und Last optimieren (60 % Gewichtung im Gesamtscore).`);
    } else if (mobile != null && mobile < 75) {
      addIssue('speed', 'warning', 0, 'pagespeed_mobile_mid', `PageSpeed Mobile ausbaufähig (${mobile})`, `Mobile Score ${mobile}/100 – Core Web Vitals prüfen.`);
    } else if (mobile != null) {
      pass();
    }
    if (desktop != null && desktop < 50) {
      addIssue('speed', 'warning', 0, 'pagespeed_desktop_low', `PageSpeed Desktop niedrig (${desktop})`, `Desktop Score ${desktop}/100 (40 % Gewichtung).`);
    } else if (desktop != null && desktop < 75) {
      addIssue('speed', 'info', 0, 'pagespeed_desktop_mid', `PageSpeed Desktop ausbaufähig (${desktop})`, `Desktop Score ${desktop}/100.`);
    } else if (desktop != null) {
      pass();
    }
    addIssue(
      'speed',
      'info',
      0,
      'pagespeed_combined',
      `PageSpeed Gesamt ${overall} (M ${mobile ?? '–'} / D ${desktop ?? '–'})`,
      'Gesamtscore = 60 % Mobile + 40 % Desktop aus lokaler Performance-Messung.'
    );

    // Image weight = transferred bytes for this viewport (not every srcset candidate)
    const mobileImgKb = Number(ps.mobile?.imageKbTotal);
    const desktopImgKb = Number(ps.desktop?.imageKbTotal);
    const mobileHeavy = Array.isArray(ps.mobile?.heavyImages) ? ps.mobile.heavyImages.length : 0;
    if (Number.isFinite(mobileImgKb)) {
      if (mobileImgKb > 1500) {
        addIssue(
          'speed',
          'warning',
          0,
          'heavy_images_mobile',
          `Viele Bild-Bytes auf Mobile (${mobileImgKb} KB geladen)`,
          'Summe der im Mobile-Viewport wirklich geladenen Bilder. srcset-Stufen, die nicht geladen werden, zählen nicht – PageSpeed Insights Mobile prüfen.'
        );
      } else if (mobileImgKb > 1000) {
        addIssue(
          'speed',
          'info',
          0,
          'heavy_images_mobile',
          `Bild-Last Mobile ausbaufähig (${mobileImgKb} KB geladen)`,
          'Geladene Bild-Bytes im Mobile-Viewport (nicht das srcset-Inventar). Ziel oft unter ~1 MB Bildpayload.'
        );
      } else {
        pass();
      }
    }
    if (mobileHeavy > 0) {
      addIssue(
        'speed',
        'info',
        0,
        'heavy_image_files_mobile',
        `${mobileHeavy} geladene Mobile-Bilder ≥100 KB`,
        'Nur Dateien, die der Mobile-Viewport tatsächlich angefordert hat – große Desktop-srcset-Stufen erscheinen hier nicht, wenn sie nicht geladen wurden.'
      );
    }
    if (Number.isFinite(desktopImgKb) && desktopImgKb > 2500) {
      addIssue(
        'speed',
        'info',
        0,
        'heavy_images_desktop',
        `Hohe Bild-Last Desktop (${desktopImgKb} KB geladen)`,
        'Große Desktop-Stufen können bewusst scharf bleiben; kritisch ist vor allem die Mobile-Last.'
      );
    }
  } else {
    const rt = page.responseTimeMs || 0;
    if (rt > 2500) {
      addIssue('speed', 'critical', -35, 'very_slow_ttfb', `Sehr langsame Antwortzeit (${rt} ms)`, 'Antwortzeiten über 2,5 Sekunden schaden Core Web Vitals und Absprungrate.');
    } else if (rt > 1200) {
      addIssue('speed', 'warning', -18, 'slow_ttfb', `Langsame Antwortzeit (${rt} ms)`, 'Ideal sind unter 500 ms Antwortzeit (Server-Caching / CDN prüfen).');
    } else if (rt > 600) {
      addIssue('speed', 'info', -6, 'moderate_ttfb', `Antwortzeit ausbaufähig (${rt} ms)`, 'Unter 500 ms ist optimal für schnelles Crawling und UX.');
    } else {
      pass();
    }

    // HTML response size (page weight proxy)
    const sizeKb = Math.round((page.contentSizeBytes || 0) / 1024);
    if (sizeKb > 1000) {
      addIssue('speed', 'critical', -25, 'huge_html', `Sehr großes HTML (${sizeKb} KB)`, 'HTML-Dokumente über 1 MB verlangsamen Parsing und First Paint drastisch – Inhalte aufteilen oder komprimieren.');
    } else if (sizeKb > 500) {
      addIssue('speed', 'warning', -14, 'large_html', `Großes HTML (${sizeKb} KB)`, 'HTML über 500 KB bremst mobile Geräte beim Parsing – DOM-Größe reduzieren.');
    } else if (sizeKb > 250) {
      addIssue('speed', 'info', -6, 'heavy_html', `Umfangreiches HTML (${sizeKb} KB)`, 'Als Richtwert gilt: möglichst unter 250 KB HTML pro Seite.');
    } else {
      pass();
    }

    // External scripts load
    const scriptCount = (page.externalScripts || []).length;
    if (scriptCount > 25) {
      addIssue('speed', 'warning', -20, 'too_many_scripts', `${scriptCount} externe Scripts`, 'Sehr viele externe Scripts blockieren Rendering und verursachen Netzwerk-Overhead.');
    } else if (scriptCount > 15) {
      addIssue('speed', 'info', -8, 'many_scripts', `${scriptCount} externe Scripts`, 'Unnötige Third-Party-Scripts verzögern First Input Delay und Load-Zeit.');
    } else {
      pass();
    }

    // Rendered with JS fallback = slow hybrid page hint
    if (page.renderedWithJs) {
      addIssue('speed', 'info', -5, 'js_render_needed', 'Inhalt erst per JavaScript gerendert', 'Der Hauptinhalt war erst nach JS-Ausführung sichtbar – Server-Rendering oder Static Generation wäre schneller.');
    }
  }

  // HTML image inventory sizes (every page, independent of PageSpeed sample)
  const inventoryHeavy = Number(page.imagesHeavyCount) || 0;
  if (inventoryHeavy > 0) {
    const knownKb = Number(page.imagesKbTotal) || 0;
    addIssue(
      'speed',
      inventoryHeavy >= 3 ? 'warning' : 'info',
      inventoryHeavy >= 3 ? -8 : 0,
      'heavy_image_files',
      `${inventoryHeavy} Bilder ≥100 KB im HTML-Inventar${knownKb ? ` (Summe ${knownKb} KB)` : ''}`,
      'Dateigrößen der im HTML referenzierten Bilder (src/srcset) – nicht nur Viewport-Loads. Große Dateien komprimieren oder moderne Formate (WebP/AVIF) nutzen.'
    );
  }

  /* ==================== 5. MOBILE OPTIMIERUNG (15 %) ==================== */
  if (page.viewport) {
    pass();
  } else {
    addIssue('mobile', 'critical', -25, 'missing_viewport', 'Mobile Viewport-Tag fehlt', 'Ohne <meta name="viewport"> skaliert die Seite auf Smartphones falsch – Google bewertet mobile Darstellung schlecht.');
  }

  // Responsive images via srcset / picture
  const imgCount = page.imageCount || 0;
  const srcsetCount = page.srcsetImgCount || 0;
  if (imgCount >= 3 && srcsetCount === 0) {
    addIssue('mobile', 'info', -10, 'no_resp_images', 'Keine responsive Bilder (srcset)', 'Ohne srcset/picture lädt die Seite die gleichen großen Bilder auf jedem Gerät – mobile Datenvolumen & Ladezeit leiden.');
  } else {
    pass();
  }

  // Apple Touch Icon (mobile bookmark & home-screen icon)
  if (!page.appleTouchIcon) {
    addIssue('mobile', 'info', -5, 'no_touch_icon', 'Kein Apple-Touch-Icon', 'Für „Zum Startbildschirm" und App-Booklets fehlt das apple-touch-icon-Link-Tag.');
  } else {
    pass();
  }

  // Open Graph (mobile sharing previews)
  const ogMissing = [];
  if (!page.og?.title) ogMissing.push('og:title');
  if (!page.og?.description) ogMissing.push('og:description');
  if (!page.og?.image) ogMissing.push('og:image');
  if (ogMissing.length === 3) {
    addIssue('mobile', 'warning', -16, 'missing_og', 'Open Graph Tags fehlen', 'Ohne og:title, og:description und og:image sehen Links beim Teilen (WhatsApp, LinkedIn etc.) unattraktiv aus.');
  } else if (ogMissing.length > 0) {
    addIssue('mobile', 'info', -7, 'partial_og', `Open Graph unvollständig (${ogMissing.join(', ')})`, 'Für saubere Link-Vorschauen alle drei OG-Tags setzen.');
  } else {
    pass();
  }

  /* ==================== 6. WCAG 2.2 BARRIEREFREIHEIT (15 %) ==================== */
  // Language of Page (WCAG 2.2 SC 3.1.1)
  if (!page.lang) {
    addIssue('wcag', 'critical', -25, 'missing_lang', 'HTML lang-Attribut fehlt', 'Ohne <html lang="…"> können Screenreader die Seitensprache nicht korrekt bestimmen (WCAG 2.2 SC 3.1.1 Language of Page).');
  } else {
    pass();
  }

  // Non-text Content (WCAG 2.2 SC 1.1.1)
  const missingAlt = page.imagesMissingAltCount || 0;
  if (imgCount > 0 && missingAlt > 0) {
    const ratio = missingAlt / imgCount;
    const penalty = ratio > 0.5 ? -30 : ratio > 0.2 ? -18 : -8;
    addIssue('wcag', ratio > 0.5 ? 'critical' : ratio > 0.2 ? 'warning' : 'info', penalty, 'missing_alt', `${missingAlt} von ${imgCount} Bildern ohne Alt-Attribut`, 'Inhaltliche Bilder brauchen ein alt-Attribut (WCAG 2.2 SC 1.1.1 Non-text Content). Dekorative Bilder mit alt="" sind korrekt und werden nicht beanstandet.');
  } else if (imgCount > 0) {
    pass();
  }

  // Info and Relationships – empty headings (WCAG 2.2 SC 1.3.1)
  if ((hIssues.emptyCount || 0) > 0) {
    addIssue('wcag', 'warning', -12, 'empty_headings', `${hIssues.emptyCount} leere H-Tags`, 'Leere Überschriften-Tags erscheinen als Sprünge ohne Inhalt in der Screenreader-Navigation (WCAG 2.2 SC 1.3.1 Info and Relationships).');
  } else {
    pass();
  }

  // Link Purpose (In Context) – generic link texts (WCAG 2.2 SC 2.4.4)
  const genericLinks = page.genericLinkTextCount || 0;
  if (genericLinks >= 5) {
    addIssue('wcag', 'warning', -14, 'generic_link_text', `${genericLinks} nichtssagende Linktexte`, 'Linktexte wie „hier", „mehr" oder „weiterlesen" verraten Screenreader-Nutzern nicht das Ziel (WCAG 2.2 SC 2.4.4 Link Purpose).');
  } else if (genericLinks > 0) {
    addIssue('wcag', 'info', -6, 'generic_link_text', `${genericLinks} nichtssagende Linktexte`, 'Prägnante Linktexte (z. B. „Preise vergleichen" statt „hier") verbessern Orientierung (WCAG 2.2 SC 2.4.4).');
  } else {
    pass();
  }

  // Heading hierarchy skipped levels (WCAG 2.2 SC 1.3.1)
  if ((hIssues.skippedLevels?.length || 0) > 0) {
    addIssue('wcag', 'info', -6, 'wcag_h_levels', 'Übersprungene H-Ebenen', 'Lückenlose Überschriften-Hierarchien erleichtern die Navigation per Screenreader (WCAG 2.2 SC 1.3.1).');
  }

  // Empty accessible name on links (WCAG 2.2 SC 2.4.4 / 4.1.2)
  const emptyLinks = page.emptyAccessibleLinkCount || 0;
  if (emptyLinks >= 3) {
    addIssue('wcag', 'warning', -12, 'empty_link_name', `${emptyLinks} Links ohne zugänglichen Namen`, 'Links ohne Text, aria-label oder Bild-Alt haben keinen erkennbaren Zweck (WCAG 2.2 SC 2.4.4 / 4.1.2 Name, Role, Value).');
  } else if (emptyLinks > 0) {
    addIssue('wcag', 'info', -5, 'empty_link_name', `${emptyLinks} Links ohne zugänglichen Namen`, 'Jeder Link braucht einen zugänglichen Namen (Text, aria-label oder Bild-Alt) – WCAG 2.2 SC 2.4.4 / 4.1.2.');
  } else {
    pass();
  }

  // iframe / frame without accessible name (WCAG 2.2 SC 4.1.2)
  const iframeNoTitle = page.iframeMissingTitleCount || 0;
  if (iframeNoTitle > 0) {
    addIssue('wcag', 'warning', -10, 'iframe_missing_title', `${iframeNoTitle} iframe(s) ohne title`, 'Eingebettete Frames brauchen ein title- oder aria-label-Attribut, damit Screenreader den Zweck nennen können (WCAG 2.2 SC 4.1.2).');
  } else {
    pass();
  }

  // Positive tabindex risks unpredictable focus order (WCAG 2.2 SC 2.4.3)
  const posTab = page.positiveTabindexCount || 0;
  if (posTab > 0) {
    addIssue('wcag', 'info', -5, 'positive_tabindex', `${posTab}× tabindex > 0`, 'Positive tabindex-Werte können die natürliche Tastatur-Reihenfolge stören (WCAG 2.2 SC 2.4.3 Focus Order). Bevorzugt tabindex="0" oder die DOM-Reihenfolge nutzen.');
  } else {
    pass();
  }

  // Main landmark supports structure / bypass blocks (WCAG 2.2 SC 1.3.1 / 2.4.1)
  if (!page.hasMainLandmark) {
    addIssue('wcag', 'info', -5, 'missing_main', 'Kein main-Landmark', 'Ein <main>-Bereich (oder role="main") markiert den Hauptinhalt und erleichtert Sprungnavigation (WCAG 2.2 SC 1.3.1 / 2.4.1 Bypass Blocks).');
  } else {
    pass();
  }

  const categories = {
    seo: clamp(t.scores.seo),
    aeo: clamp(t.scores.aeo),
    hygiene: clamp(t.scores.hygiene),
    speed: clamp(t.scores.speed),
    mobile: clamp(t.scores.mobile),
    wcag: clamp(t.scores.wcag)
  };

  // Weighted overall score
  let weighted = 0;
  for (const [key, weight] of Object.entries(SCORE_CATEGORIES)) {
    weighted += categories[key] * weight;
  }
  const overall = clamp(weighted);
  const grade = scoreToGrade(overall);

  // Sort issues by severity & point impact
  const sevRank = { critical: 0, warning: 1, info: 2 };
  t.issues.sort((a, b) => (sevRank[a.severity] - sevRank[b.severity]) || (a.points - b.points));

  const criticalCount = t.issues.filter((i) => i.severity === 'critical').length;
  const warningCount = t.issues.filter((i) => i.severity === 'warning').length;

  const summary = t.issues.length === 0
    ? 'Alle geprüften SEO-, AEO-, Hygiene-, Speed-, Mobile- und WCAG 2.2-Kriterien erfüllt.'
    : t.issues.slice(0, 3).map((i) => i.title).join(' · ') + (t.issues.length > 3 ? ` (+${t.issues.length - 3} weitere)` : '');

  return {
    overall,
    grade,
    categories,
    summary,
    issues: t.issues,
    passedCount: t.getPassedCount(),
    warningCount,
    criticalCount
  };
}

// Re-scores pages when their stored audit is missing or from an older category model
export function ensureCrawlScores(crawl) {
  if (!crawl || !Array.isArray(crawl.pages)) return crawl;
  let rescored = false;
  for (let i = 0; i < crawl.pages.length; i++) {
    const a = crawl.pages[i].audit;
    if (!a || !a.categories || typeof a.categories.speed !== 'number') {
      crawl.pages[i].audit = scorePage(crawl.pages[i]);
      rescored = true;
    }
  }
  if (rescored || !crawl.auditSummary || crawl.auditSummary.totalPages !== crawl.pages.length) {
    crawl.auditSummary = summarizeCrawlAudit(crawl);
  }
  return crawl;
}

const EMPTY_CATEGORIES = { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0 };

export function summarizeCrawlAudit(crawl) {
  const pages = crawl?.pages || [];
  if (!pages.length) {
    return {
      totalPages: 0,
      overall: 0,
      grade: '–',
      categories: { ...EMPTY_CATEGORIES },
      distribution: { excellent: 0, good: 0, fair: 0, critical: 0 },
      topIssues: [],
      weakestPages: []
    };
  }

  const sums = { seo: 0, aeo: 0, hygiene: 0, speed: 0, mobile: 0, wcag: 0 };
  let sumOverall = 0;
  const distribution = { excellent: 0, good: 0, fair: 0, critical: 0 };
  const issueAgg = new Map();

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const a = p.audit || scorePage(p);
    // Normalize categories so crawls from older versions display correctly
    a.categories = { ...EMPTY_CATEGORIES, ...(a.categories || {}) };
    p.audit = a;

    sumOverall += a.overall;
    for (const key of Object.keys(sums)) sums[key] += a.categories[key];

    if (a.overall >= 90) distribution.excellent += 1;
    else if (a.overall >= 75) distribution.good += 1;
    else if (a.overall >= 50) distribution.fair += 1;
    else distribution.critical += 1;

    for (let j = 0; j < a.issues.length; j++) {
      const iss = a.issues[j];
      let agg = issueAgg.get(iss.code);
      if (!agg) {
        agg = {
          code: iss.code,
          category: iss.category,
          severity: iss.severity,
          title: iss.title.replace(/\s*\([^)]*\)$/, ''),
          reason: iss.reason,
          count: 0,
          impactSum: 0,
          samplePaths: []
        };
        issueAgg.set(iss.code, agg);
      }
      agg.count += 1;
      agg.impactSum += Math.abs(iss.points);
      if (agg.samplePaths.length < 5) agg.samplePaths.push(p.path);
    }
  }

  const n = pages.length;
  const categories = {};
  for (const key of Object.keys(sums)) categories[key] = clamp(sums[key] / n);
  const overall = clamp(sumOverall / n);

  const sevRank = { critical: 0, warning: 1, info: 2 };
  const topIssues = [...issueAgg.values()]
    .map((x) => ({ ...x, pct: Math.round((x.count / n) * 100) }))
    .sort((a, b) => (sevRank[a.severity] - sevRank[b.severity]) || (b.impactSum - a.impactSum))
    .slice(0, 15);

  const weakestPages = [...pages]
    .sort((a, b) => (a.audit.overall - b.audit.overall) || (b.audit.criticalCount - a.audit.criticalCount))
    .slice(0, 20)
    .map((p) => ({
      url: p.url,
      path: p.path,
      status: p.status,
      overall: p.audit.overall,
      grade: p.audit.grade,
      categories: p.audit.categories,
      summary: p.audit.summary
    }));

  return {
    totalPages: n,
    overall,
    grade: scoreToGrade(overall),
    categories,
    distribution,
    topIssues,
    weakestPages
  };
}
