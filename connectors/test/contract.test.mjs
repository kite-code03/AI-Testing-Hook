// Offline conformance: every connector exports the contract interface, each
// manifest is well-formed, and the bundle/version helpers behave. No network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  makeBundle, writeArtifact, pointerArtifact, validateBundle,
  isContractCompatible, assertContractCompatible, CONTRACT_VERSION,
} from '../src/lib/contract.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONNECTORS_DIR = path.resolve(__dirname, '..', 'src', 'connectors');

function connectorDirs() {
  return fs.readdirSync(CONNECTORS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('_') && !e.name.startsWith('.'))
    .map((e) => path.join(CONNECTORS_DIR, e.name));
}

test('every connector folder has a well-formed manifest', () => {
  for (const dir of connectorDirs()) {
    const mfPath = path.join(dir, 'manifest.json');
    assert.ok(fs.existsSync(mfPath), `${dir} missing manifest.json`);
    const m = JSON.parse(fs.readFileSync(mfPath, 'utf8'));
    for (const k of ['name', 'version', 'contractVersion', 'entrypoint', 'gateEnv']) {
      assert.ok(m[k], `${dir} manifest missing ${k}`);
    }
    assert.ok(isContractCompatible(m.contractVersion), `${dir} incompatible contractVersion`);
    assert.ok(fs.existsSync(path.join(dir, m.entrypoint)), `${dir} entrypoint not found`);
  }
});

test('every connector exports the contract interface', async () => {
  for (const dir of connectorDirs()) {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    const mod = await import(pathToFileURL(path.join(dir, m.entrypoint)).href);
    assert.equal(mod.name, m.name, `${dir} export name mismatch`);
    assert.equal(typeof mod.configFromEnv, 'function');
    assert.equal(typeof mod.validate, 'function');
    assert.equal(typeof mod.collect, 'function');
    assert.deepEqual(mod.configFromEnv({}), mod.configFromEnv({}));   // pure / no throw on empty env
  }
});

test('bundle helpers + version check', () => {
  const tmp = fs.mkdtempSync(path.join(process.cwd(), '.tmp-test-'));
  try {
    const a1 = writeArtifact(tmp, { name: 'issues', kind: 'issues', data: { total: 0, issues: [] } });
    const a2 = pointerArtifact({ kind: 'codebase', name: 'slug', path: '/abs/clone' });
    const bundle = makeBundle({ source: 'jira', metadata: { jql: 'x' }, artifacts: [a1, a2] });

    assert.deepEqual(validateBundle(bundle), []);
    assert.equal(bundle.contractVersion, CONTRACT_VERSION);
    assert.equal(a1.path, 'issues.json');
    assert.ok(fs.existsSync(path.join(tmp, 'issues.json')));

    assert.ok(isContractCompatible('1.0'));
    assert.ok(isContractCompatible('1.7'));      // additive minor is fine
    assert.ok(!isContractCompatible('2.0'));     // breaking major rejected
    assert.throws(() => assertContractCompatible({ contractVersion: '2.0' }));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('git connector accepts a local path — used in place, no clone, no network', async () => {
  const mod = await import('../src/connectors/git/connector.mjs');
  const repo = fs.mkdtempSync(path.join(process.cwd(), '.tmp-localrepo-'));
  const out = fs.mkdtempSync(path.join(process.cwd(), '.tmp-out-'));
  try {
    fs.writeFileSync(path.join(repo, 'app.js'), 'console.log(1)\n');
    const bundle = await mod.collect({ repoUrl: repo, outDir: out });

    assert.deepEqual(validateBundle(bundle), []);
    assert.equal(bundle.metadata.kind, 'local');
    const codebase = bundle.artifacts.find((a) => a.kind === 'codebase');
    assert.equal(codebase.path, path.resolve(repo));        // points in place
    assert.ok(fs.existsSync(path.join(repo, 'app.js')));    // source untouched (not deleted)
    assert.ok(!fs.existsSync(path.join(out, path.basename(repo)))); // nothing cloned into outDir
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('invalid bundles are caught', () => {
  assert.ok(validateBundle(null).length > 0);
  assert.ok(validateBundle({ source: 'x' }).length > 0);
  assert.ok(validateBundle({ source: 'x', contractVersion: '1.0', generatedAt: 'now', artifacts: [{ kind: 'bogus' }] }).length > 0);
});
