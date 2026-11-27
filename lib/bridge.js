import { readFile } from 'node:fs/promises';
import { fail } from './auth.js';

export async function createBridge(local, { demo = false } = {}) {
    let remote = null;
    const transport = process.env.GSM_TRANSPORT || 'worker';
    if (!['worker', 'firebase'].includes(transport)) throw new Error('GSM_TRANSPORT phải là worker hoặc firebase.');
    if (!demo && transport === 'firebase' && (process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIREBASE_SERVICE_ACCOUNT_JSON)) {
        const { initializeApp, cert } = await import('firebase-admin/app');
        const { getDatabase } = await import('firebase-admin/database');
        let serviceAccount;
        try {
            serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON
                || await readFile(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
        } catch { throw new Error('Không đọc được Firebase service account. Kiểm tra cấu hình phía máy chủ.'); }
        const databaseURL = process.env.FIREBASE_DATABASE_URL || 'https://toolweb-c7702-default-rtdb.firebaseio.com';
        remote = getDatabase(initializeApp({ credential: cert(serviceAccount), databaseURL }, `webthueso-${Date.now()}`));
    }
    const external = /^(machines|web_states|commands|command_results)(\/|$)/;
    const db = { ref(path) {
        if (!external.test(path) || demo || transport === 'worker') return local.ref(path);
        if (remote) return remote.ref(path);
        // With no credentials the admin can still create accounts, but no SIM
        // can be assigned or used until a real bridge has been configured.
        return {
            async once() { return { val: () => null }; },
            on(_event, callback) { callback({ val: () => null }); }, off() {},
            async set() { fail(503, 'Chưa cấu hình kết nối ToolGSM.'); },
            async transaction() { fail(503, 'Chưa cấu hình kết nối ToolGSM.'); }
        };
    } };
    return { db, mode: demo ? 'demo' : remote ? 'firebase' : transport === 'worker' ? 'worker' : 'unconfigured', remote };
}

export async function seedDemo(db) {
    const numbers = ['0995672697', '0912345678', '0987654321', '0901234567', '0888123456', '0962345678', '0935566778'];
    const ports = Object.fromEntries(numbers.map((phone, i) => [`COM${i + 1}`, {
        phone, status: i === 6 ? 'offline' : 'online', network: ['Gmobile', 'VinaPhone', 'Viettel', 'MobiFone'][i % 4],
        balance: i % 3 ? `${(i + 1) * 15000} đ` : '', ccid: `demo-${i}`
    }]));
    await db.ref('machines').set({ GSM_DEMO: { server_status: { lastSync: Date.now() }, ports } });
}

// This simulator is only instantiated with --demo. Never calls Firebase/COM.
export async function tickDemo(db) {
    await db.ref('machines/GSM_DEMO/server_status').set({ lastSync: Date.now() });
    const commands = (await db.ref('commands').once('value')).val() || {};
    for (const command of Object.values(commands)) {
        if (command.status !== 'queued') continue;
        const otp = String(100000 + Math.floor(Math.random() * 900000));
        const at = Date.now();
        const reply = { ...command, status: 'otp_received', otp, smsContent: `[DEMO] Mã xác nhận của bạn là ${otp}.`,
            smsSender: 'DEMO', updatedAt: at, otpReceivedAt: at };
        await db.ref(`command_results/${command.id}`).set(reply);
        await db.ref(`commands/${command.id}`).set({ ...command, status: 'otp_received' });
        await db.ref(`machines/${command.machineId}/ports/${command.portId}/lastSms`).set({
            phone: command.sourcePhone, sender: 'DEMO', content: reply.smsContent, otp, updatedAt: at });
        await db.ref(`web_states/machines/${command.machineId}/ports/${command.portId}`).set({
            commandId: command.id, commandStatus: 'otp_received', otp, smsContent: reply.smsContent,
            otpReceivedAt: at, smsSender: 'DEMO', phone: command.sourcePhone });
    }
}
