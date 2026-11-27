import crypto from 'node:crypto';
import { normalizeVietnamPhone, normalizeSmsDestination, extractGsmBridgeOtp } from './gsmBridge.js';
import { transactWithCurrentValue } from './dbTransaction.js';
import { assignmentKey, isRentalActive, cancelInvalidRentalCommands } from './rentalPolicy.js';
export { assignmentKey, isRentalActive } from './rentalPolicy.js';

const LIVE_MS = 60_000;
const BUSY_MS = 120_000;
const ID_RE = /^[a-f0-9]{24}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const ACTIVE_COMMANDS = new Set(['queued', 'running']);

export function rentalError(statusCode, message) {
    return Object.assign(new Error(message), { statusCode });
}

const tokenHash = token => crypto.createHash('sha256').update(token).digest('hex');

function timestamp(value) {
    if (!value) return 0;
    if (typeof value === 'number' || /^\d+$/.test(String(value))) {
        const n = Number(value);
        return n < 1e11 ? n * 1000 : n;
    }
    return Date.parse(value) || 0;
}

export function rentalInventory(machines, now = Date.now()) {
    const rows = [];
    for (const [machineId, machine] of Object.entries(machines || {})) {
        if (!machine || typeof machine !== 'object') continue;
        const heartbeat = timestamp(machine.server_status?.lastSync || machine.lastSync
            || machine.lastHeartbeat || machine.updatedAt);
        for (const [firebaseKey, port] of Object.entries(machine.ports || {})) {
            if (!port || typeof port !== 'object') continue;
            const portId = /^COM\d+$/i.test(firebaseKey) ? firebaseKey.toUpperCase()
                : String(port.portId || port.id || '').toUpperCase();
            if (!/^COM\d{1,4}$/.test(portId) || /[.#$/\[\]]/.test(machineId)) continue;
            const phone = normalizeVietnamPhone(port.phone || port.phoneNumber || port.number
                || port.simNumber || port.sim_number || port.displayPhone || port.rawPhone);
            if (!phone) continue;
            rows.push({ key: assignmentKey(machineId, portId), machineId, portId, phone,
                network: String(port.networkProvider || port.network || ''),
                online: heartbeat > 0 && now - heartbeat <= LIVE_MS
                    && !['offline', 'disconnected', 'error', 'failed'].includes(String(port.status || '').toLowerCase()) });
        }
    }
    return rows.sort((a, b) => a.machineId.localeCompare(b.machineId)
        || a.portId.localeCompare(b.portId, undefined, { numeric: true }));
}

function requireLink(state, id) {
    if (!ID_RE.test(String(id || '')) || !state?.links?.[id]) {
        throw rentalError(404, 'Không tìm thấy link cho thuê.');
    }
    return state.links[id];
}

function authorize(state, token, now) {
    if (!TOKEN_RE.test(String(token || ''))) throw rentalError(401, 'Link cho thuê không hợp lệ.');
    const hash = tokenHash(token);
    const link = Object.values(state?.links || {}).find(item => item.tokenHash === hash);
    if (!link) throw rentalError(401, 'Link không tồn tại hoặc đã được đổi.');
    if (!link.active) throw rentalError(403, 'Link đã bị khóa. Vui lòng liên hệ admin.');
    if (link.expiresAt && link.expiresAt <= now) throw rentalError(403, 'Link đã hết hạn. Vui lòng liên hệ admin.');
    return link;
}

function assertAvailable(state, link, now) {
    if (!isRentalActive(link, now)) return;
    for (const other of Object.values(state.links || {})) {
        if (other.id === link.id || !isRentalActive(other, now)) continue;
        const occupied = Object.values(other.assignments || {});
        for (const item of Object.values(link.assignments || {})) {
            if (occupied.some(row => row.key === item.key || row.phone === item.phone)) {
                throw rentalError(409, `Số ${item.phone} đang được cấp cho link “${other.name}”.`);
            }
        }
    }
}

// Only explicit receive timestamps qualify. A heartbeat or command status update
// must never make an earlier tenant's SMS appear fresh.
export function rentalMessage(assignment, port, webState, result) {
    const cutoff = Math.max(assignment.assignedAt || 0, assignment.dismissedAt || 0,
        assignment.request?.createdAt || 0);
    const candidates = [
        { record: port?.lastSms, at: timestamp(port?.lastSms?.updatedAt), text: port?.lastSms?.content },
        { record: port, at: timestamp(port?.smsReceivedAt), text: port?.smsContent },
        { record: webState, at: Math.max(timestamp(webState?.otpReceivedAt), timestamp(webState?.smsContentAt)), text: webState?.smsContent },
        { record: result, at: timestamp(result?.otpReceivedAt || (result?.status === 'otp_received' ? result.updatedAt : 0)), text: result?.smsContent || result?.otpContent }
    ].filter(({ record, at }) => record && at > cutoff
        && (!record.phone || normalizeVietnamPhone(record.phone) === assignment.phone));
    candidates.sort((a, b) => b.at - a.at || String(b.text || '').length - String(a.text || '').length);
    const latest = candidates[0];
    if (!latest) return { otp: '', smsContent: '', receivedAt: 0, smsSender: '' };
    return { otp: extractGsmBridgeOtp({ ...latest.record, smsContent: latest.text }),
        smsContent: String(latest.text || '').slice(0, 4000), receivedAt: latest.at,
        smsSender: String(latest.record.smsSender || latest.record.sender || latest.record.otpSender || '') };
}

export function createRentalService(db, { now = Date.now } = {}) {
    const stateRef = db.ref('rental_state');
    const read = async path => (await db.ref(path).once('value')).val();
    const mutate = async update => {
        let failure;
        const result = await transactWithCurrentValue(stateRef, current => {
            failure = null;
            const state = current || { links: {} };
            state.links ||= {};
            try { update(state); return state; }
            catch (error) { failure = error; return undefined; }
        });
        if (!result.committed) throw failure || rentalError(409, 'Dữ liệu vừa thay đổi. Vui lòng thử lại.');
        return result.snapshot.val() || { links: {} };
    };

    async function adminList() {
        const [state, machines] = await Promise.all([read('rental_state'), read('machines')]);
        const links = Object.values(state?.links || {}).sort((a, b) => b.createdAt - a.createdAt);
        return { links, inventory: rentalInventory(machines, now()), serverNow: now() };
    }

    async function adminSave(input, uid) {
        const name = String(input.name || '').trim();
        if (!name || name.length > 100) throw rentalError(400, 'Nhập tên khách từ 1 đến 100 ký tự.');
        const expiresAt = Number(input.expiresAt || 0);
        if (!Number.isSafeInteger(expiresAt) || expiresAt < 0 || (expiresAt && expiresAt <= now())) {
            throw rentalError(400, 'Hạn dùng phải ở tương lai hoặc để trống.');
        }
        if (!Array.isArray(input.assignments) || input.assignments.length > 10000) {
            throw rentalError(400, 'Danh sách số không hợp lệ (tối đa 10.000 số/link).');
        }
        const machines = await read('machines');
        const smsDailyLimit = Number(input.smsDailyLimit ?? 100);
        const smsMinIntervalSeconds = Number(input.smsMinIntervalSeconds ?? 30);
        if (input.allowedRecipients !== undefined && !Array.isArray(input.allowedRecipients)) throw rentalError(400, 'Danh sách đầu số không hợp lệ.');
        const allowedRecipients = [...new Set((input.allowedRecipients ?? ['8500', '7539']).map(value => normalizeSmsDestination(value)))];
        if (!Number.isInteger(smsDailyLimit) || smsDailyLimit < 1 || smsDailyLimit > 5000
            || !Number.isInteger(smsMinIntervalSeconds) || smsMinIntervalSeconds < 5 || smsMinIntervalSeconds > 3600
            || !allowedRecipients.length || allowedRecipients.length > 100 || allowedRecipients.some(value => !value)) {
            throw rentalError(400, 'Hạn mức phải từ 1–5000 SMS/ngày, giãn cách từ 5–3600 giây và có ít nhất một số nhận hợp lệ.');
        }
        const inventory = rentalInventory(machines, now());
        const id = input.id || crypto.randomBytes(12).toString('hex');
        const token = crypto.randomBytes(32).toString('base64url');
        const at = now();
        const state = await mutate(state => {
            const previous = input.id ? requireLink(state, input.id) : null;
            if (previous && input.version !== previous.version) throw rentalError(409, 'Link đã được cập nhật ở nơi khác. Bấm làm mới trước khi lưu.');
            const assignments = {};
            const phones = new Set();
            for (const requested of input.assignments) {
                if (!requested || typeof requested !== 'object' || typeof requested.machineId !== 'string'
                    || typeof requested.portId !== 'string' || typeof requested.phone !== 'string') {
                    throw rentalError(400, 'Thông tin số được cấp không hợp lệ.');
                }
                const key = assignmentKey(requested.machineId, requested.portId);
                const old = previous?.assignments?.[key];
                const live = inventory.find(row => row.key === key && row.phone === requested.phone && row.online);
                const retained = old && old.phone === requested.phone;
                if (!live && !retained) throw rentalError(409, `Số ${requested.phone || ''} không còn online. Hãy tải lại danh sách SIM.`);
                if (phones.has(requested.phone)) throw rentalError(400, 'Một số điện thoại chỉ được chọn một lần.');
                phones.add(requested.phone);
                const resumed = previous && !isRentalActive(previous, at) && input.active !== false;
                assignments[key] = retained && !resumed && old.grantId ? old
                    : { ...(retained ? old : live), assignedAt: at, grantId: crypto.randomBytes(12).toString('hex'), request: null, dismissedAt: null };
            }
            const link = { id, name, notes: String(input.notes || '').slice(0, 1000),
                token: previous?.token || token, tokenHash: previous?.tokenHash || tokenHash(token),
                active: input.active !== false, expiresAt, assignments,
                requests: previous?.requests || {},
                generation: previous?.generation || 1,
                singleDevice: input.singleDevice !== false,
                deviceHash: input.singleDevice === false ? null : previous?.deviceHash || null,
                smsDailyLimit, smsMinIntervalSeconds, allowedRecipients, usage: previous?.usage || null,
                version: (previous?.version || 0) + 1, createdAt: previous?.createdAt || at,
                createdBy: previous?.createdBy || uid, updatedAt: at, updatedBy: uid };
            assertAvailable(state, link, at);
            state.links[id] = link;
        });
        await cancelInvalidRentalCommands(db, id, now());
        return { link: state.links[id] };
    }

    async function adminAction(input, uid) {
        const replacement = crypto.randomBytes(32).toString('base64url');
        const state = await mutate(state => {
            const link = requireLink(state, input.id);
            if (input.version !== link.version) throw rentalError(409, 'Link đã thay đổi. Vui lòng làm mới.');
            if (input.action === 'delete') { delete state.links[input.id]; return; }
            if (input.action === 'rotate') {
                link.token = replacement; link.tokenHash = tokenHash(replacement);
                link.generation = (link.generation || 1) + 1; link.deviceHash = null;
            }
            else if (input.action === 'reset-device') {
                link.deviceHash = null; link.generation = (link.generation || 1) + 1;
            }
            else if (input.action === 'toggle') {
                link.active = !link.active;
                link.generation = (link.generation || 1) + 1;
                assertAvailable(state, link, now());
                if (link.active) {
                    for (const row of Object.values(link.assignments || {})) {
                        row.assignedAt = now();
                        row.grantId = crypto.randomBytes(12).toString('hex');
                        row.request = null;
                        row.dismissedAt = null;
                    }
                }
            } else throw rentalError(400, 'Thao tác không hợp lệ.');
            link.version += 1;
            link.updatedAt = now();
            link.updatedBy = uid;
        });
        await cancelInvalidRentalCommands(db, input.id, now());
        return { ok: true, link: state.links?.[input.id] || null };
    }

    async function authorizeDevice(token, deviceId) {
        const state = await read('rental_state');
        const link = authorize(state, token, now());
        if (!link.singleDevice) return link;
        if (!/^[a-f0-9]{64}$/.test(String(deviceId || ''))) throw rentalError(401, 'Thiếu mã thiết bị. Hãy mở link bằng trình duyệt hỗ trợ lưu trữ.');
        const deviceHash = tokenHash(deviceId);
        if (link.deviceHash && link.deviceHash !== deviceHash) throw rentalError(403, 'Link đã được gắn với thiết bị khác. Liên hệ admin để cấp lại thiết bị.');
        if (link.deviceHash) return link;
        const updated = await mutate(state => {
            const current = authorize(state, token, now());
            if (current.deviceHash && current.deviceHash !== deviceHash) throw rentalError(403, 'Link đã được gắn với thiết bị khác.');
            current.deviceHash = deviceHash;
        });
        return updated.links[link.id];
    }

    async function renterView(token, deviceId) {
        const link = await authorizeDevice(token, deviceId);
        const assignments = Object.values(link.assignments || {});
        const ports = await Promise.all(assignments.map(async assignment => {
            const { machineId, portId, request } = assignment;
            const [machineStatus, port, webState, result] = await Promise.all([
                read(`machines/${machineId}/server_status`), read(`machines/${machineId}/ports/${portId}`),
                read(`web_states/machines/${machineId}/ports/${portId}`),
                request?.id ? read(`command_results/${request.id}`) : null
            ]);
            const actualPhone = normalizeVietnamPhone(port?.phone || port?.phoneNumber || port?.number
                || port?.simNumber || port?.sim_number || port?.displayPhone || port?.rawPhone);
            const sameSim = actualPhone === assignment.phone;
            const heartbeat = timestamp(machineStatus?.lastSync);
            const online = sameSim && heartbeat > 0 && now() - heartbeat <= LIVE_MS
                && !['offline', 'disconnected', 'error', 'failed'].includes(String(port?.status || '').toLowerCase());
            const ownState = request?.id && webState?.commandId === request.id ? webState : null;
            const ownResult = result?.rentalId === link.id || (result?.machineId === machineId
                && result?.portId === portId) ? result : null;
            const message = sameSim ? rentalMessage(assignment, port, webState, ownResult)
                : { otp: '', smsContent: '', smsSender: '', receivedAt: 0 };
            const status = ownResult?.status || ownState?.commandStatus || '';
            const waiting = request && now() - request.createdAt < BUSY_MS && !message.otp
                && (assignment.dismissedAt || 0) < request.createdAt
                && !['failed', 'error', 'timeout', 'cancelled', 'otp_received'].includes(status);
            return { key: assignment.key, phone: assignment.phone, network: assignment.network || '',
                online, simChanged: !sameSim && Boolean(actualPhone), ...message, waiting: Boolean(waiting),
                commandStatus: waiting ? status || 'queued' : status,
                error: String(ownResult?.error || ownState?.errorMsg || '').slice(0, 500) };
        }));
        // Re-check after I/O so a removed assignment or revoked link is not returned.
        const current = authorize(await read('rental_state'), token, now());
        if (current.singleDevice && current.deviceHash !== tokenHash(String(deviceId || ''))) throw rentalError(403, 'Thiết bị không còn được cấp quyền.');
        return { name: current.name, expiresAt: current.expiresAt, serverNow: now(),
            ports: ports.filter(port => current.assignments?.[port.key]?.grantId === link.assignments[port.key].grantId
                && current.assignments[port.key].phone === port.phone).map(port => {
                const row = current.assignments[port.key];
                if (port.receivedAt <= Math.max(row.dismissedAt || 0, row.request?.createdAt || 0)) {
                    return { ...port, otp: '', smsContent: '', receivedAt: 0, smsSender: '' };
                }
                return port;
            }) };
    }

    async function renterAction(token, input, deviceId) {
        const link = await authorizeDevice(token, deviceId);
        const assignment = ID_RE.test(String(input.key || '')) && Object.hasOwn(link.assignments || {}, input.key)
            ? link.assignments[input.key] : null;
        if (!assignment) throw rentalError(403, 'Số này chưa được cấp cho link của bạn.');
        if (input.action === 'dismiss') {
            await mutate(state => {
                const current = authorize(state, token, now());
                const row = current.assignments?.[input.key];
                if (!row || row.assignedAt !== assignment.assignedAt) throw rentalError(403, 'Số đã bị thu hồi.');
                row.dismissedAt = now();
            });
            return { ok: true };
        }
        if (input.action !== 'sms') throw rentalError(400, 'Thao tác không hợp lệ.');
        if (!/^[A-Za-z0-9_-]{16,80}$/.test(String(input.requestId || ''))) throw rentalError(400, 'Mã yêu cầu không hợp lệ.');
        const recipient = normalizeSmsDestination(input.recipient);
        const content = String(input.content || '').trim();
        if (!recipient || !content || content.length > 500) throw rentalError(400, 'Nhập đầu số nhận và nội dung SMS (tối đa 500 ký tự).');
        if (!(link.allowedRecipients || ['8500', '7539']).includes(recipient)) throw rentalError(403, 'Đầu số nhận này chưa được admin cho phép.');
        const machines = await read('machines');
        const live = rentalInventory(machines, now()).find(row => row.key === input.key
            && row.phone === assignment.phone && row.online);
        if (!live) throw rentalError(409, 'SIM đã mất kết nối hoặc số trên cổng đã thay đổi.');
        const id = `rent_${link.id}_${crypto.createHash('sha256').update(input.requestId).digest('hex').slice(0, 24)}`;
        const signature = crypto.createHash('sha256').update(JSON.stringify([input.key, recipient, content])).digest('hex');
        const receipt = link.requests?.[id];
        if (receipt && receipt.status !== 'failed') {
            if (receipt.signature !== signature) throw rentalError(409, 'Mã yêu cầu đã được sử dụng cho nội dung khác.');
            return { ok: true, queued: true, duplicate: true };
        }
        const existing = await read(`commands/${id}`);
        if (existing) {
            if (existing.recipient !== recipient || existing.content !== content) throw rentalError(409, 'Mã yêu cầu đã được sử dụng cho nội dung khác.');
            return { ok: true, queued: true, duplicate: true };
        }
        const at = now();
        const command = { id, protocolVersion: 1, machineId: assignment.machineId, portId: assignment.portId,
            deviceName: assignment.machineId, recipient, content, type: 'sms', status: 'queued',
            clientSessionId: `rental_${link.id}`, requestSource: 'rental-web', rentalId: link.id,
            sourcePhone: assignment.phone, rentalGeneration: link.generation, rentalGrantId: assignment.grantId,
            expectedCcid: String(machines?.[assignment.machineId]?.ports?.[assignment.portId]?.ccid
                || machines?.[assignment.machineId]?.ports?.[assignment.portId]?.serial || ''),
            expiresAt: Math.min(at + BUSY_MS, link.expiresAt || Number.MAX_SAFE_INTEGER), createdAt: at, updatedAt: at };
        const portRef = db.ref(`web_states/machines/${assignment.machineId}/ports/${assignment.portId}`);
        const reservation = await transactWithCurrentValue(portRef, current => {
            current ||= {};
            if (current.reservationId === id) return current;
            const completed = ['otp_received', 'failed', 'error', 'timeout', 'cancelled'].includes(current.commandStatus);
            if ((!completed && current.reservationId && current.reservationExpiresAt > at)
                || (ACTIVE_COMMANDS.has(current.commandStatus) && at - (current.updatedAt || 0) < LIVE_MS)) return undefined;
            return { ...current, phone: assignment.phone, commandId: id, commandIds: null,
                commandStatus: 'queued', smsSent: true, smsSentTime: at, smsRecipient: recipient,
                smsRequestContent: content, otp: null, smsContent: null, smsContentAt: null,
                otpReceivedAt: null, smsSender: null, errorMsg: null, reservationId: id,
                reservedBy: `rental_${link.id}`, reservedAt: at, reservationExpiresAt: command.expiresAt, updatedAt: at };
        });
        if (!reservation.committed) throw rentalError(409, 'Số đang xử lý yêu cầu khác. Vui lòng đợi.');
        let charged = false, duplicate = false;
        try {
            await mutate(state => {
                charged = false; duplicate = false;
                const current = authorize(state, token, now());
                if (current.singleDevice && current.deviceHash !== tokenHash(String(deviceId || ''))) throw rentalError(403, 'Thiết bị không còn được cấp quyền.');
                const row = current.assignments?.[input.key];
                if (!row || row.grantId !== assignment.grantId || row.phone !== assignment.phone
                    || current.generation !== link.generation) throw rentalError(403, 'Số hoặc link đã bị thu hồi.');
                if (current.requests?.[id] && current.requests[id].status !== 'failed') {
                    if (current.requests[id].signature !== signature) throw rentalError(409, 'Mã yêu cầu đã được sử dụng.');
                    duplicate = true; return;
                }
                const day = new Date(at + 7 * 60 * 60_000).toISOString().slice(0, 10);
                const usage = current.usage?.day === day ? current.usage : { day, smsCount: 0, lastSmsAt: 0 };
                if (usage.smsCount >= (current.smsDailyLimit || 100)) throw rentalError(429, 'Link đã hết hạn mức SMS hôm nay.');
                if (usage.lastSmsAt && at - usage.lastSmsAt < (current.smsMinIntervalSeconds || 30) * 1000) throw rentalError(429, 'Gửi quá nhanh. Vui lòng đợi trước khi gửi SMS tiếp theo.');
                if (!(current.allowedRecipients || ['8500', '7539']).includes(recipient)) throw rentalError(403, 'Đầu số nhận đã bị thu hồi quyền.');
                const previousLastSmsAt = usage.lastSmsAt;
                current.usage = { day, smsCount: usage.smsCount + 1, lastSmsAt: at, lastRequestId: id };
                charged = true;
                row.request = row.request?.id === id ? row.request : { id, createdAt: at };
                current.requests ||= {};
                current.requests[id] = { signature, createdAt: at, status: 'accepted', previousLastSmsAt };
                const stale = Object.entries(current.requests).sort((a, b) => b[1].createdAt - a[1].createdAt).slice(256);
                for (const [oldId] of stale) delete current.requests[oldId];
            });
            if (duplicate) return { ok: true, queued: true, duplicate: true };
            await db.ref(`commands/${id}`).transaction(current => current || command, undefined, false);
            return { ok: true, queued: true };
        } catch (error) {
            await mutate(state => {
                const current = state.links?.[link.id];
                if (charged && current?.requests?.[id]) {
                    const receipt = current.requests[id];
                    receipt.status = 'failed';
                    if (current.usage?.day === new Date(at + 7 * 60 * 60_000).toISOString().slice(0, 10)) {
                        current.usage.smsCount = Math.max(0, current.usage.smsCount - 1);
                        if (current.usage.lastRequestId === id) current.usage.lastSmsAt = receipt.previousLastSmsAt || 0;
                    }
                }
            });
            await transactWithCurrentValue(portRef, current => {
                if (current?.commandId !== id) return undefined;
                return { ...current, commandStatus: 'failed', smsSent: false,
                    reservationId: null, reservationExpiresAt: null, errorMsg: 'Không thể tạo lệnh SMS.' };
            });
            throw error;
        }
    }

    return { adminList, adminSave, adminAction, renterView, renterAction };
}
