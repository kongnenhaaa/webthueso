import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { openStore, localDatabase, audit } from './lib/store.js';
import { passwordHash, passwordMatches, usernameValue, validatePassword, publicUser,
    rateLimit, createSession, readSession, randomToken, hash, fail } from './lib/auth.js';
import { createBridge, seedDemo, tickDemo } from './lib/bridge.js';
import { createRentalService, isRentalActive } from './lib/rentals.js';
import { createWorkerService } from './lib/workers.js';
import { assignmentKey, cancelInvalidRentalCommands } from './lib/rentalPolicy.js';
import { normalizeVietnamPhone } from './lib/gsmBridge.js';
import { requestIp } from './lib/requestIp.js';

const root = path.dirname(fileURLToPath(import.meta.url));
export async function loadEnvironment() {
    for (const name of ['.env.local', '.env']) {
        let source;
        try { source = await readFile(path.join(root, name), 'utf8'); }
        catch (error) { if (error.code === 'ENOENT') continue; throw error; }
        for (const line of source.split(/\r?\n/)) {
            const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
            if (!match || process.env[match[1]] !== undefined) continue;
            let value = match[2];
            if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
            process.env[match[1]] = value;
        }
    }
}

export async function createApplication({ demo = false, filename, setupToken = randomToken() } = {}) {
    const sql = openStore(filename || (demo ? ':memory:' : path.join(process.env.DATA_DIR || path.join(root, 'data'), 'webthueso.sqlite')));
    const local = localDatabase(sql);
    const { db, mode, remote } = await createBridge(local, { demo });
    const rentals = createRentalService(db);
    const workers = createWorkerService(db);
    const publicOrigin = demo ? '' : process.env.PUBLIC_ORIGIN || '';
    const trustProxy = !demo && process.env.TRUST_PROXY === '1';
    const trustCloudflare = !demo && process.env.TRUST_CLOUDFLARE === '1';
    const read = async key => (await db.ref(key).once('value')).val();
    let adminQueue = Promise.resolve();
    const serialize = task => {
        const next = adminQueue.then(task);
        adminQueue = next.catch(() => {});
        return next;
    };
    const needsSetup = () => !sql.prepare("SELECT id FROM users WHERE role='admin'").get();
    const safeLink = link => {
        const { token, tokenHash, deviceHash, requests, ...safe } = link;
        return { ...safe, url: `/r/${link.id}` };
    };
    const accountFor = id => sql.prepare('SELECT * FROM users WHERE rental_id=?').get(id);
    const requireRental = async user => {
        if (user.role !== 'customer' || !user.rental_id) fail(403, 'Tài khoản này không có gói thuê số.');
        const link = await read(`rental_state/links/${user.rental_id}`);
        if (!isRentalActive(link)) fail(403, 'Gói thuê đã bị khóa hoặc hết hạn. Liên hệ admin để gia hạn.');
        return link;
    };
    function recordIncoming(link, view) {
        if (mode === 'worker') return; // Direct SMS events are persisted at arrival, once per event.
        for (const port of view.ports) {
            const assignment = link.assignments?.[port.key];
            if (!assignment || !port.receivedAt || (!port.smsContent && !port.otp)) continue;
            const id = hash([link.id, port.key, assignment.grantId, port.receivedAt, port.smsContent, port.otp].join('|'));
            sql.prepare(`INSERT OR IGNORE INTO messages(id,rental_id,port_key,grant_id,direction,content,otp,sender,at)
                VALUES(?,?,?,?,?,?,?,?,?)`).run(id, link.id, port.key, assignment.grantId, 'in', port.smsContent || '', port.otp || '', port.smsSender || 'SMS', port.receivedAt);
        }
    }
    async function attachHistory(link, view) {
        const [commands, results] = await Promise.all([read('commands'), read('command_results')]);
        return { ...view, smsDailyLimit: link.smsDailyLimit, smsMinIntervalSeconds: link.smsMinIntervalSeconds,
            allowedRecipients: link.allowedRecipients, usage: link.usage || {}, ports: view.ports.map(port => {
                const grant = link.assignments?.[port.key]?.grantId || '';
                const messages = sql.prepare(`SELECT id,direction,content,otp,sender,at,command_id AS commandId FROM
                    (SELECT * FROM messages WHERE rental_id=? AND port_key=? AND grant_id=? ORDER BY at DESC LIMIT 200) ORDER BY at ASC`)
                    .all(link.id, port.key, grant);
                const latestIncoming = messages.findLast(message => message.direction === 'in');
                const requestedAt = link.assignments?.[port.key]?.request?.createdAt || 0;
                return { ...port, otp: latestIncoming && latestIncoming.at >= port.receivedAt ? latestIncoming.otp : port.otp,
                    waiting: port.waiting && !(latestIncoming?.otp && latestIncoming.at > requestedAt), messages: messages.map(message => {
                    const result = results?.[message.commandId], command = commands?.[message.commandId];
                    const status = result?.status || command?.status || 'queued';
                    return { ...message, status: message.direction === 'out' ? status === 'queued' && command?.expiresAt <= Date.now() ? 'timeout' : status : 'received',
                        error: message.direction === 'out' ? String(result?.error || command?.error || '').slice(0, 500) : '' };
                }) };
            }) };
    }
    const cookie = (value, expires = '') => `webthueso=${value}; Path=/; HttpOnly; SameSite=Strict; ${expires || 'Max-Age=43200'}${!demo && (process.env.COOKIE_SECURE === '1' || publicOrigin.startsWith('https:')) ? '; Secure' : ''}`;
    const send = (res, status, payload) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(payload)); };
    async function bodyOf(req) {
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) fail(415, 'Cần gửi dữ liệu JSON.');
        let text = '';
        for await (const chunk of req) { text += chunk; if (Buffer.byteLength(text) > 1024 * 1024) fail(413, 'Dữ liệu quá lớn.'); }
        try { const body = JSON.parse(text); if (!body || typeof body !== 'object' || Array.isArray(body)) throw 0; return body; }
        catch { fail(400, 'Dữ liệu JSON không hợp lệ.'); }
    }
    async function adminSave(body, actor) {
        const username = usernameValue(body.username);
        const previous = body.id ? await read(`rental_state/links/${body.id}`) : null;
        const existing = body.id ? accountFor(body.id) : null;
        if (body.id && (!previous || !existing)) fail(404, 'Không tìm thấy khách hàng.');
        const duplicate = sql.prepare('SELECT id FROM users WHERE username=?').get(username);
        if (duplicate && duplicate.id !== existing?.id) fail(409, 'Tên đăng nhập đã được sử dụng.');
        if (!existing || body.password) validatePassword(body.password);
        const encoded = (!existing || body.password) ? await passwordHash(body.password) : existing.password;
        const result = await rentals.adminSave({ ...body, singleDevice: false }, actor.id);
        const link = result.link;
        if (existing) {
            sql.prepare('UPDATE users SET username=?,name=?,password=?,active=? WHERE id=?').run(username, link.name, encoded, +link.active, existing.id);
            if (body.password || !link.active) sql.prepare('DELETE FROM sessions WHERE user_id=?').run(existing.id);
        } else {
            sql.prepare('INSERT INTO users(id,username,name,password,role,rental_id,active,created_at) VALUES(?,?,?,?,?,?,?,?)')
                .run(randomBytes(12).toString('hex'), username, link.name, encoded, 'customer', link.id, +link.active, Date.now());
        }
        audit(sql, actor.username, existing ? 'Cập nhật khách hàng' : 'Tạo khách hàng', link.name);
        return { link: safeLink(link) };
    }

    if (demo) {
        await seedDemo(db);
        const encoded = await passwordHash('DemoAdmin@2026');
        sql.prepare('INSERT INTO users(id,username,name,password,role,created_at) VALUES(?,?,?,?,?,?)')
            .run('demo-admin', 'admin', 'Quản trị viên', encoded, 'admin', Date.now());
        const inventory = (await rentals.adminList()).inventory;
        const seeder = createRentalService(db, { now: () => Date.now() - 86400000 });
        for (const [i, name] of ['Baby Gmobile 56', 'Nhóm Minh Anh'].entries()) {
            const link = (await seeder.adminSave({ name, assignments: inventory.slice(i ? 4 : 0, i ? 6 : 4),
                singleDevice: false, smsMinIntervalSeconds: 5, expiresAt: Date.now() + 7 * 86400000,
                allowedRecipients: ['8500', '7539', '0912345678'] }, 'demo-admin')).link;
            sql.prepare('INSERT INTO users(id,username,name,password,role,rental_id,created_at) VALUES(?,?,?,?,?,?,?)')
                .run(`demo-user-${i}`, i ? 'minhanh' : 'khach', name, await passwordHash('DemoKhach@2026'), 'customer', link.id, Date.now());
            for (const [j, row] of Object.values(link.assignments).entries()) {
                await db.ref(`machines/${row.machineId}/ports/${row.portId}/lastSms`).set({
                    otp: String(359060 + j), content: `[DEMO] Your verification code is ${359060 + j}.`, sender: 'BRAXOTP',
                    phone: row.phone, updatedAt: Date.now() - (j + 1) * 60000 });
            }
        }
    }

    const files = new Map([['/app.js', ['app.js', 'text/javascript']], ['/styles.css', ['styles.css', 'text/css']],
        ['/favicon.svg', ['favicon.svg', 'image/svg+xml']]]);
    const handler = async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
        res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
        if (publicOrigin.startsWith('https:')) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
        try {
            const url = new URL(req.url, 'http://localhost');
            if (url.pathname === '/api/health' && req.method === 'GET') return send(res, 200, { ok: true });
            if (!url.pathname.startsWith('/api/')) {
                if (!['GET', 'HEAD'].includes(req.method)) fail(405, 'Phương thức không được hỗ trợ.');
                const page = url.pathname === '/' || url.pathname === '/admin' || /^\/r\/[a-f0-9]{24}$/.test(url.pathname);
                const file = files.get(url.pathname) || (page ? ['index.html', 'text/html'] : null);
                if (!file) fail(404, 'Không tìm thấy trang.');
                res.setHeader('Content-Type', `${file[1]}; charset=utf-8`);
                res.end(req.method === 'HEAD' ? undefined : await readFile(path.join(root, 'public', file[0]))); return;
            }
            if (!['GET', 'POST'].includes(req.method)) fail(405, 'Phương thức không được hỗ trợ.');
            const ip = requestIp(req, { trustProxy, trustCloudflare });
            rateLimit(sql, `${url.pathname === '/api/worker' ? 'worker-api' : 'api'}:${hash(ip || '')}`, url.pathname === '/api/worker' ? 6000 : 1200, 60000);
            if (req.method === 'POST') {
                const origin = req.headers.origin;
                const expected = publicOrigin || `http://${req.headers.host}`;
                if (origin && origin !== expected) fail(403, 'Nguồn yêu cầu không được phép.');
                if (req.headers['sec-fetch-site'] === 'cross-site') fail(403, 'Yêu cầu khác trang bị chặn.');
            }
            const body = req.method === 'POST' ? await bodyOf(req) : null;
            if (url.pathname === '/api/worker' && req.method === 'POST') {
                if (req.headers.origin || req.headers.cookie) fail(403, 'Kênh này chỉ dành cho ứng dụng ToolGSM.');
                if (mode !== 'worker') fail(409, 'Kênh ToolGSM thật chỉ dùng trong bản chính có chế độ worker.');
                rateLimit(sql, `worker:${hash(ip || '')}`, 3600, 60000);
                return send(res, 200, await serialize(async () => {
                    const worker = await workers.authenticate(req);
                    if (body.action !== 'sms-event') return workers.proxy(worker, body);
                    const portId = String(body.portId || ''), phone = normalizeVietnamPhone(body.phone);
                    const at = Number(body.at), content = String(body.content || '').slice(0, 4000), sender = String(body.sender || '').slice(0, 100);
                    const otp = /^\d{4,8}$/.test(String(body.otp || '')) ? String(body.otp) : '';
                    if (!/^COM\d{1,4}$/.test(portId) || !phone || !Number.isSafeInteger(at) || at > Date.now() + 60000
                        || at < Date.now() - 30 * 86400000 || !content) fail(400, 'Tin nhắn từ máy GSM không hợp lệ.');
                    const key = assignmentKey(worker.machineId, portId), state = await read('rental_state');
                    let captured = 0;
                    for (const link of Object.values(state?.links || {})) {
                        const row = link.assignments?.[key];
                        if (!isRentalActive(link) || !row || row.phone !== phone || at <= row.assignedAt || link.expiresAt && at >= link.expiresAt) continue;
                        const id = hash([link.id, key, row.grantId, at, content, otp].join('|'));
                        const write = sql.prepare(`INSERT OR IGNORE INTO messages(id,rental_id,port_key,grant_id,direction,content,otp,sender,at)
                            VALUES(?,?,?,?,?,?,?,?,?)`).run(id, link.id, key, row.grantId, 'in', content, otp, sender, at);
                        captured += Number(write.changes);
                    }
                    return { ok: true, captured };
                }));
            }
            if (url.pathname === '/api/config' && req.method === 'GET') return send(res, 200, { demo, needsSetup: needsSetup() });
            if (url.pathname === '/api/setup' && req.method === 'POST') {
                return send(res, 201, await serialize(async () => {
                    rateLimit(sql, `setup:${hash(ip || '')}`, 8, 900000);
                    if (!needsSetup()) fail(409, 'Admin đã được tạo. Hãy đăng nhập.');
                    if (typeof body.setupToken !== 'string' || hash(body.setupToken) !== hash(setupToken)) fail(403, 'Mã khởi tạo không đúng. Xem cửa sổ máy chủ.');
                    const username = usernameValue(body.username), encoded = await passwordHash(body.password);
                    const id = randomBytes(12).toString('hex');
                    sql.prepare('INSERT INTO users(id,username,name,password,role,created_at) VALUES(?,?,?,?,?,?)').run(id, username, 'Quản trị viên', encoded, 'admin', Date.now());
                    audit(sql, username, 'Khởi tạo admin');
                    return { ok: true };
                }));
            }
            if (url.pathname === '/api/auth/login' && req.method === 'POST') {
                const username = String(body.username || '').trim().toLowerCase().slice(0, 100);
                rateLimit(sql, `login-ip:${hash(ip || '')}`, 30, 900000);
                rateLimit(sql, `login-user:${hash(username)}`, 12, 900000);
                const user = sql.prepare('SELECT * FROM users WHERE username=?').get(username);
                const valid = await passwordMatches(body.password, user?.password);
                if (!valid || !user?.active) fail(401, 'Tài khoản hoặc mật khẩu không đúng, hoặc tài khoản đã bị khóa.');
                if (user.role === 'customer') {
                    const link = await requireRental(user);
                    if (body.rentalId && body.rentalId !== link.id) fail(403, 'Tài khoản không được cấp quyền vào link này.');
                } else if (body.rentalId) fail(403, 'Đăng nhập quản trị tại /admin.');
                const latest = sql.prepare('SELECT * FROM users WHERE id=?').get(user.id);
                if (!latest?.active || latest.password !== user.password) fail(401, 'Tài khoản đã thay đổi. Vui lòng đăng nhập lại.');
                const session = createSession(sql, user.id);
                sql.prepare('UPDATE users SET last_login=? WHERE id=?').run(Date.now(), user.id);
                sql.prepare('DELETE FROM attempts WHERE key=?').run(`login-user:${hash(username)}`);
                audit(sql, username, 'Đăng nhập');
                res.setHeader('Set-Cookie', cookie(session.token));
                return send(res, 200, { user: publicUser(user), csrf: session.csrf });
            }
            const user = readSession(sql, req.headers.cookie);
            if (!user) fail(401, 'Vui lòng đăng nhập để tiếp tục.');
            if (req.method === 'POST' && req.headers['x-csrf-token'] !== user.csrf) fail(403, 'Phiên yêu cầu không hợp lệ. Tải lại trang và thử lại.');
            if (url.pathname === '/api/me' && req.method === 'GET') return send(res, 200, { user: publicUser(user), csrf: user.csrf, demo });
            if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
                sql.prepare('DELETE FROM sessions WHERE token_hash=?').run(user.token_hash);
                res.setHeader('Set-Cookie', cookie('', 'Max-Age=0')); return send(res, 200, { ok: true });
            }
            if (url.pathname === '/api/auth/password' && req.method === 'POST') {
                rateLimit(sql, `password:${user.id}`, 8, 900000);
                if (!await passwordMatches(body.currentPassword, user.password)) fail(400, 'Mật khẩu hiện tại không đúng.');
                const encoded = await passwordHash(body.password);
                const latest = readSession(sql, req.headers.cookie);
                if (!latest || latest.password !== user.password) fail(401, 'Phiên đăng nhập đã thay đổi. Vui lòng đăng nhập lại.');
                sql.prepare('UPDATE users SET password=? WHERE id=?').run(encoded, user.id);
                sql.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
                res.setHeader('Set-Cookie', cookie('', 'Max-Age=0'));
                audit(sql, user.username, 'Đổi mật khẩu'); return send(res, 200, { ok: true });
            }
            if (url.pathname.startsWith('/api/admin/')) {
                if (user.role !== 'admin') fail(403, 'Chỉ quản trị viên được thực hiện thao tác này.');
                if (url.pathname === '/api/admin/data' && req.method === 'GET') {
                    const data = await rentals.adminList();
                    return send(res, 200, { ...data, mode, ...(await workers.adminList()), links: data.links.map(link => ({ ...safeLink(link),
                        account: { ...publicUser(accountFor(link.id) || {}), lastLogin: accountFor(link.id)?.last_login || 0 } })),
                        audit: sql.prepare('SELECT actor,action,subject,at FROM audit ORDER BY id DESC LIMIT 40').all() });
                }
                if (url.pathname === '/api/admin/workers' && req.method === 'POST') {
                    return send(res, 200, await serialize(async () => {
                        const result = await workers.adminAction(body, user.username);
                        audit(sql, user.username, body.action === 'create' ? 'Tạo kết nối máy GSM' : body.action === 'rotate' ? 'Đổi khóa máy GSM' : 'Thu hồi máy GSM', result.worker.name);
                        return result;
                    }));
                }
                if (url.pathname === '/api/admin/customer' && req.method === 'POST') {
                    return send(res, 200, await serialize(() => adminSave(body, user)));
                }
                if (url.pathname === '/api/admin/action' && req.method === 'POST') {
                    return send(res, 200, await serialize(async () => {
                        if (!['toggle', 'delete'].includes(body.action)) fail(400, 'Thao tác không hợp lệ.');
                        const result = await rentals.adminAction(body, user.id);
                        const account = accountFor(body.id);
                        if (account) {
                            if (body.action === 'delete') sql.prepare('DELETE FROM users WHERE id=?').run(account.id);
                            else {
                                sql.prepare('UPDATE users SET active=? WHERE id=?').run(+result.link.active, account.id);
                                sql.prepare('DELETE FROM sessions WHERE user_id=?').run(account.id);
                            }
                        }
                        if (body.action === 'delete') sql.prepare('DELETE FROM messages WHERE rental_id=?').run(body.id);
                        audit(sql, user.username, body.action === 'delete' ? 'Xóa khách hàng' : result.link.active ? 'Mở khóa khách hàng' : 'Khóa khách hàng', account?.name || body.id);
                        return { ok: true };
                    }));
                }
                fail(404, 'Không tìm thấy API.');
            }
            if (url.pathname === '/api/renter' && req.method === 'GET') {
                const link = await requireRental(user);
                const view = await rentals.renterView(link.token);
                recordIncoming(link, view);
                return send(res, 200, await attachHistory(link, view));
            }
            if (url.pathname === '/api/renter/export' && req.method === 'GET') {
                rateLimit(sql, `excel-export:${user.id}`, 6, 60000);
                const link = await requireRental(user);
                const key = String(url.searchParams.get('key') || '');
                if (!/^[a-f0-9]{24}$/.test(key) || !Object.hasOwn(link.assignments || {}, key)) fail(403, 'Số này không thuộc gói thuê của bạn.');
                const view = await rentals.renterView(link.token);
                recordIncoming(link, view);
                const port = (await attachHistory(link, view)).ports.find(port => port.key === key);
                if (!port) fail(403, 'Số đã bị thu hồi khỏi gói thuê.');
                if (!port.messages.length) fail(400, 'Số này chưa có tin nhắn để xuất.');
                const { exportConversationXlsx, conversationFilename, XLSX_CONTENT_TYPE } = await import('./lib/excelExport.js');
                const buffer = await exportConversationXlsx(port);
                // The workbook can take time to build; check that access is still current.
                const latest = await requireRental(readSession(sql, req.headers.cookie) || {});
                if (latest.assignments?.[key]?.grantId !== link.assignments[key].grantId) fail(403, 'Quyền truy cập số đã thay đổi. Vui lòng tải lại trang.');
                res.writeHead(200, { 'Content-Type': XLSX_CONTENT_TYPE,
                    'Content-Disposition': `attachment; filename="${conversationFilename(port.phone)}"`,
                    'Content-Length': buffer.length });
                res.end(buffer); return;
            }
            if (url.pathname === '/api/renter/sms' && req.method === 'POST') {
                return send(res, 200, await serialize(async () => {
                const link = await requireRental(user);
                const result = await rentals.renterAction(link.token, { ...body, action: 'sms' });
                const current = await read(`rental_state/links/${link.id}`);
                const assignment = current.assignments?.[body.key];
                if (assignment && assignment.grantId === link.assignments?.[body.key]?.grantId && current.generation === link.generation) {
                    const commandId = assignment.request?.id || '';
                    sql.prepare(`INSERT OR IGNORE INTO messages(id,rental_id,port_key,grant_id,direction,content,sender,at,command_id)
                        VALUES(?,?,?,?,?,?,?,?,?)`).run(hash(`${link.id}|${body.requestId}`), link.id, body.key, assignment.grantId, 'out', String(body.content).trim(), String(body.recipient), assignment.request?.createdAt || Date.now(), commandId);
                }
                return result;
                }));
            }
            fail(404, 'Không tìm thấy API.');
        } catch (error) {
            const status = Number(error.statusCode) || 500;
            if (status >= 500) console.error('WebThueSo:', error.code || error.name);
            if (!res.headersSent) send(res, status, { error: status >= 500 ? 'Dịch vụ chưa sẵn sàng. Kiểm tra kết nối và cấu hình máy chủ.' : error.message });
            else res.end();
        }
    };
    let busy = false;
    const timer = setInterval(async () => {
        if (busy) return; busy = true;
        try {
            if (demo) await tickDemo(db);
            const state = await read('rental_state');
            for (const link of Object.values(state?.links || {})) {
                if (!isRentalActive(link)) { await cancelInvalidRentalCommands(db, link.id); continue; }
                const view = await rentals.renterView(link.token);
                recordIncoming(link, view);
            }
            sql.prepare('DELETE FROM messages WHERE at<?').run(Date.now() - 30 * 86400000);
        } catch { /* The UI reports connection failures; retain previous messages. */ }
        finally { busy = false; }
    }, 3000);
    timer.unref();
    const server = http.createServer(handler);
    server.requestTimeout = 30000;
    server.headersTimeout = 15000;
    const close = async () => { clearInterval(timer); while (busy) await new Promise(resolve => setTimeout(resolve, 10)); await adminQueue; if (remote) { const { deleteApp } = await import('firebase-admin/app'); await deleteApp(remote.app); } sql.close(); };
    return { server, sql, db, rentals, mode, setupToken, needsSetup, close };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const demo = process.argv.includes('--demo');
    if (!demo) await loadEnvironment();
    const app = await createApplication({ demo });
    const port = Number(demo ? process.env.DEMO_PORT || 3981 : process.env.PORT || 3980);
    const host = demo ? '127.0.0.1' : process.env.HOST || '127.0.0.1';
    app.server.listen(port, host, () => {
        console.log(`WebThuêSố: http://localhost:${port}`);
        if (demo) console.log('DEMO — SIM mô phỏng. Admin: admin / DemoAdmin@2026. Khách: khach / DemoKhach@2026.');
        else if (app.needsSetup()) console.log(`Mã khởi tạo admin (chỉ dùng lần đầu): ${app.setupToken}`);
        console.log(`Kết nối GSM: ${app.mode}. Ctrl+C để dừng.`);
    });
    app.server.on('error', error => { console.error('Không khởi động được máy chủ:', error.code); process.exit(1); });
    const shutdown = () => app.server.close(async () => { await app.close(); process.exit(0); });
    process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
}
