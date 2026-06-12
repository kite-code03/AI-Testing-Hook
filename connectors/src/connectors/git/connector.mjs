// git connector — implements the Connector Contract (see CONTRACT.md).
//
// role: ACQUISITION. The primary artifact is a `codebase` POINTER to a repo
// directory (so the hook's 30+ framework extractors mine it), plus `repo`
// metadata for the synthesizer. It does NOT flatten code into JSON.
//
// The source can be a remote git URL (shallow-cloned) OR a LOCAL path (used in
// place — never cloned, never deleted). A local path is the fast, no-network
// way to exercise extraction / bundle generation / metadata during dev.

import fs from 'node:fs';
import path from 'node:path';
import { makeBundle, writeArtifact, pointerArtifact } from '../../lib/contract.mjs';
import { looksLikeGitUrl, parseRepoSlug } from './auth.mjs';
import { assertGitAvailable, lsRemote, localRefs, shallowClone, isGitRepo } from './repository.mjs';
import { repoMetadata } from './extract.mjs';

export const name = 'git';
export const version = '1.0';

/** env → config. Keeps env-var knowledge inside the connector. */
export function configFromEnv(env = process.env) {
  return {
    repoUrl: env.GIT_REPO_URL || null,
    ref: env.GIT_REF || null,
    token: env.GIT_TOKEN || null,
    user: env.GIT_USER || null,
    sshKeyPath: env.GIT_SSH_KEY || null,
    caCertPath: env.CA_CERT || null,
    insecure: env.INSECURE === '1' || env.INSECURE === 'true',
  };
}

/**
 * Resolve the configured source into { kind, source }. A path that EXISTS on
 * disk is always treated as local (even one ending in `.git`); otherwise it
 * must look like a git URL.
 */
function resolveSource(cfg) {
  if (!cfg.repoUrl) {
    throw new Error('git: a repo source is required (GIT_REPO_URL or --repo-url) — a git URL or a local path');
  }
  const abs = path.resolve(cfg.repoUrl);
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) return { kind: 'local', source: abs };
  if (looksLikeGitUrl(cfg.repoUrl)) return { kind: 'url', source: cfg.repoUrl };
  throw new Error(`git: "${cfg.repoUrl}" is neither a git URL nor an existing local directory`);
}

/** Cheap reachability check. Remote → ls-remote (auth+net+TLS). Local → dir + git check. No clone. */
export async function validate(cfg) {
  assertGitAvailable();
  const src = resolveSource(cfg);
  if (src.kind === 'local') {
    const refs = localRefs(src.source);
    return { ok: true, local: true, gitRepo: isGitRepo(src.source), path: src.source, defaultBranch: refs.defaultBranch, branches: refs.branches.length };
  }
  const refs = lsRemote(cfg);   // throws with redacted, trimmed git stderr on failure
  return { ok: true, local: false, defaultBranch: refs.defaultBranch, branches: refs.branches.length, tags: refs.tags.length };
}

/** Acquire a codebase (clone remote OR use local in place) + extract → ArtifactBundle. */
export async function collect(cfg) {
  assertGitAvailable();
  const outDir = cfg.outDir || path.resolve('output', 'git');
  fs.mkdirSync(outDir, { recursive: true });
  const src = resolveSource(cfg);

  let codebasePath, slug, refs, ref;
  if (src.kind === 'local') {
    // Use the directory in place — NEVER clone or delete a local path.
    codebasePath = src.source;
    slug = path.basename(src.source.replace(/[/\\]+$/, '')) || 'local-repo';
    refs = localRefs(codebasePath);
    ref = cfg.ref ?? refs.defaultBranch ?? null;
  } else {
    const { owner, repo } = parseRepoSlug(cfg.repoUrl);
    slug = `${owner}-${repo}${cfg.ref ? `@${cfg.ref.replace(/[^\w.\-]+/g, '_')}` : ''}`;
    codebasePath = path.join(outDir, slug);
    // Fresh clone each run (code snapshot at scan time).
    if (fs.existsSync(codebasePath)) fs.rmSync(codebasePath, { recursive: true, force: true });
    refs = lsRemote(cfg);
    ({ ref } = shallowClone(cfg, codebasePath));
  }

  const repoMeta = repoMetadata({ slug, repoUrl: src.source, ref, lsRemote: refs, clonePath: codebasePath });

  const artifacts = [
    // The load-bearing one: a directory pointer, not flattened code.
    pointerArtifact({ kind: 'codebase', name: slug, path: codebasePath }),
    writeArtifact(outDir, { name: 'repo', kind: 'repo', data: repoMeta }),
  ];

  return makeBundle({
    source: name,
    metadata: { source: src.source, kind: src.kind, ref: repoMeta.ref, slug, codebasePath },
    artifacts,
  });
}
