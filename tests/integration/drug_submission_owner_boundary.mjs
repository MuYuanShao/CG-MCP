import fs from 'node:fs';
const values = Object.fromEntries(fs.readFileSync(new URL('../../.env', import.meta.url), 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
const evidence = JSON.parse(fs.readFileSync('output/drug-submission-live-evidence.json', 'utf8'));
const base = 'http://localhost:18080/api/spd-instances/spd-z-local-drugs/drug-submissions';
const loginResponse = await fetch('http://localhost:18080/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': values.APP_API_KEY },
  body: JSON.stringify({ username: values.APP_ADMIN_USERNAME, password: values.APP_ADMIN_PASSWORD }) });
const login = await loginResponse.json();
if (!loginResponse.ok) throw new Error('Boundary account login failed');
const headers = { 'Content-Type': 'application/json', 'x-api-key': values.APP_API_KEY, Authorization: `Bearer ${login.data.token}` };
try {
  for (const receipt of evidence.created) {
    for (const path of [`/${receipt.id}`, `/by-key/${receipt.key}`, `/${receipt.id}/draft`, `/${receipt.id}/history`]) {
      const response = await fetch(base + path, { headers });
      if (response.status !== 404) throw new Error(`Other user's submission visible: HTTP ${response.status}`);
    }
  }
  const list = await (await fetch(base, { headers })).json();
  if (list.code !== 'SUCCESS' || list.data.content.some(item => evidence.created.some(other => other.id === item.id))) throw new Error('Other user list leaked a receipt');
  console.log('PASS: another authorized user of the same supplier cannot list, read or lookup testMCP submissions.');
} finally {
  const cookies = loginResponse.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  await fetch('http://localhost:18080/api/auth/logout', { method: 'POST', headers: { ...headers, Cookie: cookies } });
}
