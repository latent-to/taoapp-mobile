import { TypeRegistry, Metadata } from '@polkadot/types';
import type { DispatchError } from '@polkadot/types/interfaces/system';
import { u8aToHex } from '@polkadot/util';
import { formatDispatchErrorForUser } from '../subtensor-dispatch-errors';
import {
    chainRefusalCopy,
    coldkeySwapGuardCopy,
    FEE_PAYER_CANNOT_PAY,
    PROXY_MULTISIG_REFUSALS,
    safeModeGuardCopy,
} from '../transaction-copy';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const registry = new TypeRegistry();
const metadata = new Metadata(registry, u8aToHex(subtensorMetadata479()));
registry.setMetadata(metadata);

/** Every error a pallet of the 479 runtime declares, by its index. */
function errorsOf(pallet: string): { index: number; palletIndex: number; name: string }[] {
    const entry = metadata.asLatest.pallets.find(
        candidate => candidate.name.toString() === pallet
    )!;
    const def = metadata.asLatest.lookup.getSiType(entry.errors.unwrap().type).def;
    return def.asVariant.variants.map(variant => ({
        index: variant.index.toNumber(),
        palletIndex: entry.index.toNumber(),
        name: variant.name.toString(),
    }));
}

const moduleError = (palletIndex: number, errorIndex: number) =>
    registry.createType('DispatchError', {
        Module: { index: palletIndex, error: u8aToHex(new Uint8Array([errorIndex, 0, 0, 0])) },
    }) as unknown as DispatchError;

describe('every proxy and multisig refusal the runtime can return has words', () => {
    it.each(['Proxy', 'Multisig'])('%s: each declared error, and nothing undeclared', pallet => {
        const declared = errorsOf(pallet).map(error => error.name);
        expect(declared.length).toBeGreaterThan(0);
        for (const name of declared) expect(chainRefusalCopy(pallet, name)).not.toBeNull();
        const covered = Object.keys(PROXY_MULTISIG_REFUSALS)
            .filter(key => key.startsWith(`${pallet}.`))
            .map(key => key.slice(pallet.length + 1));
        expect(covered.sort()).toEqual([...declared].sort());
    });

    it('covers the call filter that safe mode refuses with', () => {
        expect(errorsOf('System').map(error => error.name)).toContain('CallFiltered');
        expect(chainRefusalCopy('System', 'CallFiltered')).not.toBeNull();
    });

    it('marks the refusals that are other signers acting first as races to re-read', () => {
        const races = Object.entries(PROXY_MULTISIG_REFUSALS)
            .filter(([, copy]) => copy.race)
            .map(([key]) => key)
            .sort();
        expect(races).toEqual(
            [
                'Multisig.AlreadyApproved',
                'Multisig.NoApprovalsNeeded',
                'Multisig.NoTimepoint',
                'Multisig.NotFound',
                'Multisig.UnexpectedTimepoint',
                'Multisig.WrongTimepoint',
                'Proxy.Duplicate',
                'Proxy.NotFound',
                'Proxy.NotProxy',
            ].sort()
        );
    });

    it('says every refusal did not happen, in a full sentence', () => {
        for (const copy of [...Object.values(PROXY_MULTISIG_REFUSALS), FEE_PAYER_CANNOT_PAY]) {
            expect(copy.verdict).toBe('did_not_happen');
            expect(copy.sentence).toMatch(/^[A-Z].*\.$/);
        }
    });
});

describe('a proxy or multisig dispatch error, named without the backend', () => {
    it.each([
        ['Proxy', 'NotProxy'],
        ['Multisig', 'WrongTimepoint'],
        ['Multisig', 'NotOwner'],
    ])('%s.%s reads in its own words', (pallet, name) => {
        const error = errorsOf(pallet).find(candidate => candidate.name === name)!;
        expect(formatDispatchErrorForUser(moduleError(error.palletIndex, error.index), 7)).toEqual({
            message: chainRefusalCopy(pallet, name)!.sentence,
            errorName: `${pallet}.${name}`,
        });
    });

    it("gives any other pallet's error the runtime metadata's own words", () => {
        const balances = errorsOf('Balances')[0];
        const out = formatDispatchErrorForUser(
            moduleError(balances.palletIndex, balances.index),
            7
        );
        expect(out.errorName).toBe(`Balances.${balances.name}`);
        // The sentence is the runtime's doc line, never a numeric module/error pair.
        expect(out.message).not.toContain('module');
        expect(out.message.length).toBeGreaterThan(0);
    });
});

describe('a runtime guard that stops a route before anything is signed', () => {
    it('names the account and tells an announced swap from a disputed one', () => {
        expect(coldkeySwapGuardCopy('announced', 'Treasury')).toBe(
            'Treasury has a coldkey swap announced, and the chain refuses almost every action from it until the swap completes.'
        );
        expect(coldkeySwapGuardCopy('disputed', 'Treasury')).toBe(
            'Treasury is under a disputed coldkey swap, and the chain refuses every action from it until the dispute is settled.'
        );
    });

    it('says how long safe mode pauses proxy actions, in time', () => {
        expect(safeModeGuardCopy('1 h')).toBe(
            'The chain is in safe mode for another 1 h. Actions through a proxy wait until then.'
        );
        expect(safeModeGuardCopy('now')).toBe(
            'The chain is leaving safe mode. Try again in a moment.'
        );
    });
});
