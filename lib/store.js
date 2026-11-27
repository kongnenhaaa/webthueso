import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openStore(filename) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
    const sql = new DatabaseSync(filename);
    sql.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
            name TEXT NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL,
            rental_id TEXT UNIQUE, active INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL, last_login INTEGER);
        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            csrf TEXT NOT NULL, expires_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS documents (path TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS messages (
            id TEXT PRIMARY KEY, rental_id TEXT NOT NULL, port_key TEXT NOT NULL, grant_id TEXT NOT NULL,
            direction TEXT NOT NULL, content TEXT NOT NULL, otp TEXT NOT NULL DEFAULT '',
            sender TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, command_id TEXT);
        CREATE INDEX IF NOT EXISTS message_grant ON messages(rental_id,port_key,grant_id,at);
        CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT,
            action TEXT NOT NULL, subject TEXT, at INTEGER NOT NULL);
    `);
    return sql;
}

// The rental service speaks the same small RTDB interface as ToolWeb. Sensitive
// rental grants stay on the web server, alongside accounts, rather than on a
// database that an older ToolGSM may access anonymously.
export function localDatabase(sql) {
    const get = path => {
        const parts = path.split('/').filter(Boolean);
        const row = sql.prepare('SELECT value FROM documents WHERE path=?').get(parts[0] || 'root');
        return parts.slice(1).reduce((value, key) => value?.[key], row ? JSON.parse(row.value) : null) ?? null;
    };
    const set = (path, value) => {
        const parts = path.split('/').filter(Boolean);
        const rootKey = parts[0] || 'root';
        let root = value;
        if (parts.length > 1) {
            root = get(rootKey) || {};
            let cursor = root;
            for (const key of parts.slice(1, -1)) cursor = cursor[key] ||= {};
            if (value === null) delete cursor[parts.at(-1)];
            else cursor[parts.at(-1)] = value;
        }
        sql.prepare('INSERT INTO documents(path,value) VALUES(?,?) ON CONFLICT(path) DO UPDATE SET value=excluded.value')
            .run(rootKey, JSON.stringify(root));
    };
    const ref = path => ({
        on(_event, callback) { callback({ val: () => get(path) }); },
        off() {},
        async once() { return { val: () => get(path) }; },
        async set(value) { set(path, value); },
        async transaction(update) {
            sql.exec('BEGIN IMMEDIATE');
            try {
                const previous = get(path);
                const next = update(previous);
                if (next !== undefined) set(path, next);
                sql.exec('COMMIT');
                const value = next === undefined ? previous : next;
                return { committed: next !== undefined, snapshot: { val: () => value } };
            } catch (error) { sql.exec('ROLLBACK'); throw error; }
        }
    });
    return { ref };
}

export const audit = (sql, actor, action, subject = '') => {
    sql.prepare('INSERT INTO audit(actor,action,subject,at) VALUES(?,?,?,?)').run(actor, action, subject, Date.now());
    sql.prepare('DELETE FROM audit WHERE id NOT IN (SELECT id FROM audit ORDER BY id DESC LIMIT 2000)').run();
};
