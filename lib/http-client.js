import dns from 'node:dns';
import { Agent, fetch as undiciFetch } from 'undici';

// In-memory DNS cache (5 min TTL) eliminates thousands of repeated OS resolver calls during large crawls
const dnsCache = new Map();
const DNS_TTL_MS = 5 * 60 * 1000;

function cachedLookup(hostname, options, callback) {
  const opts = typeof options === 'function' ? {} : (options || {});
  const cb = typeof options === 'function' ? options : callback;
  const key = `${hostname}|${opts.family || 0}|${opts.all ? 1 : 0}`;
  const now = Date.now();
  const hit = dnsCache.get(key);

  if (hit && hit.expiresAt > now) {
    if (opts.all) {
      queueMicrotask(() => cb(null, hit.result));
    } else {
      queueMicrotask(() => cb(null, hit.address, hit.family));
    }
    return;
  }

  dns.lookup(hostname, opts, (err, address, family) => {
    if (!err) {
      if (opts.all) {
        dnsCache.set(key, { result: address, expiresAt: now + DNS_TTL_MS });
      } else {
        dnsCache.set(key, { address, family, expiresAt: now + DNS_TTL_MS });
      }
    }
    cb(err, address, family);
  });
}

// High-throughput HTTP/2 + Keep-Alive connection pool
// Generous timeouts: slow hosts, TLS handshakes and rate-limited servers must
// not abort mid-crawl. The crawler adds per-request abort signals on top.
export const turboDispatcher = new Agent({
  allowH2: true,
  connections: 256,
  pipelining: 1,
  keepAliveTimeout: 30_000,
  keepAliveMaxTimeout: 60_000,
  headersTimeout: 30_000,
  bodyTimeout: 30_000,
  connect: {
    timeout: 12_000,
    lookup: cachedLookup
  }
});

export function fastFetch(url, options = {}) {
  return undiciFetch(url, {
    ...options,
    dispatcher: turboDispatcher
  });
}

export async function closeHttpPool() {
  await turboDispatcher.close().catch(() => {});
}
