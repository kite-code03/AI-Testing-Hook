// repository.mjs — git repository access (ls-remote / clone). Nothing else.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveTransport, redactUrl } from './auth.mjs';

/** Run git with transport config + env. Returns {status, stdout, stderr}. */
function git(args, { cwd, transport, timeoutMs = 120000 } = {}) {
  const full = [...(transport?.configArgs ?? []), ...args];
  const r = spawnSync('git', full, {
    cwd,
    env: transport?.env ?? process.env,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error };
}

export function assertGitAvailable() {
  const r = spawnSync('git', ['--version'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('git is not available on PATH');
  return r.stdout.trim();
}

/** True if `dir` is (inside) a git repository. Handles .git dirs, .git files (worktrees), and bare repos. */
export function isGitRepo(dir) {
  if (fs.existsSync(path.join(dir, '.git'))) return true;
  const r = spawnSync('git', ['-C', dir, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() === 'true';
}

/**
 * ls-remote — proves auth + network + TLS WITHOUT cloning. Returns the
 * symbolic HEAD branch, branches and tags. Used by validate() and extract().
 * @param {object} cfg
 */
export function lsRemote(cfg) {
  const transport = resolveTransport(cfg);
  const r = git(['ls-remote', '--symref', transport.cloneUrl], { transport, timeoutMs: 60000 });
  if (r.error) throw new Error(`git ls-remote spawn error: ${r.error.message}`);
  if (r.status !== 0) {
    throw new Error(
      `git ls-remote failed (exit ${r.status}) for ${redactUrl(cfg.repoUrl)}\n` +
      `  ${r.stderr.trim().split('\n').slice(0, 6).join('\n  ')}`
    );
  }
  return parseLsRemote(r.stdout);
}

/**
 * Read refs from a LOCAL working tree (no network). Best-effort: returns empty
 * metadata if `dir` isn't a git repo, never throws. (ls-remote is for remotes
 * and fails on a local working tree / subdir, so don't use it for local paths.)
 */
export function localRefs(dir) {
  const head = spawnSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' });
  if (head.status !== 0) return { defaultBranch: null, branches: [], tags: [] };
  const lines = (r) => (r.status === 0 ? r.stdout.split('\n').map((s) => s.trim()).filter(Boolean) : []);
  const br = spawnSync('git', ['-C', dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads'], { encoding: 'utf8' });
  const tg = spawnSync('git', ['-C', dir, 'for-each-ref', '--format=%(refname:short)', 'refs/tags'], { encoding: 'utf8' });
  return {
    defaultBranch: head.stdout.trim() || null,
    branches: lines(br).map((name) => ({ name, sha: null })),
    tags: lines(tg).map((name) => ({ name, sha: null })),
  };
}

export function parseLsRemote(out) {
  let defaultBranch = null;
  const branches = [];
  const tags = [];
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    const symref = line.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD$/);
    if (symref) { defaultBranch = symref[1]; continue; }
    const m = line.match(/^([0-9a-f]+)\s+(.+)$/);
    if (!m) continue;
    const [, sha, ref] = m;
    if (ref === 'HEAD') continue;
    if (ref.startsWith('refs/heads/')) branches.push({ name: ref.slice('refs/heads/'.length), sha });
    else if (ref.startsWith('refs/tags/')) tags.push({ name: ref.replace(/^refs\/tags\//, '').replace(/\^\{\}$/, ''), sha });
  }
  return { defaultBranch, branches, tags };
}

/**
 * Shallow clone (latest commit of one branch). Leaves a real .git behind so
 * extract() can mine history.
 * @returns {{clonePath:string, ref:string|null}}
 */
export function shallowClone(cfg, clonePath) {
  const transport = resolveTransport(cfg);
  const args = ['clone', '--depth', '1', '--single-branch'];
  if (cfg.ref) args.push('--branch', cfg.ref);
  args.push(transport.cloneUrl, clonePath);

  const r = git(args, { transport, timeoutMs: cfg.timeoutMs ?? 300000 });
  if (r.error) throw new Error(`git clone spawn error: ${r.error.message}`);
  if (r.status !== 0) {
    throw new Error(
      `git clone failed (exit ${r.status}) for ${redactUrl(cfg.repoUrl)}` +
      (cfg.ref ? ` at ref "${cfg.ref}"` : '') +
      `\n  ${r.stderr.trim().split('\n').slice(0, 6).join('\n  ')}`
    );
  }
  return { clonePath, ref: cfg.ref ?? null };
}

export { git };
