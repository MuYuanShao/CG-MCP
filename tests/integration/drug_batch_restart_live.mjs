import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

// 先执行 mvn -f server/pom.xml dependency:build-classpath -Dmdep.outputFile=target/batch-test-classpath.txt。
// --interrupt 创建一条非临床测试申请，并在 SPD-Z 受理后终止临时 MCP。
const root = process.cwd();
const settings = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line))
  .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim().replace(/^(['"])(.*)\1$/, '$2')]));
const classpath = path.join(root, 'server/target/classes') + path.delimiter
  + fs.readFileSync('server/target/batch-test-classpath.txt', 'utf8').trim();
const base = 'http://127.0.0.1:18081';
const route = '/api/spd-instances/spd-z-local-drugs/drug-submission-batch';
let child;
const interrupt = process.argv.includes('--interrupt');
const bindingTest = process.argv.includes('--binding');
const rejectionTest = process.argv.includes('--rejection');
const concurrencyTest = process.argv.includes('--concurrency');
assert([interrupt, bindingTest, rejectionTest, concurrencyTest].filter(Boolean).length <= 1, 'Choose one test mode');
const spdPath = '/api/v1/integration/mcp/drug-submissions';
let originalKey;
let writeCount = 0;
let upstreamReceipt;
const proxy = http.createServer((req, res) => {
  const target = new URL(req.url, 'http://127.0.0.1:8080');
  const submit = req.method === 'POST' && target.pathname === spdPath
    && req.headers['x-mcp-idempotency-key'] === originalKey && writeCount === 0;
  const lookup = req.method === 'GET' && target.pathname === spdPath + '/by-key/' + originalKey;
  if (target.protocol !== 'http:' || !['127.0.0.1:8080', 'localhost:8080'].includes(target.host)
      || (!submit && !lookup)) return res.writeHead(403).end();
  if (submit) writeCount++;
  const upstream = http.request(target, { method: req.method, headers: { ...req.headers, host: target.host } }, incoming => {
    if (!submit || incoming.statusCode !== 200) {
      res.writeHead(incoming.statusCode, incoming.headers);
      incoming.pipe(res);
      return;
    }
    const chunks = [];
    incoming.on('data', chunk => chunks.push(chunk));
    incoming.on('end', () => {
      upstreamReceipt = JSON.parse(Buffer.concat(chunks)).data;
    });
  });
  upstream.on('error', () => res.destroy());
  req.pipe(upstream);
});

async function request(url, token, options = {}, expectedStatus = 200) {
  const response = await fetch(base + url, {
    ...options, signal: AbortSignal.timeout(10000), headers: {
      'x-api-key': settings.APP_API_KEY, 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}), ...options.headers,
    },
  });
  assert.equal(response.status, expectedStatus, 'Unexpected response from ' + url);
  return (await response.json()).data;
}
async function login(username = 'testMCP', password = settings.MCP_TEST_PASSWORD) {
  return (await request('/api/auth/login', null, {
    method: 'POST', body: JSON.stringify({ username, password }),
  })).token;
}

function prepareBatch(token, genericName, specification = 'TEST') {
  return request(route, token, { method: 'POST', body: JSON.stringify([{
    rowNumber: 2, draft: { genericName, specification, manufacturer: 'testMCP非真实药厂',
      purchasePrice: 1, productCategory: 'CHEMICAL' },
  }]) });
}

async function verifyConcurrentPreparation(token) {
  const second = await login();
  const results = await Promise.allSettled([
    prepareBatch(token, 'testMCP并发-A-非临床'),
    prepareBatch(second, 'testMCP并发-B-非临床'),
  ]);
  const winners = results.filter(result => result.status === 'fulfilled');
  const conflicts = results.filter(result => result.status === 'rejected');
  assert.equal(winners.length, 1);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].reason.actual, 409);
  const original = winners[0].value;
  assert.deepEqual(await request(route, second), original);
  const clear = revision => ({ method: 'DELETE', headers: { 'If-Match': revision } });
  assert.deepEqual((await request(route, second, clear(original.revision))).rows, []);
  const replacement = await prepareBatch(second, 'testMCP后续批次-非临床');
  assert.notEqual(replacement.rows[0].key, original.rows[0].key);
  await request(route, token, clear(original.revision), 409);
  await request(route + '/advance', token, { method: 'POST', headers: { 'If-Match': original.revision } }, 409);
  assert.deepEqual(await request(route, second), replacement);
  assert.deepEqual((await request(route, second, clear(replacement.revision))).rows, []);
  for (const session of [second, token]) await request('/api/auth/logout', session, { method: 'POST' });
  console.log('PASS: concurrent preparation kept one batch and a stale session could neither advance nor delete its replacement');
}

async function verifyBinding(token, prepared) {
  const admin = await login(settings.APP_ADMIN_USERNAME, settings.APP_ADMIN_PASSWORD);
  const instance = route.slice(0, route.lastIndexOf('/'));
  const users = await request(instance + '/drug-access-users', admin);
  const account = users.find(user => user.username === 'testMCP');
  assert(account, 'Missing testMCP account');
  const bindingPath = instance + '/subject-bindings/' + account.id;
  const original = await request(bindingPath, admin);
  assert(original?.enabled && Number.isSafeInteger(original.supplierId) && original.supplierId > 0);
  const save = value => request(bindingPath, admin, { method: 'PUT', body: JSON.stringify(value) });
  try {
    await save({ ...original, enabled: false });
    await request(route, token, {}, 403);
    const advance = { method: 'POST', headers: { 'If-Match': prepared.revision } };
    await request(route + '/advance', token, advance, 403);
    const otherSupplier = original.supplierId === 2147483647 ? 2147483646 : 2147483647;
    await save({ supplierId: otherSupplier, enabled: true });
    assert.deepEqual((await request(route, token)).rows, []);
    await request(route + '/advance', token, advance, 409);
  } finally {
    assert.deepEqual(await save(original), original);
    await request('/api/auth/logout', admin, { method: 'POST' });
  }
  assert.deepEqual(await request(route, token), prepared);
  await request(route, token, { method: 'DELETE', headers: { 'If-Match': prepared.revision } });
  await request('/api/auth/logout', token, { method: 'POST' });
  console.log('PASS: revoked binding denies access, a different supplier cannot use the old batch, and restored binding recovers the original key');
}
async function start() {
  child = spawn('C:/Program Files/Java/jdk-21.0.11/bin/java.exe', [
    '-Xms32m', '-Xmx180m', '-XX:+UseSerialGC',
    ...(interrupt ? ['-Dhttp.proxyHost=127.0.0.1', '-Dhttp.proxyPort=18082', '-Dhttp.nonProxyHosts='] : []),
    '-cp', classpath,
    'com.spd.mcp.api.SpdMcpApiApplication', '--server.address=127.0.0.1', '--server.port=18081',
  ], { cwd: path.join(root, 'server'), env: { ...process.env, ...settings }, windowsHide: true, stdio: 'ignore' });
  const deadline = Date.now() + 40000;
  while (Date.now() < deadline) {
    assert.equal(child.exitCode, null, 'Temporary MCP exited during startup');
    try {
      if ((await fetch(base + '/actuator/health', { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch { /* 等待本脚本启动的进程 */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Temporary MCP did not become ready');
}
async function stop() {
  if (!child || child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

// 端口已被其他进程占用时停止测试。
let occupied = false;
try {
  await fetch(base + '/actuator/health', { signal: AbortSignal.timeout(1000) });
  occupied = true;
} catch { /* 预期端口未启动 */ }
assert.equal(occupied, false, 'Temporary test port is already in use');
try {
  if (interrupt) {
    proxy.listen(18082, '127.0.0.1');
    await once(proxy, 'listening');
  }
  await start();
  const token = await login();
  assert.deepEqual((await request(route, token)).rows, [], 'Refusing to overwrite an existing batch');
  if (concurrencyTest) {
    await verifyConcurrentPreparation(token);
  } else {
    const prepared = await prepareBatch(token, 'testMCP进程重启-非临床草稿', rejectionTest ? '' : 'TEST');
    if (bindingTest) {
      await verifyBinding(token, prepared);
    } else if (rejectionTest) {
      const key = prepared.rows[0].key;
      const rejected = await request(route + '/advance', token, {
        method: 'POST', headers: { 'If-Match': prepared.revision },
      });
      assert.equal(rejected.rows[0].state, 'rejected');
      assert.equal(rejected.rows[0].key, key);
      assert.match(rejected.rows[0].message, /必填项|字段格式/);
      assert.equal(rejected.rows[0].draft.specification, '');
      const lookup = route.replace(/drug-submission-batch$/, 'drug-submissions') + '/by-key/' + key;
      await request(lookup, token, {}, 404);
      assert.deepEqual(await request(route, token), rejected);
      const cleared = await request(route, token, { method: 'DELETE', headers: { 'If-Match': rejected.revision } });
      assert.deepEqual(cleared.rows, []);
      await request('/api/auth/logout', token, { method: 'POST' });
      console.log('PASS: real SPD-Z validation rejected the row, persisted its reason and key, and created no application');
    } else {
      let advancing;
      if (interrupt) {
        originalKey = prepared.rows[0].key;
        advancing = request(route + '/advance', token, { method: 'POST', headers: { 'If-Match': prepared.revision } })
          .catch(error => error);
        const deadline = Date.now() + 9000;
        while (!upstreamReceipt && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal(upstreamReceipt?.accepted, true, 'SPD-Z must accept before interruption');
        assert.equal(upstreamReceipt.submissionKey, originalKey);
      }
      await stop();
      if (advancing) assert(await advancing instanceof Error, 'Interrupted request unexpectedly completed');
      await start();
      const fresh = await login();
      let restored = await request(route, fresh);
      if (interrupt) {
        assert.equal(restored.busy, true);
        assert.equal(restored.rows[0].state, 'uncertain');
        assert.equal(restored.rows[0].key, originalKey);
        const journalPath = route.replace(/drug-submission-batch$/, 'drug-operations');
        const beforeReceipt = (await request(journalPath, fresh)).items.find(item => item.requestKey === originalKey);
        assert(beforeReceipt);
        assert.equal(beforeReceipt.accepted, false);
        console.log('PASS: restarted MCP retained the in-flight row and its active lease');
        const deadline = Date.now() + 95000;
        while (restored.busy && Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 2000));
          restored = await request(route, fresh);
        }
        assert.equal(restored.busy, false, 'Persisted lease did not expire');
        restored = await request(route + '/reconcile', fresh, { method: 'POST', headers: { 'If-Match': restored.revision } });
        assert.equal(restored.rows[0].state, 'accepted');
        assert.equal(restored.rows[0].key, originalKey);
        assert.equal(writeCount, 1);
        const afterReceipt = (await request(journalPath, fresh)).items.find(item => item.requestKey === originalKey);
        assert(afterReceipt);
        assert.equal(afterReceipt.id, beforeReceipt.id);
        assert.equal(afterReceipt.accepted, true);
        assert.equal(afterReceipt.errorCode, null);
        console.log('PASS: the same operation journal record moved from uncertain to accepted after batch reconciliation');
        console.log('PASS: expired lease recovered the real SPD-Z receipt with the original key and one POST');
      } else {
        assert.deepEqual(restored, prepared, 'Restart changed batch progress or the original key');
      }
      const cleared = await request(route, fresh, { method: 'DELETE', headers: { 'If-Match': restored.revision } });
      assert.deepEqual(cleared.rows, []);
      await request('/api/auth/logout', fresh, { method: 'POST' });
      await request('/api/auth/logout', token, { method: 'POST' });
      console.log('PASS: real MCP process termination and restart preserved the batch, revision, draft and original key');
    }
  }
} finally {
  await stop();
  if (proxy.listening) {
    proxy.closeAllConnections();
    await new Promise(resolve => proxy.close(resolve));
  }
}
