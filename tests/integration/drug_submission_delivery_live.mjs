import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

// Use only a newly created non-clinical receipt from drug_submission_lost_response.mjs.
const fixture = JSON.parse(fs.readFileSync('output/drug-lost-response-evidence.json', 'utf8'));
const expectAutomaticSupply = process.argv.includes('--expect-auto-supply');
const env = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
assert(process.env.SPD_TEST_ADMIN_PASSWORD, 'Set SPD_TEST_ADMIN_PASSWORD');
const mcp = 'http://127.0.0.1:18080';
const spd = 'http://127.0.0.1:8080';
const root = mcp + '/api/spd-instances/spd-z-local-drugs';
const submissions = root + '/drug-submissions';
const approvals = spd + '/api/v1/approvals';
const apiKey = { 'x-api-key': env.APP_API_KEY };

async function request(url, { headers, method = 'GET', body, status = 200 } = {}) {
  const response = await fetch(url, {
    method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
  });
  const raw = await response.text();
  const payload = raw ? JSON.parse(raw) : {};
  assert.equal(response.status, status, `${method} ${new URL(url).pathname}: ${payload.message ?? payload.code}`);
  return { data: payload.data, response };
}
const supplier = await request(mcp + '/api/auth/login', {
  method: 'POST', headers: apiKey, body: { username: 'testMCP', password: env.MCP_TEST_PASSWORD },
});
const supplierHeaders = { ...apiKey, Authorization: 'Bearer ' + supplier.data.token };
const evidencePath = 'output/drug-submission-delivery-evidence.json';
const previous = fs.existsSync(evidencePath) ? JSON.parse(fs.readFileSync(evidencePath, 'utf8')) : null;
const evidence = previous?.original.key === fixture.key ? previous : { original: fixture, steps: [] };
try {
  const admin = await request('http://127.0.0.1:8082/api/v1/auth/login', {
    method: 'POST', body: { username: 'admin', password: process.env.SPD_TEST_ADMIN_PASSWORD },
  });
  const spdHeaders = { Authorization: 'Bearer ' + admin.data.token };
  const get = async (url, status = 200) => (await request(url, { headers: supplierHeaders, status })).data;
  const lookup = key => get(submissions + '/by-key/' + key);
  async function decide(pendingId, action) {
    for (let page = 0; page < 20; page++) {
      const { data } = await request(approvals + `?type=new-drug&status=PENDING&size=50&page=${page}`, { headers: spdHeaders });
      const task = data.content.find(row => row.id === pendingId);
      if (task) {
        assert(task.taskId && Number.isInteger(task.decisionVersion));
        const params = new URLSearchParams({
          type: 'new-drug', expectedTaskId: task.taskId, expectedVersion: String(task.decisionVersion),
        });
        await request(approvals + `/${pendingId}/${action}?${params}`, { headers: spdHeaders, method: 'POST' });
        evidence.steps.push({ pendingId, action, step: task.stepNumber, version: task.decisionVersion });
        return;
      }
      if (page + 1 >= data.totalPages) break;
    }
    assert.fail('Current approval task missing for test pending ID ' + pendingId);
  }

  const initial = await lookup(fixture.key);
  assert.equal(initial.id, fixture.id);
  assert.equal(initial.pendingId, fixture.pendingId);
  assert.match(initial.genericName, /^testMCP-响应丢失-[a-f0-9]{8}-非临床$/u);
  assert(['PENDING', 'REJECTED'].includes(initial.businessStatus));
  if (initial.businessStatus === 'PENDING') await decide(initial.pendingId, 'reject');
  const rejected = await get(submissions + '/' + initial.id + '/draft');
  assert.equal(rejected.receipt.businessStatus, 'REJECTED');
  assert(!rejected.receipt.supersededBy || rejected.receipt.supersededBy === evidence.child?.id);
  const key = evidence.child?.key ?? evidence.childKey ?? randomUUID();
  evidence.childKey = key;
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  const corrected = {
    expectedRevision: rejected.receipt.revision,
    draft: { ...rejected.draft, specification: 'TEST-DELIVERY-CORRECTED' },
  };
  async function resubmit() {
    return (await request(submissions + '/' + initial.id + '/resubmissions', {
      headers: { ...supplierHeaders, 'Idempotency-Key': key }, method: 'POST', body: corrected,
    })).data;
  }
  const child = evidence.child ? await lookup(key) : await resubmit();
  evidence.child = { key, id: child.id, pendingId: child.pendingId };
  assert.equal(child.parentSubmissionId, initial.id);
  assert.notEqual(child.pendingId, initial.pendingId);
  if (child.businessStatus === 'PENDING') assert.equal((await resubmit()).id, child.id);
  assert.equal((await lookup(fixture.key)).supersededBy, child.id);
  let current = await lookup(key);
  for (let step = 0; current.businessStatus === 'PENDING' && step < 20; step++) {
    await decide(child.pendingId, 'approve');
    current = await lookup(key);
  }
  assert.equal(current.businessStatus, 'IMPORTED');
  assert(Number.isInteger(current.formalDrugId));
  const drugId = current.formalDrugId;
  evidence.formalDrugId = drugId;
  assert.equal((await lookup(fixture.key)).businessStatus, 'REJECTED');
  const saved = await get(submissions + '/' + child.id + '/draft');
  assert.equal(saved.draft.specification, corrected.draft.specification);
  const relations = spd + '/api/v1/license/suppliers/23/drugs';
  if (expectAutomaticSupply && evidence.automaticSupplyVerified && evidence.temporaryRelationRemoved) {
    await get(root + '/drugs/' + drugId, 404);
    console.log('PASS: previously verified automatic supply remains revoked');
  } else {
    if (!expectAutomaticSupply) {
      await get(root + '/drugs/' + drugId, 404);
      await request(relations, { headers: spdHeaders, method: 'POST', body: { drugId, status: 'ACTIVE' } });
    }
    evidence.temporaryRelationRemoved = false;
    const detail = await get(root + '/drugs/' + drugId);
    try {
      assert.equal(detail.id, drugId);
      evidence.hospitalDrugCode = detail.hospitalDrugCode;
      const catalog = await get(root + '/drugs?' + new URLSearchParams({ keyword: initial.genericName }));
      assert.deepEqual(catalog.records.map(item => item.id), [drugId]);
      if (expectAutomaticSupply) evidence.automaticSupplyVerified = true;
    } finally {
      await request(relations + '/' + drugId, { headers: spdHeaders, method: 'DELETE' });
    }
    await get(root + '/drugs/' + drugId, 404);
    const revokedCatalog = await get(root + '/drugs?' + new URLSearchParams({ keyword: initial.genericName }));
    assert(!revokedCatalog.records.some(item => item.id === drugId));
    assert.equal((await lookup(key)).businessStatus, 'IMPORTED');
    evidence.temporaryRelationRemoved = true;
    console.log('PASS: rejection, idempotent resubmission, approval, import, catalog access and revocation');
  }
} finally {
  fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  await request(mcp + '/api/auth/logout', {
    method: 'POST', headers: { ...supplierHeaders, Cookie: supplier.response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') },
  });
}
