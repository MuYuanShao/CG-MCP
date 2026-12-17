import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const values = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter(line => /^[A-Z_]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
const base = 'http://127.0.0.1:18080';
const root = base + '/api/spd-instances/spd-z-local-drugs/drugs';
const sessions = [], checks = [];
function check(ok, message) { if (!ok) throw Error(message); checks.push(message); console.log('PASS: ' + message); }
async function login(username, password) {
  const response = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': values.APP_API_KEY }, body: JSON.stringify({ username, password }) });
  const body = await response.json(); if (!response.ok) throw Error('Login failed');
  const session = { headers: { 'x-api-key': values.APP_API_KEY, Authorization: `Bearer ${body.data.token}` }, cookie: response.headers.getSetCookie().map(x => x.split(';')[0]).join('; ') };
  sessions.push(session); return session;
}
try {
  const test = await login('testMCP', values.MCP_TEST_PASSWORD);
  for (const [name, filters] of [['all', {}], ['filtered', { productCategory: 'MCP_TEST_ONLY', dosageForm: '联调测试剂型' }], ['empty', { keyword: 'testMCP-no-such-export-drug-20261105' }]]) {
    const expected = [];
    for (let page = 1; ; page++) {
      const response = await fetch(root + '?' + new URLSearchParams({ ...filters, current: String(page), pageSize: '100' }), { headers: test.headers });
      const body = await response.json(); check(response.ok && Array.isArray(body.data?.records), 'authorized source query: ' + name);
      expected.push(...body.data.records); if (expected.length >= body.data.total) break;
      if (page > 50) throw Error('Fixture exceeds export test limit');
    }
    const response = await fetch(root + '/export?' + new URLSearchParams(filters), { headers: test.headers });
    check(response.status === 200, 'export accepted: ' + name + ' (HTTP ' + response.status + ')');
    check(response.headers.get('cache-control') === 'no-store' && response.headers.get('content-disposition')?.includes('attachment'), 'safe export headers: ' + name);
    const file = `output/drug-export-${name}.xlsx`, json = `output/drug-export-${name}-expected.json`;
    fs.writeFileSync(file, Buffer.from(await response.arrayBuffer())); fs.writeFileSync(json, JSON.stringify(expected));
    const result = spawnSync(process.env.MCP_TEST_PYTHON ?? 'C:/Users/Admin/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe', ['tests/integration/check_drug_export.py', file, json], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    check(result.status === 0, 'real workbook exactly matches authorized rows: ' + name + (result.status ? ': ' + result.stderr : ''));
  }
  const denied = await fetch(root + '/export', { headers: { 'x-api-key': values.APP_API_KEY } }); check(denied.status === 401, 'unauthenticated export denied');
  const invalid = await fetch(root + '/export?keyword=' + 'x'.repeat(101), { headers: test.headers }); check(invalid.status === 400, 'oversized filter rejected');
} finally {
  fs.writeFileSync('output/drug-export-live-evidence.json', JSON.stringify({ checks }, null, 2));
  for (const session of sessions) await fetch(base + '/api/auth/logout', { method: 'POST', headers: { ...session.headers, 'Content-Type': 'application/json', Cookie: session.cookie } });
}
