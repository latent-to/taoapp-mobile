import * as Sentry from '@sentry/react-native';
import { v4 as uuidv4 } from 'uuid';
import { getData, storeData } from '@/src/lib/storage';

const SUPPORT_ID_KEY = 'support_id_v1';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let supportId: Promise<string> | undefined;

/**
 * One random identity per app installation, independent of wallets and networks.
 * The app config excludes AsyncStorage from iOS backup and disables Android Auto Backup.
 * Call only after startup reinstall/reset cleanup, which inspects empty storage.
 */
export function getSupportId(): Promise<string> {
    if (!supportId) {
        supportId = (async () => {
            // A failed read must not replace an existing identity.
            const stored = await getData<string>(SUPPORT_ID_KEY, undefined, { throwOnError: true });
            if (typeof stored === 'string' && UUID_V4.test(stored)) return stored;
            const created = uuidv4();
            await storeData(SUPPORT_ID_KEY, created);
            return created;
        })().catch(error => {
            supportId = undefined;
            throw error;
        });
    }
    return supportId;
}

/** Uses the same persisted identity that About copies, never an account address. */
export async function initializeSupportIdentity(): Promise<string> {
    const id = await getSupportId();
    Sentry.setUser({ id });
    return id;
}
