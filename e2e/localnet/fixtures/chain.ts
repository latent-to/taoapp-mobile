import {
    blake2AsHex,
    cryptoWaitReady,
    decodeAddress,
    mnemonicToMiniSecret,
    sr25519PairFromSeed,
    sr25519Sign,
    encodeAddress,
    keyExtractSuri,
    keyFromPath,
} from '@polkadot/util-crypto';
import { getDynamicBuilder, getLookupFn, type MetadataLookup } from '@polkadot-api/metadata-builders';
import { merkleizeMetadata } from '@polkadot-api/merkleize-metadata';
import { decAnyMetadata, FixedSizeBinary, unifyMetadata, type UnifiedMetadata } from '@polkadot-api/substrate-bindings';
import { createClient, type SubstrateClient } from '@polkadot-api/substrate-client';
import { getPjsTxHelper, type SignerPayloadJSON } from '@polkadot-api/tx-utils';
import { fromHex, toHex } from '@polkadot-api/utils';
import { getWsProvider } from '@polkadot-api/ws-provider';
import { inspect } from 'node:util';
import { LOCALNET_WS_ENDPOINT } from './config';
import { CHAIN_CALLS, CHAIN_CONSTANTS, CHAIN_PALLETS, CHAIN_STORAGE } from './chain-calls';
import { sleep, withTimeout } from './timeout';

const BLOCK_WAIT_TIMEOUT_MS = 180_000;
const BLOCK_WAIT_POLL_MS = 500;
const PAPI_RPC_TIMEOUT_MS = 15_000;
const PAPI_TX_TIMEOUT_MS = 120_000;
const DEFAULT_ERA_PERIOD = 64;
const MAX_ERA_PERIOD = 65_536;
const ERA_QUANTIZE_SHIFT = 12;
const PREFERRED_METADATA_VERSION = 15;
const METADATA_HASH_DECIMALS = 9;
const METADATA_HASH_TOKEN_SYMBOL = 'TAO';
const BITTENSOR_SIGNED_EXTENSIONS_ALLOWLIST = [
    'CheckNonZeroSender',
    'CheckSpecVersion',
    'CheckTxVersion',
    'CheckGenesis',
    'CheckMortality',
    'CheckNonce',
    'CheckShieldedTxValidity',
    'CheckWeight',
    'ChargeTransactionPayment',
    'SudoTransactionExtension',
    'SubtensorTransactionExtension',
    'DrandPriority',
    'CheckMetadataHash',
] as const;

const RPC_METHODS = {
    author_submitAndWatchExtrinsic: 'author_submitAndWatchExtrinsic',
    author_unwatchExtrinsic: 'author_unwatchExtrinsic',
    chain_getBlock: 'chain_getBlock',
    chain_getBlockHash: 'chain_getBlockHash',
    chain_getFinalizedHead: 'chain_getFinalizedHead',
    chain_getHeader: 'chain_getHeader',
    state_call: 'state_call',
    state_getMetadata: 'state_getMetadata',
    state_getRuntimeVersion: 'state_getRuntimeVersion',
    state_getStorage: 'state_getStorage',
    system_accountNextIndex: 'system_accountNextIndex',
    system_chain: 'system_chain',
} as const;

const TX_STATUS = {
    dropped: 'dropped',
    finalized: 'finalized',
    finalityTimeout: 'finalityTimeout',
    invalid: 'invalid',
    usurped: 'usurped',
} as const;

interface ParsedMetadata {
    raw: Uint8Array;
    rawHex: string;
    unified: UnifiedMetadata;
    lookup: MetadataLookup;
    builder: ReturnType<typeof getDynamicBuilder>;
}

interface VariantDef {
    name: string;
    fields: Array<{ name?: string; type: number }>;
}

interface LookupEntry {
    def: {
        tag: string;
        value: unknown;
    };
    path?: string[];
}

interface SubmitAndWatchResult {
    blockHash: string;
    extrinsicIndex: number;
    txHash: string;
}

type PapiHex = `0x${string}`;

function parseMetadataHex(metadataHex: string): ParsedMetadata {
    const raw = fromHex(metadataHex as PapiHex);
    const decoded = decAnyMetadata(raw);
    const unified = unifyMetadata(decoded);
    const lookup = getLookupFn(unified);
    const builder = getDynamicBuilder(lookup);
    return { raw, rawHex: metadataHex, unified, lookup, builder };
}

function encodeU32LE(value: number): Uint8Array {
    const bytes = new Uint8Array(4);
    bytes[0] = value & 0xff;
    bytes[1] = (value >> 8) & 0xff;
    bytes[2] = (value >> 16) & 0xff;
    bytes[3] = (value >> 24) & 0xff;
    return bytes;
}

function decodeScaleVecU32(hex: string): number[] {
    const bytes = fromHex(hex as PapiHex);
    const mode = bytes[0] & 0x03;
    const length = mode === 0 ? bytes[0] >> 2 : mode === 1 ? ((bytes[1] << 8) | bytes[0]) >> 2 : 0;
    const offset = mode === 0 ? 1 : mode === 1 ? 2 : 4;
    const result: number[] = [];
    for (let i = 0; i < length; i += 1) {
        const idx = offset + i * 4;
        result.push(bytes[idx] | (bytes[idx + 1] << 8) | (bytes[idx + 2] << 16) | (bytes[idx + 3] << 24));
    }
    return result;
}

function normalizeOpaqueMetadata(hex: string): string {
    const magicHex = toHex(encodeU32LE(0x6174656d)).slice(2);
    const idx = hex.indexOf(magicHex);
    if (idx === -1) throw new Error('Invalid metadata: magic number not found.');
    return `0x${hex.slice(idx)}`;
}

async function fetchBestMetadata(client: SubstrateClient): Promise<string> {
    try {
        const versionsHex = (await client.request(RPC_METHODS.state_call, [
            'Metadata_metadata_versions',
            '0x',
        ])) as string;
        const versions = decodeScaleVecU32(versionsHex);
        const eligible = versions.filter((version) => version <= PREFERRED_METADATA_VERSION);
        if (eligible.length === 0) return (await client.request(RPC_METHODS.state_getMetadata, [])) as string;

        const best = Math.max(...eligible);
        const opaqueMetadata = (await client.request(RPC_METHODS.state_call, [
            'Metadata_metadata_at_version',
            toHex(encodeU32LE(best)),
        ])) as string;
        return normalizeOpaqueMetadata(opaqueMetadata);
    } catch {
        return (await client.request(RPC_METHODS.state_getMetadata, [])) as string;
    }
}

function getCallFieldInfo(
    unified: UnifiedMetadata,
    palletName: string,
    callName: string,
): Array<{ name: string; typeId: number }> {
    const pallet = unified.pallets.find((item) => item.name === palletName);
    if (!pallet || pallet.calls == null) return [];

    const lookupId = typeof pallet.calls === 'object' ? (pallet.calls as { type: number }).type : pallet.calls;
    const lookupEntry = unified.lookup[lookupId as number];
    if (!lookupEntry || lookupEntry.def.tag !== 'variant') return [];

    const variants = lookupEntry.def.value as VariantDef[];
    const variant = variants.find((item) => item.name === callName);
    if (!variant) return [];

    return variant.fields
        .filter((field) => field.name != null)
        .map((field) => ({ name: field.name!, typeId: field.type }));
}

function isOptionType(entry: LookupEntry): boolean {
    if (entry.def.tag !== 'variant') return false;
    const variants = entry.def.value as VariantDef[];
    return (
        variants.length === 2 &&
        variants[0].name === 'None' &&
        variants[1].name === 'Some' &&
        (entry.path?.[0] === 'Option' || entry.path?.includes('Option') === true)
    );
}

function resolveCallTypeId(parsed: ParsedMetadata): number {
    const fields = getCallFieldInfo(parsed.unified, 'Utility', 'batch_all');
    const callsField = fields.find((field) => field.name === 'calls');
    if (!callsField) throw new Error('Cannot resolve runtime Call type.');

    const vecType = parsed.unified.lookup[callsField.typeId];
    if (vecType?.def?.tag !== 'sequence') throw new Error('Cannot resolve runtime Call sequence type.');
    return vecType.def.value as number;
}

/** Read PAPI Binary values as hex at the decoding boundary, including nested event/storage fields. */
function plainHex(value: unknown): unknown {
    if (value instanceof Uint8Array) return toHex(value);
    if (value && typeof value === 'object') {
        const binary = value as { asHex?: () => string };
        if (typeof binary.asHex === 'function') return binary.asHex();
        if (Array.isArray(value)) return value.map(plainHex);
        return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, plainHex(field)]));
    }
    return value;
}

function normalizeFieldValue(parsed: ParsedMetadata, typeId: number, value: unknown): unknown {
    if (value === undefined) return undefined;
    const entry = parsed.unified.lookup[typeId] as LookupEntry | undefined;
    if (!entry) return value;

    if (isOptionType(entry)) {
        if (value === null) return undefined;
        const someVariant = (entry.def.value as VariantDef[]).find((variant) => variant.name === 'Some');
        return someVariant?.fields[0] ? normalizeFieldValue(parsed, someVariant.fields[0].type, value) : value;
    }

    if (entry.def.tag === 'variant') {
        const variants = entry.def.value as VariantDef[];
        if (value && typeof value === 'object' && 'type' in value) return value;
        if (typeof value === 'string') {
            const unitVariant = variants.find((variant) => variant.name === value && variant.fields.length === 0);
            if (unitVariant) return { type: value, value: undefined };
            const idVariant = variants.find((variant) => variant.name === 'Id' && variant.fields.length === 1);
            if (idVariant) return { type: 'Id', value };
        }
        if (value instanceof Uint8Array && typeId === resolveCallTypeId(parsed)) {
            return parsed.builder.buildDefinition(typeId).dec(value);
        }
    }

    if (entry.def.tag === 'sequence' && Array.isArray(value)) {
        return value.map((item) => normalizeFieldValue(parsed, entry.def.value as number, item));
    }

    return value;
}

function buildCall(parsed: ParsedMetadata, pallet: string, method: string, args: unknown[]): Uint8Array {
    const { codec, location } = parsed.builder.buildCall(pallet, method);
    const fields = getCallFieldInfo(parsed.unified, pallet, method);
    const namedArgs: Record<string, unknown> = {};
    for (let index = 0; index < fields.length && index < args.length; index += 1) {
        namedArgs[fields[index].name] = normalizeFieldValue(parsed, fields[index].typeId, args[index]);
    }

    const encodedArgs = codec.enc(namedArgs);
    const callData = new Uint8Array(2 + encodedArgs.length);
    callData[0] = location[0];
    callData[1] = location[1];
    callData.set(encodedArgs, 2);
    return callData;
}

function computeMortalEra(period: number, currentBlock: number): string {
    const calPeriod = Math.min(Math.max(2, Math.pow(2, Math.ceil(Math.log2(period)))), MAX_ERA_PERIOD);
    const phase = currentBlock % calPeriod;
    const quantizeFactor = Math.max(calPeriod >> ERA_QUANTIZE_SHIFT, 1);
    const quantizedPhase = (phase / quantizeFactor) * quantizeFactor;
    const trailingZeros = Math.ceil(Math.log2(calPeriod)) - 1;
    const encoded = Math.min(15, Math.max(1, trailingZeros)) + ((quantizedPhase / quantizeFactor) << 4);
    return `0x${(encoded & 0xff).toString(16).padStart(2, '0')}${((encoded >> 8) & 0xff)
        .toString(16)
        .padStart(2, '0')}`;
}

function computeMetadataHash(parsed: ParsedMetadata): string {
    const merkleized = merkleizeMetadata(parsed.raw, {
        decimals: METADATA_HASH_DECIMALS,
        tokenSymbol: METADATA_HASH_TOKEN_SYMBOL,
    });
    return toHex(merkleized.digest());
}

function parseTxStatus(status: unknown): { kind: string; value?: string } {
    if (typeof status === 'string') return { kind: status };
    if (status && typeof status === 'object') {
        const keys = Object.keys(status);
        if (keys.length === 1) return { kind: keys[0], value: (status as Record<string, string>)[keys[0]] };
    }
    return { kind: '' };
}

function toNumber(value: unknown): number {
    return Number(String(value));
}

function toBigInt(value: unknown): bigint {
    return BigInt(String(value));
}

function firstDispatchFailedEvent(
    events: Array<{ extrinsicIndex: number; section: string; method: string; data: unknown }>,
    index: number,
): string | null {
    const failed = events.find(
        (event) => event.extrinsicIndex === index && event.section === 'system' && event.method === 'ExtrinsicFailed',
    );
    return failed ? `${failed.section}.${failed.method}: ${inspect(failed.data, { depth: 5 })}` : null;
}

export interface DevPair {
    publicKey: Uint8Array;
    secretKey: Uint8Array;
    address: string;
    sign(msg: Uint8Array): Uint8Array;
}

export interface ChainProxyRelationship {
    delegate: string;
    proxyType: string;
    delay: number;
}

export interface ChainAccountBalance {
    free: bigint;
    reserved: bigint;
}

export interface ChainMultisigOperation {
    approvals: string[];
    deposit: bigint;
    depositor: string;
    when: { height: number; index: number };
}

export interface ChainProxyAnnouncement {
    callHash: string;
    height: number;
    realAddress: string;
}

export interface ChainProxyAnnouncements {
    deposit: bigint;
    entries: ChainProxyAnnouncement[];
}

export interface ChainExtrinsicMatch {
    blockHash: string;
    blockNumber: number;
    events: Awaited<ReturnType<ChainHarness['extrinsicEvents']>>;
    extrinsicIndex: number;
}

const DEV_PHRASE = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';

/** Reads the netuid the runtime assigned from `subtensorModule.NetworkAdded(netuid, mechid)`. */
function netuidFromNetworkAddedEvent(events: readonly { section: string; method: string; data: unknown }[]): number {
    const added = events.find((event) => event.section === 'subtensorModule' && event.method === 'NetworkAdded');
    if (!added) throw new Error('Subnet registration emitted no NetworkAdded event.');
    const data = added.data as Record<string, unknown> | unknown[];
    const raw = Array.isArray(data) ? data[0] : (data.netuid ?? Object.values(data)[0]);
    const value = typeof raw === 'object' && raw !== null ? (raw as { inner?: unknown }).inner : raw;
    const netuid = Number(value);
    if (!Number.isInteger(netuid) || netuid < 1) {
        throw new Error(`NetworkAdded carried an unusable netuid: ${String(raw)}`);
    }
    return netuid;
}

export class ChainHarness {
    private client: SubstrateClient | null = null;
    private cryptoReady = false;
    private parsed: ParsedMetadata | null = null;
    private chainInfo: { genesisHash: string; specVersion: number; transactionVersion: number } | null = null;

    constructor(readonly wsEndpoint = LOCALNET_WS_ENDPOINT) {}

    async connect(): Promise<SubstrateClient> {
        if (this.client) return this.client;
        await cryptoWaitReady();
        this.client = createClient(getWsProvider(this.wsEndpoint));
        await withTimeout(
            this.client.request(RPC_METHODS.system_chain, []),
            PAPI_RPC_TIMEOUT_MS,
            'PAPI localnet connection',
        );

        const genesisHash = (await this.client.request(RPC_METHODS.chain_getBlockHash, [0])) as string;
        const runtimeVersion = (await this.client.request(RPC_METHODS.state_getRuntimeVersion, [])) as {
            specVersion: number;
            transactionVersion: number;
        };
        const metadataHex = await fetchBestMetadata(this.client);

        this.parsed = parseMetadataHex(metadataHex);
        this.chainInfo = {
            genesisHash,
            specVersion: runtimeVersion.specVersion,
            transactionVersion: runtimeVersion.transactionVersion,
        };
        this.cryptoReady = true;
        return this.client;
    }

    async disconnect(): Promise<void> {
        this.client?.destroy();
        this.client = null;
        this.cryptoReady = false;
        this.parsed = null;
        this.chainInfo = null;
    }

    devPair(name: string): DevPair {
        if (!this.cryptoReady) throw new Error('Chain harness is not connected.');
        const uri = DEV_PHRASE + `//${name.charAt(0).toUpperCase()}${name.slice(1)}`;
        const extracted = keyExtractSuri(uri);
        const mini = mnemonicToMiniSecret(extracted.phrase, extracted.password);
        const root = sr25519PairFromSeed(mini);
        const derived = keyFromPath(root, extracted.path, 'sr25519');
        return {
            publicKey: derived.publicKey,
            secretKey: derived.secretKey,
            address: encodeAddress(derived.publicKey, 42),
            sign: (msg: Uint8Array) => sr25519Sign(msg, derived),
        };
    }
    async blockNumber(): Promise<number> {
        const client = await this.connect();
        const header = (await client.request(RPC_METHODS.chain_getHeader, [])) as { number: string };
        return parseInt(header.number, 16);
    }

    async finalizedBlockNumber(): Promise<number> {
        const client = await this.connect();
        const finalizedHash = (await client.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
        return this.blockNumberAt(finalizedHash);
    }

    async blockNumberAt(blockHash: string): Promise<number> {
        const client = await this.connect();
        const header = (await client.request(RPC_METHODS.chain_getHeader, [blockHash])) as { number: string };
        return parseInt(header.number, 16);
    }
    async waitForBlocks(count: number): Promise<void> {
        const start = await this.blockNumber();
        const deadline = Date.now() + BLOCK_WAIT_TIMEOUT_MS;
        while (Date.now() < deadline) {
            if ((await this.blockNumber()) >= start + count) return;
            await sleep(BLOCK_WAIT_POLL_MS);
        }
        throw new Error(`Timed out waiting for ${count} block(s).`);
    }

    async waitForFinalizedBlock(targetBlock: number): Promise<void> {
        const deadline = Date.now() + BLOCK_WAIT_TIMEOUT_MS;
        while (Date.now() < deadline) {
            if ((await this.finalizedBlockNumber()) >= targetBlock) return;
            await sleep(BLOCK_WAIT_POLL_MS);
        }
        throw new Error(`Timed out waiting for finalized block ${targetBlock}.`);
    }

    async waitForFinalizedBlockHash(blockHash: string): Promise<string> {
        const targetBlock = await this.blockNumberAt(blockHash);
        const client = await this.connect();
        const deadline = Date.now() + BLOCK_WAIT_TIMEOUT_MS;
        while (Date.now() < deadline) {
            if ((await this.finalizedBlockNumber()) >= targetBlock) {
                const finalizedHashAtHeight = (await client.request(RPC_METHODS.chain_getBlockHash, [targetBlock])) as
                    string | null;
                if (finalizedHashAtHeight?.toLowerCase() !== blockHash.toLowerCase()) {
                    throw new Error(`Block ${blockHash} was not finalized at height ${targetBlock}.`);
                }
                return finalizedHashAtHeight;
            }
            await sleep(BLOCK_WAIT_POLL_MS);
        }
        throw new Error(`Timed out waiting for block ${blockHash} to finalize.`);
    }

    async signAndWaitFinalized(signer: DevPair, pallet: string, method: string, args: unknown[]): Promise<string> {
        return (await this.signAndWaitFinalizedWithEvents(signer, pallet, method, args)).txHash;
    }

    /** Same as `signAndWaitFinalized`, but keeps the call's own events for the caller to read. */
    async signAndWaitFinalizedWithEvents(
        signer: DevPair,
        pallet: string,
        method: string,
        args: unknown[],
    ): Promise<{ txHash: string; events: Awaited<ReturnType<ChainHarness['extrinsicEvents']>> }> {
        const payload = await this.buildSignPayload(signer.address, pallet, method, args, true);
        if (!this.parsed) throw new Error('PAPI chain metadata is not loaded.');

        const txData = getPjsTxHelper(this.parsed.rawHex)(payload);
        const signedTx = await txData.createTx(signer.publicKey, 'Sr25519', (input) => signer.sign(input));
        const result = await this.submitAndWatch(toHex(signedTx));
        const events = await this.blockEvents(result.blockHash);
        const dispatchFailed = firstDispatchFailedEvent(events, result.extrinsicIndex);
        if (dispatchFailed) throw new Error(dispatchFailed);
        return {
            txHash: result.txHash,
            events: events.filter((event) => event.extrinsicIndex === result.extrinsicIndex),
        };
    }

    async buildSignPayload(
        address: string,
        pallet: string,
        method: string,
        args: unknown[],
        withSignedTransaction?: boolean,
    ): Promise<SignerPayloadJSON> {
        const client = await this.connect();
        if (!this.parsed || !this.chainInfo) throw new Error('PAPI chain metadata is not loaded.');
        const callData = buildCall(this.parsed, pallet, method, args);
        const nonce = (await client.request(RPC_METHODS.system_accountNextIndex, [address])) as number;
        const blockHash = (await client.request(RPC_METHODS.chain_getFinalizedHead, [])) as string;
        const header = (await client.request(RPC_METHODS.chain_getHeader, [blockHash])) as { number: string };
        const blockNumber = parseInt(header.number, 16);
        return {
            address,
            blockHash: blockHash as PapiHex,
            blockNumber: `0x${blockNumber.toString(16)}`,
            era: computeMortalEra(DEFAULT_ERA_PERIOD, blockNumber) as PapiHex,
            genesisHash: this.chainInfo.genesisHash as PapiHex,
            metadataHash: computeMetadataHash(this.parsed) as PapiHex,
            method: toHex(callData),
            mode: 1,
            nonce: `0x${nonce.toString(16).padStart(8, '0')}`,
            signedExtensions: [...BITTENSOR_SIGNED_EXTENSIONS_ALLOWLIST],
            specVersion: `0x${this.chainInfo.specVersion.toString(16).padStart(8, '0')}`,
            tip: '0x0000000000000000',
            transactionVersion: `0x${this.chainInfo.transactionVersion.toString(16).padStart(8, '0')}`,
            version: 4,
            ...(withSignedTransaction === undefined ? {} : { withSignedTransaction }),
        };
    }

    async accountNonce(address: string): Promise<number> {
        const client = await this.connect();
        return (await client.request(RPC_METHODS.system_accountNextIndex, [address])) as number;
    }

    async blockExtrinsics(blockHash: string): Promise<string[]> {
        const client = await this.connect();
        const blockData = (await client.request(RPC_METHODS.chain_getBlock, [blockHash])) as {
            block: { extrinsics: string[] };
        };
        return blockData.block.extrinsics;
    }
    async extrinsicEvents(blockHash: string, extrinsicIndex: number) {
        return (await this.blockEvents(blockHash)).filter((event) => event.extrinsicIndex === extrinsicIndex);
    }
    async addProxy(
        realAccountName: string,
        delegateAccountName: string,
        proxyType: string,
        delay: number,
    ): Promise<string> {
        const real = this.devPair(realAccountName);
        const delegate = this.devPair(delegateAccountName);
        return this.signAndWaitFinalized(real, CHAIN_PALLETS.proxy, CHAIN_CALLS.addProxy, [
            delegate.address,
            proxyType,
            delay,
        ]);
    }
    async proxyRelationships(realAddress: string): Promise<ChainProxyRelationship[]> {
        const decoded = (await this.storage(CHAIN_PALLETS.proxy, CHAIN_STORAGE.proxies, [realAddress])) as
            [Array<{ delegate: string; proxy_type: { type: string }; delay: number }>, unknown] | undefined;
        return (decoded?.[0] ?? []).map((relationship) => ({
            delegate: relationship.delegate,
            proxyType: relationship.proxy_type.type,
            delay: relationship.delay,
        }));
    }

    async proxyAnnouncements(delegateAddress: string, blockHash?: string): Promise<ChainProxyAnnouncements> {
        const decoded = (await this.storage(
            CHAIN_PALLETS.proxy,
            CHAIN_STORAGE.announcements,
            [delegateAddress],
            blockHash,
        )) as [Array<{ call_hash: string; height: number; real: string }>, unknown] | undefined;
        return {
            entries: (decoded?.[0] ?? []).map((entry) => ({
                callHash: entry.call_hash,
                height: entry.height,
                realAddress: entry.real,
            })),
            deposit: toBigInt(decoded?.[1] ?? 0),
        };
    }

    async announcementDepositForOne(): Promise<bigint> {
        const base = await this.constant(CHAIN_PALLETS.proxy, CHAIN_CONSTANTS.announcementDepositBase);
        const factor = await this.constant(CHAIN_PALLETS.proxy, CHAIN_CONSTANTS.announcementDepositFactor);
        return toBigInt(base) + toBigInt(factor);
    }

    /** Read-only funding constants for the UI-created pure fixture. */
    async pureFundingConstants(): Promise<{ deposit: bigint; existentialDeposit: bigint }> {
        return {
            deposit:
                toBigInt(await this.constant('Proxy', 'ProxyDepositBase')) +
                toBigInt(await this.constant('Proxy', 'ProxyDepositFactor')),
            existentialDeposit: toBigInt(await this.constant('Balances', 'ExistentialDeposit')),
        };
    }
    async addStake(coldkeyAccountName: string, hotkeyAccountName: string, netuid: number, amountRao: bigint) {
        const coldkey = this.devPair(coldkeyAccountName);
        const hotkey = this.devPair(hotkeyAccountName);
        return this.signAndWaitFinalized(coldkey, CHAIN_PALLETS.subtensorModule, CHAIN_CALLS.addStake, [
            hotkey.address,
            netuid,
            amountRao.toString(),
        ]);
    }
    async freeBalance(address: string, blockHash?: string): Promise<bigint> {
        const account = (await this.storage(
            CHAIN_PALLETS.system,
            CHAIN_STORAGE.systemAccount,
            [address],
            blockHash,
        )) as {
            data?: { free?: unknown };
        };
        return toBigInt(account?.data?.free ?? 0);
    }
    async accountBalance(address: string): Promise<ChainAccountBalance> {
        const account = (await this.storage(CHAIN_PALLETS.system, CHAIN_STORAGE.systemAccount, [address])) as {
            data?: { free?: unknown; reserved?: unknown };
        };
        return {
            free: toBigInt(account?.data?.free ?? 0),
            reserved: toBigInt(account?.data?.reserved ?? 0),
        };
    }

    async multisigOperation(multisigAddress: string, callHash: string): Promise<ChainMultisigOperation | null> {
        const operation = (await this.optionalStorage(CHAIN_PALLETS.multisig, CHAIN_STORAGE.multisigs, [
            multisigAddress,
            // A [u8; 32] is encoded from its bytes: `optionalStorage` turns a hex string's throw into "none".
            FixedSizeBinary.fromHex(callHash),
        ])) as
            | {
                  approvals: string[];
                  deposit: unknown;
                  depositor: string;
                  when: { height: number; index: number };
              }
            | undefined;
        if (!operation) return null;
        return {
            approvals: operation.approvals,
            deposit: toBigInt(operation.deposit),
            depositor: operation.depositor,
            when: operation.when,
        };
    }

    /**
     * Opens a multisig operation by its call's hash alone (`approve_as_multi`, no timepoint):
     * the call itself is in no block, so a co-signer's wallet can only get it from the opener.
     * Returns the call's hash.
     */
    async openMultisigByHash(
        signerName: string,
        signatories: readonly string[],
        threshold: number,
        callHex: string,
    ): Promise<string> {
        const signer = this.devPair(signerName);
        const others = signatories
            .filter((address) => address !== signer.address)
            .sort((left, right) => {
                const leftKey = decodeAddress(left);
                const rightKey = decodeAddress(right);
                for (let index = 0; index < leftKey.length; index += 1) {
                    if (leftKey[index] !== rightKey[index]) return leftKey[index] - rightKey[index];
                }
                return 0;
            });
        const callHash = blake2AsHex(callHex, 256);
        await this.signAndWaitFinalized(signer, CHAIN_PALLETS.multisig, CHAIN_CALLS.approveAsMulti, [
            threshold,
            others,
            undefined,
            FixedSizeBinary.fromHex(callHash),
            { ref_time: 0n, proof_size: 0n },
        ]);
        return callHash;
    }

    transferCallData(toAddress: string, amountRao: bigint): string {
        return toHex(
            this.papiCall(CHAIN_PALLETS.balances, CHAIN_CALLS.transferKeepAlive, [toAddress, amountRao.toString()]),
        );
    }

    async createSubnet(ownerName = 'alice', minerName = 'bob'): Promise<number> {
        const owner = this.devPair(ownerName);
        const networkRateLimit = toNumber(
            (await this.optionalStorage(CHAIN_PALLETS.subtensorModule, CHAIN_STORAGE.networkRateLimit)) ?? 0,
        );

        if (networkRateLimit !== 0) {
            const inner = this.papiCall(CHAIN_PALLETS.adminUtils, CHAIN_CALLS.sudoSetNetworkRateLimit, [0]);
            await this.signAndWaitFinalized(owner, CHAIN_PALLETS.sudo, CHAIN_CALLS.sudo, [inner]);
        }

        const registration = await this.signAndWaitFinalizedWithEvents(
            owner,
            CHAIN_PALLETS.subtensorModule,
            CHAIN_CALLS.registerNetwork,
            [owner.address],
        );
        // The runtime picks the netuid itself (`get_next_netuid` starts at 1 and reuses freed
        // slots), so it cannot be derived from TotalNetworks — that counter is only touched by
        // genesis and migrations. Read the number the chain actually assigned.
        const netuid = netuidFromNetworkAddedEvent(registration.events);

        const added = await this.optionalStorage(CHAIN_PALLETS.subtensorModule, CHAIN_STORAGE.networksAdded, [netuid]);
        if (added != null && added !== true) throw new Error(`NetworksAdded(${netuid}) was not true.`);

        const registeredAt =
            toNumber(
                await this.optionalStorage(CHAIN_PALLETS.subtensorModule, CHAIN_STORAGE.networkRegisteredAt, [netuid]),
            ) || (await this.blockNumber());
        await this.activateSubnetWithOwner(owner, netuid, registeredAt);
        await this.registerNeuron(netuid, minerName);
        return netuid;
    }

    async registerNeuron(
        netuid: number,
        coldkeyAccountName: string,
        hotkeyAccountName = coldkeyAccountName,
    ): Promise<void> {
        const coldkey = this.devPair(coldkeyAccountName);
        const hotkey = this.devPair(hotkeyAccountName);
        await this.signAndWaitFinalized(coldkey, CHAIN_PALLETS.subtensorModule, CHAIN_CALLS.burnedRegister, [
            netuid,
            hotkey.address,
        ]);

        const uid = await this.optionalStorage(CHAIN_PALLETS.subtensorModule, CHAIN_STORAGE.uids, [
            netuid,
            hotkey.address,
        ]);
        if (uid == null || uid === '') throw new Error(`${hotkeyAccountName} was not registered on subnet ${netuid}.`);
    }

    private async activateSubnetWithOwner(
        ownerColdkey: DevPair,
        netuid: number,
        activationReferenceBlock: number,
    ): Promise<void> {
        const startDelay = toNumber(
            (await this.optionalConstant(CHAIN_PALLETS.subtensorModule, CHAIN_CONSTANTS.initialStartCallDelay)) ?? 0,
        );
        while ((await this.blockNumber()) - activationReferenceBlock <= startDelay) {
            await this.waitForBlocks(1);
        }

        if (this.hasCall(CHAIN_PALLETS.subtensorModule, CHAIN_CALLS.startCall)) {
            await this.signAndWaitFinalized(ownerColdkey, CHAIN_PALLETS.subtensorModule, CHAIN_CALLS.startCall, [
                netuid,
            ]);
        }
    }

    private async submitAndWatch(signedTxHex: string): Promise<SubmitAndWatchResult> {
        const client = await this.connect();
        let cancelWatch: () => void = () => {};
        const txHash = toHex(fromHex(signedTxHex as PapiHex));

        const inclusion = new Promise<SubmitAndWatchResult>((resolve, reject) => {
            let settled = false;
            let subscriptionId: string | null = null;
            let unsubLocal: (() => void) | null = null;

            const unwatch = () => {
                if (unsubLocal) {
                    unsubLocal();
                    unsubLocal = null;
                }
                if (subscriptionId !== null) {
                    const id = subscriptionId;
                    subscriptionId = null;
                    client.request(RPC_METHODS.author_unwatchExtrinsic, [id]).catch(() => undefined);
                }
            };

            cancelWatch = () => {
                if (settled) return;
                settled = true;
                unwatch();
            };

            const fail = (err: Error) => {
                if (settled) return;
                settled = true;
                unwatch();
                reject(err);
            };

            const resolveFinalized = async (blockHash: string) => {
                try {
                    const blockData = (await client.request(RPC_METHODS.chain_getBlock, [blockHash])) as {
                        block: { extrinsics: string[] };
                    };
                    const extrinsicIndex = blockData.block.extrinsics.findIndex((item) => item === signedTxHex);
                    if (extrinsicIndex < 0) {
                        fail(new Error('Finalized block did not contain submitted extrinsic.'));
                        return;
                    }
                    settled = true;
                    unwatch();
                    resolve({ blockHash, extrinsicIndex, txHash });
                } catch (err) {
                    fail(err instanceof Error ? err : new Error(String(err)));
                }
            };

            client._request(RPC_METHODS.author_submitAndWatchExtrinsic, [signedTxHex], {
                onSuccess: (subId: unknown, followSubscription: unknown) => {
                    subscriptionId = String(subId);
                    unsubLocal = (
                        followSubscription as (
                            id: string,
                            cb: { next: (data: unknown) => void; error: (err: Error) => void },
                        ) => () => void
                    )(subscriptionId, {
                        next: (status) => {
                            const { kind, value } = parseTxStatus(status);
                            if (kind === TX_STATUS.finalized && value) void resolveFinalized(value);
                            if (
                                kind === TX_STATUS.invalid ||
                                kind === TX_STATUS.dropped ||
                                kind === TX_STATUS.usurped
                            ) {
                                fail(new Error(`Transaction ${kind}.`));
                            }
                            if (kind === TX_STATUS.finalityTimeout) fail(new Error('Transaction finality timeout.'));
                        },
                        error: fail,
                    });
                    if (settled) unwatch();
                },
                onError: fail,
            });
        });

        try {
            return await withTimeout(inclusion, PAPI_TX_TIMEOUT_MS, 'PAPI transaction finalization');
        } catch (err) {
            cancelWatch();
            throw err;
        }
    }

    private papiCall(pallet: string, method: string, args: unknown[]): Uint8Array {
        if (!this.parsed) throw new Error('PAPI chain metadata is not loaded.');
        return buildCall(this.parsed, pallet, method, args);
    }

    private hasCall(pallet: string, method: string): boolean {
        if (!this.parsed) throw new Error('PAPI chain metadata is not loaded.');
        return getCallFieldInfo(this.parsed.unified, pallet, method).length > 0;
    }

    private async storage(pallet: string, entry: string, keys: unknown[] = [], blockHash?: string): Promise<unknown> {
        const client = await this.connect();
        if (!this.parsed) throw new Error('PAPI chain metadata is not loaded.');
        const storageEntry = this.parsed.builder.buildStorage(pallet, entry);
        const storageKey = keys.length ? storageEntry.keys.enc(...keys) : storageEntry.keys.enc();
        const resultHex = (await client.request(RPC_METHODS.state_getStorage, [
            storageKey,
            ...(blockHash ? [blockHash] : []),
        ])) as string | null;
        if (resultHex == null) return plainHex(storageEntry.fallback);
        return plainHex(storageEntry.value.dec(fromHex(resultHex as PapiHex)));
    }

    private async optionalStorage(
        pallet: string,
        entry: string,
        keys: unknown[] = [],
        blockHash?: string,
    ): Promise<unknown | undefined> {
        try {
            return await this.storage(pallet, entry, keys, blockHash);
        } catch {
            return undefined;
        }
    }

    private async optionalConstant(pallet: string, name: string): Promise<unknown | undefined> {
        await this.connect();
        if (!this.parsed) throw new Error('PAPI chain metadata is not loaded.');
        try {
            const codec = this.parsed.builder.buildConstant(pallet, name);
            const constMeta = this.parsed.unified.pallets
                .find((item) => item.name === pallet)
                ?.constants?.find((item) => item.name === name);
            return constMeta ? codec.dec(constMeta.value) : undefined;
        } catch {
            return undefined;
        }
    }

    private async constant(pallet: string, name: string): Promise<unknown> {
        const value = await this.optionalConstant(pallet, name);
        if (value === undefined) throw new Error(`Runtime constant ${pallet}.${name} is unavailable.`);
        return value;
    }

    private async blockEvents(
        blockHash: string,
    ): Promise<Array<{ extrinsicIndex: number; section: string; method: string; data: unknown }>> {
        const client = await this.connect();
        if (!this.parsed) throw new Error('PAPI chain metadata is not loaded.');
        const storageEntry = this.parsed.builder.buildStorage('System', 'Events');
        const storageKey = storageEntry.keys.enc();
        const resultHex = (await client.request(RPC_METHODS.state_getStorage, [storageKey, blockHash])) as
            string | null;
        if (!resultHex) return [];

        const records = storageEntry.value.dec(fromHex(resultHex as PapiHex)) as Array<{
            phase: { type: string; value?: number };
            event: { type: string; value: { type: string; value?: unknown } };
        }>;
        return records.map((record) => ({
            extrinsicIndex: record.phase.type === 'ApplyExtrinsic' ? (record.phase.value ?? -1) : -1,
            section: record.event.type.charAt(0).toLowerCase() + record.event.type.slice(1),
            method: record.event.value.type,
            data: plainHex(record.event.value.value),
        }));
    }
}
