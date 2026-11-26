import { blake2AsHex } from '@polkadot/util-crypto';
import {
    GET_PROXY_FILTERS,
    GET_PROXY_TYPES,
    parseProxyFilterTable,
    PROXY_FILTER_RUNTIME_API,
    PROXY_FILTER_RUNTIME_API_ID,
    ProxyFilterTableError,
    runtimeHasProxyFilters,
    type ProxyFilterTable,
} from '../proxy-filters';
import { decodeRuntimeApiResult } from '../runtime-api-v15';
import dump from './fixtures/proxy-filter-api-478-479.json';
import { proxyTypeByName } from './fixtures/proxy-test-kit';
import { subtensorMetadataV15Hex479 } from './fixtures/subtensor-metadata';

const metadataHex = subtensorMetadataV15Hex479();

/** The two answers as `state_call` returned them, decoded by the 479 runtime's own types. */
function decoded(spec: '478' | '479') {
    return {
        proxyTypes: decodeRuntimeApiResult(
            metadataHex,
            PROXY_FILTER_RUNTIME_API,
            GET_PROXY_TYPES,
            dump[spec].getProxyTypes
        ),
        proxyFilters: decodeRuntimeApiResult(
            metadataHex,
            PROXY_FILTER_RUNTIME_API,
            GET_PROXY_FILTERS,
            dump[spec].getProxyFilters,
            1
        ),
    };
}

function table(spec: '478' | '479'): ProxyFilterTable {
    return parseProxyFilterTable({
        genesisHash: `0x${'2f'.repeat(32)}`,
        specVersion: Number(spec),
        blockHash: dump[spec].blockHash,
        ...decoded(spec),
    });
}

const callsOf = (filters: ProxyFilterTable, name: string) => {
    const type = proxyTypeByName(filters, name)!;
    return type.mode.kind === 'allow' ? type.mode.calls : null;
};

describe("the chain's own proxy filter tables (Finney, spec 479 and 478)", () => {
    const t479 = table('479');

    it('lists the 19 proxy types in index order, as the runtime names them', () => {
        expect(t479.types.map(type => type.name)).toEqual([
            'Any',
            'Owner',
            'NonCritical',
            'NonTransfer',
            'Senate',
            'NonFungible',
            'Triumvirate',
            'Governance',
            'Staking',
            'Registration',
            'Transfer',
            'SmallTransfer',
            'RootWeights',
            'ChildKeys',
            'SudoUncheckedSetCode',
            'SwapHotkey',
            'SubnetLeaseBeneficiary',
            'RootClaim',
            'BasketTrading',
        ]);
        expect(t479.types.map(type => type.index)).toEqual([...Array(19).keys()]);
    });

    it('lets Any do everything and the four deprecated types nothing', () => {
        expect(proxyTypeByName(t479, 'Any')!.mode).toEqual({ kind: 'allow-all' });
        for (const name of ['Senate', 'Triumvirate', 'Governance', 'RootWeights']) {
            const type = proxyTypeByName(t479, name)!;
            expect(type.deprecated).toBe(true);
            expect(type.mode).toEqual({ kind: 'allow', calls: [] });
        }
    });

    it('allows exactly the number of calls the chain states for every live type', () => {
        const counts = Object.fromEntries(
            t479.types
                .filter(type => !type.deprecated && type.mode.kind === 'allow')
                .map(type => [type.name, callsOf(t479, type.name)!.length])
        );
        expect(counts).toEqual({
            Owner: 45,
            NonCritical: 275,
            NonTransfer: 254,
            NonFungible: 225,
            Staking: 14,
            Registration: 4,
            Transfer: 5,
            SmallTransfer: 4,
            ChildKeys: 2,
            SudoUncheckedSetCode: 1,
            SwapHotkey: 2,
            SubnetLeaseBeneficiary: 46,
            RootClaim: 2,
            BasketTrading: 2,
        });
    });

    it("keeps the SmallTransfer limit exact and strictly below, in the call's own unit", () => {
        const calls = callsOf(t479, 'SmallTransfer')!;
        expect(calls.map(call => `${call.pallet}.${call.call}`)).toEqual([
            'Balances.transfer_keep_alive',
            'Balances.transfer_allow_death',
            'SubtensorModule.transfer_stake',
            'SubtensorModule.transfer_stake_and_hotkey',
        ]);
        for (const call of calls) {
            expect(call.constraint).toMatchObject({ kind: 'param-less-than', limit: 500_000_000n });
        }
        expect(
            calls.map(
                call => call.constraint && 'param' in call.constraint && call.constraint.param
            )
        ).toEqual(['value', 'value', 'alpha_amount', 'alpha_amount']);
    });

    it('lets SudoUncheckedSetCode reach sudo only wrapping System.set_code', () => {
        expect(callsOf(t479, 'SudoUncheckedSetCode')).toEqual([
            {
                pallet: 'Sudo',
                palletIndex: 12,
                call: 'sudo_unchecked_weight',
                callIndex: 1,
                constraint: {
                    kind: 'nested-call-must-be',
                    param: 'call',
                    pallet: 'System',
                    call: 'set_code',
                },
            },
        ]);
    });

    it('keeps Multisig out of every type but Any, and the shield out of the narrow ones', () => {
        for (const type of t479.types) {
            if (type.mode.kind !== 'allow') continue;
            expect(type.mode.calls.some(call => call.pallet === 'Multisig')).toBe(false);
        }
        expect(callsOf(t479, 'Staking')!.some(call => call.pallet === 'MevShield')).toBe(false);
    });

    it('carries the pallet and call indices the chain filters by', () => {
        const staking = callsOf(t479, 'Staking')!;
        expect(staking.find(call => call.call === 'add_stake')).toMatchObject({
            pallet: 'SubtensorModule',
            palletIndex: 7,
            callIndex: 2,
        });
    });

    it('changed between 478 and 479 by one call added to the three broad types', () => {
        const t478 = table('478');
        const names = (filters: ProxyFilterTable, name: string) =>
            new Set(callsOf(filters, name)?.map(call => `${call.pallet}.${call.call}`));
        for (const type of t479.types) {
            const before = names(t478, type.name);
            const after = names(table('479'), type.name);
            const added = [...after].filter(call => !before.has(call));
            const removed = [...before].filter(call => !after.has(call));
            expect(removed).toEqual([]);
            expect(added).toEqual(
                ['NonCritical', 'NonTransfer', 'NonFungible'].includes(type.name)
                    ? ['SubtensorModule.set_reject_staking_hotkey_growth']
                    : []
            );
        }
    });
});

describe('a filter answer that is not fully understood is not used at all', () => {
    const base = decoded('479');
    const parse = (proxyTypes: unknown, proxyFilters: unknown) =>
        parseProxyFilterTable({
            genesisHash: '0x00',
            specVersion: 479,
            blockHash: '0x00',
            proxyTypes,
            proxyFilters,
        });
    const filters = () => JSON.parse(JSON.stringify(base.proxyFilters)) as any[];

    it('reads a limit above 2^53 exactly', () => {
        const edited = filters();
        const small = edited.find(entry => entry.proxyType === 11);
        small.filterMode.allow[0].constraint.paramLessThan.limit = '0x20000000000001';
        const parsed = parse(base.proxyTypes, edited);
        const call = (proxyTypeByName(parsed, 'SmallTransfer')!.mode as any).calls[0];
        expect(call.constraint.limit).toBe(9007199254740993n);
    });

    it.each([
        ['an unknown filter mode', (f: any[]) => (f[1].filterMode = { denyList: [] })],
        [
            'an unknown constraint',
            (f: any[]) =>
                (f.find(e => e.proxyType === 11).filterMode.allow[0].constraint = {
                    paramGreaterThan: {},
                }),
        ],
        [
            'a float limit',
            (f: any[]) =>
                (f.find(
                    e => e.proxyType === 11
                ).filterMode.allow[0].constraint.paramLessThan.limit = 1.5),
        ],
        ['a type the other method does not list', (f: any[]) => f.pop()],
        ['a renamed type', (f: any[]) => (f[8].name = '0x5374616b696e6731')],
        [
            'a deprecated type that allows calls',
            (f: any[]) => (f[4].filterMode = { allowAll: null }),
        ],
        ['a duplicate type', (f: any[]) => (f[2] = { ...f[1] })],
    ])('refuses %s', (_name, edit) => {
        const edited = filters();
        edit(edited);
        expect(() => parse(base.proxyTypes, edited)).toThrow(ProxyFilterTableError);
    });

    it('refuses an empty answer', () => {
        expect(() => parse([], base.proxyFilters)).toThrow(ProxyFilterTableError);
    });
});

describe("the filter API in a runtime's API list", () => {
    it('is named by blake2-64 of its name', () => {
        expect(PROXY_FILTER_RUNTIME_API_ID).toBe(blake2AsHex(PROXY_FILTER_RUNTIME_API, 64));
    });

    it('is found by id and a version of at least 1', () => {
        expect(runtimeHasProxyFilters([['0xC0DE4984D112F3B4', 1]])).toBe(true);
        expect(runtimeHasProxyFilters([['0xc0de4984d112f3b4', 0]])).toBe(false);
        expect(runtimeHasProxyFilters([['0x43580abff6baab45', 1]])).toBe(false);
    });
});
