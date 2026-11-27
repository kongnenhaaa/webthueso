import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvironment } from '../server.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const releaseApi = 'https://api.github.com/repos/cloudflare/cloudflared/releases/latest';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export function extractTunnelOrigin(text) {
    return String(text).match(/https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com\b/i)?.[0] || '';
}

export function hasAdministrator(filename) {
    if (!existsSync(filename)) return false;
    const sql = new DatabaseSync(filename, { readOnly: true });
    try { return sql.prepare("SELECT COUNT(1) AS count FROM users WHERE role='admin' AND active=1").get().count > 0; }
    catch { return false; }
    finally { sql.close(); }
}

async function assertPortAvailable(port) {
    const probe = createServer();
    await new Promise((resolve, reject) => {
        probe.once('error', () => reject(new Error(`Cổng ${port} đang được dùng. Đóng start.bat hoặc phiên share-free cũ trước khi mở link; chỉ chạy một máy chủ web.`)));
        probe.listen(port, '127.0.0.1', () => probe.close(resolve));
    });
}

export async function ensureCloudflared() {
    if (process.platform !== 'win32' || !['x64', 'ia32'].includes(process.arch)) {
        throw new Error('Công cụ này hiện dành cho Windows x64/x86. Cài cloudflared theo hướng dẫn Cloudflare trên hệ điều hành khác.');
    }
    const folder = path.join(root, 'artifacts', 'tunnel');
    await mkdir(folder, { recursive: true });
    const response = await fetch(releaseApi, { headers: { 'User-Agent': 'WebThueSo-local-share' }, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Không đọc được phiên bản cloudflared từ Cloudflare/GitHub. Kiểm tra mạng và thử lại.');
    const release = await response.json();
    const name = process.arch === 'x64' ? 'cloudflared-windows-amd64.exe' : 'cloudflared-windows-386.exe';
    const asset = release.assets?.find(row => row.name === name);
    if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest || '')
        || !String(asset.browser_download_url).startsWith('https://github.com/cloudflare/cloudflared/releases/download/')) {
        throw new Error('Không xác minh được bộ cài cloudflared chính thức. Dừng trước khi mở kết nối.');
    }
    const executable = path.join(folder, 'cloudflared.exe');
    const expected = asset.digest.slice(7);
    const digest = bytes => createHash('sha256').update(bytes).digest('hex');
    let cached;
    try { cached = await readFile(executable); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (cached && digest(cached) === expected) return executable;
    console.log(`Đang tải cloudflared ${release.tag_name} từ Cloudflare/GitHub (chỉ lần đầu hoặc khi có bản mới)…`);
    const download = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(180000) });
    if (!download.ok) throw new Error('Không tải được cloudflared. Kiểm tra mạng rồi mở lại share-free.bat.');
    const bytes = Buffer.from(await download.arrayBuffer());
    if (digest(bytes) !== expected) throw new Error('Mã SHA-256 của cloudflared không khớp; không chạy file tải xuống.');
    const temporary = `${executable}.download`;
    await writeFile(temporary, bytes);
    await rename(temporary, executable);
    return executable;
}

async function startSharing() {
    await loadEnvironment();
    const port = Number(process.env.PORT || 3980);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT phải từ 1024 đến 65535.');
    const database = path.join(process.env.DATA_DIR || path.join(root, 'data'), 'webthueso.sqlite');
    if (!hasAdministrator(database)) {
        throw new Error(`Chưa có admin cho bản chính.\n1. Chạy start.bat, mở http://localhost:${port}/admin.\n2. Dùng mã khởi tạo trong cửa sổ đó để tạo tài khoản và mật khẩu riêng.\n3. Đóng start.bat, rồi chạy lại share-free.bat.\nTài khoản demo không dùng cho web công khai.`);
    }
    if ((process.env.GSM_TRANSPORT || 'worker') !== 'worker') throw new Error('Chọn GSM_TRANSPORT=worker trước khi dùng công cụ mở link này.');
    await assertPortAvailable(port);
    const executable = await ensureCloudflared();
    let tunnel, server, stopping = false;
    const stop = () => {
        if (stopping) return; stopping = true;
        if (server && !server.killed) server.kill();
        if (tunnel && !tunnel.killed) tunnel.kill();
    };
    const finish = () => { stop(); process.exit(0); };
    process.once('SIGINT', finish); process.once('SIGTERM', finish); process.once('SIGBREAK', finish);
    process.once('exit', stop);
    try {
        console.log('Đang tạo link HTTPS tạm thời. Không cần tài khoản Cloudflare hoặc tên miền.');
        tunnel = spawn(executable, ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`],
            { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let logs = '', origin = '', tunnelFailed = false;
        const observe = chunk => { logs = (logs + chunk.toString()).slice(-24000); origin ||= extractTunnelOrigin(logs); };
        tunnel.stdout.on('data', observe); tunnel.stderr.on('data', observe);
        tunnel.once('error', () => { tunnelFailed = true; });
        tunnel.once('exit', code => { tunnelFailed = true; if (!stopping && server) { console.error(`Tunnel đã dừng (${code}). Mở lại share-free.bat để tạo link mới.`); stop(); process.exitCode = 1; } });
        for (let attempt = 0; attempt < 90 && !origin && !tunnelFailed; attempt++) await pause(1000);
        if (!origin) throw new Error('Không tạo được link Cloudflare sau 90 giây. Kiểm tra kết nối Internet và thử lại.');
        server = spawn(process.execPath, ['server.mjs'], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: {
            ...process.env, HOST: '127.0.0.1', PORT: String(port), GSM_TRANSPORT: 'worker',
            PUBLIC_ORIGIN: origin, COOKIE_SECURE: '1', TRUST_CLOUDFLARE: '1', TRUST_PROXY: '0'
        } });
        let serverFailed = false;
        server.stdout.on('data', () => {});
        server.stderr.on('data', data => process.stderr.write(data));
        server.once('error', () => { serverFailed = true; });
        server.once('exit', code => { serverFailed = true; if (!stopping) { console.error(`Máy chủ web đã dừng (${code}).`); stop(); process.exitCode = 1; } });
        let ready = false;
        for (let attempt = 0; attempt < 30 && !serverFailed; attempt++) {
            try {
                const health = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) });
                if (health.ok) { ready = true; break; }
            } catch {}
            await pause(1000);
        }
        if (!ready) throw new Error('Không khởi động được máy chủ web; tunnel sẽ được đóng.');
        console.log(`\nLINK WEB: ${origin}\nADMIN: ${origin}/admin`);
        console.log('\nĐăng nhập admin bằng link HTTPS trên, tạo khách/cấp số rồi bấm Sao chép link để gửi khách kèm tài khoản riêng.');
        console.log(`Máy GSM cùng máy chủ có thể kết nối worker qua http://127.0.0.1:${port}.`);
        console.log('Giữ cửa sổ này, máy tính và Internet hoạt động. Ctrl+C để dừng.');
        console.log('Link tạm đổi khi mở lại tunnel; không có cam kết uptime. Đây là phương án dùng thử, không thay cho hosting ổn định.');
        await new Promise(resolve => { tunnel.once('exit', resolve); server.once('exit', resolve); });
    } finally { stop(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    startSharing().catch(error => { console.error(`\n${error.message}`); process.exitCode = 1; });
}
