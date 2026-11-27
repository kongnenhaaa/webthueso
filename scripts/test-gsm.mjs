import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../server.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
async function run(args, env = {}) {
    const processHandle = spawn('dotnet', args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let output = ''; processHandle.stdout.on('data', data => { output += data; }); processHandle.stderr.on('data', data => { output += data; });
    const code = await new Promise((resolve, reject) => { processHandle.on('error', reject); processHandle.on('close', resolve); });
    assert.equal(code, 0, output); console.log(output.trim());
}
await run(['build', 'integration/TransportProbe/TransportProbe.csproj', '--artifacts-path', 'artifacts/gsm-probe', '-v:q']);
const app = await createApplication({ filename: ':memory:' });
await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${app.server.address().port}`;
let cookie = '', csrf = '';
async function request(route, body, headers = {}) {
    const res = await fetch(base + route, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie, 'X-CSRF-Token': csrf } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const value = await res.json(); assert.equal(res.ok, true, JSON.stringify(value));
    return { value, res };
}
try {
    await request('/api/setup', { setupToken: app.setupToken, username: 'probeadmin', password: 'ProbeAdmin@2026' });
    const login = await request('/api/auth/login', { username: 'probeadmin', password: 'ProbeAdmin@2026' });
    cookie = login.res.headers.get('set-cookie').split(';')[0]; csrf = login.value.csrf;
    const credentials = (await request('/api/admin/workers', { action: 'create', name: 'Transport probe', machineId: 'PROBE' })).value;
    const workerEnv = { TOOLGSM_WORKER_URL: base, TOOLGSM_WORKER_ID: credentials.worker.id, TOOLGSM_WORKER_SECRET: credentials.secret };
    const dll = 'artifacts/gsm-probe/bin/TransportProbe/debug/TransportProbe.dll';
    await run([dll, 'publish'], workerEnv);
    const inventory = (await request('/api/admin/data')).value.inventory;
    assert.equal(inventory.length, 1);
    await request('/api/admin/customer', { username: 'probeuser', name: 'Probe', password: 'ProbeCustomer@2026', assignments: inventory });
    const customer = await request('/api/auth/login', { username: 'probeuser', password: 'ProbeCustomer@2026' });
    cookie = customer.res.headers.get('set-cookie').split(';')[0]; csrf = customer.value.csrf;
    await request('/api/renter/sms', { key: inventory[0].key, recipient: '8500', content: 'TEST', requestId: 'integration-probe-command' });
    const command = Object.values((await app.db.ref('commands').once('value')).val())[0];
    await run([dll, 'execute'], { ...workerEnv, PROBE_COMMAND_ID: command.id });
    const renter = (await request('/api/renter')).value;
    const messages = renter.ports[0].messages;
    assert.equal(messages.filter(message => message.direction === 'in').length, 2, 'Two distinct events, one retry, no duplicate or lost history');
    assert.equal(messages.find(message => message.direction === 'out').status, 'otp_received');
    assert.ok(messages.some(message => message.otp === '234567'));
    console.log('PASS: actual C# transport → authenticated web API → SQLite → tenant inbox. No Firebase or COM connection.');
} finally {
    await new Promise(resolve => app.server.close(resolve)); await app.close();
}
