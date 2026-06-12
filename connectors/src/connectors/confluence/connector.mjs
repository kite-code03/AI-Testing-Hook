// confluence connector — implements the Connector Contract (see CONTRACT.md).
// role: SOURCE. Produces a `pages` artifact (title, space, body text, version).
//
// Shares auth/transport with jira via _atlassian/client.mjs. Only the REST base
// path and pagination shape differ, so they live here.

import path from 'node:path';
import { makeBundle, writeArtifact } from '../../lib/contract.mjs';
import { makeAtlassianClient } from '../_atlassian/client.mjs';

export const name = 'confluence';
export const version = '1.0';

export function configFromEnv(env = process.env) {
  return {
    baseUrl: env.CONFLUENCE_BASE_URL || null,
    email: env.CONFLUENCE_EMAIL || null,
    apiToken: env.CONFLUENCE_API_TOKEN || null,
    pat: env.CONFLUENCE_PAT || null,
    space: env.CONFLUENCE_SPACE || null,
    caCertPath: env.CA_CERT || null,
    insecure: env.INSECURE === '1' || env.INSECURE === 'true',
    maxResults: env.CONFLUENCE_MAX ? parseInt(env.CONFLUENCE_MAX, 10) : 200,
  };
}

// Cloud serves Confluence REST under /wiki; Server/DC at the root.
const apiBase = (d) => (d === 'cloud' ? '/wiki/rest/api' : '/rest/api');

export async function validate(cfg) {
  if (!cfg.baseUrl) throw new Error('confluence: baseUrl is required (CONFLUENCE_BASE_URL)');
  const client = makeAtlassianClient(cfg);
  const me = await client.get(`${apiBase(client.deployment)}/user/current`);
  return { ok: true, deployment: client.deployment, account: me.accountId || me.username || me.displayName };
}

export async function collect(cfg) {
  if (!cfg.baseUrl) throw new Error('confluence: baseUrl is required (CONFLUENCE_BASE_URL)');
  if (!cfg.space) throw new Error('confluence: a space key is required (CONFLUENCE_SPACE or --space)');
  const outDir = cfg.outDir || path.resolve('output', 'confluence');
  const client = makeAtlassianClient(cfg);
  const base = apiBase(client.deployment);

  // Paginate /content?spaceKey=… (start/limit/size).
  const pages = [];
  let start = 0;
  const limit = 50;
  for (;;) {
    const page = await client.get(`${base}/content`, {
      spaceKey: cfg.space,
      type: 'page',
      status: 'current',
      expand: 'body.storage,version,space',
      start,
      limit,
    });
    const results = page.results || [];
    for (const p of results) pages.push(normalizePage(p, client.baseUrl, base));
    start += limit;
    if (results.length < limit || pages.length >= cfg.maxResults) break;
  }

  const data = { space: cfg.space, total: pages.length, pages };
  const artifacts = [writeArtifact(outDir, { name: 'pages', kind: 'pages', data })];

  return makeBundle({
    source: name,
    metadata: { baseUrl: client.baseUrl, deployment: client.deployment, space: cfg.space, count: pages.length },
    artifacts,
  });
}

function normalizePage(p, baseUrl, base) {
  const storage = p.body?.storage?.value || '';
  return {
    id: p.id,
    title: p.title,
    spaceKey: p.space?.key || null,
    version: p.version?.number ?? null,
    bodyHtml: storage,
    bodyText: stripHtml(storage),
    url: p._links?.webui ? baseUrl + (base.includes('/wiki') ? '/wiki' : '') + p._links.webui : null,
  };
}

/** Crude HTML→text — the synthesizer does the real parsing; this is for search/preview. */
function stripHtml(html) {
  return String(html)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}
