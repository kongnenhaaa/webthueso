import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryDb } from './memoryDb.js';
import { createWorkerService } from '../lib/workers.js';
import { createRentalService } from '../lib/rentals.js';

async function fixture() {
    let now = Date.now();
    const db = memoryDb({ machines: { GSM_1: { server_status: { lastSync: now }, ports: { COM1: { phone: '0912345678', serial: 'sim-1', status: 'online' } } } } });
    const workers = createWorkerService(db, { now: () => now }), rentals = createRentalService(db, { now: () => now });
    const credentials = await workers.adminAction({ action: 'create', machineId: 'GSM_1' }, 'admin');
    const headers = { 'x-worker-id': credentials.worker.id, authorization: `Bearer ${credentials.secret}`, 'x-worker-installation': 'a'.repeat(64) };
    const worker = await workers.authenticate({ headers });
    const inventory = (await rentals.adminList()).inventory;
    const link = (await rentals.adminSave({ name: 'Customer', singleDevice: false, assignments: inventory, expiresAt: now + 10000 }, 'admin')).link;
    const key = inventory[0].key;
    await rentals.renterAction(link.token, { action: 'sms', key, recipient: '8500', content: 'TEST', requestId: 'test-worker-command-1' });
    const command = Object.values(db.data().commands)[0];
    const proxy = input => workers.proxy(worker, { action: 'database', ...input });
    return { db, workers, rentals, worker, headers, credentials, link, key, command, proxy, advance: ms => { now += ms; } };
}

test('worker keys are hashed, one-time, installation-bound, rotated and revoked', async () => {
    const f = await fixture();
    const list = await f.workers.adminList();
    assert.equal(list.workers[0].secretHash, undefined); assert.equal(list.workers[0].installationHash, undefined);
    assert.notEqual(f.db.data().worker_security.workers[f.worker.id].secretHash, f.credentials.secret);
    await assert.rejects(f.workers.authenticate({ headers: { ...f.headers, 'x-worker-installation': 'b'.repeat(64) } }), { statusCode: 403 });
    const rotated = await f.workers.adminAction({ action: 'rotate', id: f.worker.id, version: 1 }, 'admin');
    await assert.rejects(f.workers.authenticate({ headers: f.headers }), { statusCode: 401 });
    const newHeaders = { ...f.headers, authorization: `Bearer ${rotated.secret}` };
    await f.workers.authenticate({ headers: newHeaders });
    assert.equal(f.db.data().commands[f.command.id].status, 'cancelled');
    assert.equal(f.db.data().machines.GSM_1.server_status.lastSync, 0);
    await f.workers.adminAction({ action: 'revoke', id: f.worker.id, version: rotated.worker.version }, 'admin');
    await assert.rejects(f.workers.authenticate({ headers: newHeaders }), { statusCode: 401 });
});

test('worker can only access its machine and cannot read accounts or change reservations', async () => {
    const f = await fixture();
    for (const path of ['users', 'rental_state', 'machines/OTHER/ports', 'worker_security', 'web_states/machines/OTHER/ports/COM1']) {
        await assert.rejects(f.proxy({ path, method: 'GET' }), { statusCode: 403 });
    }
    for (const path of ['machines/GSM_1/ports/COM1/../users', 'machines/GSM_1/ports/__proto__', 'machines/GSM_1/ports/COM1%2Fphone']) {
        await assert.rejects(f.proxy({ path, method: 'GET' }), { statusCode: 400 });
    }
    const path = 'web_states/machines/GSM_1/ports/COM1';
    await assert.rejects(f.proxy({ path, method: 'PATCH', value: { reservationExpiresAt: Date.now() + 9999999 } }), { statusCode: 403 });
    await assert.rejects(f.proxy({ path: `${path}/reservationId`, method: 'PUT', value: 'fake' }), { statusCode: 403 });
    await assert.rejects(f.proxy({ path, method: 'DELETE' }), { statusCode: 409 });
    await assert.rejects(f.proxy({ path: 'machines/GSM_1/ports', method: 'PATCH', value: { 'COM1/phone': '0999999999' } }), { statusCode: 400 });
});

test('worker claim uses ETag, preserves command contents and revalidates expiry before execution', async () => {
    const f = await fixture(), path = `commands/${f.command.id}`;
    const first = await f.proxy({ path, method: 'GET' });
    await assert.rejects(f.proxy({ path, method: 'PUT', etag: '"stale"', value: { ...first.value, status: 'running' } }), { statusCode: 412 });
    await assert.rejects(f.proxy({ path, method: 'PUT', value: { ...first.value, recipient: '0999999999', status: 'running' } }), { statusCode: 403 });
    await f.proxy({ path, method: 'PUT', etag: first.etag, value: { ...first.value, status: 'running' } });
    assert.equal((await f.workers.proxy(f.worker, { action: 'authorize', commandId: f.command.id })).allowed, true);
    assert.equal(f.db.data().web_states.machines.GSM_1.ports.COM1.reservationExpiresAt, f.link.expiresAt);
    f.advance(10001);
    assert.equal((await f.workers.proxy(f.worker, { action: 'authorize', commandId: f.command.id })).allowed, false);
    assert.equal((await f.proxy({ path, method: 'GET' })).value, null);
    assert.equal(Object.keys((await f.proxy({ path: 'commands', method: 'GET' })).value).length, 0);
});

test('changed SIM, recipient policy and revoked grants stop execution', async () => {
    const f = await fixture();
    await f.db.ref('machines/GSM_1/ports/COM1/serial').set('replacement');
    assert.equal((await f.workers.proxy(f.worker, { action: 'authorize', commandId: f.command.id })).allowed, false);
    await f.db.ref('machines/GSM_1/ports/COM1/serial').set('sim-1');
    await f.rentals.adminSave({ ...f.link, assignments: Object.values(f.link.assignments), allowedRecipients: ['7539'] }, 'admin');
    assert.equal(f.db.data().commands[f.command.id].status, 'cancelled');
    assert.equal((await f.workers.proxy(f.worker, { action: 'authorize', commandId: f.command.id })).allowed, false);
});

test('results preserve provenance after queue deletion and cannot overwrite a received OTP', async () => {
    const f = await fixture(), path = `command_results/${f.command.id}`;
    await f.proxy({ path, method: 'PUT', value: { ...f.command, status: 'sent' } });
    await f.proxy({ path: `commands/${f.command.id}`, method: 'DELETE' });
    const result = await f.proxy({ path, method: 'PUT', value: { ...f.command, status: 'otp_received', otp: '123456' } });
    assert.equal(result.value.rentalGrantId, Object.values(f.link.assignments)[0].grantId);
    await assert.rejects(f.proxy({ path, method: 'PUT', value: { ...f.command, status: 'sent' } }), { statusCode: 409 });
});
