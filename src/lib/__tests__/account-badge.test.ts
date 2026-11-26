import type { LedgerProgress } from '@/src/types/ledger';
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/ArcSpinner', () => ({ ArcSpinner: 'Spinner' }));
import React from 'react';
import { encodeAddress } from '@polkadot/util-crypto';
import { AccountBadge, describeAccountBadge, KeptBadge } from '@/src/components/ui/AccountBadge';

const REAL = encodeAddress(new Uint8Array(32).fill(1), 42);

describe('describeAccountBadge', () => {
    it('says nothing about an account whose key is on this device', () => {
        // A label for a key held on this device gives the user nothing to act on.
        expect(describeAccountBadge({ source: 'created' }, false)).toBeNull();
        expect(describeAccountBadge({ source: 'imported' }, false)).toBeNull();
    });

    it('names each kind in its own colors, as the extension', () => {
        const signed = (kind: 'multisig' | 'pure_proxy' | 'delegated') =>
            describeAccountBadge(
                { source: 'viewonly', address: REAL, signer: { v: 1, kind } as never },
                false
            );
        expect(describeAccountBadge({ source: 'viewonly' }, false)).toEqual({
            label: 'Watch',
            kind: 'watch',
        });
        expect(describeAccountBadge({ source: 'dev' }, false)).toEqual({
            label: 'Dev',
            kind: 'dev',
        });
        expect(describeAccountBadge({ source: 'ledger' }, false)).toEqual({
            label: 'Ledger',
            kind: 'ledger',
        });
        expect(signed('pure_proxy')).toEqual({ label: 'Pure proxy', kind: 'pure' });
        // An account acted for through a route watches: the Proxy mark is its relation's.
        expect(signed('delegated')).toEqual({ label: 'Watch', kind: 'watch' });
    });

    it.each([
        // A state wears a mark; each step the person takes on the Ledger wears its own, its words
        // spoken (2026-11-04).
        ['ready', 'done'],
        ['disconnected', 'ledger-off'],
        ['scanning', 'loading'],
        ['connecting', 'loading'],
        ['checking-app', 'loading'],
        ['unlock-device', 'ledger-unlock'],
        ['open-app', 'ledger-open-app'],
        ['verify-address', 'ledger-verify'],
        ['approve-transaction', 'ledger-approve'],
    ] as const)('keeps %s inside the Ledger badge', (status: LedgerProgress, icon) => {
        const badge = describeAccountBadge({ source: 'ledger' }, false, status);
        expect(badge).toMatchObject({ label: 'Ledger', kind: 'ledger' });
        expect(badge?.icon).toBe(icon);
        expect(badge?.accessibilityLabel).toBeTruthy();
    });

    it('draws a Ledger’s state only when it is passed', () => {
        expect(describeAccountBadge({ source: 'ledger' }, false)).toEqual({
            label: 'Ledger',
            kind: 'ledger',
        });
        expect(describeAccountBadge({ source: 'ledger' }, true)).toMatchObject({ icon: 'done' });
    });

    it('never draws a state on an account that is not a Ledger', () => {
        for (const source of ['viewonly', 'dev'] as const) {
            expect(describeAccountBadge({ source }, true)?.icon).toBeUndefined();
        }
    });
});

it.each([
    ['ready', 'approve-transaction', 'Approve transaction on Ledger', 'ledger-approve'],
    ['ready', 'verify-address', 'Verify address on Ledger', 'ledger-verify'],
    ['unlock-device', 'approve-transaction', 'Unlock Ledger', 'ledger-unlock'],
    ['open-app', 'approve-transaction', 'Open Polkadot on Ledger', 'ledger-open-app'],
    ['disconnected', 'approve-transaction', 'Ledger not connected', 'ledger-off'],
] as const)(
    'renders snapshot %s/%s with readiness priority',
    (status, operationProgress, accessibilityLabel, icon) => {
        const element = AccountBadge({
            wallet: { source: 'ledger' },
            connected: status === 'ready',
            ledgerConnection: { status, operationProgress },
        });
        expect(element!.props).toMatchObject({
            label: 'Ledger',
            kind: 'ledger',
            accessibilityLabel,
        });
        expect(element!.props.icon).toBe(icon);
    }
);
it('renders an inactive Ledger without progress or readiness', () => {
    const element = AccountBadge({ wallet: { source: 'ledger' } });
    expect(element!.props).toEqual({ label: 'Ledger', kind: 'ledger' });
});

describe('the form a badge takes, and its Proxy mark', () => {
    const mark = { type: 'Staking', count: 1 };

    it('draws each kind as its glyph beside an address, its words still its label', () => {
        for (const [source, glyph] of [
            ['ledger', 'ledger'],
            ['viewonly', 'watch-only'],
            ['dev', 'dev-accounts'],
        ] as const) {
            const element = AccountBadge({ wallet: { source }, form: 'icon' });
            expect(element!.props.glyph).toBe(glyph);
            expect(element!.props.label).toBeTruthy();
        }
        expect(AccountBadge({ wallet: { source: 'ledger' } })!.props.glyph).toBeUndefined();
    });

    it('sets the Proxy mark beside the kind, in the proxy’s colors', () => {
        const element = AccountBadge({ wallet: { source: 'ledger' }, proxyMark: mark });
        const [kind, proxy] = React.Children.toArray(element!.props.children) as React.ReactElement<
            Record<string, unknown>
        >[];
        expect(kind.props).toMatchObject({ label: 'Ledger', kind: 'ledger' });
        expect(proxy.props).toMatchObject({ label: 'Proxy: Staking', kind: 'proxy' });
        const icons = AccountBadge({ wallet: { source: 'ledger' }, proxyMark: mark, form: 'icon' });
        const [, proxyIcon] = React.Children.toArray(icons!.props.children) as React.ReactElement<
            Record<string, unknown>
        >[];
        expect(proxyIcon.props.glyph).toBe('proxy');
    });

    it('marks a key held here, which wears no kind', () => {
        const element = AccountBadge({ wallet: { source: 'created' }, proxyMark: mark });
        expect(element!.props).toMatchObject({ label: 'Proxy: Staking', kind: 'proxy' });
        expect(AccountBadge({ wallet: { source: 'created' } })).toBeNull();
    });

    it('counts several proxies in its words', () => {
        const element = AccountBadge({
            wallet: { source: 'created' },
            proxyMark: { type: 'Any', count: 3 },
        });
        expect(element!.props).toMatchObject({
            label: 'Proxy: 3',
            accessibilityLabel: '3 proxies',
        });
    });

    it('is said in words, its mark included, a Ledger’s state only where passed', () => {
        expect(AccountBadge.spokenLabel({ wallet: { source: 'ledger' }, proxyMark: mark })).toBe(
            'Ledger, Proxy: Staking'
        );
        expect(
            AccountBadge.spokenLabel({
                wallet: { source: 'ledger' },
                form: 'icon',
                connected: true,
            })
        ).toBe('Ledger ready');
        expect(AccountBadge.spokenLabel({ wallet: { source: 'created' } })).toBeNull();
    });

    it('counts its proxies right of the glyph, in icon form only (2026-10-30)', () => {
        const several = { type: 'Any', count: 3 };
        const icon = AccountBadge({
            wallet: { source: 'created' },
            proxyMark: several,
            form: 'icon',
        });
        expect(icon!.props).toMatchObject({ glyph: 'proxy', count: 3, kind: 'proxy' });
        expect(
            AccountBadge({ wallet: { source: 'created' }, proxyMark: several })!.props.count
        ).toBe(undefined);
    });

    it('counts a pure’s own proxies inside its badge, never as a Proxy mark beside it', () => {
        const pure = {
            source: 'viewonly' as const,
            address: REAL,
            signer: { v: 1, kind: 'pure_proxy' } as never,
        };
        const icon = AccountBadge({
            wallet: pure,
            proxyMark: { type: 'Any', count: 2 },
            form: 'icon',
        });
        expect(icon!.props).toMatchObject({
            label: 'Pure proxy',
            kind: 'pure',
            glyph: 'pure-proxy',
            count: 2,
            accessibilityLabel: 'Pure proxy, 2 proxies',
        });
        // Its words stay its kind; one proxy carries no number.
        expect(AccountBadge({ wallet: pure, proxyMark: { type: 'Any', count: 2 } })!.props).toEqual(
            {
                label: 'Pure proxy',
                kind: 'pure',
            }
        );
        expect(
            AccountBadge({ wallet: pure, proxyMark: { type: 'Any', count: 1 }, form: 'icon' })!
                .props.count
        ).toBeUndefined();
        // Said where it is drawn, beside its glyph; in words it stays its kind.
        expect(
            AccountBadge.spokenLabel({
                wallet: pure,
                form: 'icon',
                proxyMark: { type: 'Any', count: 2 },
            })
        ).toBe('Pure proxy, 2 proxies');
        expect(
            AccountBadge.spokenLabel({ wallet: pure, proxyMark: { type: 'Any', count: 2 } })
        ).toBe('Pure proxy');
        expect(
            AccountBadge.spokenLabel({ wallet: pure, proxyMark: { type: 'Any', count: 1 } })
        ).toBe('Pure proxy');
    });

    it('is drawn in icon form by an account row, which reads it from its type', () => {
        expect((AccountBadge as unknown as { takesForm: boolean }).takesForm).toBe(true);
    });

    it('draws a kept record the same way, its words still said', () => {
        expect(KeptBadge.takesForm).toBe(true);
        expect(KeptBadge.spokenLabel({ label: 'QR signer' })).toBe('QR signer');
        const props = (form: 'icon' | 'word') =>
            (
                KeptBadge({ label: 'Watch', kind: 'watch', form }) as unknown as {
                    props: { glyph?: string; decorative?: boolean };
                }
            ).props;
        expect(props('icon')).toMatchObject({ glyph: 'watch-only', decorative: true });
        expect(props('word').glyph).toBeUndefined();
    });
});

describe('a Ledger badge names the model it last connected through', () => {
    const withModel = (deviceModelName?: string) =>
        ({ source: 'ledger', ledger: { deviceModelName } }) as Parameters<
            typeof describeAccountBadge
        >[0];

    it('prefixes the model with Ledger, the maker dropped from its name', () => {
        expect(describeAccountBadge(withModel('Ledger Nano X'), false)?.label).toBe(
            'Ledger: Nano X'
        );
        expect(describeAccountBadge(withModel('Ledger Stax'), true)?.label).toBe('Ledger: Stax');
    });

    it('reads a name spelled with non-breaking spaces', () => {
        expect(describeAccountBadge(withModel('Ledger Nano Gen5'), false)?.label).toBe(
            'Ledger: Nano Gen5'
        );
    });

    it('stays plain Ledger while the model is unknown', () => {
        expect(describeAccountBadge(withModel(undefined), false)?.label).toBe('Ledger');
        expect(describeAccountBadge(withModel('  '), false)?.label).toBe('Ledger');
    });
});

describe('ledgerModelShortName', () => {
    const { ledgerModelShortName } =
        require('@/src/types/ledger') as typeof import('@/src/types/ledger');

    it('keeps a name of twelve characters whole and cuts a longer one', () => {
        expect(ledgerModelShortName('Ledger Nano S Plus')).toBe('Nano S Plus');
        expect(ledgerModelShortName('Ledger Abcdefghijkl')).toBe('Abcdefghijkl');
        expect(ledgerModelShortName('Ledger Abcdefghijklm')).toBe('Abcdefghijk…');
    });
});
