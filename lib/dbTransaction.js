export async function transactWithCurrentValue(ref, update) {
    let listener;
    try {
        await new Promise((resolve, reject) => {
            listener = () => resolve();
            ref.on('value', listener, reject);
        });
        return await ref.transaction(update, undefined, false);
    } finally { if (listener) ref.off('value', listener); }
}
