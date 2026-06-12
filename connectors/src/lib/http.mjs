// http.mjs — zero-dependency HTTPS client for private/enterprise networks.
//
// Supports the three things that break REST calls inside corporate VMs:
//   1. Internal CA      — pass caCertPath (PEM) or set NODE_EXTRA_CA_CERTS
//   2. Self-signed (test only) — insecure:true → rejectUnauthorized:false
//   3. Corporate proxy  — honors HTTPS_PROXY/HTTP_PROXY/NO_PROXY via CONNECT tunnel
//
// No proxy/agent npm packages — uses node:https + node:http (CONNECT) + node:tls.
// NOTE: the proxy tunnel is the part most likely to need org-specific tweaks;
// verify it on the real network first (it's exercised by `validate` indirectly
// only for Atlassian — git uses its own native proxy handling).

import https from 'node:https';
import http from 'node:http';
import fs from 'node:fs';

/**
 * @param {object} o
 * @param {string} o.url
 * @param {string} [o.method]
 * @param {object} [o.headers]
 * @param {string|object|null} [o.body]   object → JSON-encoded
 * @param {string|null} [o.caCertPath]
 * @param {boolean} [o.insecure]
 * @param {number} [o.timeoutMs]
 * @returns {Promise<{status:number, headers:object, text:string, json:()=>any}>}
 */
export async function httpRequest({
  url, method = 'GET', headers = {}, body = null,
  caCertPath = null, insecure = false, timeoutMs = 30000,
}) {
  const target = new URL(url);
  const ca = caCertPath ? fs.readFileSync(caCertPath) : undefined;

  const h = { ...headers };
  let payload = null;
  if (body != null) {
    payload = typeof body === 'string' ? body : JSON.stringify(body);
    if (!h['Content-Type']) h['Content-Type'] = 'application/json';
    h['Content-Length'] = Buffer.byteLength(payload);
  }

  const opts = {
    method, headers: h, ca,
    rejectUnauthorized: !insecure,
    servername: target.hostname,
    timeout: timeoutMs,
  };

  const proxy = pickProxy(target);
  if (proxy && target.protocol === 'https:') {
    return viaProxy({ target, proxy, opts, payload, timeoutMs });
  }
  return direct({ target, opts, payload });
}

function direct({ target, opts, payload }) {
  return new Promise((resolve, reject) => {
    const lib = target.protocol === 'https:' ? https : http;
    const req = lib.request(target, opts, (res) => collect(res, resolve));
    wire(req, reject, payload);
  });
}

function viaProxy({ target, proxy, opts, payload }) {
  return new Promise((resolve, reject) => {
    const port = target.port || 443;
    const headers = {};
    if (proxy.username) {
      const creds = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
      headers['Proxy-Authorization'] = 'Basic ' + Buffer.from(creds).toString('base64');
    }
    const connectReq = http.request({
      host: proxy.hostname,
      port: proxy.port || 80,
      method: 'CONNECT',
      path: `${target.hostname}:${port}`,
      headers,
    });
    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        reject(new Error(`proxy CONNECT failed: HTTP ${res.statusCode}`));
        socket.destroy();
        return;
      }
      // TLS over the tunneled socket, then the real request.
      const req = https.request(
        { ...opts, host: target.hostname, port, path: target.pathname + target.search, socket, agent: false },
        (r) => collect(r, resolve)
      );
      wire(req, reject, payload);
    });
    connectReq.on('error', reject);
    connectReq.end();
  });
}

function collect(res, resolve) {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => {
    const text = Buffer.concat(chunks).toString('utf8');
    resolve({
      status: res.statusCode,
      headers: res.headers,
      text,
      json: () => (text ? JSON.parse(text) : null),
    });
  });
}

function wire(req, reject, payload) {
  req.on('error', reject);
  req.on('timeout', () => req.destroy(new Error('request timeout')));
  if (payload != null) req.write(payload);
  req.end();
}

function pickProxy(target) {
  const noProxy = (process.env.NO_PROXY || process.env.no_proxy || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  for (const entry of noProxy) {
    if (entry === '*') return null;
    const bare = entry.replace(/^\./, '');
    if (target.hostname === bare || target.hostname.endsWith('.' + bare)) return null;
  }
  const raw = target.protocol === 'https:'
    ? (process.env.HTTPS_PROXY || process.env.https_proxy)
    : (process.env.HTTP_PROXY || process.env.http_proxy);
  if (!raw) return null;
  try { return new URL(raw); } catch { return null; }
}

/** Redact credentials before logging a URL or message. */
export function redact(s) {
  if (!s) return s;
  return String(s)
    .replace(/(\/\/[^/@:]+):([^/@]+)@/g, '$1:***@')   // user:pass@host
    .replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, '$1***')
    .replace(/(Basic\s+)[A-Za-z0-9+/=]+/gi, '$1***');
}
