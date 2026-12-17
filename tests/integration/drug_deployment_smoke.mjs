import assert from 'node:assert/strict';
import fs from 'node:fs';

const config = fs.existsSync('.env') ? Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line))
  .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()])) : {};
const base = (process.env.MCP_SMOKE_BASE ?? 'http://127.0.0.1:18080').replace(/\/$/, '');
const apiKey = process.env.APP_API_KEY ?? config.APP_API_KEY;
const username = process.env.MCP_SMOKE_USER ?? 'testMCP';
const password = process.env.MCP_SMOKE_PASSWORD ?? (username === 'testMCP' ? config.MCP_TEST_PASSWORD : undefined);
const [instance = 'spd-z-local-drugs', sample = '', deniedSample = ''] = process.argv.slice(2);
assert(apiKey && password, 'Set APP_API_KEY and MCP_SMOKE_PASSWORD, or use the local test credentials in .env');
assert([sample, deniedSample].every(id => !id || /^[1-9]\d*$/.test(id)), 'Sample drug IDs must be positive integers');
const anonymous = { 'x-api-key': apiKey };

async function request(path, { headers = anonymous, method = 'GET', body, status = 200 } = {}) {
  const response = await fetch(base + path, {
    method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
  });
  assert.equal(response.status, status, `${method} ${path}: unexpected HTTP status`);
  if (status !== 200) return;
  const payload = await response.json();
  assert.equal(payload.code, 'SUCCESS', `${method} ${path}: unsuccessful API envelope`);
  return { data: payload.data, response };
}

const login = await request('/api/auth/login', { method: 'POST', body: { username, password } });
const headers = { ...anonymous, Authorization: 'Bearer ' + login.data.token };
const root = '/api/spd-instances/' + encodeURIComponent(instance);
try {
  assert(login.data.permissions.includes('drugs:read'), 'Test user lacks drugs:read');
  const read = async path => (await request(path, { headers })).data;
  const hospitals = await read('/api/spd-instances/drug-authorized');
  assert(hospitals.some(item => item.id === instance), 'Hospital instance is absent from the authorized list');
  assert.equal((await read(root + '/drug-capabilities')).read, true, 'SPD-Z has not granted read capability');
  console.log('PASS: MCP login, hospital binding and SPD-Z read capability');
  const catalog = await read(root + '/drugs?current=1&pageSize=1');
  assert(Number.isInteger(catalog.total) && catalog.total > 0 && catalog.records.length === 1,
    'Grant the test supplier access to an existing non-clinical drug before running smoke');
  const drugId = sample || String(catalog.records[0].id);
  const detail = await read(root + '/drugs/' + drugId);
  assert.equal(String(detail.id), drugId);
  assert(typeof detail.genericName === 'string' && detail.genericName.length > 0);
  assert(Array.isArray(await read(root + '/drugs/' + drugId + '/code-mappings')));
  const metadata = await read(root + '/drugs/metadata');
  assert(Array.isArray(metadata.dosageForms) && Array.isArray(metadata.productCategories));
  console.log('PASS: scoped catalog, drug detail, code mappings and dictionary');
  if (deniedSample) {
    for (const suffix of ['', '/code-mappings']) {
      await request(root + '/drugs/' + deniedSample + suffix, { headers, status: 404 });
    }
    console.log('PASS: detail and code mappings are hidden for the out-of-scope sample');
  }
} finally {
  await request('/api/auth/logout', {
    method: 'POST', headers: { ...headers, Cookie: login.response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') },
  });
}
