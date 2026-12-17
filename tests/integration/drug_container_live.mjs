import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

// 本机专用。先用 server/Dockerfile 构建下方镜像。借用现有测试身份，
// 并在结束时删除本次创建的临时医院配置。
const values = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line))
  .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
const secretName = 'SPD_DRUG_LOCAL_SECRET';
assert(values[secretName], 'Local drug signing environment variable is required');
assert.equal(values.APP_DEFAULT_TENANT_ID ?? '1', '1', 'This fixture uses local tenant 1');
const upstream = 'http://host.docker.internal:8080';
const base = 'http://127.0.0.1:18081';
const image = process.env.MCP_DRUG_ACCEPTANCE_IMAGE ?? 'cg-mcp-api:drug-container-acceptance-20261109';
assert.match(image, /^[a-z0-9./:_-]+$/);
const container = 'cg-drug-acceptance-' + randomUUID().slice(0, 8);
const organization = 'testMCP-container-' + randomUUID();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-drug-acceptance-'));
const credentialFile = path.join(tmp, 'backend.env');
const overrideFile = path.join(tmp, 'compose.yml');
// 只写入插值表达式，真实密钥从子进程环境传给 Compose。
fs.writeFileSync(credentialFile, secretName + '=${' + secretName + '}\n');
fs.writeFileSync(overrideFile, 'services:\n  spd-api:\n    image: ' + image + '\n');
const childEnv = { ...process.env, [secretName]: values[secretName],
  SPD_DRUG_BACKEND_ENV_FILE: credentialFile, APP_DRUG_REMOTE_ALLOWED_BASES: upstream,
  SPD_PR_MAIN_TOKEN: '' };
const compose = ['compose', '--project-name', 'cg-mcp', '-f', 'docker-compose.yml', '-f', overrideFile];
const sessions = [];
let created = false;
let attempted = false;

function docker(args, options = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', env: childEnv, timeout: 45000, ...options });
  assert.equal(result.status, 0, 'Docker command failed: ' + args[0]);
  return result.stdout.trim();
}

async function request(route, session, method = 'GET', body) {
  return fetch(base + route, {
    method, headers: { 'Content-Type': 'application/json', 'x-api-key': values.APP_API_KEY,
      ...session?.headers },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
}

async function json(route, session, method, body) {
  const result = await request(route, session, method, body);
  assert.equal(result.status, 200, (method ?? 'GET') + ' ' + route);
  const envelope = await result.json();
  assert.equal(envelope.code, 'SUCCESS');
  return envelope.data;
}

async function login(username, password) {
  const result = await request('/api/auth/login', null, 'POST', { username, password });
  assert.equal(result.status, 200, 'Local account login');
  const { data } = await result.json();
  const session = { headers: { Authorization: 'Bearer ' + data.token },
    cookie: result.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
  sessions.push(session);
  return session;
}

try {
  docker(['image', 'inspect', image, '--format', '{{.Id}}']);
  const config = JSON.parse(docker([...compose, 'config', '--format', 'json']));
  assert(config.services['spd-api'].environment[secretName] === values[secretName], 'Backend signing variable injection failed');
  assert(!Object.hasOwn(config.services.frontend.environment, secretName), 'Signing variable must stay on the backend');
  assert.equal(config.services['spd-api'].environment.APP_DRUG_REMOTE_ALLOWED_BASES, upstream);
  assert.equal(config.services['spd-api'].environment.SPD_PR_MAIN_TOKEN, '');
  console.log('PASS: Compose injects the signing variable into the backend only');

  docker([...compose, 'run', '-d', '--rm', '--no-deps', '--pull', 'never', '--name', container,
    '--publish', '127.0.0.1:18081:8080', '-e', 'JAVA_TOOL_OPTIONS=-Xms32m -Xmx192m -XX:+UseSerialGC', 'spd-api']);
  created = true;
  let ready = false;
  for (let i = 0; i < 30; i++) {
    try {
      ready = (await fetch(base + '/actuator/health', { signal: AbortSignal.timeout(1200) })).ok;
      if (ready) break;
    } catch { /* 等待临时容器启动 */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  assert(ready, 'Temporary Compose backend did not become healthy');
  const admin = await login(values.APP_ADMIN_USERNAME, values.APP_ADMIN_PASSWORD);
  const supplier = await login('testMCP', values.MCP_TEST_PASSWORD);
  const oldId = 'spd-z-local-drugs';
  const oldRoute = '/api/spd-instances/' + oldId;
  const oldConfig = await json(oldRoute + '/drug-access-config', admin);
  assert.equal(oldConfig.secretEnv, secretName);
  const users = await json(oldRoute + '/drug-access-users', admin);
  const account = users.find(user => user.username === 'testMCP');
  assert(account);
  const binding = await json(oldRoute + '/subject-bindings/' + account.id, admin);
  assert.equal(binding.enabled, true);

  // 旧配置仍在数据库中，但本次容器白名单只允许宿主地址。
  assert.notEqual(oldConfig.apiBaseUrl, upstream);
  async function denied(response) {
    const result = await response;
    assert.equal(result.status, 400);
    assert.equal((await result.json()).code, 'DRUG_API_URL_NOT_ALLOWED');
  }
  for (const suffix of ['/drugs', '/drug-capabilities', '/drugs/export', '/drugs/49/contracts',
    '/drug-submissions/by-key/container-review-key', '/drugs/49/contracts/uploads/by-key/container-review-key']) {
    await denied(request(oldRoute + suffix, supplier));
  }
  const journal = await json(oldRoute + '/drug-operations', supplier);
  assert(journal.items.length > 0, 'Existing journal fixture required');
  await denied(request(oldRoute + '/drug-operations/' + journal.items[0].id + '/reconcile', supplier, 'POST'));
  const idempotencyKey = randomUUID();
  const headers = { 'x-api-key': values.APP_API_KEY, 'Idempotency-Key': idempotencyKey, ...supplier.headers };
  await denied(fetch(base + oldRoute + '/drug-submissions', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: '{}', signal: AbortSignal.timeout(10000),
  }));
  const form = new FormData();
  form.append('file', new File([fs.readFileSync('output/testMCP-invalid-test-specimen.pdf')], 'testMCP-denied.pdf', { type: 'application/pdf' }));
  await denied(fetch(base + oldRoute + '/drugs/49/contracts/uploads', {
    method: 'POST', headers, body: form, signal: AbortSignal.timeout(10000),
  }));
  const after = await json(oldRoute + '/drug-operations', supplier);
  assert(!after.items.some(item => item.requestKey === idempotencyKey));
  console.log('PASS: nine paths block the stored address after allowlist removal, before recording a send');

  attempted = true;
  const instance = await json('/api/integration/instances', admin, 'POST', {
    name: 'testMCP 容器验收', organization, endpoint: upstream, tokenEnv: 'SPD_PR_MAIN_TOKEN', enabled: true,
  });
  const route = '/api/spd-instances/' + instance.id;
  const payload = { ...oldConfig, apiBaseUrl: upstream, enabled: true };
  assert.equal((await request(route + '/drug-access-config', admin, 'PUT',
    { ...payload, apiBaseUrl: 'http://host.docker.internal:8081' })).status, 400);
  await json(route + '/drug-access-config', admin, 'PUT', payload);
  await json(route + '/subject-bindings/' + account.id, admin, 'PUT', binding);
  console.log('PASS: whitelist rejects the wrong port and accepts the configured host route');

  const catalog = await json(route + '/drugs?pageSize=100', supplier);
  assert.equal(catalog.total, 4);
  assert.equal(catalog.records.length, 4);
  assert.equal((await request(route + '/drugs/1', supplier)).status, 404);
  const capabilities = await json(route + '/drug-capabilities', supplier);
  assert.deepEqual(capabilities, { read: true, submit: true, contractUpload: true, export: true });
  const fixture = JSON.parse(fs.readFileSync('output/drug-contract-live-evidence.json', 'utf8')).contracts[0];
  const contract = await json(route + '/drugs/49/contracts/uploads/by-key/' + fixture.key, supplier);
  assert(contract.accepted && contract.contractId === fixture.id);
  console.log('PASS: signed catalog, scope rejection, capabilities and existing receipt via the running Compose container');
  assert.deepEqual(await json(oldRoute + '/drug-access-config', admin), oldConfig);
} finally {
  try {
    for (const session of sessions) {
      await request('/api/auth/logout', { headers: { ...session.headers, Cookie: session.cookie } }, 'POST').catch(() => {});
    }
    if (attempted) {
      const match = "i.tenant_id=1 AND i.organization='" + organization + "'";
      const sql = `START TRANSACTION;
        DELETE b FROM spd_drug_subject_binding b JOIN spd_instance i ON i.id=b.instance_id AND i.tenant_id=b.tenant_id WHERE ${match};
        DELETE c FROM spd_drug_access_config c JOIN spd_instance i ON i.id=c.instance_id AND i.tenant_id=c.tenant_id WHERE ${match};
        DELETE i FROM spd_instance i WHERE ${match};
        COMMIT;
        SELECT COUNT(*) FROM spd_instance i WHERE ${match};`;
      const remaining = docker(['exec', '-i', 'spd-mysql', 'sh', '-c',
        'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -N'], { input: sql });
      assert.equal(remaining, '0');
      console.log('PASS: temporary hospital configuration cleaned');
    }
  } finally {
    try {
      if (created) docker(['rm', '-f', container]);
    } finally {
      fs.unlinkSync(credentialFile);
      fs.unlinkSync(overrideFile);
      fs.rmdirSync(tmp);
    }
  }
}
