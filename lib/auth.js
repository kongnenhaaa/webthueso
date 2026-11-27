import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const options = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const randomToken = () => randomBytes(32).toString('base64url');
export const hash = value => createHash('sha256').update(value).digest('hex');
export const fail = (statusCode, message) => { throw Object.assign(new Error(message), { statusCode }); };
export function usernameValue(value) {
    const name = String(value || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_.-]{2,49}$/.test(name)) fail(400, 'Tên đăng nhập dài 3–50 ký tự: chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.');
    return name;
}
export function validatePassword(password) {
    if (typeof password !== 'string' || password.length < 10 || password.length > 128) fail(400, 'Mật khẩu cần từ 10 đến 128 ký tự.');
}
export async function passwordHash(password) {
    validatePassword(password);
    const salt = randomBytes(16).toString('hex');
    const key = await derive(password, salt, 64, options);
    return `scrypt:${salt}:${key.toString('hex')}`;
}
export async function passwordMatches(password, stored) {
    if (typeof password !== 'string' || password.length > 128) return false;
    const [, salt, expected] = String(stored || '').split(':');
    // Do comparable work for unknown accounts as for a wrong password.
    const key = await derive(password, salt || '00000000000000000000000000000000', 64, options);
    return Boolean(expected && /^[a-f0-9]{128}$/.test(expected) && timingSafeEqual(key, Buffer.from(expected, 'hex')));
}
export const publicUser = user => ({ id: user.id, username: user.username, name: user.name, role: user.role, rentalId: user.rental_id });
export function rateLimit(sql, key, max, windowMs) {
    const now = Date.now();
    sql.prepare('DELETE FROM attempts WHERE reset_at<?').run(now);
    const row = sql.prepare(`INSERT INTO attempts(key,count,reset_at) VALUES(?,1,?)
        ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count`).get(key, now + windowMs);
    if (row.count > max) fail(429, 'Quá nhiều yêu cầu. Vui lòng thử lại sau vài phút.');
}
export function createSession(sql, userId) {
    const token = randomToken(), csrf = randomToken(), expires = Date.now() + 12 * 60 * 60_000;
    sql.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now());
    sql.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(hash(token), userId, csrf, expires);
    return { token, csrf, expires };
}
export function readSession(sql, cookie) {
    const token = String(cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('webthueso='))?.slice(10);
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    return sql.prepare(`SELECT users.*, sessions.csrf, sessions.token_hash FROM sessions JOIN users ON users.id=sessions.user_id
        WHERE sessions.token_hash=? AND sessions.expires_at>? AND users.active=1`).get(hash(token), Date.now()) || null;
}
