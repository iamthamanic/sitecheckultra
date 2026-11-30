import fs from 'node:fs';

const CANDIDATE_BROWSERS = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium'
].filter(Boolean);

export function findLocalBrowserPath() {
  for (const p of CANDIDATE_BROWSERS) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  return null;
}

export class JsRenderer {
  constructor(auth = null) {
    this.auth = auth;
    this.browser = null;
    this.context = null;
    this.executablePath = findLocalBrowserPath();
  }

  /** Optional: Playwright-Cookies aus Login-Session (vor init setzen). */
  setCookies(cookies) {
    this.pendingCookies = Array.isArray(cookies) ? cookies : [];
  }

  isAvailable() {
    return Boolean(this.executablePath);
  }

  async init() {
    if (this.browser) return;
    if (!this.executablePath) {
      throw new Error('Kein lokaler Chrome/Chromium-Browser gefunden. Bitte Chrome installieren oder CHROME_PATH setzen.');
    }
    const { chromium } = await import('playwright-core');
    this.browser = await chromium.launch({
      executablePath: this.executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
    });
    const contextOptions = {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 RelaunchChecker/1.0',
      locale: 'de-DE',
      ignoreHTTPSErrors: true
    };
    if (this.auth && (this.auth.username || this.auth.password)) {
      contextOptions.httpCredentials = {
        username: this.auth.username || '',
        password: this.auth.password || ''
      };
    }
    this.context = await this.browser.newContext(contextOptions);
    if (this.pendingCookies?.length) {
      await this.context.addCookies(this.pendingCookies).catch(() => {});
    }
  }

  async render(url, timeoutMs = 25000) {
    await this.init();
    const page = await this.context.newPage();
    const started = Date.now();
    try {
      // Skip heavy visual assets to render much faster
      await page.route('**/*', (route) => {
        const type = route.request().resourceType();
        if (type === 'image' || type === 'media' || type === 'font' || type === 'stylesheet') {
          route.abort();
        } else {
          route.continue();
        }
      });

      const response = await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: timeoutMs
      });

      // Wait briefly for client-side hydration / async content
      await page.waitForLoadState('networkidle', { timeout: 2200 }).catch(() => {});
      await page.waitForTimeout(150);

      const html = await page.content();
      const finalUrl = page.url();
      const status = response ? response.status() : 200;
      const headers = response ? response.headers() : {};

      return {
        html,
        finalUrl,
        status,
        headers,
        responseTimeMs: Date.now() - started,
        renderedWithJs: true
      };
    } finally {
      await page.close().catch(() => {});
    }
  }

  async close() {
    if (this.context) {
      await this.context.close().catch(() => {});
      this.context = null;
    }
    if (this.browser) {
      await this.browser.close().catch(() => {});
      this.browser = null;
    }
  }
}
