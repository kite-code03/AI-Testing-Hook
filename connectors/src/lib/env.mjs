// env.mjs — minimal .env loader (no dotenv dependency). Mirrors the hook's
// load-env semantics: already-set env wins, `export ` prefix and surrounding
// quotes stripped, split on first `=`, blank/`#`/no-`=` lines skipped.

import fs from 'node:fs';
import path from 'node:path';

/** @returns {{file:string|null, keys:string[]}} */
export function loadDotEnv(dir, { override = false } = {}) {
  const file = path.join(dir, '.env');
  let contents;
  try {
    contents = fs.readFileSync(file, 'utf8');
  } catch {
    return { file: null, keys: [] };
  }

  const keys = [];
  for (const raw of contents.split('\n')) {
    let line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    if (line.startsWith('export ')) line = line.slice('export '.length).trim();

    const eq = line.indexOf('=');
    const key = line.slice(0, eq).trim();
    if (!key) continue;

    let val = line.slice(eq + 1).trim();
    if (val.length >= 2 &&
        ((val[0] === '"' && val[val.length - 1] === '"') ||
         (val[0] === "'" && val[val.length - 1] === "'"))) {
      val = val.slice(1, -1);
    }

    if (!override && process.env[key] !== undefined) continue;
    process.env[key] = val;
    keys.push(key);
  }
  return { file, keys };
}
