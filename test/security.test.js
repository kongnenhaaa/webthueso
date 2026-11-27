import test from 'node:test';
import assert from 'node:assert/strict';
import { createApplication } from '../server.mjs';
import { openStore, localDatabase } from '../lib/store.js';
import { passwordHash, passwordMatches, readSession } from '../lib/auth.js';
import { createRentalService } from '../lib/rentals.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

async function fixture(t, options = {}) {
    const app = await createApplication({ demo: true, ...options });
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    t.after(async () => { await new Promise(resolve => app.server.close(resolve)); await app.close(); });
    const base = `http://127.0.0.1:${app.server.address().port}`;
    async function request(route, body, session, extra = {}) {
        const res = await fetch(base + route, { method: body ? 'POST' : 'GET', headers: {
            ...(body ? { 'Content-Type': 'application/json', Origin: base, 'X-CSRF-Token': session?.csrf || '' } : {}),
            ...(session ? { Cookie: session.cookie } : {}), ...extra
        }, ...(body ? { body: JSON.stringify(body) } : {}) });
        return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie'), headers: res.headers };
    }
    async function login(username = 'admin', password = 'DemoAdmin@2026', rentalId) {
        const result = await request('/api/auth/login', { username, password, rentalId });
        assert.equal(result.status, 200, JSON.stringify(result.body));
        return { cookie: result.cookie.split(';')[0], csrf: result.body.csrf, user: result.body.user };
    }
    return { ...app, base, request, login };
}

test('salted passwords cannot be read as plaintext and unknown users do equivalent verification', async () => {
    const first = await passwordHash('StrongPassword#2026'), second = await passwordHash('StrongPassword#2026');
    assert.notEqual(first, second); assert.ok(!first.includes('StrongPassword'));
    assert.equal(await passwordMatches('StrongPassword#2026', first), true);
    assert.equal(await passwordMatches('bad', first), false);
    assert.equal(await passwordMatches('bad', undefined), false);
});

test('private APIs require login, role and CSRF; cookies are HttpOnly and link does not grant access', async t => {
    const app = await fixture(t);
    assert.equal((await app.request('/api/admin/data')).status, 401);
    assert.equal((await app.request('/api/renter')).status, 401);
    const denied = await app.request('/api/auth/login', { username: 'admin', password: 'wrong' });
    assert.equal(denied.status, 401);
    const login = await app.request('/api/auth/login', { username: 'admin', password: 'DemoAdmin@2026' });
    assert.match(login.cookie, /HttpOnly/); assert.match(login.cookie, /SameSite=Strict/);
    const admin = await app.login(), customer = await app.login('khach', 'DemoKhach@2026');
    assert.equal((await app.request('/api/admin/data', undefined, customer)).status, 403);
    assert.equal((await app.request('/api/admin/customer', {}, { ...admin, csrf: '' })).status, 403);
    assert.equal((await app.request('/api/admin/customer', {}, admin, { Origin: 'https://evil.example' })).status, 403);
    const data = await app.request('/api/admin/data', undefined, admin);
    assert.ok(data.body.links.length); assert.equal(data.body.links[0].token, undefined);
    assert.equal(data.body.links[0].tokenHash, undefined); assert.equal(data.body.links[0].account.password, undefined);
    const wrongLink = data.body.links.find(link => link.id !== customer.user.rentalId).id;
    assert.equal((await app.request('/api/auth/login', { username: 'khach', password: 'DemoKhach@2026', rentalId: wrongLink })).status, 403);
    assert.equal((await fetch(app.base + '/.env')).status, 404);
    assert.equal((await fetch(app.base + '/data/webthueso.sqlite')).status, 404);
    const blockedWorker = await fetch(app.base + '/api/worker', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'session' }) });
    assert.equal(blockedWorker.status, 409);
});

test('allocation, stable links, revoked sessions and tenant isolation work end to end', async t => {
    const app = await fixture(t), admin = await app.login(), customer = await app.login('khach', 'DemoKhach@2026');
    const data = (await app.request('/api/admin/data', undefined, admin)).body;
    const link = data.links.find(row => row.id === customer.user.rentalId), assignment = Object.values(link.assignments)[0];
    const own = (await app.request('/api/renter', undefined, customer)).body;
    assert.equal(own.ports.length, 4);
    const other = data.links.find(row => row.id !== link.id), otherKey = Object.keys(other.assignments)[0];
    assert.equal((await app.request('/api/renter/sms', { key: otherKey, recipient: '8500', content: 'TEST', requestId: 'test_request_other_port' }, customer)).status, 403);
    assert.equal((await app.request('/api/renter/sms', { key: assignment.key, recipient: '0999999999', content: 'TEST', requestId: 'test_request_bad_recipient' }, customer)).status, 403);
    const sms = { key: assignment.key, recipient: '8500', content: 'TEST', requestId: 'test_request_success' };
    assert.equal((await app.request('/api/renter/sms', sms, customer)).status, 200);
    assert.equal((await app.request('/api/renter/sms', sms, customer)).body.duplicate, true);
    assert.equal((await app.request('/api/renter', undefined, customer)).body.ports[0].messages.filter(m => m.direction === 'out').length, 1);
    const conflict = await app.request('/api/admin/customer', { name: 'Trùng', username: 'duplicate', password: 'Duplicate#2026', assignments: [assignment] }, admin);
    assert.equal(conflict.status, 409);
    const saved = await app.request('/api/admin/customer', { ...link, username: link.account.username,
        assignments: Object.values(link.assignments).slice(0, 2), smsDailyLimit: link.smsDailyLimit }, admin);
    assert.equal(saved.status, 200); assert.equal(saved.body.link.url, link.url);
    assert.equal((await app.request('/api/renter', undefined, customer)).body.ports.length, 2);
    const reset = await app.request('/api/admin/customer', { ...saved.body.link, username: link.account.username,
        password: 'ChangedPassword#2026', assignments: Object.values(saved.body.link.assignments) }, admin);
    assert.equal(reset.status, 200);
    assert.equal((await app.request('/api/renter', undefined, customer)).status, 401);
    const relogin = await app.login('khach', 'ChangedPassword#2026');
    assert.equal((await app.request('/api/admin/action', { id: link.id, version: reset.body.link.version, action: 'toggle' }, admin)).status, 200);
    assert.equal((await app.request('/api/renter', undefined, relogin)).status, 401);
    assert.equal((await app.request('/api/auth/login', { username: 'khach', password: 'ChangedPassword#2026' })).status, 401);
});

test('first admin setup is token-gated and only succeeds once', async t => {
    const app = await fixture(t, { demo: false, filename: ':memory:', setupToken: 'setup-test-token' });
    assert.equal((await app.request('/api/config')).body.needsSetup, true);
    const fields = { setupToken: 'incorrect', username: 'owner', password: 'OwnerPassword#2026' };
    assert.equal((await app.request('/api/setup', fields)).status, 403);
    fields.setupToken = 'setup-test-token';
    assert.equal((await app.request('/api/setup', fields)).status, 201);
    assert.equal((await app.request('/api/setup', fields)).status, 409);
    assert.equal((await app.request('/api/config')).body.needsSetup, false);
    await app.login('owner', 'OwnerPassword#2026');
});

test('Excel download is authenticated, limited to assigned numbers and returns a valid workbook', async t => {
    const app = await fixture(t);
    const customer = await app.login('khach', 'DemoKhach@2026');
    const view = (await app.request('/api/renter', undefined, customer)).body;
    const url = `${app.base}/api/renter/export?key=${view.ports[0].key}`;
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(`${app.base}/api/renter/export?key=${'0'.repeat(24)}`, { headers: { Cookie: customer.cookie } })).status, 403);
    const response = await fetch(url, { headers: { Cookie: customer.cookie } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.match(response.headers.get('content-disposition'), /filename="SMS-0995672697-\d{4}-\d{2}-\d{2}\.xlsx"/);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
    assert.equal(workbook.getWorksheet('Tin nhắn').getCell('A2').value, '0995672697');
    assert.equal(workbook.getWorksheet('Tin nhắn').getCell('F2').value, '359060');
});

test('a request for 65 numbers works with durable local storage and does not fabricate 32 ports', async () => {
    const sql = openStore(':memory:'), db = localDatabase(sql), now = Date.now();
    try {
        const ports = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`COM${i + 1}`, { phone: `09${String(i).padStart(8, '0')}`, status: 'online' }]));
        await db.ref('machines').set({ TEST: { server_status: { lastSync: now }, ports } });
        const service = createRentalService(db);
        const inventory = (await service.adminList()).inventory;
        assert.equal(inventory.length, 65);
        const link = (await service.adminSave({ name: '65 SIM', singleDevice: false, assignments: inventory }, 'admin')).link;
        assert.equal((await service.renterView(link.token)).ports.length, 65);
        const empty = (await service.adminSave({ name: 'Empty', singleDevice: false, assignments: [] }, 'admin')).link;
        assert.equal((await service.renterView(empty.token)).ports.length, 0);
        assert.equal(readSession(sql, 'webthueso=not-valid'), null);
    } finally { sql.close(); }
});

test('accounts and grants persist after reopening the server database', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'webthueso-store-'));
    const filename = path.join(directory, 'test.sqlite');
    try {
        let sql = openStore(filename), db = localDatabase(sql);
        sql.prepare('INSERT INTO users(id,username,name,password,role,created_at) VALUES(?,?,?,?,?,?)')
            .run('owner', 'owner', 'Owner', await passwordHash('Persistence#2026'), 'admin', Date.now());
        await db.ref('rental_state/links/test').set({ id: 'test', active: true, assignments: {} });
        sql.close();
        sql = openStore(filename); db = localDatabase(sql);
        assert.ok(await passwordMatches('Persistence#2026', sql.prepare('SELECT password FROM users WHERE id=?').get('owner').password));
        assert.equal((await db.ref('rental_state/links/test').once('value')).val().active, true);
        sql.close();
    } finally { rmSync(directory, { recursive: true, force: true }); }
});
