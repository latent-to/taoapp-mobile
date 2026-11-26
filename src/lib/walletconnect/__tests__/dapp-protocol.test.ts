import { stringToU8a, u8aToHex, u8aWrapBytes } from '@polkadot/util';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import {
    PROPOSAL_REFUSAL_ERRORS,
    evaluateProposal,
    genesisMatchesChain,
    isTaoAppHost,
    dappLinkAction,
    linkFromBrowser,
    normalizePeerMetadata,
    parseDappDeepLink,
    parsePairingText,
    parseSignMessageParams,
    parseSignTransactionParams,
    STARTED_IN_APP_CODE,
    STARTED_IN_APP_DATA,
    startedInAppData,
    parseSiwsMessage,
    parseWalletConnectUri,
    readSignIn,
    sessionAddresses,
    withoutFormatCharacters,
    siteHost,
    promptSiteName,
    siteIdentity,
    siteFace,
    siteTrust,
    signInVerdict,
} from '../dapp-protocol';
import { isWalletRoleSession, walletRoleSessions } from '../sign-client';

const FINNEY = 'polkadot:2f0555cc76fc2840a25a6ea3b9637146';
const FINNEY_GENESIS = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const URI =
    'wc:' +
    'a'.repeat(64) +
    '@2?relay-protocol=irn&symKey=' +
    'b'.repeat(64) +
    '&expiryTimestamp=1800000000';

const EXTENSIONS = [
    'CheckNonZeroSender',
    'CheckSpecVersion',
    'CheckTxVersion',
    'CheckGenesis',
    'CheckMortality',
    'CheckNonce',
    'CheckWeight',
    'ChargeTransactionPayment',
    'SudoTransactionExtension',
    'CheckShieldedTxValidity',
    'SubtensorTransactionExtension',
    'DrandPriority',
    'CheckMetadataHash',
];

/** What polkadot.js `SignerPayload.toPayload()` sends for a Subtensor transfer. */
const polkadotJsPayload = (overrides: Record<string, unknown> = {}) => ({
    address: ALICE,
    transactionPayload: {
        address: ALICE,
        assetId: undefined,
        blockHash: '0x' + '11'.repeat(32),
        blockNumber: '0x0051a3b2',
        era: '0x2500',
        genesisHash: FINNEY_GENESIS,
        metadataHash: undefined,
        method: '0x0503008eaf04151687736326c9fea17e25fc5287613693c912909cb226aa4794f26a480700e8764817',
        mode: 0,
        nonce: '0x00000005',
        signedExtensions: EXTENSIONS,
        specVersion: '0x000001c2',
        tip: '0x00000000000000000000000000000000',
        transactionVersion: '0x00000001',
        version: 4,
        withSignedTransaction: true,
        ...overrides,
    },
});

describe('links', () => {
    it('takes a WalletConnect v2 pairing URI and nothing like it', () => {
        expect(parseWalletConnectUri(` ${URI} `)).toBe(URI);
        expect(parseWalletConnectUri(ALICE)).toBeNull();
        expect(parseWalletConnectUri(URI.replace('@2', '@1'))).toBeNull();
        expect(parseWalletConnectUri(URI.replace(/symKey=\w+/, 'symKey=zz'))).toBeNull();
    });

    it('reads the pairing URI out of a taoapp://wc link', () => {
        expect(parseDappDeepLink(`taoapp://wc?uri=${encodeURIComponent(URI)}`)).toBe(URI);
        expect(parseDappDeepLink(`taoapp://wc/?uri=${encodeURIComponent(URI)}`)).toBe(URI);
    });

    it('leaves every other link of the scheme alone', () => {
        expect(parseDappDeepLink('taoapp://')).toBeNull();
        expect(
            parseDappDeepLink('taoapp://expo-development-client/?url=http%3A%2F%2Flocalhost')
        ).toBeNull();
        expect(parseDappDeepLink('taoapp://wc?uri=not-a-wc-uri')).toBeNull();
        expect(parseDappDeepLink('taoapp://wc?uri=%E0%A4%A')).toBeNull();
    });

    it("pairs from either a WalletConnect URI or a site's taoapp://wc link", () => {
        expect(parsePairingText(URI)).toBe(URI);
        expect(parsePairingText(` taoapp://wc?uri=${encodeURIComponent(URI)} `)).toBe(URI);
        expect(parsePairingText(ALICE)).toBeNull();
        expect(parsePairingText('taoapp://')).toBeNull();
        expect(parsePairingText('taoapp://wc?uri=not-a-wc-uri')).toBeNull();
    });
});

describe('parseDappDeepLink', () => {
    it('reads the URI whether the link arrives encoded or already decoded', () => {
        const encoded = `taoapp://wc?uri=${encodeURIComponent(URI)}&from=browser`;
        const decoded = `taoapp://wc?uri=${URI}&from=browser`;
        expect(parseDappDeepLink(encoded)).toBe(URI);
        expect(parseDappDeepLink(decoded)).toBe(URI);
        expect(parseDappDeepLink(`taoapp://wc?uri=${URI}`)).toBe(URI);
        expect(linkFromBrowser(decoded)).toBe(true);
        expect(parseDappDeepLink('taoapp://wc?from=browser')).toBeNull();
    });

    it('reads the same link on wallet.tao.app, the one the phone opens TAOApp for', () => {
        const link = `https://wallet.tao.app/wc?uri=${encodeURIComponent(URI)}&from=browser`;
        expect(parseDappDeepLink(link)).toBe(URI);
        expect(parseDappDeepLink(`https://wallet.tao.app/wc?uri=${URI}`)).toBe(URI);
        expect(linkFromBrowser(link)).toBe(true);
        expect(dappLinkAction(link, true)).toEqual({ kind: 'pair', uri: URI, fromBrowser: true });
        expect(parsePairingText(`https://wallet.tao.app/wc/?uri=${encodeURIComponent(URI)}`)).toBe(
            URI
        );
    });

    it('takes no other site, scheme or path for one', () => {
        const query = `?uri=${encodeURIComponent(URI)}`;
        for (const url of [
            `http://wallet.tao.app/wc${query}`,
            `https://evil.example/wc${query}`,
            `https://wallet.tao.app.evil.example/wc${query}`,
            `https://wallet.tao.app/other${query}`,
            `https://tao.app/wc${query}`,
        ]) {
            expect(parseDappDeepLink(url)).toBeNull();
        }
    });
});

describe('dappLinkAction', () => {
    const link = `taoapp://wc?uri=${encodeURIComponent(URI)}`;

    it('pairs a site link where sites can connect', () => {
        expect(dappLinkAction(link, true)).toEqual({ kind: 'pair', uri: URI, fromBrowser: false });
    });

    it('marks a link opened from a browser on this phone, and only that one', () => {
        expect(dappLinkAction(`${link}&from=browser`, true)).toEqual({
            kind: 'pair',
            uri: URI,
            fromBrowser: true,
        });
        expect(linkFromBrowser(`${link}&from=browserx`)).toBe(false);
        expect(linkFromBrowser(`https://x/?uri=1&from=browser`)).toBe(false);
    });

    it('says so, instead of dropping it, where they cannot', () => {
        expect(dappLinkAction(link, false)).toEqual({ kind: 'unavailable' });
    });

    it('leaves every other link alone', () => {
        expect(dappLinkAction('taoapp://', false)).toEqual({ kind: 'ignore' });
        expect(dappLinkAction('taoapp://', true)).toEqual({ kind: 'ignore' });
        expect(dappLinkAction(null, false)).toEqual({ kind: 'ignore' });
    });
});

describe('sites', () => {
    it('names a site by its host and knows tao.app', () => {
        expect(siteHost('https://www.tao.app/stake?x=1')).toBe('www.tao.app');
        expect(siteHost('http://localhost:5173')).toBe('localhost:5173');
        expect(siteHost(undefined)).toBe('Unknown site');
        expect(isTaoAppHost('tao.app')).toBe(true);
        expect(isTaoAppHost('beta.tao.app')).toBe(true);
        expect(isTaoAppHost('tao.app.evil.com')).toBe(false);
        expect(isTaoAppHost('nottao.app')).toBe(false);
    });

    it('names only a confirmed site in a system prompt', () => {
        expect(promptSiteName({ host: 'tao.app', confirmed: true })).toBe('tao.app');
        expect(promptSiteName({ host: 'tao.app', confirmed: false })).toBe('an unconfirmed site');
    });

    it('names a site by the origin Verify confirmed, never by what it claims', () => {
        expect(
            siteIdentity('https://tao.app', { validation: 'VALID', origin: 'https://evil.example' })
        ).toEqual({ host: 'evil.example', confirmed: true });
        expect(
            siteIdentity('https://tao.app', { validation: 'UNKNOWN', origin: 'https://tao.app' })
        ).toEqual({ host: 'tao.app', confirmed: false });
        expect(siteIdentity('https://tao.app', { validation: 'UNKNOWN', origin: null })).toEqual({
            host: 'tao.app',
            confirmed: false,
        });
    });

    it('names a site Verify caught lying by where it really is, unconfirmed', () => {
        expect(
            siteIdentity('https://tao.app', {
                validation: 'INVALID',
                origin: 'https://evil.example',
            })
        ).toEqual({ host: 'evil.example', confirmed: false });
        // Nothing attested: only the claim is left to show, and it is not confirmed.
        expect(siteIdentity('https://tao.app', { validation: 'INVALID', origin: null })).toEqual({
            host: 'tao.app',
            confirmed: false,
        });
    });

    it('never confirms a site reported as a scam', () => {
        expect(
            siteIdentity('https://tao.app', {
                validation: 'VALID',
                origin: 'https://evil.example',
                isScam: true,
            })
        ).toEqual({ host: 'evil.example', confirmed: false });
    });

    it('vouches only for a confirmed site of ours; a confirmed other is real, not vouched for', () => {
        const trust = (claim: string, verify: Parameters<typeof siteIdentity>[1]) =>
            siteTrust(siteIdentity(claim, verify));
        expect(trust('https://tao.app', { validation: 'VALID', origin: 'https://tao.app' })).toBe(
            'ours'
        );
        expect(
            trust('https://forge.tao.app', { validation: 'VALID', origin: 'https://forge.tao.app' })
        ).toBe('ours');
        // A site that calls itself tao.app is where Verify says it is: someone else's.
        expect(
            trust('https://tao.app', { validation: 'VALID', origin: 'https://evil.example' })
        ).toBe('domain');
        expect(
            trust('https://tao.app.evil.com', {
                validation: 'VALID',
                origin: 'https://tao.app.evil.com',
            })
        ).toBe('domain');
        // Not confirmed, caught out, or a scam: nothing to vouch for, even at our address.
        expect(trust('https://tao.app', { validation: 'UNKNOWN', origin: 'https://tao.app' })).toBe(
            'none'
        );
        expect(trust('https://tao.app', { validation: 'INVALID', origin: 'https://tao.app' })).toBe(
            'none'
        );
        expect(
            trust('https://tao.app', {
                validation: 'VALID',
                origin: 'https://tao.app',
                isScam: true,
            })
        ).toBe('none');
    });

    it('names a site of ours by its name first, any other by the address it is checked by', () => {
        const ours = siteFace(
            { url: 'https://forge.tao.app', name: 'Forge', icons: ['https://forge.tao.app/i.png'] },
            { validation: 'VALID', origin: 'https://forge.tao.app' }
        );
        expect(ours).toMatchObject({
            trust: 'ours',
            lead: 'Forge',
            under: 'forge.tao.app',
            icon: 'https://forge.tao.app/i.png',
            spoken: 'Forge, forge.tao.app, TAOApp verified',
        });
        // A confirmed other calling itself TAOApp: the address leads, the name is quiet under
        // it, its icon is never fetched, and "verified" is heard with the address.
        const other = siteFace(
            {
                url: 'https://uniswap-x.com',
                name: 'TAOApp',
                icons: ['https://uniswap-x.com/t.png'],
            },
            { validation: 'VALID', origin: 'https://uniswap-x.com' }
        );
        expect(other).toMatchObject({
            trust: 'domain',
            lead: 'uniswap-x.com',
            under: 'TAOApp',
            icon: null,
            spoken: 'uniswap-x.com, domain verified. Calls itself TAOApp',
        });
        // Not confirmed, even at our address: no icon, no "verified".
        const unconfirmed = siteFace(
            { url: 'https://tao.app', name: 'TAO.app', icons: ['https://tao.app/i.png'] },
            { validation: 'UNKNOWN', origin: null }
        );
        expect(unconfirmed).toMatchObject({
            trust: 'none',
            lead: 'tao.app',
            // "TAO.app" only repeats the address.
            under: null,
            icon: null,
            spoken: 'tao.app',
        });
        // A name that only repeats the address is not said twice; an icon that is not https is
        // never taken.
        expect(
            siteFace(
                { url: 'https://tao.app', name: ' tao.app ', icons: ['http://tao.app/i.png'] },
                { validation: 'VALID', origin: 'https://tao.app' }
            )
        ).toMatchObject({
            lead: 'tao.app',
            under: null,
            icon: null,
            spoken: 'tao.app, TAOApp verified',
        });
    });

    it('reads the accounts a session holds on one chain', () => {
        expect(
            sessionAddresses(
                [`${FINNEY}:${ALICE}`, `polkadot:8f9cf856bf558a14440e75569c9e5859:${BOB}`],
                FINNEY
            )
        ).toEqual([ALICE]);
    });
});

describe('normalizePeerMetadata', () => {
    it('keeps well-formed metadata, trimmed', () => {
        expect(
            normalizePeerMetadata({
                name: '  TAO.app ',
                description: 'Stake',
                url: 'https://tao.app',
                icons: ['https://tao.app/icon.png'],
            })
        ).toEqual({
            name: 'TAO.app',
            description: 'Stake',
            url: 'https://tao.app',
            icons: ['https://tao.app/icon.png'],
        });
    });

    it('drops fields of the wrong type instead of failing on them', () => {
        expect(normalizePeerMetadata({ name: {}, icons: 'x', url: 42, description: [] })).toEqual({
            icons: [],
        });
        expect(normalizePeerMetadata(null)).toEqual({ icons: [] });
        expect(normalizePeerMetadata('site')).toEqual({ icons: [] });
        expect(normalizePeerMetadata({ name: '   ' })).toEqual({ icons: [] });
    });

    it('caps text and keeps at most five https icons', () => {
        const long = 'x'.repeat(500);
        const out = normalizePeerMetadata({
            name: long,
            description: long,
            url: `https://${long}`,
            icons: [
                'http://a/1.png',
                7,
                'data:image/png;base64,AA',
                ...[1, 2, 3, 4, 5, 6].map(n => `https://a/${n}.png`),
            ],
        });
        expect(out.name).toHaveLength(200);
        expect(out.description).toHaveLength(200);
        expect(out.url).toHaveLength(200);
        expect(out.icons).toEqual([1, 2, 3, 4, 5].map(n => `https://a/${n}.png`));
    });
});

describe('session roles', () => {
    const session = (controller: string) => ({
        topic: controller,
        controller,
        expiry: 0,
        self: { publicKey: 'self' },
        peer: { publicKey: 'peer' },
    });

    it('tells a site connected to us from a session a wallet app controls', () => {
        expect(isWalletRoleSession(session('self'))).toBe(true);
        expect(isWalletRoleSession(session('peer'))).toBe(false);
        expect(walletRoleSessions([session('self'), session('peer')])).toEqual([session('self')]);
    });

    it('never takes a session without its own key for a site', () => {
        expect(isWalletRoleSession({ ...session('x'), self: {} as never })).toBe(false);
    });
});

describe('evaluateProposal', () => {
    const polkadot = (chains: string[], methods = ['polkadot_signTransaction']) => ({
        polkadot: { chains, methods, events: [] },
    });

    it('accepts a site asking for this chain', () => {
        expect(evaluateProposal({ requiredNamespaces: polkadot([FINNEY]) }, FINNEY).ok).toBe(true);
        expect(evaluateProposal({ optionalNamespaces: polkadot([FINNEY]) }, FINNEY).ok).toBe(true);
    });

    it('refuses a site requiring another chain or namespace', () => {
        expect(
            evaluateProposal({ requiredNamespaces: polkadot(['polkadot:other']) }, FINNEY)
        ).toMatchObject({ ok: false, reason: 'unsupported-chains' });
        expect(
            evaluateProposal(
                {
                    requiredNamespaces: {
                        ...polkadot([FINNEY]),
                        eip155: { chains: ['eip155:1'], methods: [] },
                    },
                },
                FINNEY
            )
        ).toMatchObject({ ok: false, reason: 'unsupported-chains' });
        expect(
            evaluateProposal({ optionalNamespaces: polkadot(['polkadot:other']) }, FINNEY)
        ).toMatchObject({ ok: false });
    });

    it('refuses a site requiring a method this wallet lacks', () => {
        expect(
            evaluateProposal(
                { requiredNamespaces: polkadot([FINNEY], ['polkadot_signAndSend']) },
                FINNEY
            )
        ).toMatchObject({ ok: false, reason: 'unsupported-methods' });
    });

    it('refuses a site requiring an event this wallet does not send', () => {
        const required = { polkadot: { chains: [FINNEY], events: ['sessionRequestSent'] } };
        expect(evaluateProposal({ requiredNamespaces: required }, FINNEY)).toMatchObject({
            ok: false,
            reason: 'unsupported-events',
        });
        expect(PROPOSAL_REFUSAL_ERRORS['unsupported-events']).toBe('UNSUPPORTED_EVENTS');
    });
});

describe('parseSignTransactionParams', () => {
    it('takes what polkadot.js sends', () => {
        const { address, payload } = parseSignTransactionParams(polkadotJsPayload());
        expect(address).toBe(ALICE);
        expect(payload).toMatchObject({ mode: 0, metadataHash: null, withSignedTransaction: true });
    });

    it('reads a shielded inner only from `shield: true` beside the payload', () => {
        expect(parseSignTransactionParams(polkadotJsPayload()).shield).toBe(false);
        expect(parseSignTransactionParams({ ...polkadotJsPayload(), shield: true }).shield).toBe(
            true
        );
        expect(parseSignTransactionParams({ ...polkadotJsPayload(), shield: 'true' }).shield).toBe(
            false
        );
    });

    it('says "started in TAOApp" with its own code and a reason a site reads by machine', () => {
        expect(STARTED_IN_APP_CODE).toBe(4002);
        expect(STARTED_IN_APP_DATA).toEqual({ reason: 'started-in-app' });
    });

    it('names the started transaction in its data, for the site to follow it on chain', () => {
        const extrinsicHash = `0x${'ab'.repeat(32)}`;
        expect(
            startedInAppData({
                extrinsicHash,
                signedValidity: { version: 1, firstValidBlock: 100, lastValidBlock: 131 },
            })
        ).toEqual({
            reason: 'started-in-app',
            extrinsicHash,
            firstValidBlock: 100,
            lastValidBlock: 131,
        });
    });

    it.each([
        ['an immortal era', { era: '0x00' }, 'never expire'],
        [
            'a metadata-hash mode',
            { mode: 1, metadataHash: '0x' + '22'.repeat(32) },
            'Metadata-hash',
        ],
        ['an asset fee', { assetId: '0x01' }, 'another asset'],
        [
            'another extension list',
            { signedExtensions: EXTENSIONS.slice(1) },
            'not built for this chain',
        ],
        ['version 5', { version: 5 }, 'version 4'],
        ['a malformed nonce', { nonce: '5' }, 'nonce'],
        ['a tip wider than u64', { tip: '0x' + '1'.padEnd(18, '0') }, 'tip'],
        ['no call', { method: '0x' }, 'no call'],
        ['a short genesis', { genesisHash: '0x2f05' }, 'genesisHash'],
    ])('refuses %s', (_name, overrides, message) => {
        expect(() => parseSignTransactionParams(polkadotJsPayload(overrides))).toThrow(message);
    });

    it('refuses a request naming one account and signing for another', () => {
        expect(() => parseSignTransactionParams({ ...polkadotJsPayload(), address: BOB })).toThrow(
            'different accounts'
        );
    });

    it('matches a genesis to its CAIP-2 chain', () => {
        expect(genesisMatchesChain(FINNEY_GENESIS, FINNEY)).toBe(true);
        expect(
            genesisMatchesChain(FINNEY_GENESIS, 'polkadot:8f9cf856bf558a14440e75569c9e5859')
        ).toBe(false);
    });
});

describe('parseSignMessageParams', () => {
    it('reads `message` (Nova, SubWallet) and `data` (the specification)', () => {
        expect(parseSignMessageParams({ address: ALICE, message: 'hello' }).text).toBe('hello');
        expect(
            parseSignMessageParams({
                address: ALICE,
                data: u8aToHex(stringToU8a('hi')),
                type: 'bytes',
            }).text
        ).toBe('hi');
    });

    it('keeps bytes that are not text as bytes', () => {
        const parsed = parseSignMessageParams({ address: ALICE, message: '0x00ff10' });
        expect(parsed.text).toBeNull();
        expect(parsed.bytes).toEqual(new Uint8Array([0x00, 0xff, 0x10]));
    });

    it('refuses a request with no account or no message', () => {
        expect(() => parseSignMessageParams({ message: 'x' })).toThrow('no account');
        expect(() => parseSignMessageParams({ address: 'nope', message: 'x' })).toThrow(
            'no account'
        );
        expect(() => parseSignMessageParams({ address: ALICE })).toThrow('no message');
    });
});

describe('signInVerdict', () => {
    const confirmed = { host: 'tao.app', confirmed: true };

    it('signs a sign-in for the confirmed site it comes from', () => {
        expect(signInVerdict('tao.app', confirmed)).toEqual({ ok: true });
        expect(signInVerdict('TAO.app', confirmed)).toEqual({ ok: true });
    });

    it('refuses a sign-in for another site', () => {
        expect(signInVerdict('evil.example', confirmed)).toEqual({
            ok: false,
            reason: 'other-site',
            message: 'Sign-in is for evil.example, not tao.app',
        });
    });

    it('refuses a sign-in from a site whose address could not be confirmed', () => {
        expect(signInVerdict('tao.app', { host: 'tao.app', confirmed: false })).toEqual({
            ok: false,
            reason: 'unconfirmed',
            message: "This site's address could not be confirmed, so its sign-in is not signed.",
        });
    });

    it('names the other site first when both are wrong', () => {
        expect(signInVerdict('tao.app', { host: 'evil.example', confirmed: false })).toMatchObject({
            ok: false,
            reason: 'other-site',
        });
    });
});

describe('a sign-in passed off inside a wrap or a new line', () => {
    const siwsFor = (domain: string, newline = '\n') =>
        [
            `${domain} wants you to sign in with your Substrate account:`,
            ALICE,
            '',
            'Sign in',
            '',
            'URI: https://tao.app',
            'Nonce: abc123',
        ].join(newline);
    const evil = { host: 'evil.example', confirmed: true };
    const verdictOf = (params: unknown) => {
        const reading = readSignIn(parseSignMessageParams(params));
        return reading.kind === 'sign-in' ? signInVerdict(reading.siws.domain, evil) : reading;
    };

    it('reads a <Bytes>-wrapped sign-in as the sign-in it is, and refuses another site', () => {
        expect(
            verdictOf({ address: ALICE, message: `<Bytes>${siwsFor('tao.app')}</Bytes>` })
        ).toMatchObject({ ok: false, reason: 'other-site' });
        expect(
            verdictOf({
                address: ALICE,
                message: u8aToHex(stringToU8a(`<Bytes>${siwsFor('tao.app')}</Bytes>`)),
            })
        ).toMatchObject({ ok: false, reason: 'other-site' });
    });

    it('signs the same bytes for a wrapped message as for its text: never a double wrap', () => {
        const text = siwsFor('evil.example');
        const wrapped = parseSignMessageParams({
            address: ALICE,
            message: `<Bytes>${text}</Bytes>`,
        });
        const plain = parseSignMessageParams({ address: ALICE, message: text });
        expect(wrapped.bytes).toEqual(plain.bytes);
        expect(wrapped.text).toBe(text);
        expect(u8aWrapBytes(wrapped.bytes)).toEqual(stringToU8a(`<Bytes>${text}</Bytes>`));
    });

    it('refuses a message wrapped twice, or in an Ethereum prefix', () => {
        const text = siwsFor('tao.app');
        expect(() =>
            parseSignMessageParams({
                address: ALICE,
                message: `<Bytes><Bytes>${text}</Bytes></Bytes>`,
            })
        ).toThrow('This message is already wrapped, so it is not signed.');
        expect(() =>
            parseSignMessageParams({
                address: ALICE,
                message: `\x19Ethereum Signed Message:\n${text.length}${text}`,
            })
        ).toThrow('This message is already wrapped, so it is not signed.');
    });

    it('reads CRLF, a byte-order mark and leading blank lines the way a verifier would', () => {
        for (const message of [
            siwsFor('tao.app', '\r\n'),
            siwsFor('tao.app', '\r'),
            `\uFEFF${siwsFor('tao.app')}`,
            `\n\n  ${siwsFor('tao.app')}`,
        ]) {
            expect(verdictOf({ address: ALICE, message })).toMatchObject({
                ok: false,
                reason: 'other-site',
            });
        }
    });

    it('refuses a sign-in it cannot read rather than signing it as a message', () => {
        const unreadable = {
            kind: 'unreadable',
            message: 'This sign-in message could not be read, so it is not signed.',
        };
        // Not at the start, in other capitals, or carrying bytes that are not text.
        expect(verdictOf({ address: ALICE, message: `hello\n${siwsFor('tao.app')}` })).toEqual(
            unreadable
        );
        expect(
            verdictOf({ address: ALICE, message: siwsFor('tao.app').replace('wants', 'Wants') })
        ).toEqual(unreadable);
        expect(
            verdictOf({ address: ALICE, message: `${siwsFor('tao.app')}\nNote: \u0001` })
        ).toEqual(unreadable);
    });

    it('refuses the phrase spaced or broken by what a reader does not see', () => {
        const unreadable = {
            kind: 'unreadable',
            message: 'This sign-in message could not be read, so it is not signed.',
        };
        for (const phrase of [
            'wants\u00A0you to sign in with',
            'wants you  to sign in with',
            'wants you to sign\tin with',
            'wa\u200Bnts you to sign in with',
            'wants you to si\u2060gn in with',
            'wants\u200D you to sign in\u00AD with',
            'wants you to sign in w\uFEFFith',
            'wants you to sign in \u202Ewith',
        ]) {
            const message = siwsFor('tao.app').replace('wants you to sign in with', phrase);
            expect(verdictOf({ address: ALICE, message })).toEqual(unreadable);
        }
    });

    it('leaves a phrase spelt with look-alike letters a plain message', () => {
        // Cyrillic а/о (U+0430, U+043E) in place of the Latin letters: no verifier that reads the phrase
        // literally takes this for a sign-in, so it is only words.
        const message = siwsFor('tao.app').replace('wants you', 'w\u0430nts y\u043Eu');
        expect(readSignIn(parseSignMessageParams({ address: ALICE, message }))).toEqual({
            kind: 'message',
        });
    });

    it('refuses a sign-in for another account than the one asked to sign it', () => {
        expect(
            readSignIn(parseSignMessageParams({ address: BOB, message: siwsFor('tao.app') }))
        ).toEqual({
            kind: 'other-account',
            message: 'This sign-in is for another account, so it is not signed.',
        });
        const unaddressed = siwsFor('tao.app').replace(ALICE, 'not-an-address');
        expect(
            readSignIn(parseSignMessageParams({ address: ALICE, message: unaddressed }))
        ).toMatchObject({ kind: 'other-account' });
    });

    it('reads the signing account in any address format as the same account', () => {
        const polkadotFormat = encodeAddress(decodeAddress(ALICE), 0);
        expect(
            readSignIn(
                parseSignMessageParams({
                    address: ALICE,
                    message: siwsFor('tao.app').replace(ALICE, polkadotFormat),
                })
            )
        ).toMatchObject({ kind: 'sign-in', siws: { address: polkadotFormat } });
    });

    it('leaves a plain message alone', () => {
        const parsed = parseSignMessageParams({ address: ALICE, message: 'Hello, TAO' });
        expect(parsed.text).toBe('Hello, TAO');
        expect(parsed.bytes).toEqual(stringToU8a('Hello, TAO'));
        expect(readSignIn(parsed)).toEqual({ kind: 'message' });
    });
});

describe('withoutFormatCharacters', () => {
    it('removes exactly the invisible format characters (Unicode Cf), nothing a reader sees', () => {
        const kept: number[] = [];
        const removed: number[] = [];
        for (let code = 0; code <= 0x10ffff; code++) {
            if (code >= 0xd800 && code <= 0xdfff) continue;
            const char = String.fromCodePoint(code);
            const format = /\p{Cf}/u.test(char);
            const gone = withoutFormatCharacters(char) === '';
            if (format && !gone) kept.push(code);
            if (!format && gone) removed.push(code);
        }
        expect({ kept, removed }).toEqual({ kept: [], removed: [] });
    });

    it('keeps ordinary text, spaces and line breaks as they are', () => {
        const text = 'Sign in to TAO.app\n  Привет, 世界 — ok\u00A0τ';
        expect(withoutFormatCharacters(text)).toBe(text);
        expect(withoutFormatCharacters('a\u200Bb\u{E0041}c')).toBe('abc');
    });
});

describe('parseSiwsMessage', () => {
    const message = [
        'tao.app wants you to sign in with your Substrate account:',
        ALICE,
        '',
        'Sign in to TAO.app',
        '',
        'URI: https://tao.app',
        'Version: 1.0.0',
        `Chain ID: ${FINNEY}`,
        'Nonce: abc123',
        'Issued At: 2026-10-07T10:00:00.000Z',
        'Expiration Time: 2026-10-07T10:05:00.000Z',
    ].join('\n');

    it('reads the domain, statement and window of a sign-in', () => {
        expect(parseSiwsMessage(message)).toEqual({
            domain: 'tao.app',
            address: ALICE,
            statement: 'Sign in to TAO.app',
            uri: 'https://tao.app',
            chainId: FINNEY,
            nonce: 'abc123',
            issuedAt: '2026-10-07T10:00:00.000Z',
            expirationTime: '2026-10-07T10:05:00.000Z',
        });
    });

    it('is not fooled by a plain message', () => {
        expect(parseSiwsMessage('hello')).toBeNull();
    });
});
