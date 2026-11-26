/**
 * A site that treats TAOApp as its wallet, over WalletConnect's `polkadot` namespace — the way
 * tao.app will. Everything a real site sends is sent here: a pairing, sign-in, messages, and
 * transactions built by polkadot.js; plus requests TAOApp must refuse.
 */
import SignClient from '@walletconnect/sign-client';
import { ApiPromise, WsProvider } from '@polkadot/api';
import { cryptoWaitReady, signatureVerify } from '@polkadot/util-crypto';
import { stringToHex } from '@polkadot/util';
import QRCode from 'qrcode';
import { shieldDirect, shieldViaRelay } from './mev.js';

const NETWORKS = {
    testnet: {
        rpc: 'wss://test.finney.opentensor.ai:443',
        genesis: '0x8f9cf856bf558a14440e75569c9e58594757048d7b3a84b5d25f6bd978263105',
    },
    finney: {
        rpc: 'wss://entrypoint-finney.opentensor.ai:443',
        genesis: '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03',
    },
};
const METHODS = ['polkadot_signTransaction', 'polkadot_signMessage'];
/** TAOApp's own event: the names of the session's accounts after the user renamed one. */
const NAMES_EVENT = 'taoapp_accountNamesChanged';
/** TAOApp's own event: which of the session's accounts sign through another account. */
const ROUTED_EVENT = 'taoapp_routedAccountsChanged';
const EVENTS = ['accountsChanged', 'chainChanged', NAMES_EVENT, ROUTED_EVENT];
/** TAOApp's answer when it started a routed request on the phone instead of signing it. */
const STARTED_IN_APP_CODE = 4002;
const PROJECT_ID = import.meta.env.VITE_WC_PROJECT_ID;

const $ = id => document.getElementById(id);
const state = { network: 'testnet', api: null, client: null, session: null };
const caip2 = () => `polkadot:${NETWORKS[state.network].genesis.slice(2, 34)}`;

// ─── Log ──────────────────────────────────────────────────────

function log(label, value, tone) {
    const line = document.createElement('div');
    if (tone) line.className = tone;
    const body =
        value === undefined
            ? ''
            : typeof value === 'string'
              ? value
              : JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
    line.textContent = `[${new Date().toLocaleTimeString()}] ${label}${body ? `\n${body}` : ''}`;
    $('log').prepend(line);
}

// ─── Result ───────────────────────────────────────────────────

/** The last thing sent to TAOApp and how it ended, pinned at the top of the page. */
function showResult(status, tone, rows = []) {
    $('result-status').textContent = status;
    $('result-status').className = tone ?? 'muted';
    $('result-rows').innerHTML = '';
    for (const [label, value] of rows) {
        const dt = document.createElement('dt');
        dt.textContent = label;
        const dd = document.createElement('dd');
        dd.textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
        $('result-rows').append(dt, dd);
    }
}

// ─── Chain ────────────────────────────────────────────────────

async function connectChain() {
    if (state.api) await state.api.disconnect();
    state.api = null;
    const { rpc, genesis } = NETWORKS[state.network];
    $('chain').textContent = caip2();
    $('api-status').textContent = `Connecting to ${rpc}…`;
    const api = await ApiPromise.create({ provider: new WsProvider(rpc), noInitWarn: true });
    if (api.genesisHash.toHex() !== genesis) throw new Error('Genesis mismatch');
    state.api = api;
    const version = api.runtimeVersion;
    $('api-status').textContent = `${version.specName} spec ${version.specVersion} · ${rpc}`;
}

// ─── WalletConnect ────────────────────────────────────────────

async function wcClient() {
    if (state.client) return state.client;
    if (!PROJECT_ID) throw new Error('Set VITE_WC_PROJECT_ID in tools/wc-test-dapp/.env.local');
    state.client = await SignClient.init({
        projectId: PROJECT_ID,
        metadata: {
            name: 'WC Test dApp',
            description: 'Exercises the wallet side of TAOApp',
            url: location.origin,
            icons: [],
        },
    });
    state.client.on('session_delete', () => {
        log('session deleted by the wallet');
        setSession(null);
    });
    state.client.on('session_event', ({ topic, params }) => {
        if (state.session?.topic !== topic) return;
        const { name, data } = params.event;
        log(`event ${name}`, data);
        if (name === NAMES_EVENT) {
            setSession({
                ...state.session,
                sessionProperties: {
                    ...state.session.sessionProperties,
                    taoapp_accountNames: data,
                },
            });
            showResult('✓ Account names updated by TAOApp', 'ok', [['Names', data]]);
        } else if (name === ROUTED_EVENT) {
            setSession({
                ...state.session,
                sessionProperties: {
                    ...state.session.sessionProperties,
                    taoapp_routedAccounts: data,
                },
            });
            showResult('Routed accounts updated by TAOApp', 'muted', [['Routed', data]]);
        } else if (name === 'accountsChanged') {
            showResult('Accounts changed in TAOApp', 'muted', [['Accounts', data]]);
        }
    });
    state.client.on('session_update', ({ topic, params }) => {
        log('session updated', params);
        if (state.session?.topic === topic) {
            setSession({ ...state.session, namespaces: params.namespaces });
        }
    });
    return state.client;
}

function sessionAccounts() {
    const prefix = `${caip2()}:`;
    return (state.session?.namespaces?.polkadot?.accounts ?? [])
        .filter(account => account.startsWith(prefix))
        .map(account => account.slice(prefix.length));
}

/** Account names TAOApp sends in `sessionProperties.taoapp_accountNames` (JSON address → name). */
function accountNames(session) {
    try {
        return JSON.parse(session?.sessionProperties?.taoapp_accountNames ?? '{}');
    } catch {
        return {};
    }
}

function setSession(session) {
    state.session = session;
    $('disconnect').disabled = !session;
    $('connect').disabled = !!session;
    const accounts = sessionAccounts();
    const names = accountNames(session);
    // The value stays the address; the label shows the name TAOApp sent, when it sent one.
    $('account').innerHTML = accounts
        .map(a => {
            const option = document.createElement('option');
            option.value = a;
            option.textContent = names[a] ? `${names[a]} — ${a}` : a;
            return option.outerHTML;
        })
        .join('');
    if (accounts[0] && !$('dest').value) $('dest').value = accounts[0];
    $('session').textContent = session
        ? `Connected to ${session.peer.metadata.name} · ${accounts.length} account(s)`
        : 'No session.';
}

async function connect() {
    const client = await wcClient();
    const { uri, approval } = await client.connect({
        optionalNamespaces: { polkadot: { chains: [caip2()], methods: METHODS, events: EVENTS } },
        // Says this page sends a routed answer's own bytes and follows their hash.
        ...($('routed-capable').checked
            ? { sessionProperties: { taoapp_routedSigning: '1' } }
            : {}),
    });
    $('pairing').hidden = false;
    $('uri').textContent = uri;
    // Opened on this phone: TAOApp then says to go back here. The QR code stays the bare URI.
    $('deep-link').href = `taoapp://wc?uri=${encodeURIComponent(uri)}&from=browser`;
    await QRCode.toCanvas($('qr'), uri, { width: 240, margin: 1 });
    log('pairing URI ready — scan it, paste it, or open the link on the phone');
    try {
        setSession(await approval());
        log(
            'session approved',
            {
                namespaces: state.session.namespaces,
                sessionProperties: state.session.sessionProperties,
            },
            'ok'
        );
    } catch (error) {
        log('session not approved', String(error?.message ?? error), 'bad');
    } finally {
        $('pairing').hidden = true;
    }
}

async function disconnect() {
    if (!state.session) return;
    await state.client.disconnect({
        topic: state.session.topic,
        reason: { code: 6000, message: 'User disconnected' },
    });
    setSession(null);
    log('disconnected');
}

async function request(method, params) {
    if (!state.session) throw new Error('Connect TAOApp first');
    log(`→ ${method}`, params);
    try {
        const result = await state.client.request({
            topic: state.session.topic,
            chainId: caip2(),
            request: { method, params },
        });
        log(`← ${method}`, result, 'ok');
        return result;
    } catch (error) {
        log(`← ${method} refused`, error?.message ?? error, 'bad');
        throw error;
    }
}

/** polkadot.js's Signer, answered by the phone. */
/** The bytes TAOApp signed for the last transaction, when it sent them back. */
let lastSigned = null;
const signer = {
    signPayload: async payload => {
        const result = await request('polkadot_signTransaction', {
            address: payload.address,
            transactionPayload: payload,
            ...($('shield-flag').checked ? { shield: true } : {}),
        });
        lastSigned = result.signedTransaction ?? null;
        return { id: Date.now(), ...result };
    },
    signRaw: async ({ address, data }) => {
        const result = await request('polkadot_signMessage', {
            address,
            message: data,
            data,
            type: 'bytes',
        });
        return { id: Date.now(), signature: result.signature };
    },
};

// ─── Messages ─────────────────────────────────────────────────

function siws(domain) {
    const now = new Date();
    return [
        `${domain} wants you to sign in with your Substrate account:`,
        account(),
        '',
        'Sign in to the WC test dApp',
        '',
        `URI: ${location.origin}`,
        'Version: 1.0.0',
        `Chain ID: ${caip2()}`,
        `Nonce: ${crypto.randomUUID().replace(/-/g, '')}`,
        `Issued At: ${now.toISOString()}`,
        `Expiration Time: ${new Date(now.getTime() + 5 * 60_000).toISOString()}`,
    ].join('\n');
}

async function signMessage(text, what) {
    const asked = [
        ['Asked', what],
        ['Account', account()],
        ['Message', text],
    ];
    showResult('Waiting for TAOApp…', 'muted', asked);
    const { signature } = await signer.signRaw({ address: account(), data: stringToHex(text) });
    const { isValid, crypto: scheme } = signatureVerify(text, signature, account());
    showResult(
        isValid ? '✓ Signed — signature valid' : '✗ Signed, but the signature is INVALID',
        isValid ? 'ok' : 'bad',
        [
            ...asked,
            ['Signature', signature],
            ['Check', `${scheme}, ${isValid ? 'valid' : 'invalid'}`],
        ]
    );
    log(
        isValid ? `signature valid (${scheme})` : 'signature INVALID',
        undefined,
        isValid ? 'ok' : 'bad'
    );
}

// ─── Transactions ─────────────────────────────────────────────

function account() {
    const value = $('account').value;
    if (!value) throw new Error('Connect TAOApp first');
    return value;
}

function taoToRao(text) {
    const match = /^(\d+)(?:\.(\d{0,9}))?$/.exec(text.trim());
    if (!match) throw new Error('Amount: a decimal number of τ');
    return BigInt(match[1]) * 1_000_000_000n + BigInt((match[2] ?? '').padEnd(9, '0') || '0');
}

function buildTx(kind) {
    const api = state.api;
    if (!api) throw new Error('The chain is not connected');
    const remark = api.tx.system.remark($('remark').value);
    const transfer = () =>
        api.tx.balances.transferKeepAlive($('dest').value, taoToRao($('amount').value));
    switch (kind) {
        case 'transfer':
            return transfer();
        case 'stake':
            return api.tx.subtensorModule.addStake(
                $('dest').value,
                Number($('netuid').value),
                taoToRao($('amount').value)
            );
        case 'batch':
            return api.tx.utility.batchAll([transfer(), remark]);
        case 'proxy':
            return api.tx.proxy.proxy(account(), null, remark);
        case 'remark':
            return remark;
        case 'raw':
            return api.tx(api.createType('Call', $('raw').value.trim()));
        default:
            throw new Error(kind);
    }
}

async function signTx(kind) {
    const tx = buildTx(kind);
    const asked = [
        ['Asked', `${tx.method.section}.${tx.method.method}`],
        ['Account', account()],
        ['Call', tx.method.toHuman()],
    ];
    showResult('Waiting for TAOApp…', 'muted', asked);
    log(`built ${tx.method.section}.${tx.method.method}`, tx.method.toHuman());
    lastSigned = null;
    try {
        await tx.signAsync(account(), {
            signer,
            era: Number($('era').value),
            withSignedTransaction: true,
        });
    } catch (error) {
        if (error?.code === STARTED_IN_APP_CODE) {
            showResult('Started in TAOApp — follow it in Pending', 'muted', [
                ...asked,
                ['Answer', String(error.message)],
            ]);
            return;
        }
        throw error;
    }
    // A routed account's answer has another signer and call: send those bytes, follow their hash.
    const sent = lastSigned ? state.api.tx(lastSigned) : tx;
    const routed = sent.signer.toString() !== account();
    const signed = [
        ...asked,
        ...(routed ? [['Signed by', `${sent.signer.toString()} (routed)`]] : []),
        ['Signature', sent.signature.toHex()],
        ['Tx hash', sent.hash.toHex()],
    ];
    showResult(routed ? '✓ Signed through a route' : '✓ Signed', 'ok', signed);
    log('signed extrinsic', sent.toHex(), 'ok');
    if ($('submit').checked) {
        const hash = await state.api.rpc.author.submitExtrinsic(sent);
        showResult('✓ Signed and submitted to the chain', 'ok', [
            ...signed,
            ['Submitted', hash.toHex()],
        ]);
        log('submitted', hash.toHex(), 'ok');
    }
}

/** The payload polkadot.js would send for a remark, captured before it leaves. */
async function capturePayload() {
    let captured = null;
    const capture = {
        signPayload: async payload => {
            captured = payload;
            throw new Error('captured');
        },
    };
    try {
        await state.api.tx.system
            .remark($('remark').value)
            .signAsync(account(), { signer: capture, era: 64, withSignedTransaction: true });
    } catch {
        // Expected: the capture stops it.
    }
    if (!captured) throw new Error('Could not build a payload');
    return captured;
}

async function trap(kind) {
    const payload = await capturePayload();
    const api = state.api;
    switch (kind) {
        case 'genesis': {
            const other = state.network === 'testnet' ? 'finney' : 'testnet';
            payload.genesisHash = NETWORKS[other].genesis;
            break;
        }
        case 'immortal':
            payload.era = '0x00';
            break;
        case 'stale': {
            const head = (await api.rpc.chain.getHeader()).number.toNumber();
            const old = head - 200;
            payload.blockHash = (await api.rpc.chain.getBlockHash(old)).toHex();
            payload.blockNumber = api.createType('BlockNumber', old).toHex();
            payload.era = api.createType('ExtrinsicEra', { current: old, period: 8 }).toHex();
            break;
        }
        case 'mode1':
            payload.mode = 1;
            payload.metadataHash = '0x' + '22'.repeat(32);
            break;
        case 'account':
            payload.address = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
            break;
        case 'spec':
            payload.specVersion = '0x00000001';
            break;
        case 'unreadable':
            // Bytes no metadata reads: TAOApp signs only what it can show.
            payload.method = '0xee' + 'ee'.repeat(7);
            break;
    }
    showResult('Waiting for TAOApp…', 'muted', [['Asked', `trap: ${kind}`]]);
    try {
        await request('polkadot_signTransaction', {
            address: payload.address,
            transactionPayload: payload,
        });
        showResult(`✗ Trap ${kind}: TAOApp signed — it should have refused`, 'bad', [
            ['Asked', `trap: ${kind}`],
        ]);
        log(`TRAP ${kind}: TAOApp signed — it should have refused`, undefined, 'bad');
    } catch (error) {
        showResult(`✓ Trap ${kind}: refused, as it should be`, 'ok', [
            ['Asked', `trap: ${kind}`],
            ['Reason', String(error?.message ?? error)],
        ]);
        log(`trap ${kind}: refused, as it should be`, undefined, 'ok');
    }
}

// ─── MEV Shield ───────────────────────────────────────────────

async function shield(mode) {
    const api = state.api;
    if (!api) throw new Error('The chain is not connected');
    const call = buildTx($('mev-call').value);
    const asked = [
        ['Asked', `MEV ${mode}: ${call.method.section}.${call.method.method}`],
        ['Account', account()],
        ['Call', call.method.toHuman()],
    ];
    const progress = (status, rows = []) => showResult(status, 'muted', [...asked, ...rows]);
    const run = mode === 'direct' ? shieldDirect : shieldViaRelay;
    const outcome = await run({
        api,
        address: account(),
        signer,
        call,
        relayBase: $('relay').value.trim().replace(/\/$/, ''),
        progress,
        trace: (label, value) => log(`MEV ${mode}: ${label}`, value),
    });
    const rows = [
        ...asked,
        ['Wrapper block', String(outcome.wrapperBlock)],
        ['Inner tx', outcome.innerHash],
        ['Inner found', outcome.found ? `block ${outcome.block}, #${outcome.index}` : 'no'],
    ];
    if (outcome.error) rows.push(['Inner error', outcome.error]);
    if (outcome.found && outcome.ok) showResult('✓ Shielded transaction executed', 'ok', rows);
    else if (outcome.found) showResult('✗ Inner transaction failed on chain', 'bad', rows);
    else showResult('✗ Wrapper landed, the inner transaction did not', 'bad', rows);
    log(`MEV ${mode} outcome`, outcome, outcome.found && outcome.ok ? 'ok' : 'bad');
}

// ─── Wiring ───────────────────────────────────────────────────

const actions = {
    'sign-text': () => signMessage($('message').value, 'sign text'),
    'sign-siws': () => signMessage(siws(location.host), 'sign in (SIWS)'),
    'sign-siws-other': () =>
        signMessage(siws('tao.app.evil.example'), 'sign in for another domain'),
    'tx-transfer': () => signTx('transfer'),
    'tx-stake': () => signTx('stake'),
    'tx-batch': () => signTx('batch'),
    'tx-proxy': () => signTx('proxy'),
    'tx-remark': () => signTx('remark'),
    'tx-raw': () => signTx('raw'),
    'trap-genesis': () => trap('genesis'),
    'trap-immortal': () => trap('immortal'),
    'trap-stale': () => trap('stale'),
    'trap-mode1': () => trap('mode1'),
    'trap-account': () => trap('account'),
    'trap-spec': () => trap('spec'),
    'trap-unreadable': () => trap('unreadable'),
    'mev-direct': () => shield('direct'),
    'mev-relay': () => shield('relay'),
};

function guard(work) {
    return () =>
        Promise.resolve()
            .then(work)
            .catch(error => {
                const reason = String(error?.message ?? error);
                showResult(`✗ Not signed: ${reason}`, 'bad');
                log('error', reason, 'bad');
            });
}

document.querySelectorAll('[data-action]').forEach(button => {
    button.addEventListener('click', guard(actions[button.dataset.action]));
});
$('connect').addEventListener('click', guard(connect));
$('disconnect').addEventListener('click', guard(disconnect));
$('copy-uri').addEventListener(
    'click',
    guard(() => navigator.clipboard.writeText($('uri').textContent))
);
$('clear-log').addEventListener('click', () => ($('log').textContent = ''));
$('network').addEventListener(
    'change',
    guard(async () => {
        state.network = $('network').value;
        setSession(restoreSession());
        await connectChain();
    })
);

function restoreSession() {
    return (
        state.client?.session
            .getAll()
            .find(session => session.namespaces?.polkadot?.chains?.includes(caip2())) ?? null
    );
}

guard(async () => {
    await cryptoWaitReady();
    await wcClient();
    setSession(restoreSession());
    await connectChain();
})();
