# testing-hook-connectors

Standalone, **zero-dependency** connectors for the AI Testing Hook. Built and
tested here in isolation (against your private/self-hosted servers), then
dropped into the hook by **folder copy**. Node ≥ 18, no `npm install`.

Three connectors today — all honoring one [Connector Contract](CONTRACT.md):

| connector  | role        | produces (`kind`)            |
|------------|-------------|------------------------------|
| git        | acquisition | `codebase` + `repo`          |
| jira       | source      | `issues`                     |
| confluence | source      | `pages`                      |

## Layout

```
connectors/
  CONTRACT.md                 # the frozen seam — read this first
  .env.example
  src/
    cli.mjs                   # node src/cli.mjs <connector> <validate|collect> [flags]
    lib/
      contract.mjs            # ArtifactBundle, CONTRACT_VERSION, version check, artifact writers
      http.mjs                # zero-dep HTTPS: internal-CA + proxy(CONNECT) + auth + redact
      env.mjs                 # minimal .env loader (no dotenv dep)
    connectors/
      _atlassian/client.mjs   # shared REST base for jira + confluence (Cloud & Server/DC)
      git/        { manifest.json, connector.mjs, auth.mjs, repository.mjs, extract.mjs }
      jira/       { manifest.json, connector.mjs }
      confluence/ { manifest.json, connector.mjs }
  test/contract.test.mjs      # bundle-shape conformance (no network)
```

## Test it in the VM (the whole point)

The connector is testable **without the hook present**:

```bash
cp .env.example .env          # fill in your private-server config

# 1. Connectivity only — proves auth + network + internal CA in ~1s, no clone
node src/cli.mjs git validate

# 2. Full collect → writes output/git/ + prints the ArtifactBundle
node src/cli.mjs git collect --out output/git

# Local path instead of a URL — used in place, no clone, no network (great for dev)
node src/cli.mjs git collect --repo-url /abs/path/to/local-repo --out output/git

# same for the others
node src/cli.mjs jira validate
node src/cli.mjs jira collect --jql "project = ABC" --out output/jira
node src/cli.mjs confluence collect --space ENG --out output/confluence

node src/cli.mjs list         # show discovered connectors + contract version
npm test                      # offline contract-shape check
```

Any config flag can come from `.env` (see `.env.example`) or a `--kebab-flag`;
flags win.

## Enterprise / private-network support (git)

- **Local path** source (`--repo-url /abs/path`) — used in place, no clone, no
  network; the fast path for testing extraction + bundle generation
- HTTPS + PAT, **and SSH keys** (`--ssh-key`, when PATs are disabled)
- Host-agnostic: GitHub Enterprise / GitLab self-managed / Bitbucket Server /
  Azure DevOps Server / any git URL — no hardcoded host
- **Internal CA**: `--ca-cert company-root.pem` (or `NODE_EXTRA_CA_CERTS`)
- **Proxy**: honors `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` automatically
- Never hangs on a credential prompt (`GIT_TERMINAL_PROMPT=0`)

## Dropping into the hook

1. Copy a `src/connectors/<name>/` folder + `src/lib/` + `_atlassian/` into the
   hook's `integrations/`.
2. The hook reads `manifest.json`, gates on `gateEnv`, runs `collect()`, and
   consumes `output/<name>/` files. `contractVersion` guards compatibility.
