#!/usr/bin/env node

/**
 * Site Check Ultra CLI Entry Point
 * 
 * Startet den lokalen Server und öffnet den Browser.
 * Prüft auf Updates und installiert Node.js falls nötig.
 */

import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join, sep } from 'node:path';
import { existsSync, lstatSync } from 'node:fs';
import https from 'node:https';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const require = createRequire(import.meta.url);

// Konfiguration
const PACKAGE_NAME = 'sitecheckultra';
const DEFAULT_PORT = 3456;
const PACKAGE_ROOT = join(__dirname, '..');

// Farben für Console-Output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
};

/* Aktuelle Version direkt aus package.json (keine Hardcoding-Fallen bei Releases) */
function currentVersion() {
  try {
    return require('../package.json').version;
  } catch {
    return '?';
  }
}

/**
 * True wenn die globale Installation ein Symlink auf diesen Ordner ist (npm link),
 * oder wenn wir direkt aus einem Git-Checkout außerhalb von node_modules starten.
 * import.meta.url ist bereits realpath — daher globalen node_modules-Eintrag prüfen.
 */
function isLinkedInstall() {
  try {
    const globalPkg = join(
      execSync('npm prefix -g', { encoding: 'utf8' }).trim(),
      'lib',
      'node_modules',
      PACKAGE_NAME
    );
    if (existsSync(globalPkg) && lstatSync(globalPkg).isSymbolicLink()) {
      return true;
    }
  } catch {
    // npm prefix kann fehlschlagen – Fallback unten
  }
  try {
    // Direkt aus Repo starten (node bin/…), nicht aus …/node_modules/sitecheckultra/…
    const norm = PACKAGE_ROOT.replace(/\\/g, '/');
    return !norm.includes(`/node_modules/${PACKAGE_NAME}`);
  } catch {
    return false;
  }
}

/** SemVer a > b (nur Ziffern-Teile; Pre-Release ignoriert). */
function isNewerVersion(a, b) {
  const parse = (v) => String(v || '0').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const aa = parse(a);
  const bb = parse(b);
  const len = Math.max(aa.length, bb.length);
  for (let i = 0; i < len; i++) {
    const x = aa[i] || 0;
    const y = bb[i] || 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return false;
}

function log(message, color = colors.reset) {
  console.log(`${color}${message}${colors.reset}`);
}

function logBanner() {
  const v = currentVersion();
  log('');
  log('  ╔═══════════════════════════════════════╗', colors.cyan);
  log(`  ║     🚀 Site Check Ultra v${`${v}`.padEnd(16)}║`, colors.bright + colors.cyan);
  log('  ║     Website Audit Tool                ║', colors.cyan);
  log('  ╚═══════════════════════════════════════╝', colors.cyan);
  log('');
}

/**
 * Prüft ob Node.js installiert ist und die Version ausreichend ist
 */
function checkNodeVersion() {
  try {
    const version = process.version;
    const major = parseInt(version.slice(1).split('.')[0], 10);
    
    if (major < 18) {
      log(`⚠️  Node.js ${version} gefunden, aber Version 18+ wird benötigt.`, colors.yellow);
      log('   Bitte aktualisiere Node.js: https://nodejs.org/', colors.dim);
      process.exit(1);
    }
    
    log(`✓ Node.js ${version}`, colors.green);
    return true;
  } catch (err) {
    log('✗ Node.js ist nicht installiert!', colors.red);
    log('  Installiere Node.js von: https://nodejs.org/', colors.dim);
    process.exit(1);
  }
}

/**
 * Prüft auf Updates über die npm Registry (bei jedem Start, non-blocking).
 * Läuft via npx scu / npx sitecheckultra, wird zusätzlich eine 1-Klick-
 * Selbstaktualisierung angeboten (npm install -g + Neustart).
 */
function checkForUpdates() {
  return new Promise((resolve) => {
    const options = {
      hostname: 'registry.npmjs.org',
      path: `/${PACKAGE_NAME}/latest`,
      method: 'GET',
      timeout: 5000,
    };

    const req = https.request(options, (res) => {
      let data = '';

      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        try {
          const latest = JSON.parse(data);
          const current = currentVersion();

          // Nur echte Upgrades (SemVer), nie Downgrade wenn lokal neuer (z.B. 2.1.0 > npm 2.0.3).
          // npm link / Dev-Checkout: nie auto `npm install -g` — sonst wird die Link-Kette zerstört.
          if (latest.version && isNewerVersion(latest.version, current)) {
            const updateCmd = 'npm install -g sitecheckultra@latest';
            const linked = isLinkedInstall();
            log('');
            log('╔════════════════════════════════════════════════════════╗', colors.yellow);
            log('║  🎉 Neue Version verfügbar!                            ║', colors.yellow);
            log(`║  Aktuell: ${current.padEnd(10)} → Neu: ${latest.version.padEnd(10)}              ║`, colors.yellow);
            log('║                                                        ║', colors.yellow);
            if (linked) {
              log('║  Dev-Link aktiv – Auto-Update übersprungen.            ║', colors.yellow);
              log('║  Update: git pull  oder  npm install -g github:…       ║', colors.bright + colors.yellow);
            } else {
              log(`║  Update mit: ${updateCmd.padEnd(41)}║`, colors.bright + colors.yellow);
            }
            log('╚════════════════════════════════════════════════════════╝', colors.yellow);
            log('');

            // Auto-Update bei JEDEM Start (npx ODER globale Installation),
            // außer SCU_NO_UPDATE=1 oder npm-link/Dev. Nach erfolgreichem Update
            // startet dieser Prozess die neue globale Binärversion als Kind
            // und beendet sich selbst (sonst zwei Server auf verschiedenen Ports).
            if (linked || process.env.SCU_NO_UPDATE === '1') {
              log(
                linked
                  ? 'ℹ Dev-Link: Registry-Update übersprungen (läuft lokal).'
                  : 'ℹ Update-Prüfung übersprungen (SCU_NO_UPDATE=1).',
                colors.dim
              );
            } else {
              log(`ℹ Neue Version gefunden – update automatisch auf ${latest.version}…`, colors.cyan);
              try {
                execSync(updateCmd, { stdio: 'inherit' });
                log('✓ Update installiert – starte neue Version…', colors.green);
                const globalPrefix = execSync('npm prefix -g', { encoding: 'utf8' }).trim();
                const globalBin = process.platform === 'win32'
                  ? join(globalPrefix, 'sitecheckultra.cmd')
                  : join(globalPrefix, 'bin', 'sitecheckultra');
                if (!existsSync(globalBin)) {
                  throw new Error(`Globale Binärdatei nach Update nicht gefunden: ${globalBin}`);
                }
                const child = spawn(process.execPath, [globalBin], {
                  env: { ...process.env, SITECHECK_UPDATED: String(latest.version) },
                  stdio: 'inherit'
                });
                child.on('exit', (code) => process.exit(code || 0));
                process.on('SIGINT', () => { child.kill('SIGINT'); process.exit(0); });
                process.on('SIGTERM', () => { child.kill('SIGTERM'); process.exit(0); });
                resolve('replaced');
                return;
              } catch (err) {
                log(`⚠ Auto-Update fehlgeschlagen: ${err.message}`, colors.yellow);
                log(`  Manuell: ${updateCmd}`, colors.dim);
              }
            }
          }
          resolve(true);
        } catch (err) {
          // Silent fail - Updates sind optional
          resolve(false);
        }
      });
    });

    req.on('error', () => {
      // Silent fail - keine Internetverbindung oder npm nicht erreichbar
      resolve(false);
    });

    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });

    req.end();
  });
}

/**
 * Findet einen freien Port (verbessert mit async/await)
 * Wichtig: Testet auf 127.0.0.1 — exakt der Host, auf den server.js bindet.
 * Ein Wildcard-Test (ohne Host) meldet auf macOS belegte 127.0.0.1-Ports
 * fälschlich als frei → EADDRINUSE-Crash beim Start.
 */
async function findFreePort(startPort = DEFAULT_PORT) {
  const net = await import('node:net');
  const HOST = '127.0.0.1';

  // Wenn PORT env gesetzt ist, nutze diesen
  const envPort = process.env.PORT ? parseInt(process.env.PORT, 10) : null;
  if (envPort) {
    return new Promise((resolve, reject) => {
      const server = net.createServer();
      server.listen(envPort, HOST, () => {
        const foundPort = server.address().port;
        server.close(() => resolve(foundPort));
      });
      server.on('error', () => {
        log(`✗ Port ${envPort} ist bereits belegt!`, colors.red);
        process.exit(1);
      });
    });
  }

  // Suche freien Port ab startPort
  for (let port = startPort; port < startPort + 100; port++) {
    const isFree = await new Promise((resolve) => {
      const server = net.createServer();
      server.listen(port, HOST, () => {
        server.close(() => resolve(true));
      });
      server.on('error', () => resolve(false));
    });

    if (isFree) return port;
  }

  throw new Error('Kein freier Port gefunden!');
}

/**
 * Öffnet den Browser
 */
function openBrowser(url) {
  // SCU_NO_BROWSER=1 unterdrückt das Browser-Öffnen (z. B. für Tests/CI).
  if (process.env.SCU_NO_BROWSER === '1') return;
  const platform = process.platform;
  let command;
  
  switch (platform) {
    case 'darwin':
      command = `open "${url}"`;
      break;
    case 'win32':
      command = `start "${url}"`;
      break;
    default:
      command = `xdg-open "${url}"`;
      break;
  }
  
  try {
    execSync(command, { stdio: 'ignore' });
    log(`✓ Browser geöffnet: ${url}`, colors.green);
  } catch (err) {
    log(`ℹ Öffne manuell: ${url}`, colors.cyan);
  }
}

/**
 * Startet den Express-Server
 */
async function startServer() {
  const port = await findFreePort();
  const url = `http://localhost:${port}`;
  
  log('');
  log('🚀 Starte Server...', colors.cyan);
  log('');
  
  // Server-Pfad relativ zum bin-Verzeichnis
  const serverPath = join(__dirname, '..', 'server.js');
  
  if (!existsSync(serverPath)) {
    log('✗ server.js nicht gefunden!', colors.red);
    log(`  Erwartet: ${serverPath}`, colors.dim);
    process.exit(1);
  }
  
  // Umgebungsvariablen für den Server
  const env = {
    ...process.env,
    PORT: port.toString(),
    NODE_ENV: 'production',
  };
  
  // Server als Child-Process starten
  const server = spawn('node', [serverPath], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  
  let serverReady = false;
  
  server.stdout.on('data', (data) => {
    const output = data.toString();
    
    // Server ist bereit wenn er die URL ausgibt
    if (!serverReady && output.includes('localhost')) {
      serverReady = true;
      log('');
      log('╔════════════════════════════════════════════════════════╗', colors.green);
      log('║  ✓ Site Check Ultra läuft!                             ║', colors.green);
      log(`║  URL: ${url.padEnd(50)}║`, colors.bright + colors.green);
      log('║                                                        ║', colors.green);
      log('║  Beenden mit: Ctrl+C                                   ║', colors.dim + colors.green);
      log('╚════════════════════════════════════════════════════════╝', colors.green);
      log('');
      
      // Browser öffnen nach kurzer Verzögerung
      setTimeout(() => openBrowser(url), 1000);
    }
    
    // Server-Output weiterleiten (nur wichtige Meldungen)
    if (output.includes('Error') || output.includes('error')) {
      process.stdout.write(output);
    }
  });
  
  server.stderr.on('data', (data) => {
    process.stderr.write(data);
  });
  
  server.on('error', (err) => {
    log(`✗ Server-Fehler: ${err.message}`, colors.red);
    process.exit(1);
  });
  
  server.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      log(`✗ Server beendet mit Code ${code}`, colors.red);
      process.exit(code);
    }
  });
  
  // Graceful Shutdown
  process.on('SIGINT', () => {
    log('');
    log('👋 Beende Site Check Ultra...', colors.cyan);
    server.kill('SIGINT');
    setTimeout(() => process.exit(0), 500);
  });
  
  process.on('SIGTERM', () => {
    server.kill('SIGTERM');
    process.exit(0);
  });
}

/**
 * Hauptfunktion
 */
async function main() {
  logBanner();
  
  // 1. Node.js Version prüfen
  checkNodeVersion();
  
  // 2. Auf Updates prüfen und ggf. automatisch aktualisieren. Wird hier
  //    bewusst GEWARTET (statt parallel), damit nach einem Auto-Update nicht
  //    parallel ein alter Server auf einem anderen Port hochfährt.
  const updateResult = await checkForUpdates();
  if (updateResult === 'replaced') {
    // Die neue Version läuft als Kindprozess weiter — hier nichts mehr tun.
    return;
  }
  
  // 3. Server starten
  await startServer();
}

// Fehlerbehandlung
process.on('uncaughtException', (err) => {
  log(`✗ Unerwarteter Fehler: ${err.message}`, colors.red);
  process.exit(1);
});

process.on('unhandledRejection', (err) => {
  log(`✗ Unbehandelte Promise-Ablehnung: ${err.message}`, colors.red);
  process.exit(1);
});

// CLI starten
main().catch((err) => {
  log(`✗ Fehler beim Start: ${err.message}`, colors.red);
  process.exit(1);
});
