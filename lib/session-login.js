/**
 * Form-login via Playwright → Session-Cookies für den Crawler.
 * Generische Selektoren; Passwort wird nicht geloggt.
 */
import { randomBytes } from 'node:crypto';
import { findLocalBrowserPath } from './renderer.js';

/** @type {Map<string, { id: string, cookieHeader: string, cookies: object[], domain: string, finalUrl: string, createdAt: string, expiresAt: number }>} */
const sessions = new Map();

const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

function pruneSessions() {
  const now = Date.now();
  for (const [id, s] of sessions) {
    if (s.expiresAt <= now) sessions.delete(id);
  }
}

export function getSession(sessionId) {
  pruneSessions();
  if (!sessionId) return null;
  return sessions.get(String(sessionId)) || null;
}

export function deleteSession(sessionId) {
  if (!sessionId) return false;
  return sessions.delete(String(sessionId));
}

function cookiesToHeader(cookies) {
  return (cookies || [])
    .filter((c) => c && c.name)
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

function assertHttpUrl(raw, label) {
  let u;
  try {
    u = new URL(String(raw || ''));
  } catch {
    throw Object.assign(new Error(`${label} ist ungültig.`), { status: 400 });
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw Object.assign(new Error(`${label} muss http(s) sein.`), { status: 400 });
  }
  if (String(raw).length > 2048) {
    throw Object.assign(new Error(`${label} ist zu lang.`), { status: 400 });
  }
  return u;
}

/**
 * Versucht Login-Formular auszufüllen und speichert Session im RAM.
 * @returns {{ sessionId: string, domain: string, finalUrl: string, cookieCount: number }}
 */
export async function startLoginSession({
  loginUrl,
  username,
  password,
  basicAuth = null
} = {}) {
  const urlObj = assertHttpUrl(loginUrl, 'Login-URL');
  const user = String(username || '').slice(0, 320);
  const pass = String(password || '').slice(0, 320);
  if (!user || !pass) {
    throw Object.assign(new Error('Benutzername und Passwort sind erforderlich.'), { status: 400 });
  }

  const executablePath = findLocalBrowserPath();
  if (!executablePath) {
    throw Object.assign(
      new Error('Kein Chrome/Chromium gefunden. Bitte Chrome installieren oder CHROME_PATH setzen.'),
      { status: 400 }
    );
  }

  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });

  try {
    const contextOptions = {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 SiteChecker/2.0',
      locale: 'de-DE',
      ignoreHTTPSErrors: true
    };
    if (basicAuth && (basicAuth.username || basicAuth.password)) {
      contextOptions.httpCredentials = {
        username: String(basicAuth.username || ''),
        password: String(basicAuth.password || '')
      };
    }

    const context = await browser.newContext(contextOptions);
    const page = await context.newPage();
    await page.goto(urlObj.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(400);

    const userSel =
      'input[type="email"]:visible, input[name*="email" i]:visible, input[name*="user" i]:visible, input[id*="email" i]:visible, input[id*="user" i]:visible, input[autocomplete="username"]:visible, input[type="text"]:visible';
    const passSel = 'input[type="password"]:visible';

    const userField = page.locator(userSel).first();
    const passField = page.locator(passSel).first();
    if ((await userField.count()) === 0 || (await passField.count()) === 0) {
      throw Object.assign(
        new Error('Kein Login-Formular gefunden (User-/Passwort-Feld fehlt).'),
        { status: 400 }
      );
    }

    await userField.fill(user);
    await passField.fill(pass);

    const submit = page.locator(
      'button[type="submit"]:visible, input[type="submit"]:visible, button:has-text("Login"):visible, button:has-text("Anmelden"):visible, button:has-text("Sign in"):visible'
    ).first();

    if ((await submit.count()) > 0) {
      await Promise.all([
        page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {}),
        submit.click()
      ]);
    } else {
      await passField.press('Enter');
      await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
    }
    await page.waitForTimeout(600);

    const cookies = await context.cookies();
    if (!cookies.length) {
      throw Object.assign(new Error('Login fehlgeschlagen: keine Cookies nach dem Login.'), { status: 400 });
    }

    const sessionId = `sess_${randomBytes(16).toString('hex')}`;
    const finalUrl = page.url();
    const domain = new URL(finalUrl).hostname;
    const record = {
      id: sessionId,
      cookieHeader: cookiesToHeader(cookies),
      cookies,
      domain,
      finalUrl,
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + SESSION_TTL_MS
    };
    pruneSessions();
    sessions.set(sessionId, record);

    await context.close().catch(() => {});
    return {
      sessionId,
      domain,
      finalUrl,
      cookieCount: cookies.length
    };
  } finally {
    await browser.close().catch(() => {});
  }
}
