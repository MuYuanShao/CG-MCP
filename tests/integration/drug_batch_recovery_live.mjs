import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { randomUUID } from 'node:crypto';

// 在 18081 启动临时 MCP，JVM 使用 http.proxyHost=127.0.0.1、http.proxyPort=18082、http.nonProxyHosts=。
// 成功时产生一条非临床待审批申请，并清除 MCP 测试批次。
const settings = Object.fromEntries(fs.readFileSync(new URL('../../.env', import.meta.url), 'utf8')
  .split(/\r?\n/).filter(line => /^[A-Z_]+=/.test(line))
  .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
const base = 'http://127.0.0.1:18081';
const route = '/api/spd-instances/spd-z-local-drugs/drug-submission-batch';
const spdRoute = '/api/v1/integration/mcp/drug-submissions';
let originalKey;
let writes = 0;
let confirmReceipt;
let releaseReceipt;
const committed = new Promise(resolve => { confirmReceipt = resolve; });
const hold = new Promise(resolve => { releaseReceipt = resolve; });

const proxy = http.createServer((req, res) => {
  const target = new URL(req.url, 'http://127.0.0.1:8080');
  if (target.protocol !== 'http:' || !['127.0.0.1:8080', 'localhost:8080'].includes(target.host)
      || !target.pathname.startsWith('/api/v1/integration/mcp/')) {
    res.writeHead(403).end();
    return;
  }
  const write = req.method === 'POST' && target.pathname === spdRoute;
  if (write) writes++;
  const upstream = http.request(target, { method: req.method, headers: { ...req.headers, host: target.host } }, response => {
    if (write && req.headers['x-mcp-idempotency-key'] === originalKey && response.statusCode === 200) {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', async () => {
        confirmReceipt(JSON.parse(Buffer.concat(chunks)).data);
        await hold;
        res.destroy();
      });
      return;
    }
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  upstream.on('error', () => res.destroy());
  req.pipe(upstream);
});
await new Promise(resolve => proxy.listen(18082, '127.0.0.1', resolve));
console.log('Fault proxy ready on 18082');

const sessions = [];
async function request(path, token, options = {}) {
  const headers = { 'x-api-key': settings.APP_API_KEY, ...options.headers };
  if (token) headers.Authorization = 'Bearer ' + token;
  const response = await fetch(base + path, { ...options, headers, signal: AbortSignal.timeout(35000) });
  const body = await response.json();
  return { status: response.status, data: body.data, code: body.code };
}
async function login(username, password) {
  const result = await request('/api/auth/login', null, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(result.status, 200, 'Test account login failed');
  sessions.push(result.data.token);
  return result.data.token;
}
function mutate(token, revision, action) {
  return request(route + (action ? '/' + action : ''), token, {
    method: action ? 'POST' : 'DELETE', headers: { 'If-Match': revision },
  });
}

try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      ready = (await fetch(base + '/actuator/health', { signal: AbortSignal.timeout(1000) })).ok;
      if (ready) break;
    } catch { /* 等待临时实例启动 */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  assert(ready, 'Temporary MCP did not start');
  const first = await login('testMCP', settings.MCP_TEST_PASSWORD);
  const second = await login('testMCP', settings.MCP_TEST_PASSWORD);
  const admin = await login(settings.APP_ADMIN_USERNAME, settings.APP_ADMIN_PASSWORD);
  const empty = await request(route, first);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data.rows, [], 'Refusing to overwrite an existing batch');
  const label = 'testMCP-跨标签恢复-' + randomUUID().slice(0, 8) + '-非临床';
  const prepared = await request(route, first, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([2, 3].map(rowNumber => ({ rowNumber, draft: {
      genericName: label + rowNumber, specification: 'TEST-RECOVERY', manufacturer: 'testMCP非真实药厂',
      purchasePrice: 1, productCategory: 'CHEMICAL',
    } }))),
  });
  assert.equal(prepared.status, 200);
  const initial = prepared.data;
  originalKey = initial.rows[0].key;
  assert.deepEqual((await request(route, second)).data, initial);
  const other = await request(route, admin);
  assert([200, 403].includes(other.status));
  if (other.status === 200) assert(!other.data.rows.some(row => row.key === originalKey));
  const wrongHospital = route.replace('spd-z-local-drugs', 'batch-test-missing-hospital');
  assert.equal((await request(wrongHospital, first)).status, 403);
  assert.equal((await mutate(admin, initial.revision, 'advance')).status === 200, false);

  const advancing = mutate(first, initial.revision, 'advance');
  const receipt = await Promise.race([committed, advancing.then(() => null)]);
  assert.equal(receipt?.accepted, true);
  const claimed = (await request(route, second)).data;
  assert.equal(claimed.busy, true);
  assert.equal(claimed.rows[0].state, 'uncertain');
  assert.equal((await mutate(second, initial.revision, 'advance')).status, 409);
  assert.equal((await mutate(second, claimed.revision, 'advance')).status, 409);
  releaseReceipt();
  const uncertain = await advancing;
  assert.equal(uncertain.status, 200);
  assert.deepEqual(uncertain.data.rows.map(row => row.state), ['uncertain', 'queued']);

  const fresh = await login('testMCP', settings.MCP_TEST_PASSWORD);
  const restored = (await request(route, fresh)).data;
  assert.equal(restored.rows[0].key, originalKey);
  const checked = await mutate(fresh, restored.revision, 'reconcile');
  assert.equal(checked.status, 200);
  assert.deepEqual(checked.data.rows.map(row => row.state), ['accepted', 'queued']);
  const cancelled = await mutate(fresh, checked.data.revision, 'cancel');
  assert.equal(cancelled.status, 200);
  assert.deepEqual(cancelled.data.rows.map(row => row.state), ['accepted', 'cancelled']);
  assert.equal(writes, 1);
  assert.equal((await mutate(fresh, cancelled.data.revision, null)).status, 200);
  console.log('PASS: persisted batch, owner and hospital isolation, concurrent claim, lost real SPD receipt, and new login recovery');
} finally {
  releaseReceipt();
  for (const token of sessions) await request('/api/auth/logout', token, { method: 'POST' }).catch(() => {});
  proxy.closeAllConnections();
  await new Promise(resolve => proxy.close(resolve));
}
