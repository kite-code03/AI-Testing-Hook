#!/usr/bin/env node
// cli.mjs — standalone runner. Discovers connectors by manifest, runs
// validate()/collect() against your private servers WITHOUT the hook present.
//
//   node src/cli.mjs list
//   node src/cli.mjs <connector> validate [--flag value ...]
//   node src/cli.mjs <connector> collect  [--out DIR] [--flag value ...]
//
// Config precedence: connector.configFromEnv(process.env)  <  --flags.
// .env (next to this project root) is auto-loaded.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadDotEnv } from './lib/env.mjs';
import { writeBundle, validateBundle, CONTRACT_VERSION } from './lib/contract.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const CONNECTORS_DIR = path.join(__dirname, 'connectors');

const loaded = loadDotEnv(PROJECT_ROOT);
if (loaded.keys.length) console.error(`[cli] loaded ${loaded.keys.length} var(s) from .env`);

function discover() {
  const out = [];
  for (const e of fs.readdirSync(CONNECTORS_DIR, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('_') || e.name.startsWith('.')) continue;
    const mfPath = path.join(CONNECTORS_DIR, e.name, 'manifest.json');
    if (!fs.existsSync(mfPath)) continue;
    const manifest = JSON.parse(fs.readFileSync(mfPath, 'utf8'));
    out.push({ dir: path.join(CONNECTORS_DIR, e.name), manifest });
  }
  return out;
}

function parseFlags(argv) {
  const cfg = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) { cfg[key] = true; }
    else { cfg[key] = next; i++; }
  }
  return cfg;
}

async function loadConnector(entry) {
  const ep = path.join(entry.dir, entry.manifest.entrypoint);
  const mod = await import(pathToFileURL(ep).href);
  return mod;
}

async function main() {
  const [, , cmd, ...rest] = process.argv;

  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(`connectors CLI (contract v${CONTRACT_VERSION})

  node src/cli.mjs list
  node src/cli.mjs <connector> validate [flags]
  node src/cli.mjs <connector> collect  [--out DIR] [flags]

Connectors: ${discover().map((e) => e.manifest.name).join(', ') || '(none)'}`);
    return;
  }

  if (cmd === 'list') {
    for (const e of discover()) {
      const m = e.manifest;
      console.log(`  ${m.name.padEnd(12)} v${m.version}  contract=${m.contractVersion}  gate=${m.gateEnv}`);
    }
    return;
  }

  const action = rest.shift();
  if (action !== 'validate' && action !== 'collect') {
    console.error(`unknown action "${action}" — expected validate | collect`);
    process.exit(2);
  }

  const entry = discover().find((e) => e.manifest.name === cmd);
  if (!entry) { console.error(`unknown connector "${cmd}"`); process.exit(2); }

  const mod = await loadConnector(entry);
  const flags = parseFlags(rest);
  const cfg = { ...mod.configFromEnv(process.env), ...flags };
  if (cfg.out && !cfg.outDir) cfg.outDir = path.resolve(cfg.out);

  try {
    if (action === 'validate') {
      const r = await mod.validate(cfg);
      console.log(`✓ ${cmd} validate:`, JSON.stringify(r));
      return;
    }
    const bundle = await mod.collect(cfg);
    const errs = validateBundle(bundle);
    if (errs.length) { console.error(`✗ ${cmd} produced an invalid bundle:\n  ${errs.join('\n  ')}`); process.exit(1); }
    const outDir = cfg.outDir || path.resolve('output', cmd);
    const bundlePath = writeBundle(outDir, bundle);
    console.log(`✓ ${cmd} collect → ${path.relative(process.cwd(), bundlePath)}`);
    console.log(`  artifacts: ${bundle.artifacts.map((a) => `${a.kind}:${a.name}`).join(', ')}`);
    console.log(`  metadata:  ${JSON.stringify(bundle.metadata)}`);
  } catch (e) {
    console.error(`✗ ${cmd} ${action} failed: ${e.message}`);
    process.exit(1);
  }
}

main();
