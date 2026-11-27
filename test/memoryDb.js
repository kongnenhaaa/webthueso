// Firebase RTDB subset for isolated tests and the local preview. Never uses a network.
export function memoryDb(initial) {
    let data = structuredClone(initial);
    let chain = Promise.resolve();
    const get = parts => parts.reduce((node, key) => node?.[key], data) ?? null;
    const set = (parts, value) => {
        if (!parts.length) { data = structuredClone(value); return; }
        let node = data;
        for (const key of parts.slice(0, -1)) node = node[key] ||= {};
        if (value === null) delete node[parts.at(-1)];
        else node[parts.at(-1)] = structuredClone(value);
    };
    const db = {
        data: () => structuredClone(data), failCommands: false,
        ref(path = '') {
            const parts = path.split('/').filter(Boolean);
            const listeners = new Set();
            return {
                on(event, callback) { listeners.add(callback); callback({ val: () => structuredClone(get(parts)) }); },
                off(event, callback) { listeners.delete(callback); },
                once: async () => ({ val: () => structuredClone(get(parts)) }),
                set: async value => set(parts, value),
                transaction(update) {
                    const promise = chain.then(() => {
                        if (path.startsWith('commands/') && db.failCommands) throw new Error('Simulated write failure');
                        const next = update(structuredClone(get(parts)));
                        if (next === undefined) return { committed: false, snapshot: { val: () => structuredClone(get(parts)) } };
                        set(parts, next);
                        return { committed: true, snapshot: { val: () => structuredClone(next) } };
                    });
                    chain = promise.catch(() => {});
                    return promise;
                }
            };
        }
    };
    return db;
}
