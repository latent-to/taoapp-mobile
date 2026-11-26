# Connecting your site to TAOApp Mobile

TAOApp Mobile is a self-custodial Bittensor wallet. A website connects to it over
**WalletConnect v2**, namespace **`polkadot`**, and asks it to sign messages and transactions.
The key never leaves the phone. Every request is shown to the user, decoded from the chain's
own metadata, and needs their confirmation: a swipe, then the biometrics or PIN their App Lock
asks for before signing (or, on a Ledger, the device's own approval).

This page is everything a site needs: networks, methods, payloads, answers and errors.

## Requirements

- A WalletConnect project id from [dashboard.walletconnect.com](https://dashboard.walletconnect.com),
  with your site's origin in its allowlist.
- Register and verify your domain for **Verify** in the same dashboard. TAOApp shows a site's
  address only as WalletConnect Verify confirms it. An unverified site is shown as
  "Address not confirmed", and TAOApp does not sign a sign-in message for it.
- `@walletconnect/sign-client` 2.x, or anything built on it.

## Networks

The session is for one Bittensor network. TAOApp approves only the one it is on. A request for a
network TAOApp is not on — sent while it is there, or still waiting when the user switches — is
refused with `5100` (`UNSUPPORTED_CHAINS`). One whose sheet is open when the user switches, or that
is being signed, is answered by that sheet: rejected by the user, or refused (`4000`) as for a
different network.

| Network          | CAIP-2 chain id                             | Genesis hash                                                         |
| ---------------- | ------------------------------------------- | -------------------------------------------------------------------- |
| Finney (mainnet) | `polkadot:2f0555cc76fc2840a25a6ea3b9637146` | `0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03` |
| Testnet          | `polkadot:8f9cf856bf558a14440e75569c9e5859` | `0x8f9cf856bf558a14440e75569c9e58594757048d7b3a84b5d25f6bd978263105` |

The chain id is `polkadot:` followed by the first 32 hex characters of the genesis hash. Derive
it from the genesis of the node you are connected to, not from a constant, so a site on
Testnet asks for Testnet.

Accounts come as CAIP-10: `polkadot:<chain id>:<ss58 address>`, SS58 prefix 42.

**A custom node.** TAOApp may be on a node of the user's own. Its chain id is built the same way,
from the genesis TAOApp verified on that node, so a site asks for it like any other chain. A
node carrying Finney's or Testnet's genesis is that network's chain: its chain id is the
network's. TAOApp serves sites on such a node only once it has proven the node is on that
network's own chain — its block at the same height is the network's, and it is at most 100
blocks behind. A node not proven connects no site: TAOApp leaves a proposal unanswered while it
is on that node, so the proposal expires, and refuses with `5100` (`UNSUPPORTED_CHAINS`) a request on a
session approved before — whether it arrives there or was still waiting when the user moved to
that node. A proven node serves the sessions of its network's chain as the network does. A node
with a genesis of its own connects sites on its own chain. A node that comes back with another
genesis is another network: the sessions approved on the genesis it had end
(`session_delete`) — they never move to the new one. A session is bound to a genesis, not to a
node, so on any custom node the sessions of every other custom genesis end; Finney's and
Testnet's never do.

## Connect

```ts
import SignClient from '@walletconnect/sign-client';

const client = await SignClient.init({
    projectId: '<your project id>',
    metadata: {
        name: 'My dApp',
        description: '…',
        url: 'https://my-dapp.example', // must be the origin the page is served from
        icons: ['https://my-dapp.example/icon.png'], // https only
    },
});

const chainId = `polkadot:${genesisHash.slice(2, 34)}`;

const { uri, approval } = await client.connect({
    optionalNamespaces: {
        polkadot: {
            chains: [chainId],
            methods: ['polkadot_signTransaction', 'polkadot_signMessage'],
            events: ['accountsChanged', 'chainChanged', 'taoapp_accountNamesChanged'],
        },
    },
});

const deepLink = `https://wallet.tao.app/wc?uri=${encodeURIComponent(uri)}`;

// Desktop: render `deepLink` as a QR code. The phone's own camera opens TAOApp with it, and
//          TAOApp's scanner (More → Connect to site) takes it too, as it takes a bare `uri`.
// Phone:   open the app with `${deepLink}&from=browser`: after approving, TAOApp tells the
//          user to go back to their browser. Never put `from=browser` in the QR code.

const session = await approval();
const accounts = session.namespaces.polkadot.accounts.map(account => account.split(':')[2]);
```

`https://wallet.tao.app/wc?…` is a Universal Link (iOS) and an App Link (Android): with
TAOApp installed, the phone opens it without asking; without it, the browser opens
wallet.tao.app, which says how to get the app. `taoapp://wc?uri=…` works the same way inside
the app, but the browser asks before opening it and has nothing to show when TAOApp is
missing.

TAOApp refuses a proposal that **requires** anything else: another namespace or another chain
(`5100`), methods other than the two above (`5101`), or events other than the three above
(`5102`). It also refuses one that does not list the chain it is on (`5100`). List extras as
optional, not required. The user sees why, and the refusal is sent when they close it.

On a phone, the user returns to the browser by themselves after approving (iOS shows "◀ Safari"
in the corner): an app cannot switch back on its own, and WalletConnect's Link Mode exists for
EVM chains only. With `from=browser` in the link, TAOApp says so after each approval for that
site.

### Account names

WalletConnect's `polkadot` namespace carries addresses only. TAOApp adds the names the user
gave the accounts in its own session property:

```ts
const names: Record<string, string> = JSON.parse(
    session.sessionProperties?.taoapp_accountNames ?? '{}'
); // { "5Dcd…": "Main", … }
```

When the user renames an account, TAOApp sends the session event
`taoapp_accountNamesChanged` with the same JSON for the session's accounts:

```ts
client.on('session_event', ({ topic, params }) => {
    if (params.event.name === 'taoapp_accountNamesChanged') {
        names = JSON.parse(params.event.data);
    }
});
```

The event is sent only to sessions that list it, so connect with
`events: ['accountsChanged', 'chainChanged', 'taoapp_accountNamesChanged']`. A removed account
leaves the session (`accountsChanged`): use the namespace's `accounts` as the list, and the
names only as labels.

## Sign a transaction — `polkadot_signTransaction`

```ts
const result = await client.request({
    topic: session.topic,
    chainId,
    request: {
        method: 'polkadot_signTransaction',
        params: { address, transactionPayload }, // SignerPayloadJSON
    },
});
// result: { signature: '0x01…', signedTransaction?: '0x…' }
```

`transactionPayload` is polkadot.js `SignerPayloadJSON`, exactly as `SignerPayload.toPayload()`
produces it.

- `signature` is a **MultiSignature**: the type byte (`0x01` sr25519, `0x00` ed25519) and the
  64-byte signature. Pass it to `extrinsic.addSignature(address, signature, payload)`.
- `signedTransaction`, the whole signed extrinsic, comes back when the payload has
  `withSignedTransaction: true`.

With polkadot.js, wrap the two methods as a `Signer` and nothing else changes:

```ts
const signer = {
    signPayload: async payload => ({
        id: Date.now(),
        ...(await request('polkadot_signTransaction', {
            address: payload.address,
            transactionPayload: payload,
        })),
    }),
    signRaw: async ({ address, data }) => ({
        id: Date.now(),
        ...(await request('polkadot_signMessage', { address, message: data, data, type: 'bytes' })),
    }),
};

await tx.signAsync(address, { signer, era: 64, withSignedTransaction: true });
```

### What TAOApp signs

A payload that fails any of these is never offered for signing. The user sees why, and the
refusal reaches you as error `4000` (see [Errors](#errors)) when they close it; a request they
leave open ends at its WalletConnect expiry.

| Field                               | Rule                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `address`                           | One of the session's accounts, and the same in `params.address` and in the payload. An account without its key in TAOApp signs through another account: see [Routed accounts](#routed-accounts).                                                                                                                                                                                                 |
| `genesisHash`                       | The network the session is for, and the one TAOApp is on.                                                                                                                                                                                                                                                                                                                                        |
| `specVersion`, `transactionVersion` | The runtime running now. Build the payload right before asking.                                                                                                                                                                                                                                                                                                                                  |
| `era`                               | Mortal. Immortal transactions are never signed.                                                                                                                                                                                                                                                                                                                                                  |
| `blockHash`, `blockNumber`          | A canonical block where the era says the transaction was born.                                                                                                                                                                                                                                                                                                                                   |
| `signedExtensions`                  | Subtensor's 13, in the runtime's order — what polkadot.js sends for this chain.                                                                                                                                                                                                                                                                                                                  |
| `mode`, `metadataHash`              | `mode` 0 (or absent), no `metadataHash`. Metadata-hash (mode 1) payloads are not accepted from sites. For a Ledger account the device signs only its own metadata digest, so the transaction is rebuilt as mode 1 (same call, nonce, era, tip) and answered as `signedTransaction` — `withSignedTransaction: true` is required, or the request is refused (see [Not supported](#not-supported)). |
| `assetId`                           | Absent or null.                                                                                                                                                                                                                                                                                                                                                                                  |
| `version`                           | 4.                                                                                                                                                                                                                                                                                                                                                                                               |

**Time.** Approving takes a person: the phone shows a countdown to the era's end and signs
nothing once fewer than 15 seconds are left. Use an era of **at least 32 blocks** (about 6½
minutes), fetch the `blockHash` right before each request, and give your own request time-out at
least as long as the era. An answer through a [route](#routed-accounts) is signed with a fresh
era, so there the countdown is to your request's own WalletConnect expiry (`expiry` in
`client.request`): nothing is signed or started once fewer than 15 seconds of it are left.

**MEV Shield.** Tested end to end from the phone on Testnet (`tools/wc-test-dapp`, section 5):

- _Via relay_ is the one to offer by default: one approval (the call batched with the relay's
  fee), and the relay signs and pays the wrapper.
- _Direct_ takes two approvals: the inner transaction (nonce n+1), then
  `MevShield.submit_encrypted` (nonce n, era ≤ 8 — the runtime refuses longer). Read
  `NextKey` and `NextKeyExpiresAt` right before asking for the wrapper, and hold the signed
  wrapper until the block before the one the key opens in; a wrapper that lands later is
  charged and its inner transaction never runs.
- Give the inner transaction an era of **32**, not the 16 an in-app signer uses: a person
  approves it, and an inner transaction born before a slow first approval can die in the
  very block its wrapper lands in.

**What the user sees.** The call is decoded from the chain's metadata, with the calls inside
batches and proxies listed under their wrapper, TAO and alpha amounts in units, each account by
its name in TAOApp or else its short address, and hashes and bytes shortened; a tap copies the
whole value.

- **A call TAOApp cannot read is refused** (`4000`). The call is read against the chain's own
  metadata, so a valid call always reads; one that does not is garbage, or nested more than 32
  levels deep to hide what it does.
- **Calls that can cost the account are marked in red**, wherever they are nested. They can
  still be signed.
    - A coldkey swap: `swap_coldkey`, `schedule_swap_coldkey`, `announce_coldkey_swap`,
      `announce_coldkey_swap_v2`, `swap_coldkey_announced`.
    - Control given away: `add_proxy`, `create_pure`, `as_derivative`.
    - `kill_pure`, which destroys a pure proxy and what it holds.
    - `remove_proxies` and `remove_proxy`, which remove the account's proxies.
    - `set_real_pays_fee`, which changes who pays a proxy's fees.
    - `cancel_as_multi`, which cancels a multisig operation.
    - `transfer_all`.
    - A call approved by its hash, so what it does is not shown: `Proxy.announce`,
      `Multisig.approve_as_multi`.
    - A Subtensor EVM contract call: `EVM.call`, `EVM.create`, `EVM.create2`.

## Routed accounts

An account can be in TAOApp without its key: a cold wallet, a pure proxy or a multisig, reached
through a proxy or a multisig whose key **is** on the phone. TAOApp signs for it **through that
route**: the key on the phone signs a transaction that carries yours — `Proxy.proxy(real, …,
your call)`, nested, or `Multisig.as_multi_threshold_1(…, your call)`, possibly inside a one-item
`Utility.batch` — with its own nonce, a fresh mortal era (your payload's period, 16 to 64
blocks; an immortal payload is refused, as everywhere) and tip 0. Your payload's nonce, era and
tip for the account are not used.

Such an answer has **another signer and another call** than your payload. Every site sees these
accounts like any other; what decides each request is the **standard** polkadot.js option
`withSignedTransaction: true` in your signing call (polkadot.js api ≥ 10.10 carries it in the
payload and accepts the `signedTransaction` that comes back). There is nothing TAOApp-specific
to declare:

- A request **with** the option: TAOApp signs through the route and answers
  `{ signature, signedTransaction }` — or `4002 Started in TAOApp` for a route that waits.
- A request **without** it: the account cannot answer with your payload's signer and bytes, so
  the request is refused in words that say exactly that (see the error table). Your fee and
  balance pre-checks do not apply to these accounts — the fee is paid by the key on the phone,
  or by the account when it agreed to pay its proxy's fees — and MEV Shield cannot cover them.

The same option opens a door the other way: a request carrying `withSignedTransaction: true`
for an account **whose key is on the phone** may be answered through a route by the person's
explicit choice — the same `{signature, signedTransaction}` with another signer and another
call, or `4002` for a route that waits. The default stays the account's own key and your
payload as built; without the option, a key account always signs your bytes.

### What to do with the answer

The answer is `{ signature, signedTransaction }`; `withSignedTransaction: true` is required
(without it the request is refused: "This account signs through another account, and this
site did not ask to get the signed transaction back (withSignedTransaction)."). **Send
`signedTransaction` as it is and follow its own hash.** With polkadot.js neither
`signAsync` nor `signAndSend` does that for you: `signAsync` keeps your payload's call and
address with the phone's signature (an invalid transaction), and `signAndSend` sends the right
bytes but follows `tx.hash` — the hash of a transaction that never exists — so it finds no
events and reports no error.

```ts
let bytes: string | undefined;
const capture = {
    signPayload: async (payload: SignerPayloadJSON) => {
        const result = await signer.signPayload(payload); // the WalletConnect request
        bytes = result.signedTransaction;
        return result;
    },
};
// A route that waits rejects with code 4002 (started in TAOApp): not an error, nothing to send.
await tx.signAsync(address, { signer: capture, withSignedTransaction: true, era: 32 });
const sent = bytes ? api.tx(bytes) : tx; // the bytes TAOApp signed, or your own
const unsub = await sent.send(({ status, events, dispatchError }) => {
    // `sent.hash` is the transaction's hash; `events` are its own.
});
```

Check the bytes before you send them: the call they carry must be exactly yours, run for the
address you asked for (follow `Proxy.proxy`'s `real`, a threshold-1 multisig's derived address,
a one-item batch), and nothing else.

**Read the inner result.** `Proxy.proxy` and `Utility.batch` succeed even when the call inside
fails: the outcome is in `Proxy.ProxyExecuted { result }` (and `Utility.BatchInterrupted`) among
the transaction's own events. A threshold-1 multisig fails the whole transaction when its call
does. Safe mode filters `Proxy` and `Utility` calls (the fee is still charged).

**What the bytes reveal.** The signer (the key on the phone) and, for a multisig, its
co-signatories. Once sent they are public on chain anyway.

**They stay valid until their era ends,** whatever happens to the session. TAOApp holds the
signing key for that long, so if you do not send them, the account waits until they expire.

### A route that waits

Through a multisig of two or more, or a proxy with a delay, nothing can be signed and returned
while you wait. TAOApp offers to start it on the phone — open the operation or announce the
call — and answers code **`4002`** with the message "Started in TAOApp. Follow it in Pending."
and, in `data`, the hash of the transaction it sent and the blocks it may land in
([`4002`](#4002--started-in-taoapp)). It is sent once the phone has handed the transaction to
the network, without waiting for it to land. It is not a signature and not your call's success:
send nothing, do not ask again, and follow the hash on chain to learn whether the first step
went in. Only a call that is safe to run late is started
this way — one that moves no price, or carries a real price limit (not 0, not the u64 maximum;
otherwise taken as you set it — a limit far from the price guards nothing)
with `allow_partial: false`. A trade without one is refused: "A transaction that waits must keep
its price limit and fill whole." Anything this rule cannot judge — your own multi-step calls
(`Proxy.announce`, `Multisig.approve_as_multi`, …), a call carried by a container other than a
batch, a proxy or a threshold-1 multisig, an EVM call, a stake or alpha call it does not know,
a lock (`lock_stake`, `move_lock`, `set_perpetual_lock`) — is refused: "This transaction cannot
wait for approvals or a delay."

Starting checks the fees and deposits due for this signature. A fee or deposit due only when
the carried call runs may instead show an estimated top-up for the named account in Transaction
details; that account must be funded before execution. This preparation-cost estimate does not
include arbitrary site-supplied call amounts.

### MEV Shield

MEV Shield cannot protect a routed account. Mark the inner transaction of a shielded flow with
`shield: true` beside `address` and `transactionPayload`:

```ts
request: { method: 'polkadot_signTransaction',
           params: { address, transactionPayload, shield: true } }
```

TAOApp then refuses at once, before anything is signed: "This account signs through another
account, so MEV Shield cannot protect it. Turn off MEV Shield and try again." A
`MevShield.submit_encrypted` for a routed account gets the same answer.

### Control of a routed account

A call that could cost a routed account its control — `Proxy.remove_proxies`, `Proxy.kill_pure`,
or `Proxy.remove_proxy` of an `Any` proxy, anywhere in your call — is refused for every routed
account, a multisig included (another signatory would run it unchecked): "Removing this account’s proxies,
or the account itself, is done in TAOApp, where it is checked first."

### Not for routed accounts

`polkadot_signMessage` and sign-in: refused ("This account signs through another account, which
cannot sign a message or a sign-in for it."). Log in with an account whose key is in TAOApp.

## Sign a message — `polkadot_signMessage`

```ts
const { signature } = await client.request({
    topic: session.topic,
    chainId,
    request: {
        method: 'polkadot_signMessage',
        params: { address, message: hexOrText, data: hexOrText, type: 'bytes' },
    },
});
```

- TAOApp reads `message` (as Nova and SubWallet do) or `data` (as the specification does).
  Sending both is the safe choice. When both are given, `message` is the one signed and
  `data` is ignored, so send the same value in each.
- The value may be hex (`0x…`) or plain text.
- The signature is the bare 64 bytes, over the message wrapped in `<Bytes>…</Bytes>`, the
  same as polkadot.js `signRaw`. A wrapped message can never be a transaction, so a message
  signature cannot be used as a transaction signature.
- `signatureVerify(message, signature, address)` from `@polkadot/util-crypto` accepts it as is.

TAOApp refuses these with code `4000` when the user closes the screen that says why, and signs
nothing:

- a message already wrapped twice (`<Bytes><Bytes>…</Bytes></Bytes>`) or carrying the
  Ethereum prefix (`\x19Ethereum Signed Message:`) — send it once wrapped, or not at all;
- a message that says _wants you to sign in with_ but cannot be read as a sign-in: not on
  its first line, in other capitals, with other spacing (a no-break space, two spaces) or
  invisible characters inside the words, or around bytes that are not text;
- a sign-in whose address line is not the account asked to sign it;
- a sign-in from a site Verify could not confirm, or for another site's domain (see
  [Sign-in](#sign-in)).

### Sign-in

To log a user in, have them sign a **Sign-In With Substrate** message (EIP-4361's format):

```
my-dapp.example wants you to sign in with your Substrate account:
5Dcdnzwe316d2tnReWmta1PuiQMeyDJUvrRYnZoMCVtNUbr6

Sign in to My dApp

URI: https://my-dapp.example
Version: 1.0.0
Chain ID: polkadot:2f0555cc76fc2840a25a6ea3b9637146
Nonce: 8f2c91d04a7e4b1c
Issued At: 2026-10-07T18:00:00.000Z
Expiration Time: 2026-10-07T18:05:00.000Z
```

TAOApp recognises the format and shows which site the sign-in is for and until when, then the
whole message. It **signs a sign-in only for a site Verify confirmed, and only when the
message's domain is that site's**, and only for the account on its address line — a sign-in
from an unconfirmed site, for another domain or for another account is refused with code
`4000`. See [Requirements](#requirements).

On your server:

- issue the nonce;
- accept it once;
- check the domain, URI, chain id and the time window;
- then verify the signature.

[`@talismn/siws`](https://github.com/TalismanSociety/siws) builds and parses these messages.

## Errors

A request has one answer: its result, or one JSON-RPC error `{ code, message, data? }`. With
WalletConnect's `SignClient`, `client.request` rejects with that object as it is, `data`
included. Codes `5000`–`6000` are WalletConnect's own (`getSdkError`); `4000`–`4002` are
TAOApp's, outside JSON-RPC's reserved range so the message reaches you unchanged.

Each code falls in one of three classes. Read the class first, then the code.

| Class             | Codes                                 | Nothing signed or sent               | What you do                                               |
| ----------------- | ------------------------------------- | ------------------------------------ | --------------------------------------------------------- |
| Refused           | `5000`, `5100`–`5102`, `4000`, `4001` | Yes                                  | Show why; the user may try again once the reason is gone. |
| Session ended     | `6000`                                | —                                    | Drop the session; connect again to go on.                 |
| Started in TAOApp | `4002`                                | **No: the phone sent a transaction** | Never send or ask again; follow it on chain by its hash.  |

| Code   | Class             | Answers                                                         | When                                                                                                                                                                                   | Message                                                                                                                        |
| ------ | ----------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `5000` | Refused           | a proposal or a request                                         | The user rejected the connection or the request.                                                                                                                                       | `User rejected.`                                                                                                               |
| `5100` | Refused           | a proposal or a request                                         | The proposal requires another namespace or another chain, or does not list the chain TAOApp is on; the request is for a network TAOApp is not on, or for a node that connects no site. | `Unsupported chains.` for a proposal; for a request, `TAOApp is on a different network. Switch networks in the app and retry.` |
| `5101` | Refused           | a proposal                                                      | The proposal requires a method TAOApp does not have.                                                                                                                                   | `Unsupported methods.`                                                                                                         |
| `5102` | Refused           | a proposal                                                      | The proposal requires an event TAOApp does not send.                                                                                                                                   | `Unsupported events.`                                                                                                          |
| `6000` | Session ended     | `session_delete`'s reason                                       | The user ended the session, removed its last account or deleted the wallet data, or the custom network it was for changed genesis. Not an answer to a request.                         | `User disconnected.`                                                                                                           |
| `4000` | Refused           | a request                                                       | Refused for what it is: wrong network, expired era, unconnected account, unsupported field, a routed account's refusal.                                                                | The reason, in words for the user.                                                                                             |
| `4001` | Refused           | a request                                                       | The method is not supported, or the session is not one where TAOApp is the wallet.                                                                                                     | `<method> is not supported` / `This session does not sign`                                                                     |
| `4002` | Started in TAOApp | a `polkadot_signTransaction` with `withSignedTransaction: true` | Not signed for you: TAOApp sent the first step of a [route that waits](#a-route-that-waits) itself.                                                                                    | `Started in TAOApp. Follow it in Pending.`                                                                                     |

TAOApp itself sends no other code; the WalletConnect SDK may still reject a request on its own.
Treat any code missing from this table as refused.

### `4000` — refused

Show the message to the user: it says what to change. A routed account's refusal says only
what the site can act on (a missing `withSignedTransaction`, MEV Shield, a price limit, a call
that cannot wait, the account's control, a runtime change, a busy account); anything else reads
"Declined in TAOApp.". Messages you may match, word for word:

- runtime change: "The chain runtime changed. Ask the site for a fresh transaction.";
- busy account: "TAOApp is still waiting on an earlier transaction for this account. Try again in
  a few minutes.";
- era too short: "Too late to sign: the transaction would expire. Ask the site again.".

### `4002` — started in TAOApp

The phone did not sign your payload: it signed and sent a transaction of its own, the first step
of a route that waits (it opens or approves a multisig operation, or announces the call for a
delayed proxy). The answer is sent once that transaction has left the phone, before it lands.
Your call has **not** run yet: it runs once the other signatories approve or the delay passes,
and the user follows that in TAOApp's Pending.

`data`:

| Field             | Type   | Meaning                                                                       |
| ----------------- | ------ | ----------------------------------------------------------------------------- |
| `reason`          | string | Always `'started-in-app'`.                                                    |
| `extrinsicHash`   | hex    | The hash of the transaction the phone sent.                                   |
| `firstValidBlock` | number | The first block it can be included in.                                        |
| `lastValidBlock`  | number | The last block it can be included in (inclusive); after it, it never will be. |

An older TAOApp sends `reason` alone: you cannot follow it, so say where it went (the message)
and stop.

What to do:

1. Do not send anything, do not sign again, do not ask again, and do not run a next step that
   needs your call to have run (save a proxy, mark an authorisation done).
2. Find the transaction by `extrinsicHash` in blocks `firstValidBlock`…`lastValidBlock`, and read
   its events once its block is finalized — the same reading as any routed answer
   ([What to do with the answer](#what-to-do-with-the-answer)):
    - `System.ExtrinsicFailed`, or a failed inner result (`Proxy.ProxyExecuted`,
      `Multisig.MultisigExecuted`, `Utility.BatchInterrupted`, `Utility.ItemFailed`): the start
      failed. Show the reason; nothing waits in TAOApp.
    - `System.ExtrinsicSuccess` with no failure inside: the first step went in
      (`Multisig.NewMultisig`, `Multisig.MultisigApproval`, `Proxy.Announced`). Tell the user it
      was started and is followed in TAOApp's Pending.
    - Not found: say so, and that TAOApp follows it in Pending. How long you look is yours;
      `lastValidBlock` is the last block it can still be included in.

```ts
try {
    await request('polkadot_signTransaction', { address, transactionPayload });
} catch (error) {
    if (error.code === 4002 && typeof error.data?.extrinsicHash === 'string') {
        const { extrinsicHash, firstValidBlock, lastValidBlock } = error.data;
        // Look for extrinsicHash in firstValidBlock…lastValidBlock, read its events when
        // finalized; never send or ask again.
    }
    throw error;
}
```

## Sessions

- A session lasts as long as WalletConnect keeps it: 7 days from approval. TAOApp does not
  extend it; connect again when it ends. The user can end it sooner in TAOApp
  (More → Connect to site → Connected sites); you receive `session_delete`.
- When the user removes an account from the device, or takes it back from the site in
  Connected sites, TAOApp drops it from the session and emits `accountsChanged` with the
  accounts left; one given to the site there is added the same way. A session with none left is
  ended.
- Deleting all wallet data on the device ends every session first, before any key is deleted
  (2026-11-06); you receive `session_delete`. The ending is bounded in time: if
  WalletConnect does not answer, the deletion goes on.
- Requests sent while the app is closed wait in WalletConnect's relay until their expiry and
  appear when the user opens TAOApp. Tell the user to open the app.

## Not supported

- A network TAOApp is not on: a session is approved only for the chain the app is on now.
- The EVM namespace (`eip155`): EVM accounts, EVM signatures, bridges. A Substrate
  transaction carrying an `EVM` call is signed, marked in red.
- Metadata-hash (`CheckMetadataHash` mode 1) payloads from sites. For a Ledger account the
  wallet rebuilds the mode-0 request as mode 1 with its own digest and answers with
  `signedTransaction`; a Ledger request without `withSignedTransaction: true` is refused with
  code `4000`: "A Ledger signs with its own metadata proof, so the signed transaction differs
  from the site’s bytes: the site must ask to get it back (withSignedTransaction).".
- Keeping the dev accounts (Alice, Bob, Charlie, Dave, Eve) from sites. This differs from the
  TAO.app extension, which never offers one to a site. Developer mode shows them on any chain
  verified not to be Finney's, and where sites can connect TAOApp offers the shown ones like
  any other account. A session holds one while it is shown, and while a new chain is still
  being checked (nothing is signed with it until the check ends). Hidden, it leaves the session
  as a removed account does, and a request naming it is refused with code `4000`, as for an
  account the session does not have.
- One-Click Auth (`wc_sessionAuthenticate`): WalletConnect offers it for EVM only. Connect, then
  sign in with `polkadot_signMessage`.

## Try it

`tools/wc-test-dapp` in this repository is a one-page site that does all of the above against
the app, and sends the requests TAOApp must refuse. Its README says how to run it.
