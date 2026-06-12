// _atlassian/client.mjs — shared REST base for the jira + confluence connectors.
//
// Handles the two ways an Atlassian deployment differs, so the connectors don't
// have to (this is the "strategy", not a class hierarchy):
//   • Cloud      → Basic auth (email:apiToken),  REST under /rest/api/3 (jira) | /wiki/rest/api (confluence)
//   • Server/DC  → Bearer auth (Personal Access Token), REST under /rest/api/2 | /rest/api
//
// Transport (internal CA, proxy, insecure) is delegated to lib/http.mjs.

import { httpRequest, redact } from '../../lib/http.mjs';

/**
 * @param {object} cfg { baseUrl, email, apiToken, pat, caCertPath, insecure }
 */
export function makeAtlassianClient(cfg) {
  if (!cfg.baseUrl) throw new Error('atlassian: baseUrl is required');
  const baseUrl = cfg.baseUrl.replace(/\/+$/, '');

  // Deployment + auth strategy.
  let deployment, authHeader;
  if (cfg.pat) {
    deployment = 'server';
    authHeader = `Bearer ${cfg.pat}`;
  } else if (cfg.email && cfg.apiToken) {
    deployment = 'cloud';
    authHeader = 'Basic ' + Buffer.from(`${cfg.email}:${cfg.apiToken}`).toString('base64');
  } else {
    throw new Error('atlassian: provide either PAT (Server/DC) or email+apiToken (Cloud)');
  }

  async function get(apiPath, params = {}) {
    const url = new URL(baseUrl + apiPath);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
    const res = await httpRequest({
      url: url.toString(),
      headers: { Authorization: authHeader, Accept: 'application/json' },
      caCertPath: cfg.caCertPath || null,
      insecure: !!cfg.insecure,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`atlassian GET ${redact(url.pathname + url.search)} → HTTP ${res.status}: ${res.text.slice(0, 300)}`);
    }
    return res.json();
  }

  return { deployment, baseUrl, get };
}
