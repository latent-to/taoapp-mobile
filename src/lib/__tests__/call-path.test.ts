/** A chain of accounts as the path view draws it. */
import { collapsedPath, pathLinkWords, pathSteps } from '../call-path';
import { key } from './fixtures/proxy-test-kit';

const TESTNET = key('path testnet');
const ROBIN = key('path robin');
const Z = key('path z');

describe('the path of a call, top to bottom', () => {
    const hops = [
        { kind: 'proxy' as const, real: Z, delegate: ROBIN, proxyType: 'SmallTransfer', delay: 0 },
        { kind: 'proxy' as const, real: ROBIN, delegate: TESTNET, proxyType: 'Any', delay: 20 },
    ];
    const steps = pathSteps(hops, [Z, ROBIN, TESTNET]);

    it('from the account it runs as down to the one that acts, each link in words, a type said as a proxy type', () => {
        expect(steps).toEqual([
            { account: Z, link: 'SmallTransfer proxy', spoken: 'SmallTransfer proxy' },
            {
                account: ROBIN,
                link: 'Any proxy · delay 20 blk',
                spoken: 'Any proxy, delay 20 blocks',
            },
            { account: TESTNET, link: null, spoken: null },
        ]);
    });

    it('a link not read is "proxy"; several ways are "announced"; a multisig is named so', () => {
        expect(
            pathLinkWords({ kind: 'proxy', real: Z, delegate: ROBIN, proxyType: 'proxy', delay: 0 })
        ).toBe('proxy');
        expect(
            pathLinkWords({
                kind: 'proxy',
                real: Z,
                delegate: ROBIN,
                proxyType: 'announced',
                delay: 0,
            })
        ).toBe('announced');
        expect(pathLinkWords({ kind: 'multisig', multisig: Z, signatory: ROBIN })).toBe('multisig');
        expect(
            pathLinkWords({ kind: 'proxy', real: Z, delegate: ROBIN, proxyType: 'Any', delay: 1 })
        ).toBe('Any proxy · delay 1 blk');
    });

    it('no link, nothing drawn', () => {
        expect(pathSteps([], [Z])).toEqual([]);
    });

    it('folds to the first, the last and the count between', () => {
        const FOURTH = key('path fourth');
        expect(collapsedPath([])).toBeNull();
        expect(collapsedPath([Z])).toEqual({ first: Z, last: null, between: 0 });
        expect(collapsedPath([Z, ROBIN])).toEqual({ first: Z, last: ROBIN, between: 0 });
        expect(collapsedPath([Z, ROBIN, TESTNET])).toEqual({ first: Z, last: TESTNET, between: 1 });
        expect(collapsedPath([Z, ROBIN, TESTNET, FOURTH])).toEqual({
            first: Z,
            last: FOURTH,
            between: 2,
        });
    });
});
