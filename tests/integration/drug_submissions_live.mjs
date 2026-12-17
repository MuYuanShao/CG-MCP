import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
const values = Object.fromEntries(fs.readFileSync(new URL('../../.env', import.meta.url), 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
const host = 'http://localhost:18080';
const base = `${host}/api/spd-instances/spd-z-local-drugs/drug-submissions`;
let cookies = '', token = '', checks = 0;
const evidence = { created: [], checks: [] };
async function request(url, { method = 'GET', draft, key } = {}) {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'x-api-key': values.APP_API_KEY,
    ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}), ...(cookies ? { Cookie: cookies } : {}) },
    ...(draft === undefined ? {} : { body: JSON.stringify(draft) }) });
  const body = await response.json(); return { status: response.status, body, response };
}
function check(condition, description) { if (!condition) throw new Error(description); checks++; evidence.checks.push(description); console.log(`PASS: ${description}`); }
const fixture = () => ({ genericName: `testMCP-外部提交-${randomUUID().slice(0, 8)}-非临床`, specification: 'TEST-ONLY',
  manufacturer: 'testMCP非真实药厂', dosageForm: '联调测试剂型', purchasePrice: 1, productCategory: 'CHEMICAL' });
try {
  const login = await request(`${host}/api/auth/login`, { method: 'POST', draft: { username: 'testMCP', password: values.MCP_TEST_PASSWORD } });
  check(login.status === 200 && login.body.data.permissions.includes('drugs:submit'), 'explicit test write permission');
  token = login.body.data.token;
  cookies = login.response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  const key = randomUUID(), draft = fixture();
  const created = await request(base, { method: 'POST', key, draft });
  check(created.status === 200, `submission accepted (HTTP ${created.status}: ${created.body.message})`);
  const receipt = created.body.data;
  evidence.created.push({ key, id: receipt.id, pendingId: receipt.pendingId, genericName: draft.genericName });
  check(receipt.accepted && receipt.businessStatus === 'PENDING' && receipt.formalDrugId === null, 'accepted is pending, not admitted');
  const replay = await request(base, { method: 'POST', key, draft });
  check(replay.status === 200 && replay.body.data.id === receipt.id && replay.body.data.pendingId === receipt.pendingId, 'same key and body returns same receipt');
  const conflict = await request(base, { method: 'POST', key, draft: { ...draft, purchasePrice: 2 } });
  check(conflict.status === 409, 'same key different body rejected');
  const lookup = await request(`${base}/by-key/${key}`);
  check(lookup.status === 200 && lookup.body.data.id === receipt.id, 'lookup original key');
  const failedKey = randomUUID();
  const invalid = await request(base, { method: 'POST', key: failedKey, draft: { ...fixture(), supplierId: 24 } });
  check(invalid.status === 400, 'browser supplier override rejected');
  check((await request(`${base}/by-key/${failedKey}`)).status === 404, 'rejected draft leaves no receipt');
  const rollbackKey = randomUUID(), rollbackDraft = { ...fixture(), productCategory: 'INVALID_TEST_CATEGORY' };
  const rollback = await request(base, { method: 'POST', key: rollbackKey, draft: rollbackDraft });
  check(rollback.status === 400, 'original SPD business validation rejects invalid category');
  check((await request(`${base}/by-key/${rollbackKey}`)).status === 404, 'business failure rolls back reserved submission');
  const parallelKey = randomUUID(), parallelDraft = fixture();
  const concurrent = await Promise.all([1, 2].map(() => request(base, { method: 'POST', key: parallelKey, draft: parallelDraft })));
  check(concurrent.every(result => result.status === 200) && concurrent[0].body.data.id === concurrent[1].body.data.id, 'concurrent same key creates one result');
  evidence.created.push({ key: parallelKey, id: concurrent[0].body.data.id, pendingId: concurrent[0].body.data.pendingId, genericName: parallelDraft.genericName });
  const list = await request(base);
  check(list.status === 200 && list.body.data.content.some(item => item.id === receipt.id), 'own list contains created receipt');
  console.log(`Completed ${checks} live submission checks.`);
} finally {
  fs.mkdirSync('output', { recursive: true });
  fs.writeFileSync('output/drug-submission-live-evidence.json', JSON.stringify(evidence, null, 2));
  if (token) await request(`${host}/api/auth/logout`, { method: 'POST' });
}
