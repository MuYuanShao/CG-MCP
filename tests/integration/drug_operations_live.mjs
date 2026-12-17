import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { randomUUID } from 'node:crypto';

// 启动本脚本后，在 18081 启动临时 MCP，JVM 设置 http.proxyHost=127.0.0.1、
// http.proxyPort=18082、http.nonProxyHosts=。联调会创建一份测试申请和一份无效合同样张。
const settings = Object.fromEntries(fs.readFileSync(new URL('../../.env', import.meta.url), 'utf8')
  .split(/\r?\n/).filter(line => /^[A-Z_]+=/.test(line))
  .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
const base = 'http://127.0.0.1:18081';
const instance = '/api/spd-instances/spd-z-local-drugs';
const submissionKey = randomUUID();
const contractKey = randomUUID();
const drops = new Set([submissionKey, contractKey]);
const receipts = new Map();
const proxy = http.createServer((req, res) => {
  const target = new URL(req.url, 'http://127.0.0.1:8080');
  if (target.protocol !== 'http:' || target.username || target.password
      || !['127.0.0.1:8080', 'localhost:8080'].includes(target.host)
      || !target.pathname.startsWith('/api/v1/integration/mcp/')) {
    res.writeHead(403).end();
    return;
  }
  const key = req.headers['x-mcp-idempotency-key'];
  const upstream = http.request(target, { method: req.method, headers: { ...req.headers, host: target.host } }, response => {
    if (req.method === 'POST' && drops.has(key) && response.statusCode === 200) {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        const receipt = JSON.parse(Buffer.concat(chunks)).data;
        if (receipt?.accepted) {
          receipts.set(key, receipt);
          drops.delete(key);
          res.destroy();
        } else {
          res.writeHead(200, response.headers).end(Buffer.concat(chunks));
        }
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
async function request(path, session, options = {}) {
  const headers = { 'x-api-key': settings.APP_API_KEY, ...session?.headers, ...options.headers };
  const response = await fetch(base + path, { ...options, headers, signal: AbortSignal.timeout(35000) });
  return { status: response.status, data: (await response.json()).data };
}
async function login(username, password) {
  const response = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': settings.APP_API_KEY },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(response.status, 200, 'Test account login failed');
  const data = (await response.json()).data;
  const session = { headers: { Authorization: `Bearer ${data.token}` },
    cookie: response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  sessions.push(session);
  return session;
}

try {
  let ready = false;
  for (let i = 0; i < 45; i++) {
    try {
      ready = (await fetch(base + '/actuator/health', { signal: AbortSignal.timeout(1500) })).ok;
      if (ready) break;
    } catch { /* 等待临时实例启动 */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  assert(ready, 'Temporary MCP did not start');
  const owner = await login('testMCP', settings.MCP_TEST_PASSWORD);
  const journal = instance + '/drug-operations';
  const uploads = instance + '/drugs/49/contracts/uploads';
  const specimen = fs.readFileSync('output/testMCP-invalid-test-specimen.pdf');
  const draft = { genericName: `testMCP-回查联调-${submissionKey.slice(0, 8)}-非临床`,
    specification: 'TEST-JOURNAL', manufacturer: 'testMCP非真实药厂', purchasePrice: 1, productCategory: 'CHEMICAL' };
  const submit = () => request(instance + '/drug-submissions', owner, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': submissionKey },
    body: JSON.stringify(draft),
  });
  const upload = () => {
    const form = new FormData();
    form.append('file', new File([specimen], 'testMCP-无效回查合同样张.pdf', { type: 'application/pdf' }));
    form.append('expiryDate', '2027-11-09');
    return request(uploads, owner, { method: 'POST', headers: { 'Idempotency-Key': contractKey }, body: form });
  };
  for (const [key, write, expectedKind, errorCode] of [
    [submissionKey, submit, 'SUBMISSION', 'SUBMISSION_RESULT_UNCERTAIN'],
    [contractKey, upload, 'CONTRACT_UPLOAD', 'CONTRACT_UPLOAD_RESULT_UNCERTAIN'],
  ]) {
    assert.equal((await write()).status, 503, 'Dropped SPD response must leave result uncertain');
    assert(receipts.has(key), 'SPD did not commit before its response was dropped');
    const listed = await request(journal, owner);
    assert.equal(listed.status, 200);
    const item = listed.data.items.find(row => row.requestKey === key);
    assert.equal(item?.kind, expectedKind);
    assert.equal(item.accepted, false);
    assert.equal(item.errorCode, errorCode);
    assert.deepEqual(Object.keys(item).sort(), ['accepted', 'createdAt', 'drugId', 'errorCode', 'id', 'kind', 'requestKey', 'updatedAt']);
    const freshSession = await login('testMCP', settings.MCP_TEST_PASSWORD);
    const reconciled = await request(`${journal}/${item.id}/reconcile`, freshSession, { method: 'POST' });
    assert.equal(reconciled.status, 200);
    assert.equal(reconciled.data.accepted, true);
    if (expectedKind === 'SUBMISSION') assert.equal(reconciled.data.businessStatus, receipts.get(key).businessStatus);
    else assert.equal(reconciled.data.available, true);
    const updated = (await request(journal, freshSession)).data.items.find(row => row.requestKey === key);
    assert.equal(updated.accepted, true);
    assert.equal(updated.errorCode, null);
    const replay = await write();
    assert.equal(replay.status, 200);
    assert.equal(replay.data.id, receipts.get(key).id, 'Same request key created another SPD record');
    console.log(`PASS: ${expectedKind} retained a lost SPD response, reconciled after a new login, and reused the original receipt`);
  }
  const other = await login(settings.APP_ADMIN_USERNAME, settings.APP_ADMIN_PASSWORD);
  const ownerRows = (await request(journal, owner)).data.items.filter(row => [submissionKey, contractKey].includes(row.requestKey));
  const otherRows = await request(journal, other);
  assert.equal(otherRows.status, 200);
  assert(!otherRows.data.items.some(row => ownerRows.some(item => item.id === row.id)));
  for (const row of ownerRows) {
    assert.equal((await request(`${journal}/${row.id}/reconcile`, other, { method: 'POST' })).status, 404);
  }
  console.log('PASS: other account cannot list or reconcile either record');
} finally {
  for (const session of sessions) {
    await request('/api/auth/logout', session, { method: 'POST', headers: { Cookie: session.cookie } }).catch(() => {});
  }
  proxy.closeAllConnections();
  await new Promise(resolve => proxy.close(resolve));
}
