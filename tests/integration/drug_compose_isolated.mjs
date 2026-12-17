import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';

const values = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line))
  .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
const signingName = 'SPD_DRUG_LOCAL_SECRET';
assert(values[signingName] && values.MCP_TEST_PASSWORD, 'Local SPD-Z and testMCP credentials are required');
const project = 'mcp-drug-smoke-' + randomUUID().slice(0, 8);
const upstream = 'http://host.docker.internal:8080';
const base = 'http://127.0.0.1:18088';
const instance = 'spd-z-container-smoke';
const route = '/api/spd-instances/' + instance;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-drug-compose-'));
const credentials = path.join(tmp, 'backend.env');
const override = path.join(tmp, 'compose.yml');
const env = {
  ...process.env,
  MYSQL_DATABASE: 'mcp_smoke', MYSQL_USER: 'mcp_smoke',
  MYSQL_PASSWORD: randomUUID(), MYSQL_ROOT_PASSWORD: randomUUID(),
  APP_API_KEY: randomUUID(), APP_AUTH_TOKEN_SECRET: randomUUID() + randomUUID(),
  APP_ADMIN_USERNAME: 'container-smoke-admin', APP_ADMIN_PASSWORD: randomUUID(),
  APP_DEFAULT_TENANT_ID: '1', CORS_ORIGIN: base, SPRING_FLYWAY_ENABLED: 'true',
  VITE_API_BASE_URL: '/api', SPD_PR_MAIN_TOKEN: '',
  SPRING_PROFILES_ACTIVE: 'prod',
  SPD_DRUG_BACKEND_ENV_FILE: credentials, APP_DRUG_REMOTE_ALLOWED_BASES: upstream,
  [signingName]: values[signingName],
};
fs.writeFileSync(credentials, signingName + '=${' + signingName + '}\n');
fs.writeFileSync(override, `services:
  mysql:
    container_name: !reset null
    ports: !reset []
    mem_limit: 384m
    cpus: 1
  spd-api:
    container_name: !reset null
    image: cg-mcp-api:drug-deploy-acceptance
    mem_limit: 320m
    cpus: 1
    environment:
      JAVA_TOOL_OPTIONS: -Xms32m -Xmx192m -XX:+UseSerialGC
  frontend:
    container_name: !reset null
    image: cg-mcp-ui:drug-deploy-acceptance
    mem_limit: 96m
    cpus: 1
    environment:
      NGINX_ENTRYPOINT_WORKER_PROCESSES_AUTOTUNE: "1"
    ports: !override
      - "127.0.0.1:18088:80"
`);
const compose = ['compose', '--project-name', project, '-f', 'docker-compose.yml', '-f', override];

function docker(args, options = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', env, timeout: 180000, ...options });
  assert.equal(result.status, 0, 'Docker command failed: ' + args[0] + (result.error ? ' (' + result.error.code + ')' : ''));
  return result.stdout.trim();
}
function sql(container, input) {
  return docker(['exec', '-i', container, 'sh', '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" --batch --skip-column-names'], { input });
}
function checkedResponse(page, suffix) {
  return page.waitForResponse(response => new URL(response.url()).pathname === route + suffix);
}

let started = false;
let cleaned = false;
let browser;
try {
  const config = JSON.parse(docker([...compose, 'config', '--format', 'json']));
  assert(Object.values(config.services).every(service => !service.container_name));
  assert(!config.services.mysql.ports?.length && !config.services['spd-api'].ports?.length);
  assert.equal(config.volumes.spd_mysql_data.name, project + '_spd_mysql_data');
  assert(!config.volumes.spd_mysql_data.external);
  assert(config.services['spd-api'].environment[signingName] === values[signingName]);
  assert(!Object.hasOwn(config.services.frontend.environment, signingName));
  console.log('PASS: separate Compose project, private database and signing key scoped to backend (' + project + ')');

  const passwordHash = sql('spd-mysql',
    "SELECT HEX(password_hash) FROM sys_user WHERE id=1003 AND tenant_id=1 AND username='testMCP' AND deleted=0 AND status=1;");
  assert(/^[0-9A-F]+$/.test(passwordHash), 'Expected the local testMCP account');
  started = true;
  docker([...compose, 'up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '150']);
  const mysql = docker([...compose, 'ps', '-q', 'mysql']);
  assert(/^[0-9a-f]{12,64}$/.test(mysql), 'Isolated MySQL container ID is missing');
  assert.equal(sql(mysql, "SELECT COUNT(*) FROM flyway_schema_history WHERE success=1 AND version IN ('1','31','32','33','34','35','36');"), '7');
  assert.equal(sql(mysql, "SELECT COUNT(*) FROM sys_user WHERE id=1003 OR username='testMCP';"), '0');
  console.log('PASS: all services healthy; Flyway migrated a fresh MySQL volume through the drug migrations');
  sql(mysql, `START TRANSACTION;
    INSERT INTO sys_user(id,tenant_id,username,real_name,password_hash) VALUES(1003,1,'testMCP','Container smoke',UNHEX('${passwordHash}'));
    INSERT INTO sys_role(id,tenant_id,role_code,role_name) VALUES(900001,1,'container_smoke_drug_reader','Container smoke drug reader');
    INSERT INTO sys_user_role(user_id,role_id) VALUES(1003,900001);
    INSERT INTO sys_role_permission(role_id,permission_id) SELECT 900001,id FROM sys_permission WHERE permission_code='drugs:read';
    INSERT INTO spd_instance(id,tenant_id,name,organization,endpoint,token_env,enabled) VALUES('${instance}',1,'Container smoke hospital','Container smoke','${upstream}','SPD_PR_MAIN_TOKEN',1);
    INSERT INTO spd_drug_access_config(tenant_id,instance_id,api_base_url,client_id,secret_env,enabled)
      VALUES(1,'${instance}','${upstream}','cg-mcp-local','${signingName}',1);
    INSERT INTO spd_drug_subject_binding(tenant_id,instance_id,user_id,supplier_id,enabled) VALUES(1,'${instance}',1003,23,1);
    COMMIT;`);
  const runtime = await (await fetch(base + '/env.js')).text();
  assert.match(runtime, /VITE_API_BASE_URL:\s*"\/api"/);
  assert(!runtime.includes(env.APP_API_KEY) && !runtime.includes(values[signingName]));
  const homepage = await fetch(base + '/');
  assert.equal(homepage.status, 200);
  assert.match(homepage.headers.get('content-security-policy') ?? '', /^default-src 'self';.*form-action 'self'$/);
  assert.equal((await fetch(base + '/api/health')).status, 200);
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();
  await page.goto(base);
  await page.getByPlaceholder('请输入用户名').fill('testMCP');
  await page.getByPlaceholder('请输入密码').fill(values.MCP_TEST_PASSWORD);
  const login = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/login');
  await page.getByRole('button', { name: '登录平台', exact: true }).click();
  const signedIn = await login;
  assert.equal(signedIn.status(), 200);
  assert.equal(signedIn.request().headers()['x-api-key'], undefined);
  console.log('PASS: browser login through Nginx succeeds without browser API-key injection');
  await page.getByRole('button', { name: '药品目录', exact: true }).click();
  const catalog = checkedResponse(page, '/drugs');
  const metadata = checkedResponse(page, '/drugs/metadata');
  await page.getByRole('combobox').first().selectOption(instance);
  const listed = await catalog;
  assert.equal(listed.status(), 200);
  const entries = (await listed.json()).data.records;
  const fixture = entries.find(drug => drug.id === 49);
  assert(fixture, 'Authorized non-clinical drug 49 is missing');
  const dictionary = await metadata;
  assert.equal(dictionary.status(), 200);
  assert((await dictionary.json()).data.productCategoryOptions.some(value => value.code === 'MCP_TEST_ONLY'));
  await page.getByText('目录字典', { exact: true }).click();
  await page.getByText(/联调测试类别（非临床）/).last().waitFor();
  const detail = checkedResponse(page, '/drugs/49');
  const mapping = checkedResponse(page, '/drugs/49/code-mappings');
  await page.getByRole('row').filter({ hasText: fixture.genericName }).getByRole('button', { name: '详情', exact: true }).click();
  assert.equal((await detail).status(), 200);
  assert.equal((await mapping).status(), 200);
  await page.getByRole('dialog').getByText('TEST-ONLY-NOT-VALID-MCP49', { exact: true }).waitFor();
  const denied = await page.request.get(base + route + '/drugs/53', {
    headers: { Authorization: 'Bearer ' + (await signedIn.json()).data.token },
  });
  assert.equal(denied.status(), 404);
  console.log('PASS: browser reaches real SPD-Z catalog, detail, dictionary and mapping; out-of-scope drug returns 404');
} catch (error) {
  console.error('Isolated acceptance failed:', error.message);
  throw error;
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      if (started) {
        docker([...compose, 'down', '--volumes']);
        assert.equal(docker(['ps', '-aq', '--filter', 'label=com.docker.compose.project=' + project]), '');
        assert.equal(docker(['volume', 'ls', '-q', '--filter', 'label=com.docker.compose.project=' + project]), '');
        console.log('PASS: isolated project containers and volume removed');
      }
      cleaned = true;
    } finally {
      if (cleaned) {
        fs.unlinkSync(credentials);
        fs.unlinkSync(override);
        fs.rmdirSync(tmp);
      } else {
        console.error('Cleanup pending for project ' + project + '; Compose override is at ' + override);
      }
    }
  }
}
