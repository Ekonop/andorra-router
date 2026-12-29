import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

describe('andorra-router', () => {
  it('gate template has required keys', async () => {
    const gate = JSON.parse(await readFile(join(import.meta.dirname, 'andorra-gate.json'), 'utf8'));
    assert.equal(typeof gate.systemPrompt, 'string');
    assert.ok(gate.systemPrompt.length > 6000);
    assert.equal(gate.completeAgentTool?.function?.name, 'complete_agent');
  });

  it('server.mjs exports no syntax errors', async () => {
    const src = await readFile(join(import.meta.dirname, 'server.mjs'), 'utf8');
    // parse-only check: node --check
    new Function('require', 'module', 'exports', src.replace(/^import .*$/gm, '').replace(/^export .*$/gm, ''));
  });
});
