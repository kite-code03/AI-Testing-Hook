// extract.mjs — metadata extraction from a cloned repo. Nothing else.
// Produces the `repo` artifact data (branches/tags/default branch come from the
// remote via ls-remote; changed-files come from the local clone tip).

import { git } from './repository.mjs';

/** Files changed in the tip commit (useful for "recently touched → test first"). */
export function changedFilesInHead(clonePath) {
  const r = git(['-C', clonePath, 'show', '--name-only', '--pretty=format:', 'HEAD'], { timeoutMs: 30000 });
  if (r.status !== 0) return [];
  return r.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
}

/** Assemble the `repo` metadata object from ls-remote result + clone. */
export function repoMetadata({ slug, repoUrl, ref, lsRemote, clonePath }) {
  return {
    slug,
    repoUrl,
    ref: ref ?? lsRemote.defaultBranch ?? null,
    defaultBranch: lsRemote.defaultBranch,
    branchCount: lsRemote.branches.length,
    branches: lsRemote.branches.map((b) => b.name),
    tags: lsRemote.tags.map((t) => t.name),
    changedFilesInHead: changedFilesInHead(clonePath),
  };
}
