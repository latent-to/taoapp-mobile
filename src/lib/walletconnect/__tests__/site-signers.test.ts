/**
 * How an account signs for a site, and what its sheet does with a site's transaction —
 * per request and per route mode.
 */
import { encodeAddress } from '@polkadot/util-crypto';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { buildLedgerDerivationPath } from '@/src/lib/ledger-account';
import { LEDGER_APP_NAME, type StoredWallet, type WalletSource } from '@/src/types/wallet';
import {
    OLD_SITE_REFUSAL,
    ROUTED_MESSAGE_REFUSAL,
    SHIELD_ROUTED_REFUSAL,
    SITE_BUSY,
    siteEraPeriod,
    siteRequestStanding,
    SITE_DECLINED,
    routeKnownGone,
    siteGrantTogglable,
    siteKeptAccount,
    siteRefusalMessage,
    siteRouteAnswer,
    siteSignerNote,
    siteSignerOf,
    signsForSites,
    LEDGER_NOT_CONNECTED,
    siteMessageRefusal,
} from '../site-signers';
import { SITE_LATE_REFUSAL } from '../../signing-route';

const wallet = (source: WalletSource): StoredWallet => ({
    id: source,
    label: source,
    source,
    address: '5Example',
    createdAt: '2026-10-15T00:00:00Z',
});

const LEDGER_KEY = `0x${'11'.repeat(32)}`;
const ledgerWallet = (deviceId?: string): StoredWallet => ({
    ...wallet('ledger'),
    address: encodeAddress(hexToU8a(LEDGER_KEY), 42),
    ledger: {
        version: 1,
        protocol: 'generic',
        app: LEDGER_APP_NAME,
        cryptoType: 'ed25519',
        ss58Prefix: 42,
        accountIndex: 0,
        addressOffset: 0,
        derivationPath: "m/44'/354'/0'/0'/0'",
        publicKey: LEDGER_KEY,
        ...(deviceId ? { deviceId } : {}),
    },
});

describe('how an account signs for a site', () => {
    it('signs with its key here, or through a route proven on chain', () => {
        expect(siteSignerOf(wallet('created'), 'none')).toBe('key');
        expect(siteSignerOf(wallet('imported'), 'routes')).toBe('key');
        expect(siteSignerOf(wallet('viewonly'), 'routes')).toBe('routed');
        expect(siteSignerOf(wallet('viewonly'), 'unknown')).toBe('checking');
        // A read that failed is still being checked: never dropped from the list meanwhile.
        expect(siteSignerOf(wallet('viewonly'), 'unread')).toBe('checking');
        expect(siteSignerOf(wallet('viewonly'), 'none')).toBe('none');
    });

    it('a Ledger signs on its device, once its device is named', () => {
        expect(siteSignerOf(ledgerWallet('device-1'), 'none')).toBe('key');
        // Until a connection from its own account names the device, it cannot be reached.
        expect(siteSignerOf(ledgerWallet(), 'routes')).toBe('none');
        expect(siteSignerOf(wallet('ledger'), 'routes')).toBe('none');
    });

    it('is given to a site only once it signs, and says how under its name', () => {
        expect(['key', 'routed', 'checking', 'none'].map(s => signsForSites(s as never))).toEqual([
            true,
            true,
            false,
            false,
        ]);
        // Its kind's badge says it signs through another: no third line.
        expect(siteSignerNote('routed')).toEqual({});
        expect(siteSignerNote('checking')).toEqual({ note: 'Checking access…' });
        expect(siteSignerNote('key')).toEqual({});
    });
});

describe('what a routed account answers a site', () => {
    const base = {
        reading: false,
        refusal: null,
        mode: 'immediate' as const,
        withSignedTransaction: true,
        shield: false,
    };

    it('signs a route that signs at once, for a site that takes the whole transaction back', () => {
        expect(siteRouteAnswer(base)).toEqual({ kind: 'sign' });
    });

    it('refuses a site too old to take it back, in words (§7.3)', () => {
        expect(siteRouteAnswer({ ...base, withSignedTransaction: false })).toEqual({
            kind: 'refuse',
            text: OLD_SITE_REFUSAL,
            site: OLD_SITE_REFUSAL,
        });
    });

    it('starts waiting routes only when the site asks for the signed transaction', () => {
        for (const mode of ['collect', 'announce'] as const) {
            expect(siteRouteAnswer({ ...base, mode })).toEqual({ kind: 'start-in-app' });
            expect(siteRouteAnswer({ ...base, mode, withSignedTransaction: false })).toEqual({
                kind: 'refuse',
                text: OLD_SITE_REFUSAL,
                site: OLD_SITE_REFUSAL,
            });
        }
    });

    it('says the route’s own refusal, and waits while reading', () => {
        expect(
            siteRouteAnswer({
                ...base,
                mode: null,
                refusal: 'A proxy on the route does not allow this.',
            })
        ).toEqual({ kind: 'refuse', text: 'A proxy on the route does not allow this.' });
        expect(siteRouteAnswer({ ...base, reading: true, mode: null })).toEqual({
            kind: 'reading',
        });
    });

    it('refuses a shielded flow before anything is read', () => {
        for (const reading of [true, false]) {
            expect(siteRouteAnswer({ ...base, reading, mode: 'collect', shield: true })).toEqual({
                kind: 'refuse',
                text: SHIELD_ROUTED_REFUSAL,
                site: SHIELD_ROUTED_REFUSAL,
            });
        }
    });

    it('refuses a route that waits for a call that may not run late, telling the site why', () => {
        expect(
            siteRouteAnswer({ ...base, mode: 'collect', flowRefusal: SITE_LATE_REFUSAL })
        ).toEqual({ kind: 'refuse', text: SITE_LATE_REFUSAL, site: SITE_LATE_REFUSAL });
    });

    it('tells the site a busy account in its own words, and nothing else of the route', () => {
        expect(
            siteRouteAnswer({
                ...base,
                refusal: 'Phone key is still settling a transaction.',
                refusalForSite: SITE_BUSY,
            })
        ).toEqual({
            kind: 'refuse',
            text: 'Phone key is still settling a transaction.',
            site: SITE_BUSY,
        });
    });
});

describe('siteRequestStanding', () => {
    it('is open while the site waits and its expiry is more than the margin away', () => {
        const at = (seconds: number) => seconds * 1000;
        expect(
            siteRequestStanding({ expiryTimestamp: 1_000, nowMs: at(900), stillWaiting: true })
        ).toBe('open');
        expect(
            siteRequestStanding({ expiryTimestamp: 1_000, nowMs: at(985), stillWaiting: true })
        ).toBe('expired');
        expect(
            siteRequestStanding({ expiryTimestamp: null, nowMs: at(985), stillWaiting: true })
        ).toBe('open');
        expect(
            siteRequestStanding({ expiryTimestamp: 1_000, nowMs: at(900), stillWaiting: false })
        ).toBe('gone');
    });
});

describe('siteEraPeriod', () => {
    // A mortal era's first byte's low nibble is log2(period) − 1.
    const era = (period: number) => {
        const low = Math.log2(period) - 1;
        return `0x${low.toString(16).padStart(2, '0')}00`;
    };
    it('takes the site’s period within [16, 64]', () => {
        expect(siteEraPeriod(era(32))).toBe(32);
        expect(siteEraPeriod(era(64))).toBe(64);
        expect(siteEraPeriod(era(4))).toBe(16);
        expect(siteEraPeriod(era(128))).toBe(64);
        expect(siteEraPeriod('0x00')).toBe(64);
        expect(siteEraPeriod(undefined)).toBe(64);
    });
});

describe('siteRefusalMessage', () => {
    it('tells the site what it can act on, else only that it was declined, a reject nothing', () => {
        expect(siteRefusalMessage(null)).toBeUndefined();
        expect(siteRefusalMessage({ kind: 'refuse', text: 'Proxy Staking cannot sign it.' })).toBe(
            SITE_DECLINED
        );
        expect(
            siteRefusalMessage({ kind: 'refuse', text: OLD_SITE_REFUSAL, site: OLD_SITE_REFUSAL })
        ).toBe(OLD_SITE_REFUSAL);
        expect(
            siteRefusalMessage({ kind: 'refuse', text: 'Phone key is busy.', site: SITE_BUSY })
        ).toBe(SITE_BUSY);
    });
});

describe('routeKnownGone', () => {
    const chainId = `polkadot:${'ab'.repeat(16)}`;
    const genesis = `0x${'ab'.repeat(32)}`;
    it('drops a routed account only when the chain showed none on that network', () => {
        const gone = { routedOffered: true, reach: 'none' as const, readOn: genesis, chainId };
        expect(routeKnownGone(gone)).toBe(true);
        expect(routeKnownGone({ ...gone, routedOffered: false })).toBe(false);
        expect(routeKnownGone({ ...gone, reach: 'unproven' })).toBe(false);
        expect(routeKnownGone({ ...gone, reach: 'unknown' })).toBe(false);
        expect(routeKnownGone({ ...gone, readOn: null })).toBe(false);
        expect(routeKnownGone({ ...gone, readOn: `0x${'cd'.repeat(32)}` })).toBe(false);
    });
});

describe('siteGrantTogglable', () => {
    it('keeps a granted row removable and gives a routed one only on its own network', () => {
        const row = { granted: false, sessionOnThisNetwork: true };
        expect(siteGrantTogglable({ ...row, granted: true, signer: 'none' })).toBe(true);
        expect(siteGrantTogglable({ ...row, signer: 'key' })).toBe(true);
        expect(siteGrantTogglable({ ...row, signer: 'routed' })).toBe(true);
        expect(siteGrantTogglable({ ...row, signer: 'routed', sessionOnThisNetwork: false })).toBe(
            false
        );
        expect(siteGrantTogglable({ ...row, signer: 'checking' })).toBe(false);
        expect(siteGrantTogglable({ ...row, signer: 'none' })).toBe(false);
    });
});

describe('siteKeptAccount — who a session keeps, for the host and Manage site', () => {
    const FINNEY_CHAIN = 'polkadot:2f0555cc76fc2840a25a6ea3b9637146';
    const FINNEY = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
    const at = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
    const row = (byte: number, source: WalletSource, signer?: unknown): StoredWallet =>
        ({
            id: `w${byte}`,
            label: `w${byte}`,
            source,
            address: at(byte),
            createdAt: '2026-10-15T00:00:00Z',
            ...(signer ? { signer } : {}),
        }) as StoredWallet;
    const pure = row(7, 'viewonly', { v: 1, kind: 'pure_proxy' });
    const base = {
        chainId: FINNEY_CHAIN,
        accounts: [] as Parameters<typeof siteKeptAccount>[0]['accounts'],
        awaitingVerdict: [] as StoredWallet[],
        durable: [pure],
        pureKeptOn: (): boolean | null => true,
        routedOffered: true,
    };
    const entry = (wallet: StoredWallet, signer: 'key' | 'routed' | 'checking' | 'none') => ({
        wallet,
        signer,
        reach: 'none' as const,
        readOn: FINNEY,
    });

    it('keeps what signs, then a dev account awaiting its verdict', () => {
        const key = row(1, 'created');
        expect(
            siteKeptAccount({ ...base, address: key.address, accounts: [entry(key, 'key')] })
        ).toEqual({ kind: 'here', wallet: key });
        const dev = row(2, 'dev' as WalletSource);
        expect(siteKeptAccount({ ...base, address: dev.address, awaitingVerdict: [dev] })).toEqual({
            kind: 'awaiting-verdict',
            wallet: dev,
        });
    });

    it('keeps a pure of the session’s chain out of view, unless known not kept there', () => {
        expect(siteKeptAccount({ ...base, address: pure.address })).toEqual({
            kind: 'elsewhere',
            wallet: pure,
            network: 'finney',
        });
        // Not read: unknown, so kept.
        expect(siteKeptAccount({ ...base, address: pure.address, pureKeptOn: () => null })).toEqual(
            expect.objectContaining({ kind: 'elsewhere' })
        );
        expect(
            siteKeptAccount({ ...base, address: pure.address, pureKeptOn: () => false })
        ).toBeNull();
        // Another chain than Finney's or Testnet's names no network to keep it for.
        expect(
            siteKeptAccount({
                ...base,
                address: pure.address,
                chainId: `polkadot:${'ab'.repeat(16)}`,
            })
        ).toBeNull();
    });

    it('lets go of a keyless row that cannot sign, and a watched one only once its route is gone', () => {
        const ledger = row(3, 'ledger');
        expect(
            siteKeptAccount({ ...base, address: ledger.address, accounts: [entry(ledger, 'none')] })
        ).toBeNull();
        const watched = row(4, 'viewonly');
        const checking = { ...entry(watched, 'checking'), reach: 'unknown' as const, readOn: null };
        expect(
            siteKeptAccount({ ...base, address: watched.address, accounts: [checking] })
        ).toEqual({ kind: 'here', wallet: watched });
        expect(
            siteKeptAccount({
                ...base,
                address: watched.address,
                accounts: [entry(watched, 'none')],
            })
        ).toBeNull();
    });
});

describe('siteMessageRefusal', () => {
    const key = new Uint8Array(32).fill(4);
    const address = encodeAddress(key, 42);
    const ledger = {
        version: 1,
        protocol: 'generic',
        app: 'Polkadot',
        cryptoType: 'ed25519',
        ss58Prefix: 42,
        publicKey: u8aToHex(key),
        derivationPath: buildLedgerDerivationPath(0, 0),
        accountIndex: 0,
        addressOffset: 0,
    };
    const row = (fields: object) =>
        ({ id: 'a', address, label: 'a', createdAt: '', ...fields }) as never;

    it('lets a key and a Ledger whose device is named sign', () => {
        expect(siteMessageRefusal(row({ source: 'created' }))).toBeNull();
        expect(
            siteMessageRefusal(
                row({ source: 'ledger', ledger: { ...ledger, deviceId: 'device-1' } })
            )
        ).toBeNull();
    });

    it('asks a Ledger whose device is not named to connect first', () => {
        expect(siteMessageRefusal(row({ source: 'ledger', ledger }))).toBe(LEDGER_NOT_CONNECTED);
    });

    it('refuses a routed account and an account not here', () => {
        expect(siteMessageRefusal(row({ source: 'viewonly' }))).toBe(ROUTED_MESSAGE_REFUSAL);
        expect(siteMessageRefusal(undefined)).toBe('This account is not on this device.');
    });
});
