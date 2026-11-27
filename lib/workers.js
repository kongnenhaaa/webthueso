import crypto from 'node:crypto';
import { transactWithCurrentValue } from './dbTransaction.js';
import { commandCanExecute } from './rentalPolicy.js';
import { hash, fail, randomToken } from './auth.js';

const ID = /^[a-f0-9]{24}$/;
const MACHINE = /^[A-Za-z0-9_-]{1,100}$/;
const PORT = /^COM\d{1,4}$/;
const COMMAND = /^[A-Za-z0-9_-]{1,160}$/;
const FINAL = new Set(['sent', 'maybe_sent', 'done', 'success', 'otp_received', 'failed', 'timeout', 'cancelled', 'canceled']);
const RESERVED = ['reservationId', 'reservationExpiresAt', 'reservedAt', 'reservedBy', 'phone'];
const etagFor = value => `"${hash(JSON.stringify(value))}"`;

function stamp(value, at, depth = 0) {
    if (depth > 20) fail(400, 'Dữ liệu quá nhiều cấp.');
    if (value && typeof value === 'object' && value['.sv'] === 'timestamp' && Object.keys(value).length === 1) return at;
    if (Array.isArray(value)) return value.map(item => stamp(item, at, depth + 1));
    if (!value || typeof value !== 'object') return value;
    for (const key of Object.keys(value)) if (/[.#$\[\]\/\\]/.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) fail(400, 'Tên trường không hợp lệ.');
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stamp(item, at, depth + 1)]));
}

export function createWorkerService(db, { now = Date.now } = {}) {
    const read = async path => (await db.ref(path).once('value')).val();
    const redact = ({ secretHash, installationHash, ...worker }) => ({ ...worker, paired: Boolean(installationHash) });
    async function adminList() {
        return { workers: Object.values((await read('worker_security'))?.workers || {}).map(redact) };
    }
    async function adminAction(input, actor) {
        const id = input.action === 'create' ? crypto.randomBytes(12).toString('hex') : input.id;
        if (!ID.test(id || '')) fail(400, 'Mã máy không hợp lệ.');
        const secret = randomToken();
        let failure;
        const result = await transactWithCurrentValue(db.ref('worker_security'), state => {
            state ||= { workers: {} }; state.workers ||= {}; failure = null;
            try {
                if (input.action === 'create') {
                    const machineId = String(input.machineId || '').trim();
                    if (!MACHINE.test(machineId)) fail(400, 'Mã máy gồm 1–100 ký tự: chữ không dấu, số, gạch ngang hoặc gạch dưới.');
                    if (Object.values(state.workers).some(row => row.active && row.machineId.toLowerCase() === machineId.toLowerCase())) fail(409, 'Mã máy đã có khóa đang hoạt động.');
                    state.workers[id] = { id, machineId, name: String(input.name || machineId).trim().slice(0, 100),
                        secretHash: hash(secret), active: true, createdAt: now(), createdBy: actor, version: 1 };
                } else {
                    const worker = state.workers[id];
                    if (!worker) fail(404, 'Không tìm thấy máy GSM.');
                    if (input.version !== worker.version) fail(409, 'Thông tin máy đã thay đổi. Tải lại trước khi tiếp tục.');
                    if (input.action === 'revoke') worker.active = false;
                    else if (input.action === 'rotate' && worker.active) { worker.secretHash = hash(secret); worker.installationHash = null; }
                    else fail(400, 'Không thể thực hiện thao tác này với máy đã thu hồi.');
                    worker.version++; worker.updatedAt = now(); worker.updatedBy = actor;
                }
                return state;
            } catch (error) { failure = error; return undefined; }
        });
        if (!result.committed) throw failure || Object.assign(new Error('Thông tin máy vừa thay đổi.'), { statusCode: 409 });
        if (input.action !== 'create') {
            const machineId = result.snapshot.val().workers[id].machineId;
            await db.ref(`machines/${machineId}/server_status`).set({ machineId, lastSync: 0 });
            for (const [commandId, command] of Object.entries(await read('commands') || {})) {
                if (command.machineId !== machineId || !['queued', 'running'].includes(command.status)) continue;
                await db.ref(`commands/${commandId}`).transaction(current => !current || !['queued', 'running'].includes(current.status) ? undefined
                    : { ...current, status: 'cancelled', error: 'Khóa máy GSM đã thay đổi hoặc bị thu hồi.', updatedAt: now() });
                await db.ref(`web_states/machines/${machineId}/ports/${command.portId}`).transaction(current => current?.reservationId !== commandId ? undefined
                    : { ...current, commandStatus: 'cancelled', reservationId: null, reservationExpiresAt: 0, errorMsg: 'Khóa máy GSM đã bị thu hồi.' });
            }
        }
        return { worker: redact(result.snapshot.val().workers[id]), ...(input.action === 'revoke' ? {} : { secret }) };
    }
    async function authenticate(req) {
        const id = String(req.headers?.['x-worker-id'] || '');
        const secret = String(req.headers?.authorization || '').match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
        const installation = String(req.headers?.['x-worker-installation'] || '');
        if (!ID.test(id) || !secret || !/^[a-f0-9]{64}$/.test(installation)) fail(401, 'Thiếu xác thực máy GSM.');
        const worker = await read(`worker_security/workers/${id}`), expected = worker?.secretHash;
        if (!worker?.active || !/^[a-f0-9]{64}$/.test(expected || '')
            || !crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(hash(secret), 'hex'))) fail(401, 'Khóa máy sai hoặc đã thu hồi.');
        if (worker.installationHash && worker.installationHash !== installation) fail(403, 'Khóa đã gắn với một bản cài ToolGSM khác.');
        if (!worker.installationHash || now() - (worker.lastSeenAt || 0) > 15000) {
            await db.ref(`worker_security/workers/${id}`).transaction(current => {
                if (!current?.active || current.secretHash !== expected || current.installationHash && current.installationHash !== installation) return undefined;
                return { ...current, installationHash: installation, lastSeenAt: now() };
            });
        }
        return worker;
    }
    async function proxy(worker, input) {
        if (input.action === 'session') return { machineId: worker.machineId, workerId: worker.id };
        if (input.action === 'authorize') {
            if (!COMMAND.test(String(input.commandId || ''))) fail(400, 'Mã lệnh không hợp lệ.');
            const command = await read(`commands/${input.commandId}`);
            return { allowed: Boolean(command?.machineId === worker.machineId && command.rentalId && await commandCanExecute(db, command, now())) };
        }
        if (input.action !== 'database') fail(400, 'Thao tác máy GSM không hợp lệ.');
        const path = String(input.path || '').replace(/^\//, '').replace(/\.json$/, '');
        if (!path || /[.#$\[\]\\?%\u0000-\u0020]/.test(path) || path.split('/').some(part => !part || ['__proto__', 'constructor', 'prototype'].includes(part))) fail(400, 'Đường dẫn không hợp lệ.');
        const method = String(input.method || '').toUpperCase();
        if (!['GET', 'PUT', 'PATCH', 'DELETE'].includes(method)) fail(405, 'Phương thức không hợp lệ.');
        if (path === 'commands' && method === 'GET') {
            const all = await read('commands'), visible = {};
            for (const [id, command] of Object.entries(all || {})) {
                if (command.machineId !== worker.machineId || !command.rentalId) continue;
                if (['queued', 'running'].includes(command.status) && !await commandCanExecute(db, command, now())) continue;
                visible[id] = command;
            }
            return { value: visible, etag: etagFor(visible) };
        }
        const parts = path.split('/');
        const machine = parts[0] === 'machines' && parts[1] === worker.machineId
            && (parts[2] === 'server_status' && parts.length === 3 || parts[2] === 'ports' && (parts.length === 3 || PORT.test(parts[3])));
        const state = parts[0] === 'web_states' && parts[1] === 'machines' && parts[2] === worker.machineId
            && parts[3] === 'ports' && PORT.test(parts[4] || '') && parts.length <= 6;
        const commandPath = ['commands', 'command_results'].includes(parts[0]) && parts.length === 2 && COMMAND.test(parts[1]);
        if (!machine && !state && !commandPath) fail(403, 'Máy GSM không có quyền truy cập dữ liệu này.');
        const current = await read(path);
        const queued = commandPath ? await read(`commands/${parts[1]}`) : null;
        const command = queued || (parts[0] === 'command_results' ? current : null);
        if (commandPath && command?.machineId !== worker.machineId) fail(403, 'Lệnh không thuộc máy này.');
        if (method === 'GET') {
            let value = current;
            if (parts[0] === 'commands' && ['queued', 'running'].includes(command.status) && !await commandCanExecute(db, command, now())) value = null;
            if (state) {
                const full = parts.length === 5 ? current : await read(parts.slice(0, 5).join('/'));
                const pending = full?.commandId ? await read(`commands/${full.commandId}`) : null;
                if (pending?.rentalId && !await commandCanExecute(db, pending, now())) {
                    value = parts.length === 5 ? { ...full, reservationId: null, reservationExpiresAt: 0, commandStatus: 'cancelled' } : parts[5] === 'reservationId' ? null : value;
                }
            }
            return { value, etag: etagFor(current) };
        }
        let value = method === 'DELETE' ? null : stamp(input.value ?? null, now());
        if (method === 'PATCH' && (!value || typeof value !== 'object' || Array.isArray(value))) fail(400, 'PATCH cần một object.');
        if (machine && parts[2] === 'ports' && parts.length === 3 && value && Object.keys(value).some(key => !PORT.test(key))) fail(400, 'Danh sách cổng COM không hợp lệ.');
        if (parts[0] === 'commands' && method !== 'DELETE') {
            const merged = method === 'PATCH' ? { ...current, ...value } : value;
            if (!merged || !['running', ...FINAL].includes(merged.status)) fail(400, 'Trạng thái lệnh không hợp lệ.');
            const permitted = ['status', 'handledBy', 'updatedAt', 'error'];
            for (const field of new Set([...Object.keys(current || {}), ...Object.keys(merged)])) {
                if (!permitted.includes(field) && JSON.stringify(current?.[field]) !== JSON.stringify(merged[field])) fail(403, 'Máy không được sửa nội dung lệnh.');
            }
            if (merged.status === 'running' && (!command.rentalId || !await commandCanExecute(db, command, now()))) fail(403, 'Lệnh đã hết hạn hoặc quyền thuê đã bị thu hồi.');
        }
        if (parts[0] === 'command_results') {
            if (method !== 'PUT' || !value || typeof value !== 'object') fail(403, 'Chỉ được ghi kết quả hoàn chỉnh.');
            for (const field of ['id', 'machineId', 'portId', 'recipient', 'content']) if (value[field] !== command[field]) fail(403, 'Kết quả không khớp lệnh gốc.');
            if (!FINAL.has(value.status)) fail(400, 'Kết quả không hợp lệ.');
            if (current?.status === 'otp_received' && value.status !== 'otp_received') fail(409, 'OTP đã nhận; không ghi đè bằng trạng thái gửi.');
            value = { ...value, ...Object.fromEntries(['rentalId', 'rentalGeneration', 'rentalGrantId', 'sourcePhone', 'expectedCcid', 'expiresAt'].map(field => [field, command[field] ?? null])) };
        }
        if (state) {
            const fullPath = parts.slice(0, 5).join('/'), full = await read(fullPath);
            if (parts.length === 6 && RESERVED.includes(parts[5])) fail(403, 'Máy không được sửa quyền giữ số.');
            if (parts.length === 5) {
                if (method === 'DELETE' && full?.reservationId && full.reservationExpiresAt > now()) fail(409, 'Không thể xóa trạng thái đang giữ số.');
                const next = method === 'PATCH' ? { ...full, ...value } : value;
                if (method !== 'DELETE') for (const field of RESERVED) if (JSON.stringify(next?.[field]) !== JSON.stringify(full?.[field])) fail(403, 'Máy không được sửa quyền giữ số.');
            }
        }
        const result = await transactWithCurrentValue(db.ref(path), latest => {
            if (input.etag && input.etag !== etagFor(latest)) return undefined;
            if (commandPath && JSON.stringify(latest) !== JSON.stringify(current)) return undefined;
            return method === 'DELETE' ? null : method === 'PATCH' ? { ...latest, ...value } : value;
        });
        if (!result.committed) fail(412, 'Dữ liệu đã thay đổi; cần đọc lại.');
        return { value: result.snapshot.val(), etag: etagFor(result.snapshot.val()) };
    }
    return { adminList, adminAction, authenticate, proxy };
}
