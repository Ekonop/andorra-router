import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, win32, posix } from 'node:path';
import { AUTH_SUBPATH, authModuleCandidates, resolveAuthModule } from './lib/auth-module.mjs';

const DIR = import.meta.dirname;

describe('andorra-router', () => {
  it('gate template has the required keys', async () => {
    const gate = JSON.parse(await readFile(join(DIR, 'andorra-gate.json'), 'utf8'));
    assert.equal(typeof gate.systemPrompt, 'string');
    assert.ok(gate.systemPrompt.length > 6000, 'systemPrompt should be the full CLI prompt');
    assert.equal(gate.completeAgentTool?.function?.name, 'complete_agent');
  });

  it('server.mjs passes node --check', () => {
    execFileSync(process.execPath, ['--check', join(DIR, 'server.mjs')], { stdio: 'pipe' });
  });

  it('server.mjs wires the expected routes', async () => {
    const src = await readFile(join(DIR, 'server.mjs'), 'utf8');
    for (const needle of ['/v1/chat/completions', '/v1/models', '/health']) {
      assert.ok(src.includes(needle), `expected server.mjs to reference ${needle}`);
    }
    assert.ok(src.includes('gate.completeAgentTool'), 'expected the gate tool to be injected');
    assert.ok(src.includes("tool_choice: 'none'"), 'expected tool_choice none');
  });
});

describe('auth module discovery', () => {
  it('includes the bundled runtime layout on POSIX', () => {
    const candidates = authModuleCandidates({
      platform: 'linux',
      env: {},
      home: '/home/me',
      execPath: '/usr/bin/node',
    });
    assert.ok(candidates.includes(posix.join('/home/me/.andorracode/runtime/node/lib/node_modules', AUTH_SUBPATH)));
    assert.ok(candidates.includes('/usr/local/lib/node_modules/' + AUTH_SUBPATH));
  });

  it('includes the Windows npm global and bundled layouts', () => {
    const candidates = authModuleCandidates({
      platform: 'win32',
      env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' },
      home: 'C:\\Users\\me',
      execPath: 'C:\\Program Files\\nodejs\\node.exe',
      andorraHome: 'C:\\Users\\me\\.andorracode',
    });
    assert.ok(candidates.includes(win32.join('C:\\Users\\me\\AppData\\Roaming/npm/node_modules', AUTH_SUBPATH)));
    assert.ok(candidates.includes(win32.join('C:\\Users\\me\\.andorracode', 'runtime/node/lib/node_modules', AUTH_SUBPATH)));
    assert.ok(candidates.includes(win32.join('C:\\Program Files\\nodejs', 'node_modules', AUTH_SUBPATH)));
  });

  it('returns the first existing candidate on Windows', () => {
    const existing = 'C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@andorra-labs\\code\\dist\\src\\auth\\index.js';
    const found = resolveAuthModule({
      platform: 'win32',
      env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' },
      home: 'C:\\Users\\me',
      execPath: 'C:\\Program Files\\nodejs\\node.exe',
      existsSync: (candidate) => candidate === existing,
      npmRootGlobal: () => null,
    });
    assert.equal(found, existing);
  });

  it('honours ANDORRA_AUTH_MODULE and errors when it is missing', () => {
    const override = 'D:\\custom\\auth\\index.js';
    assert.equal(
      resolveAuthModule({
        platform: 'win32',
        env: { ANDORRA_AUTH_MODULE: override },
        existsSync: (candidate) => candidate === override,
        npmRootGlobal: () => null,
      }),
      override,
    );
    assert.throws(
      () => resolveAuthModule({
        platform: 'win32',
        env: { ANDORRA_AUTH_MODULE: override },
        existsSync: () => false,
        npmRootGlobal: () => null,
      }),
      /ANDORRA_AUTH_MODULE is set/,
    );
  });

  it('falls back to `npm root -g` and throws a helpful error when nothing exists', () => {
    const npmRoot = 'D:\\npm-global';
    const expected = win32.join(npmRoot, AUTH_SUBPATH);
    assert.equal(
      resolveAuthModule({
        platform: 'win32',
        env: {},
        home: 'C:\\Users\\me',
        execPath: 'C:\\Program Files\\nodejs\\node.exe',
        existsSync: (candidate) => candidate === expected,
        npmRootGlobal: () => npmRoot,
      }),
      expected,
    );
    assert.throws(
      () => resolveAuthModule({
        platform: 'linux',
        env: {},
        home: '/home/me',
        execPath: '/usr/bin/node',
        existsSync: () => false,
        npmRootGlobal: () => null,
      }),
      /Could not locate the Andorra Code CLI auth module/,
    );
  });
});
