# Connector Contract v1.0

The single seam between a connector and the AI Testing Hook. A connector that
honors this contract can be developed and tested in complete isolation (this
project) and dropped into the hook by **folder copy** — no hook code changes.

## The interface

Every connector module (`connector.mjs`) exports:

```js
export const name = "git";              // unique id
export const version = "1.0";           // connector code version
export function configFromEnv(env) {}   // env → config object (keeps env knowledge in the connector)
export async function validate(config) {} // cheap reachability/auth check — THROWS on failure, no heavy work
export async function collect(config) {}  // does the work → returns an ArtifactBundle
```

- `validate()` is the enterprise "test-connection": for git it's `git ls-remote`,
  for Atlassian it's `GET /myself`. It proves **auth + network + TLS** in ~1s
  without cloning or downloading anything. Run it first, always.
- `collect()` writes its artifact files to `config.outDir` and returns the bundle
  describing them.

## ArtifactBundle

```jsonc
{
  "source": "git",                      // connector name
  "contractVersion": "1.0",             // THIS contract's version
  "generatedAt": "2026-06-11T10:00:00Z",
  "metadata": { "source": "…", "kind": "url|local", "ref": "main" },
  "artifacts": [
    { "kind": "codebase", "name": "<slug>", "path": "<abs path to clone dir>" },
    { "kind": "repo",     "name": "repo.json",    "path": "repo.json" }
  ]
}
```

Artifacts are **typed by `kind`** because connectors differ in what they produce:

| kind       | meaning                                | hook routes it to            |
|------------|----------------------------------------|------------------------------|
| `codebase` | a **local directory** (a git clone)    | `TARGET_CODEBASE` → extractors |
| `repo`     | repo metadata (branches, tags, HEAD)   | indexer / synthesizer        |
| `issues`   | Jira issues + ACs JSON                 | indexer / synthesizer        |
| `pages`    | Confluence pages JSON                  | indexer / synthesizer        |

`path` is **relative to `outDir`** for data files, and **absolute** for a
`codebase` pointer (it lives wherever the clone landed). This is why git keeps
its 30+ framework extractors: it emits a directory pointer, not flattened JSON.

## Versioning — major-compatible, not exact

The hook checks the **major** version only:

```js
assertContractCompatible(bundle);   // throws if bundle major ≠ hook major
```

`1.1` (additive field) still loads in a `1.x` hook. `2.0` is a breaking change
and is rejected. Never compare with `!==`.

## manifest.json (drop-in discovery)

Each connector folder carries a manifest so the hook discovers it with zero
hardcoded wiring — copy the folder, restart, done:

```json
{
  "name": "git",
  "version": "1.0",
  "contractVersion": "1.0",
  "entrypoint": "./connector.mjs",
  "gateEnv": "GIT_REPO_URL"
}
```

`gateEnv` is the env var whose presence enables the connector — absent → the
hook skips it (graceful degrade). The hook scans `connectors/*/manifest.json`.
