import test from 'node:test';
import assert from 'node:assert/strict';
import { extractTunnelOrigin, hasAdministrator } from '../scripts/share-free.mjs';
import { requestIp } from '../lib/requestIp.js';
import { openStore } from '../lib/store.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('tunnel origin parser accepts only the assigned trycloudflare HTTPS hostname', () => {
    assert.equal(extractTunnelOrigin('INF | https://private-stable-words.trycloudflare.com |'), 'https://private-stable-words.trycloudflare.com');
    assert.equal(extractTunnelOrigin('https://developers.cloudflare.com/quick-tunnels'), '');
    assert.equal(extractTunnelOrigin('http://fake.trycloudflare.com'), '');
    assert.equal(extractTunnelOrigin('https://malicious.example'), '');
});

test('sharing requires an existing active admin and never initializes a public account', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'webthueso-sharing-'));
    const filename = path.join(directory, 'test.sqlite');
    try {
        assert.equal(hasAdministrator(filename), false);
        const sql = openStore(filename);
        assert.equal(hasAdministrator(filename), false);
        sql.prepare('INSERT INTO users(id,username,name,password,role,active,created_at) VALUES(?,?,?,?,?,?,?)')
            .run('admin', 'admin', 'Admin', 'test-only', 'admin', 0, Date.now());
        assert.equal(hasAdministrator(filename), false);
        sql.prepare('UPDATE users SET active=1 WHERE id=?').run('admin');
        assert.equal(hasAdministrator(filename), true);
        sql.close();
    } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('Cloudflare client IP only trusts the local connector and ignores a forged forwarded prefix', () => {
    const req = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'cf-connecting-ip': '203.0.113.10', 'x-forwarded-for': '198.51.100.1, 203.0.113.10' } };
    assert.equal(requestIp(req, { trustCloudflare: true }), '203.0.113.10');
    assert.equal(requestIp(req), '127.0.0.1');
    assert.equal(requestIp({ ...req, socket: { remoteAddress: '198.51.100.4' } }, { trustCloudflare: true }), '198.51.100.4');
    assert.equal(requestIp({ ...req, headers: { 'cf-connecting-ip': 'invalid' } }, { trustCloudflare: true }), '127.0.0.1');
});
