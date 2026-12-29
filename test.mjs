import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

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
