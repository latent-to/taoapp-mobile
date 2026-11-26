/**
 * The one runtime-metadata load everyone shares: a second consumer joins the first
 * instead of fetching its own copy, the bytes are checked as the artifact they claim
 * to be before anyone decodes with them or they reach disk, and a failed save keeps
 * the bytes in memory instead of re-downloading them on every poll tick.
 */
import { SubtensorWSClient } from '../subtensor-ws-client';
import { subtensorMetadataCache, MetadataCacheConflictError } from '../subtensor-metadata-cache';
import { subtensorMetadataV15Hex479 } from './fixtures/subtensor-metadata';

const GENESIS = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';

const V15_IDENTITY = {
    genesisHash: GENESIS,
    specVersion: 479,
    metadataVersion: 15 as const,
    artifact: 'runtime-api-v15' as const,
};

const V14_IDENTITY = {
    genesisHash: GENESIS,
    specVersion: 479,
    metadataVersion: 14 as const,
    artifact: 'signing-v14' as const,
};

function instrument(options?: { memoryOnly?: boolean; answer?: () => Promise<string> }) {
    const client = options?.memoryOnly
        ? new SubtensorWSClient({
              endpoints: ['ws://127.0.0.1:9944'],
              expectedGenesisHash: null,
              metadataPersistence: 'memory-only',
              redactEndpointLogs: true,
          })
        : new SubtensorWSClient();
    const internal = client as any;
    internal.verifiedGenesisHash = GENESIS;
    const answer = options?.answer ?? (async () => subtensorMetadataV15Hex479());
    internal.call = jest.fn(async () => answer());
    return { internal };
}

describe('the shared runtime-metadata load', () => {
    afterEach(() => jest.restoreAllMocks());

    it('downloads once for everyone asking meanwhile, and saves once', async () => {
        const { internal } = instrument();
        const load = jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        const save = jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue(undefined);

        const [a, b, c] = await Promise.all([
            internal.runtimeMetadata(V15_IDENTITY, '0xhead'),
            internal.runtimeMetadata(V15_IDENTITY, '0xhead'),
            internal.runtimeMetadata(V15_IDENTITY, '0xhead'),
        ]);
        // A consumer arriving after the frame landed reads the same entry.
        const late = await internal.runtimeMetadata(V15_IDENTITY, '0xother');

        expect(a).toBe(subtensorMetadataV15Hex479());
        expect(b).toBe(a);
        expect(c).toBe(a);
        expect(late).toBe(a);
        expect(internal.call).toHaveBeenCalledTimes(1);
        expect(internal.call).toHaveBeenCalledWith(
            'state_call',
            ['Metadata_metadata_at_version', '0x0f000000', '0xhead'],
            120_000
        );
        expect(load).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledTimes(1);
    });

    it('a failed download fails everyone and the next caller asks again', async () => {
        let fail = true;
        const { internal } = instrument({
            answer: async () => {
                if (fail) throw new Error('node went away');
                return subtensorMetadataV15Hex479();
            },
        });
        jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue(undefined);

        const first = internal.runtimeMetadata(V15_IDENTITY, '0xhead');
        const second = internal.runtimeMetadata(V15_IDENTITY, '0xhead');
        await expect(first).rejects.toThrow('node went away');
        await expect(second).rejects.toThrow('node went away');

        fail = false;
        await expect(internal.runtimeMetadata(V15_IDENTITY, '0xhead')).resolves.toBe(
            subtensorMetadataV15Hex479()
        );
        expect(internal.call).toHaveBeenCalledTimes(2);
    });

    it('a failed save keeps the bytes in memory: no re-download on the next tick', async () => {
        const { internal } = instrument();
        const load = jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        const save = jest
            .spyOn(subtensorMetadataCache, 'save')
            .mockRejectedValue(new Error('disk full'));

        await expect(internal.runtimeMetadata(V15_IDENTITY, '0xhead')).resolves.toBe(
            subtensorMetadataV15Hex479()
        );
        await expect(internal.runtimeMetadata(V15_IDENTITY, '0xhead')).resolves.toBe(
            subtensorMetadataV15Hex479()
        );

        expect(internal.call).toHaveBeenCalledTimes(1);
        expect(load).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledTimes(1);
    });

    it('a digest conflict is an answer: rethrown, and the entry is dropped', async () => {
        const { internal } = instrument();
        jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        jest.spyOn(subtensorMetadataCache, 'save').mockRejectedValue(
            new MetadataCacheConflictError()
        );

        await expect(internal.runtimeMetadata(V15_IDENTITY, '0xhead')).rejects.toBeInstanceOf(
            MetadataCacheConflictError
        );
        // The entry did not survive: asking again downloads again.
        await expect(internal.runtimeMetadata(V15_IDENTITY, '0xhead')).rejects.toBeInstanceOf(
            MetadataCacheConflictError
        );
        expect(internal.call).toHaveBeenCalledTimes(2);
    });

    it('refuses bytes that are not the artifact they claim to be, before any save', async () => {
        const junkV15 = instrument({ answer: async () => '0xdeadbeef' });
        const save = jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue(undefined);
        jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);

        await expect(junkV15.internal.runtimeMetadata(V15_IDENTITY, '0xhead')).rejects.toThrow();

        const junkV14 = instrument({ answer: async () => '0xdeadbeef' });
        await expect(junkV14.internal.runtimeMetadata(V14_IDENTITY, '0xhead')).rejects.toThrow(
            'not V14'
        );

        // V14's shape is the magic and the version byte; the full decode stays with signing.
        const v14 = instrument({ answer: async () => '0x6d6574610e00' });
        await expect(v14.internal.runtimeMetadata(V14_IDENTITY, '0xhead')).resolves.toBe(
            '0x6d6574610e00'
        );
        expect(v14.internal.call).toHaveBeenCalledWith('state_getMetadata', ['0xhead'], 120_000);

        expect(save).toHaveBeenCalledTimes(1); // only the valid V14 bytes reached disk
    });

    it('memory-only mode never touches the disk cache', async () => {
        const { internal } = instrument({ memoryOnly: true });
        const load = jest.spyOn(subtensorMetadataCache, 'load');
        const save = jest.spyOn(subtensorMetadataCache, 'save');

        await expect(internal.runtimeMetadata(V15_IDENTITY, '0xhead')).resolves.toBe(
            subtensorMetadataV15Hex479()
        );
        await internal.runtimeMetadata(V15_IDENTITY, '0xhead');

        expect(internal.call).toHaveBeenCalledTimes(1);
        expect(load).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it('tells the setup phase: connecting, then loading while the download flies', async () => {
        const fresh = new SubtensorWSClient() as any;
        expect(fresh.chainSetupPhase()).toBe('connecting');

        let release!: (hex: string) => void;
        const held = new Promise<string>(resolve => {
            release = resolve;
        });
        const { internal } = instrument({ answer: () => held });
        jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue(undefined);
        const phases: Array<string | null> = [];
        internal.setSetupPhaseCallback((phase: string | null) => phases.push(phase));

        expect(internal.chainSetupPhase()).toBe(null); // verified, nothing in flight
        const load = internal.runtimeMetadata(V15_IDENTITY, '0xhead');
        await Promise.resolve();
        await Promise.resolve();
        expect(internal.chainSetupPhase()).toBe('loading');

        release(subtensorMetadataV15Hex479());
        await load;
        expect(internal.chainSetupPhase()).toBe(null);
        expect(phases).toEqual([null, 'loading', null]);
    });

    it('a disk hit downloads nothing', async () => {
        const { internal } = instrument();
        jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(subtensorMetadataV15Hex479());
        const save = jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue(undefined);

        await expect(internal.runtimeMetadata(V15_IDENTITY, '0xhead')).resolves.toBe(
            subtensorMetadataV15Hex479()
        );
        expect(internal.call).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });
});
