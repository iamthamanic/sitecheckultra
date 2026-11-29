// Branding discovery: lib/branding.js. Resolves stored page icons or site logos for old crawls.
import { analyzePage, fetchWithRedirects } from './analyzer.js';
import { saveCrawl } from './store.js';

export async function discoverSiteAssets(crawl) {
  if (!crawl || !Array.isArray(crawl.pages)) return { siteIcon: null, siteLogo: null };
  const storedPage = crawl.pages.find((page) => page.siteIcon || page.siteLogo);
  let siteIcon = crawl.siteIcon || storedPage?.siteIcon || null;
  let siteLogo = crawl.siteLogo || storedPage?.siteLogo || null;

  // Backfill legacy crawls once; use the already saved homepage HTML asset metadata when possible.
  if (!siteIcon && !siteLogo && crawl.origin) {
    try {
      const fetched = await fetchWithRedirects(crawl.origin, null, 4500);
      if (!fetched.error && fetched.finalStatus >= 200 && fetched.finalStatus < 400 && fetched.html) {
        const parsed = analyzePage({ ...fetched, origin: crawl.origin });
        siteIcon = parsed.siteIcon || null;
        siteLogo = parsed.siteLogo || null;
      }
    } catch {
      // UI uses the initial letter when the website is unreachable or has no logo.
    }
  }

  if ((siteIcon && siteIcon !== crawl.siteIcon) || (siteLogo && siteLogo !== crawl.siteLogo)) {
    crawl.siteIcon = siteIcon;
    crawl.siteLogo = siteLogo;
    await saveCrawl(crawl);
  }
  return { siteIcon, siteLogo };
}
