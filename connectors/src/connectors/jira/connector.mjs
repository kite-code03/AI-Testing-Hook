// jira connector — implements the Connector Contract (see CONTRACT.md).
// role: SOURCE. Produces an `issues` artifact (key, summary, status, ACs, links).

import path from 'node:path';
import { makeBundle, writeArtifact } from '../../lib/contract.mjs';
import { makeAtlassianClient } from '../_atlassian/client.mjs';

export const name = 'jira';
export const version = '1.0';

export function configFromEnv(env = process.env) {
  return {
    baseUrl: env.JIRA_BASE_URL || null,
    email: env.JIRA_EMAIL || null,
    apiToken: env.JIRA_API_TOKEN || null,
    pat: env.JIRA_PAT || null,
    jql: env.JIRA_JQL || null,
    acField: env.JIRA_AC_FIELD || null,        // NAME or customfield_xxxxx
    caCertPath: env.CA_CERT || null,
    insecure: env.INSECURE === '1' || env.INSECURE === 'true',
    maxResults: env.JIRA_MAX ? parseInt(env.JIRA_MAX, 10) : 200,
  };
}

// REST base path differs by deployment.
const apiBase = (d) => (d === 'cloud' ? '/rest/api/3' : '/rest/api/2');

export async function validate(cfg) {
  if (!cfg.baseUrl) throw new Error('jira: baseUrl is required (JIRA_BASE_URL)');
  const client = makeAtlassianClient(cfg);
  const me = await client.get(`${apiBase(client.deployment)}/myself`);
  return { ok: true, deployment: client.deployment, accountId: me.accountId || me.key || me.name };
}

/** Resolve the acceptance-criteria field id from a name (custom fields differ per org). */
async function resolveAcFieldId(client, acField) {
  if (!acField) return null;
  if (/^customfield_\d+$/.test(acField)) return acField;
  const fields = await client.get(`${apiBase(client.deployment)}/field`);
  const hit = fields.find((f) => f.name && f.name.toLowerCase() === acField.toLowerCase());
  return hit ? hit.id : null;
}

export async function collect(cfg) {
  if (!cfg.baseUrl) throw new Error('jira: baseUrl is required (JIRA_BASE_URL)');
  if (!cfg.jql) throw new Error('jira: a JQL scope is required (JIRA_JQL or --jql)');
  const outDir = cfg.outDir || path.resolve('output', 'jira');
  const client = makeAtlassianClient(cfg);
  const base = apiBase(client.deployment);

  const acFieldId = await resolveAcFieldId(client, cfg.acField);
  const fields = ['summary', 'status', 'issuetype', 'assignee', 'labels', 'parent', 'description', 'issuelinks'];
  if (acFieldId) fields.push(acFieldId);

  // Paginate /search (startAt/maxResults/total).
  const issues = [];
  let startAt = 0;
  const pageSize = 50;
  for (;;) {
    const page = await client.get(`${base}/search`, {
      jql: cfg.jql,
      startAt,
      maxResults: pageSize,
      fields: fields.join(','),
    });
    for (const it of page.issues || []) issues.push(normalizeIssue(it, acFieldId, client.baseUrl));
    startAt += pageSize;
    if (startAt >= (page.total || 0) || issues.length >= cfg.maxResults) break;
  }

  const data = { jql: cfg.jql, total: issues.length, acFieldId, issues };
  const artifacts = [writeArtifact(outDir, { name: 'issues', kind: 'issues', data })];

  return makeBundle({
    source: name,
    metadata: { baseUrl: client.baseUrl, deployment: client.deployment, jql: cfg.jql, count: issues.length },
    artifacts,
  });
}

function normalizeIssue(it, acFieldId, baseUrl) {
  const f = it.fields || {};
  return {
    key: it.key,
    summary: f.summary || null,
    type: f.issuetype?.name || null,
    status: f.status?.name || null,
    assignee: f.assignee?.displayName || null,
    labels: f.labels || [],
    epic: f.parent?.key || null,
    acceptanceCriteria: acFieldId ? (f[acFieldId] ?? null) : null,
    description: f.description ?? null,   // may be ADF (Cloud) or wiki markup (Server) — synthesizer normalizes
    links: (f.issuelinks || []).map((l) => ({
      type: l.type?.name,
      inward: l.inwardIssue?.key,
      outward: l.outwardIssue?.key,
    })),
    url: `${baseUrl}/browse/${it.key}`,
  };
}
