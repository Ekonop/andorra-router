import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

const ROUTER_URL = 'http://127.0.0.1:8787';

function get(path) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${ROUTER_URL}${path}`, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
  });
}

describe('andorra-router', () => {
  it('serves /health with mode direct-inference', async () => {
    const res = await get('/health');
    assert.equal(res.status, 200);
    const json = JSON.parse(res.body);
    assert.equal(json.mode, 'direct-inference');
  });

  it('rejects unknown route with 404', async () => {
    const res = await get('/nope');
    assert.equal(res.status, 404);
  });
});
