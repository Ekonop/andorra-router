/**
 * Locate the Andorra Code CLI auth module across install layouts.
 *
 * macOS / Linux (shell installer): ~/.andorracode/runtime/node/lib/node_modules
 * Windows (npm global or desktop app): the package lives in the global npm
 * node_modules directory (usually %APPDATA%\\npm\\node_modules), next to the
 * running node.exe, or under %USERPROFILE%\\.andorracode.
 *
 * Set ANDORRA_AUTH_MODULE to override discovery with an explicit file path.
 */
import { existsSync as fsExistsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { homedir as osHomedir } from 'node:os';
import path from 'node:path';

export const AUTH_SUBPATH = '@andorra-labs/code/dist/src/auth/index.js';

function pathFor(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

/** Ordered candidate paths for the CLI auth module (pure; no filesystem access). */
export function authModuleCandidates({
  platform = process.platform,
  env = process.env,
  home = osHomedir(),
  execPath = process.execPath,
  andorraHome,
} = {}) {
  const p = pathFor(platform);
  const aHome = andorraHome || env.ANDORRACODE_HOME || p.join(home, '.andorracode');
  const list = [];
  const add = (value) => {
    if (value && !list.includes(value)) list.push(value);
  };

  if (env.ANDORRA_AUTH_MODULE) add(env.ANDORRA_AUTH_MODULE);

  // macOS/Linux shell installer runtime (also covers a desktop app that bundles one)
  add(p.join(aHome, 'runtime/node/lib/node_modules', AUTH_SUBPATH));
  add(p.join(aHome, 'runtime/node/node_modules', AUTH_SUBPATH));

  // Custom npm prefix and the node executable's own node_modules
  if (env.npm_config_prefix) {
    add(p.join(env.npm_config_prefix, 'node_modules', AUTH_SUBPATH));
    add(p.join(env.npm_config_prefix, 'lib/node_modules', AUTH_SUBPATH));
  }
  add(p.join(p.dirname(execPath), 'node_modules', AUTH_SUBPATH));

  if (platform === 'win32') {
    if (env.APPDATA) add(p.join(env.APPDATA, 'npm/node_modules', AUTH_SUBPATH));
    if (env.NVM_SYMLINK) add(p.join(env.NVM_SYMLINK, 'node_modules', AUTH_SUBPATH));
  } else {
    add(p.join('/usr/local/lib/node_modules', AUTH_SUBPATH));
    add(p.join('/usr/lib/node_modules', AUTH_SUBPATH));
    add(p.join(home, '.npm-global/lib/node_modules', AUTH_SUBPATH));
  }

  return list;
}

function defaultNpmRootGlobal() {
  const out = execSync('npm root -g', {
    encoding: 'utf8',
    timeout: 5000,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });
  const lines = out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length ? lines[lines.length - 1] : null;
}

/**
 * Return the path of the first existing CLI auth module, or throw a helpful error.
 * `existsSync` and `npmRootGlobal` are injectable for tests.
 */
export function resolveAuthModule({
  existsSync = fsExistsSync,
  npmRootGlobal = defaultNpmRootGlobal,
  ...options
} = {}) {
  const { platform = process.platform, env = process.env } = options;
  const p = pathFor(platform);
  const candidates = authModuleCandidates(options);

  if (env.ANDORRA_AUTH_MODULE) {
    if (existsSync(env.ANDORRA_AUTH_MODULE)) return env.ANDORRA_AUTH_MODULE;
    throw new Error(
      `ANDORRA_AUTH_MODULE is set to "${env.ANDORRA_AUTH_MODULE}", but that file does not exist.`,
    );
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  let npmRoot = null;
  try {
    npmRoot = npmRootGlobal();
  } catch {
    // npm is unavailable or failed; the error below lists the paths we tried.
  }
  if (npmRoot) {
    const candidate = p.join(npmRoot, AUTH_SUBPATH);
    if (!candidates.includes(candidate)) candidates.push(candidate);
    if (existsSync(candidate)) return candidate;
  }

  throw new Error(
    'Could not locate the Andorra Code CLI auth module.\n'
    + 'Install and sign in to the Andorra Code CLI (https://andorracode.com), then retry,\n'
    + 'or set ANDORRA_AUTH_MODULE to the full path of dist/src/auth/index.js inside @andorra-labs/code.\n'
    + 'Searched:\n  - ' + candidates.join('\n  - '),
  );
}
