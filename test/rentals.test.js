import test from 'node:test';
import assert from 'node:assert/strict';
import { createRentalService, rentalMessage, assignmentKey, rentalInventory } from '../lib/rentals.js';
import { memoryDb } from './memoryDb.js';

const NOW = 1_800_000_000_000;
const DEVICE = 'a'.repeat(64);
const PORT = { machineId: 'PC_A', portId: 'COM1', phone: '0912345678' };
const machines = () => ({ PC_A: { server_status: { lastSync: NOW }, ports: {
    COM1: { phone: PORT.phone, id: 'COM99', status: 'online', network: 'VinaPhone' },
    COM2: { phone: '0987654321', status: 'online' }
} } });

function setup() {
    const db = memoryDb({ machines: machines(), users: { admin: { role: 'admin', active: true }, customer: { role: 'customer' } } });
    let clock = NOW;
    const raw = createRentalService(db, { now: () => clock });
    const service = { ...raw, renterView: (token, device = DEVICE) => raw.renterView(token, device),
        renterAction: (token, input, device = DEVICE) => raw.renterAction(token, input, device) };
    return { db, service, advance: ms => { clock += ms; },
        create: (name = 'Khách A', assignments = [PORT], extra = {}) => service.adminSave({ name, assignments, ...extra }, 'admin') };
}

function response() {
    return { headers: {}, statusCode: 200, setHeader(key, value) { this.headers[key] = value; },
        status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, end() {} };
}

test('inventory uses exact Firebase COM keys and excludes disconnected machines from allocation', () => {
    const rows = rentalInventory(machines(), NOW);
    assert.equal(rows[0].portId, 'COM1');
    assert.equal(rows[0].online, true);
    assert.equal(rentalInventory(machines(), NOW + 300_001)[0].online, false);
    assert.equal(rentalInventory({ noHeartbeat: { ports: machines().PC_A.ports } }, NOW)[0].online, false);
});

test('creates a private rental link and returns only assigned phones to its renter', async () => {
    const env = setup();
    const { link } = await env.create();
    assert.equal(link.token.length, 43);
    const view = await env.service.renterView(link.token);
    assert.deepEqual(view.ports.map(port => port.phone), [PORT.phone]);
    for (const privateField of ['token', 'tokenHash', 'notes', 'assignments', 'machineId', 'portId']) {
        assert.equal(privateField in view, false);
        assert.equal(privateField in view.ports[0], false);
    }
    await assert.rejects(env.service.renterView('x'.repeat(43)), { statusCode: 401 });
});

test('concurrent admins cannot allocate the same phone to two active links', async () => {
    const env = setup();
    const results = await Promise.allSettled([env.create('A'), env.create('B')]);
    assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(results.find(row => row.status === 'rejected').reason.statusCode, 409);
});

test('rejects duplicate phone allocation even when the phone appears on another machine', async () => {
    const env = setup();
    await env.db.ref('machines/PC_B').set({ server_status: { lastSync: NOW }, ports: { COM2: { phone: PORT.phone } } });
    await env.create();
    await assert.rejects(env.create('B', [{ machineId: 'PC_B', portId: 'COM2', phone: PORT.phone }]), { statusCode: 409 });
});

test('admin can add or remove phones without changing the renter URL', async () => {
    const env = setup();
    const { link } = await env.create();
    const updated = await env.service.adminSave({ ...link, assignments: [{ machineId: 'PC_A', portId: 'COM2', phone: '0987654321' }] }, 'admin');
    assert.equal(updated.link.token, link.token);
    assert.deepEqual((await env.service.renterView(link.token)).ports.map(port => port.phone), ['0987654321']);
    await assert.rejects(env.service.renterAction(link.token, { action: 'dismiss', key: assignmentKey('PC_A', 'COM1') }), { statusCode: 403 });
    await assert.rejects(env.service.adminSave({ ...link, assignments: [] }, 'admin'), { statusCode: 409 });
});

test('locking releases allocation and prevents renter access; unlocking detects conflicts', async () => {
    const env = setup();
    const { link } = await env.create();
    const locked = await env.service.adminAction({ action: 'toggle', id: link.id, version: link.version }, 'admin');
    await assert.rejects(env.service.renterView(link.token), { statusCode: 403 });
    await env.create('B');
    await assert.rejects(env.service.adminAction({ action: 'toggle', id: link.id, version: locked.link.version }, 'admin'), { statusCode: 409 });
});

test('expiration, rotation and deletion immediately reject the previous renter token', async () => {
    const env = setup();
    const { link } = await env.create('A', [PORT], { expiresAt: NOW + 1000 });
    const rotated = await env.service.adminAction({ action: 'rotate', id: link.id, version: link.version }, 'admin');
    await assert.rejects(env.service.renterView(link.token), { statusCode: 401 });
    await env.service.renterView(rotated.link.token);
    env.advance(1001);
    await assert.rejects(env.service.renterView(rotated.link.token), { statusCode: 403 });
    await env.service.adminAction({ action: 'delete', id: link.id, version: rotated.link.version }, 'admin');
    await assert.rejects(env.service.renterView(rotated.link.token), { statusCode: 401 });
});

test('SIM replacement on the same COM exposes neither its new phone nor its OTP', async () => {
    const env = setup();
    const { link } = await env.create();
    await env.db.ref('machines/PC_A/ports/COM1').set({ phone: '0900000000', otp: '123456', lastSms: { otp: '123456', updatedAt: NOW + 100 } });
    const view = await env.service.renterView(link.token);
    assert.equal(view.ports[0].phone, PORT.phone);
    assert.equal(view.ports[0].online, false);
    assert.equal(view.ports[0].otp, '');
    await assert.rejects(env.service.renterAction(link.token, { action: 'sms', key: assignmentKey('PC_A', 'COM1'), recipient: '8500', content: 'TEST', requestId: 'rental_test_request' }), { statusCode: 409 });
});

test('OTP freshness ignores old messages and heartbeats but accepts new receive timestamps', () => {
    const assignment = { phone: PORT.phone, assignedAt: NOW };
    assert.equal(rentalMessage(assignment, { otp: '111111', lastSms: { otp: '111111', updatedAt: NOW - 1 } }, { otp: '222222', updatedAt: NOW + 500 }, null).otp, '');
    assert.equal(rentalMessage(assignment, { lastSms: { otp: '333333', content: 'Ma OTP 333333', updatedAt: new Date(NOW + 10).toISOString() } }).otp, '333333');
    assert.equal(rentalMessage({ ...assignment, dismissedAt: NOW + 20 }, { lastSms: { otp: '333333', updatedAt: NOW + 10 } }).otp, '');
    assert.equal(rentalMessage(assignment, { lastSms: { otp: '999999', phone: '0900000000', updatedAt: NOW + 10 } }).otp, '');
});

test('SMS is queued only on the assigned COM and repeated request IDs are idempotent', async () => {
    const env = setup();
    const { link } = await env.create();
    const input = { action: 'sms', key: assignmentKey('PC_A', 'COM1'), recipient: '8500', content: 'TEST', requestId: 'rental_test_request' };
    await env.service.renterAction(link.token, input);
    await env.service.renterAction(link.token, input);
    const commands = Object.values(env.db.data().commands);
    assert.equal(commands.length, 1);
    assert.equal(commands[0].portId, 'COM1');
    assert.equal(commands[0].recipient, '8500');
    assert.equal(commands[0].rentalId, link.id);
    await assert.rejects(env.service.renterAction(link.token, { ...input, content: 'OTHER' }), { statusCode: 409 });
    await assert.rejects(env.service.renterAction(link.token, { ...input, key: assignmentKey('PC_A', 'COM2') }), { statusCode: 403 });
    await assert.rejects(env.service.renterAction(link.token, { ...input, requestId: 'other_test_request' }), { statusCode: 409 });
});

test('renter receives a fresh worker OTP then can dismiss it without clearing another tenant state', async () => {
    const env = setup();
    const { link } = await env.create();
    env.advance(100);
    const input = { action: 'sms', key: assignmentKey('PC_A', 'COM1'), recipient: '8500', content: 'TEST', requestId: 'rental_test_request' };
    await env.service.renterAction(link.token, input);
    const command = Object.values(env.db.data().commands)[0];
    await env.db.ref(`command_results/${command.id}`).set({ machineId: 'PC_A', portId: 'COM1', status: 'otp_received', otp: '654321', smsContent: 'Ma OTP 654321', updatedAt: NOW + 200 });
    env.advance(200);
    assert.equal((await env.service.renterView(link.token)).ports[0].otp, '654321');
    await env.service.renterAction(link.token, { action: 'dismiss', key: input.key });
    assert.equal((await env.service.renterView(link.token)).ports[0].otp, '');
    assert.equal(env.db.data().command_results[command.id].otp, '654321');
});

test('completed requests stay idempotent even when legacy GSM cleanup removes their commands', async () => {
    const env = setup();
    const { link } = await env.create();
    const input = { action: 'sms', key: assignmentKey('PC_A', 'COM1'), recipient: '8500', content: 'TEST', requestId: 'rental_test_request' };
    await env.service.renterAction(link.token, input);
    await env.db.ref('commands').set(null);
    assert.equal((await env.service.renterAction(link.token, input)).duplicate, true);
    assert.equal(env.db.data().commands, undefined);
});

test('command write failure releases the port and allows safe retry of the same request', async () => {
    const env = setup();
    const { link } = await env.create();
    const input = { action: 'sms', key: assignmentKey('PC_A', 'COM1'), recipient: '8500', content: 'TEST', requestId: 'rental_test_request' };
    env.db.failCommands = true;
    await assert.rejects(env.service.renterAction(link.token, input), /Simulated write failure/);
    assert.equal(env.db.data().web_states.machines.PC_A.ports.COM1.reservationId, null);
    env.db.failCommands = false;
    await env.service.renterAction(link.token, input);
    assert.equal(Object.keys(env.db.data().commands).length, 1);
});

test('a renter can send a new request after receiving and dismissing an OTP', async () => {
    const env = setup();
    const { link } = await env.create();
    const input = { action: 'sms', key: assignmentKey('PC_A', 'COM1'), recipient: '8500', content: 'TEST', requestId: 'rental_test_request' };
    await env.service.renterAction(link.token, input);
    const state = env.db.data().web_states.machines.PC_A.ports.COM1;
    await env.db.ref('web_states/machines/PC_A/ports/COM1').set({ ...state, commandStatus: 'otp_received', otp: '123456', otpReceivedAt: NOW + 50 });
    env.advance(31_000);
    await env.service.renterAction(link.token, { action: 'dismiss', key: input.key });
    assert.equal((await env.service.renterView(link.token)).ports[0].waiting, false);
    await env.service.renterAction(link.token, { ...input, requestId: 'next_rental_request' });
    assert.equal(Object.keys(env.db.data().commands).length, 2);
});

test('rejects malformed assignments and inherited object keys with client errors', async () => {
    const env = setup();
    await assert.rejects(env.create('A', [null]), { statusCode: 400 });
    const { link } = await env.create();
    await assert.rejects(env.service.renterAction(link.token, { action: 'dismiss', key: '__proto__' }), { statusCode: 403 });
    await assert.rejects(env.service.adminSave({ name: 'A', assignments: [], expiresAt: NOW - 1 }, 'admin'), { statusCode: 400 });
});

test('resuming a released link hides SMS received while another customer was renting its phone', async () => {
    const env = setup();
    const { link } = await env.create();
    const locked = await env.service.adminAction({ action: 'toggle', id: link.id, version: link.version }, 'admin');
    env.advance(100);
    await env.db.ref('machines/PC_A/ports/COM1/lastSms').set({ otp: '999999', updatedAt: NOW + 50 });
    const unlocked = await env.service.adminAction({ action: 'toggle', id: link.id, version: locked.link.version }, 'admin');
    assert.equal((await env.service.renterView(unlocked.link.token)).ports[0].otp, '');
    const renewed = setup();
    const expired = (await renewed.create('Expired', [PORT], { expiresAt: NOW + 100 })).link;
    renewed.advance(200);
    await renewed.db.ref('machines/PC_A/ports/COM1/lastSms').set({ otp: '888888', updatedAt: NOW + 150 });
    const extended = await renewed.service.adminSave({ ...expired, expiresAt: NOW + 1000, assignments: [PORT] }, 'admin');
    assert.equal((await renewed.service.renterView(extended.link.token)).ports[0].otp, '');
});
