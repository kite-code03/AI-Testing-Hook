// auth.mjs — git authentication + transport config. Nothing else.
//
// Turns a config object into: the clone URL (with HTTPS token injected), the
// extra `-c key=val` git args (internal CA / TLS verify), and the child-process
// env (SSH key, no-prompt). Host-agnostic: the only host-specific logic is the
// HTTPS token username (GitHub/GitLab/Bitbucket differ); everything else is
// plain git, which already speaks every host's protocol.

/** Detect a remote git URL vs a local path. */
export function looksLikeGitUrl(value) {
  if (!value) return false;
  return (
    /^https?:\/\//i.test(value) ||
    /^ssh:\/\//i.test(value) ||
    /^git@/.test(value) ||
    /^[^/\s]+@[^/\s]+:/.test(value) || // scp-style
    /\.git$/.test(value)
  );
}

/** { owner, repo } from any host (github/gitlab/bitbucket/azure/self-hosted). */
export function parseRepoSlug(url) {
  let s = url.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const scp = s.match(/^[^@]+@[^:]+:(.+)$/);          // git@host:owner/repo
  if (scp) s = scp[1];
  else s = s.replace(/^[a-z]+:\/\//i, '').replace(/^[^/]+\//, ''); // strip scheme + host
  const parts = s.split('/').filter(Boolean);
  if (parts.length < 2) throw new Error(`could not parse owner/repo from git URL: ${url}`);
  return { owner: parts[parts.length - 2], repo: parts[parts.length - 1] };
}

/** HTTPS auth username for a token, by host. The token always goes in the password. */
export function tokenUserForHost(host) {
  if (/gitlab/i.test(host)) return 'oauth2';
  if (/bitbucket/i.test(host)) return 'x-token-auth';
  return 'x-access-token'; // github(.com / enterprise) + sensible default
}

// TODO(security): the token is embedded in the clone URL, so it appears in the
// process arg list (`ps aux`) and in .git/config. Move to GIT_ASKPASS (token in
// the child env + an askpass script, never in argv). NOTE: `-c credential.helper`
// and `-c http.extraHeader` also leak via argv — only askpass/env truly hides it.
/** Inject an HTTPS token into the clone URL. ssh/scp use keys, not tokens. */
export function injectToken(url, token, user) {
  if (!token || !/^https?:\/\//i.test(url)) return url;
  const u = new URL(url);
  u.username = user || tokenUserForHost(u.hostname);
  u.password = token;
  return u.toString();
}

/** Redact credentials embedded in an https URL for safe logging. */
export function redactUrl(url) {
  try {
    const u = new URL(url);
    if (u.password) { u.username = '***'; u.password = '***'; }
    return u.toString();
  } catch {
    return url; // scp-style: no embedded creds
  }
}

/**
 * Resolve transport config into the pieces a git child process needs.
 * @param {object} cfg { repoUrl, token, user, sshKeyPath, caCertPath, insecure }
 */
export function resolveTransport(cfg) {
  const cloneUrl = injectToken(cfg.repoUrl, cfg.token, cfg.user);

  // `-c key=val` git args (apply to the single invocation, not global config).
  const configArgs = [];
  if (cfg.caCertPath) configArgs.push('-c', `http.sslCAInfo=${cfg.caCertPath}`);
  if (cfg.insecure)   configArgs.push('-c', 'http.sslVerify=false');

  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',            // never hang on a credential prompt — fail fast
  };
  if (cfg.sshKeyPath) {
    env.GIT_SSH_COMMAND =
      `ssh -i "${cfg.sshKeyPath}" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new`;
  }
  if (cfg.insecure) env.GIT_SSL_NO_VERIFY = 'true';
  // HTTPS_PROXY / HTTP_PROXY / NO_PROXY are inherited via ...process.env and
  // honored natively by git — no extra handling required.

  return { cloneUrl, configArgs, env };
}
