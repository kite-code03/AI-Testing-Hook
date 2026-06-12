// contract.mjs — the ArtifactBundle shape + helpers shared by every connector.
// See CONTRACT.md. Zero dependencies.

import fs from 'node:fs';
import path from 'node:path';

export const CONTRACT_VERSION = '1.0';

export const ARTIFACT_KINDS = ['codebase', 'repo', 'issues', 'pages'];

/**
 * Build an ArtifactBundle. `artifacts` are descriptors returned by
 * writeArtifact() / pointerArtifact().
 * @param {{source:string, metadata?:object, artifacts?:object[]}} o
 */
export function makeBundle({ source, metadata = {}, artifacts = [] }) {
  return {
    source,
    contractVersion: CONTRACT_VERSION,
    generatedAt: new Date().toISOString(),
    metadata,
    artifacts,
  };
}

/**
 * Write a data artifact (JSON) into outDir and return its descriptor.
 * `path` in the descriptor is RELATIVE to outDir (portable).
 */
export function writeArtifact(outDir, { name, kind, data }) {
  if (!ARTIFACT_KINDS.includes(kind)) throw new Error(`unknown artifact kind: ${kind}`);
  fs.mkdirSync(outDir, { recursive: true });
  const file = name.endsWith('.json') ? name : `${name}.json`;
  fs.writeFileSync(path.join(outDir, file), JSON.stringify(data, null, 2));
  return { kind, name: file, path: file };
}

/**
 * A pointer artifact references something that lives OUTSIDE the JSON bundle —
 * e.g. a git clone directory (kind: "codebase"). `path` is absolute.
 */
export function pointerArtifact({ kind, name, path: p }) {
  if (!ARTIFACT_KINDS.includes(kind)) throw new Error(`unknown artifact kind: ${kind}`);
  return { kind, name, path: p };
}

/** Persist the bundle manifest itself to outDir/bundle.json. */
export function writeBundle(outDir, bundle) {
  fs.mkdirSync(outDir, { recursive: true });
  const p = path.join(outDir, 'bundle.json');
  fs.writeFileSync(p, JSON.stringify(bundle, null, 2));
  return p;
}

/** Major-version compatibility (NOT exact equality). 1.1 is fine for a 1.x hook. */
export function isContractCompatible(version, expected = CONTRACT_VERSION) {
  const maj = String(version ?? '').split('.')[0];
  const emaj = String(expected).split('.')[0];
  return maj !== '' && maj === emaj;
}

export function assertContractCompatible(bundle, expected = CONTRACT_VERSION) {
  if (!isContractCompatible(bundle?.contractVersion, expected)) {
    throw new Error(
      `incompatible contractVersion: bundle="${bundle?.contractVersion}" expected major of "${expected}"`
    );
  }
}

/** Structural validation — returns an array of error strings (empty = valid). */
export function validateBundle(b) {
  const errs = [];
  if (!b || typeof b !== 'object') { errs.push('bundle is not an object'); return errs; }
  if (!b.source) errs.push('missing source');
  if (!b.contractVersion) errs.push('missing contractVersion');
  if (!b.generatedAt) errs.push('missing generatedAt');
  if (!Array.isArray(b.artifacts)) {
    errs.push('artifacts must be an array');
  } else {
    b.artifacts.forEach((a, i) => {
      if (!a || typeof a !== 'object') { errs.push(`artifact[${i}] not an object`); return; }
      if (!ARTIFACT_KINDS.includes(a.kind)) errs.push(`artifact[${i}] bad kind: ${a.kind}`);
      if (!a.path) errs.push(`artifact[${i}] missing path`);
    });
  }
  return errs;
}
