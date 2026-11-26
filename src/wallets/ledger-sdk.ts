import { LedgerOperationError } from '@/src/types/ledger';
import type { LedgerSdk } from './ledger-sdk-types';

/** Metro resolves ledger-sdk.native.ts on iOS/Android; web/Node never import native SDKs. */
export async function createLedgerSdk(): Promise<LedgerSdk> {
    throw new LedgerOperationError('unavailable');
}
