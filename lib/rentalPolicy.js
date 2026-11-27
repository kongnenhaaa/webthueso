import crypto from 'node:crypto';
import { normalizeVietnamPhone } from './gsmBridge.js';
import { transactWithCurrentValue } from './dbTransaction.js';

export const assignmentKey = (machineId, portId) => crypto.createHash('sha256')
    .update(JSON.stringify([machineId, portId])).digest('hex').slice(0, 24);
export const isRentalActive = (link, now = Date.now()) => Boolean(link?.active)
    && (!link.expiresAt || link.expiresAt > now);

export function rentalGrantAllowsCommand(link, command, now = Date.now()) {
    if (!command?.rentalId) return true;
    const row = link?.assignments?.[assignmentKey(command.machineId, command.portId)];
    return isRentalActive(link, now) && command.rentalGeneration === link.generation
        && row?.grantId === command.rentalGrantId && Boolean(row?.grantId)
        && row.phone === command.sourcePhone && command.expiresAt > now
        && (link.allowedRecipients || ['8500', '7539']).includes(command.recipient);
}

export async function commandCanExecute(db, command, now = Date.now()) {
    if (!command || !['queued', 'running'].includes(command.status)) return false;
    if (command.portId === 'ALL') return !command.rentalId && command.recipient === 'SYSTEM' && command.content === 'REFRESH_ALL';
    if (command.expiresAt && command.expiresAt <= now) return false;
    if (command.rentalId) {
        const link = (await db.ref(`rental_state/links/${command.rentalId}`).once('value')).val();
        if (!rentalGrantAllowsCommand(link, command, now)
            || !(link.allowedRecipients || ['8500', '7539']).includes(command.recipient)) return false;
    }
    const state = (await db.ref(`web_states/machines/${command.machineId}/ports/${command.portId}`).once('value')).val();
    if (state?.reservationId !== command.id || !(state.reservationExpiresAt > now)) return false;
    if (command.sourcePhone) {
        const port = (await db.ref(`machines/${command.machineId}/ports/${command.portId}`).once('value')).val();
        if (normalizeVietnamPhone(port?.phone || port?.phoneNumber || port?.number) !== command.sourcePhone) return false;
        const ccid = String(port?.ccid || port?.serial || '');
        if (command.expectedCcid && command.expectedCcid !== ccid) return false;
    }
    return true;
}

export async function cancelInvalidRentalCommands(db, linkId, now = Date.now()) {
    const [links, commands] = await Promise.all([
        db.ref(`rental_state/links/${linkId}`).once('value'), db.ref('commands').once('value')
    ]);
    const link = links.val();
    for (const [id, command] of Object.entries(commands.val() || {})) {
        if (command?.rentalId !== linkId || rentalGrantAllowsCommand(link, command, now)) continue;
        await transactWithCurrentValue(db.ref(`commands/${id}`), current => {
            if (!current || current.rentalId !== linkId || !['queued', 'running'].includes(current.status)) return undefined;
            return { ...current, status: 'cancelled', error: 'Quyền thuê đã được thu hồi.', updatedAt: now };
        });
        await transactWithCurrentValue(db.ref(`web_states/machines/${command.machineId}/ports/${command.portId}`), current => {
            if (current?.commandId !== id && current?.reservationId !== id) return undefined;
            return { ...current, commandStatus: 'cancelled', smsSent: false, reservationId: null,
                reservationExpiresAt: null, errorMsg: 'Quyền thuê đã được thu hồi.', updatedAt: now };
        });
    }
}
