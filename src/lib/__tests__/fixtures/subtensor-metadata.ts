import { readFileSync } from 'fs';
import { join } from 'path';
import { gunzipSync } from 'zlib';
import { u8aToHex } from '@polkadot/util';

const fixture = (name: string) => new Uint8Array(gunzipSync(readFileSync(join(__dirname, name))));

/**
 * `state_getMetadata` of the live runtime, spec 479 (Finney and Testnet carried byte-identical
 * metadata on 2026-10-15). Raw bytes, sha256 075ee9614fee27fb…, gzipped. Golden call bytes are
 * pinned against this runtime: a spec change re-captures it, it is never edited by hand.
 */
export function subtensorMetadata479(): Uint8Array {
    return fixture('subtensor-metadata-479.scale.gz');
}

/**
 * `Metadata_metadata_at_version(15)` of the same runtime, exactly as `state_call` returned it
 * at Finney block 9 286 540 — the form the runtime API decoder reads. sha256 faec137a2e7d8e66….
 */
export function subtensorMetadataV15Hex479(): string {
    return u8aToHex(fixture('subtensor-metadata-v15-479.scale.gz'));
}
