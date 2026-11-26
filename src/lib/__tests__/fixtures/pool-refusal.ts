import { SubtensorWSClient } from '../../subtensor-ws-client';

/** The error the client throws when the node's pool turns a submission away with `data`. */
export function poolRefusal(data: string): unknown {
    const client = new SubtensorWSClient({
        endpoints: ['ws://127.0.0.1:9944'],
        expectedGenesisHash: null,
        metadataPersistence: 'memory-only',
        redactEndpointLogs: true,
    });
    const internal = client as any;
    let caught: unknown = null;
    internal.pendingRequests.set(7, {
        resolve: () => undefined,
        reject: (thrown: unknown) => (caught = thrown),
        timeout: setTimeout(() => undefined, 0),
        method: 'author_submitExtrinsic',
    });
    internal.handleResponse({
        id: 7,
        jsonrpc: '2.0',
        error: { code: 1010, message: 'Invalid Transaction', data },
    });
    return caught;
}

export const CANNOT_PAY = 'Inability to pay some fees (e.g. account balance too low)';
