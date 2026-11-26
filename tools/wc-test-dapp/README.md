# WC Test dApp

A one-page site that connects to TAOApp over WalletConnect (namespace `polkadot`) and asks it
to sign. Use it to exercise the wallet side of the app: connecting,
signing in, signing messages and transactions, and refusing what it must refuse.

## Run

```bash
cd tools/wc-test-dapp
npm install
echo "VITE_WC_PROJECT_ID=<your WalletConnect project id>" > .env.local
npm run dev
```

Open http://localhost:5173. Configure your WalletConnect project to allow the origins used
by this test site. For a phone on the same network, use the LAN address printed by Vite
and allow that origin. Keep `.env.local` out of Git.

Pick **Testnet** first. The app connects sites on Finney and Testnet, and on a node of your own:
on Finney's or Testnet's chain once proven, on its own chain otherwise (see
[the integration guide](../../docs/dapp-integration.md) → Networks). The session is for the network the page shows.

## Routed accounts

TAOApp offers every site the accounts it signs for through a proxy or a multisig. A request
decides by `withSignedTransaction: true`: with it, TAOApp signs through the route; without it, the
request is refused in words. A routed answer is shown as "Signed through a route" with its own
signer and hash, and **Submit** sends those very bytes. A route that waits answers `4002`
("Started in TAOApp"). **Mark as a shielded inner** adds `shield: true`: TAOApp refuses it for a
routed account. The **Take routed accounts** box still sends the retired
`taoapp_routedSigning` session property, which the app ignores. See [the integration guide](../../docs/dapp-integration.md) →
Routed accounts.

## Connect TAOApp

- **Phone + computer:** Connect → scan the QR code in TAOApp (More → Connect to site).
- **Simulator:** Connect → Copy URI, then
  `xcrun simctl openurl booted "taoapp://wc?uri=<URI, URL-encoded>"` — or paste it in
  More → Connect to site → Paste link.
- **Phone only:** open the page in the phone's browser and tap **Open in TAOApp**.

## What to check

| Button                                        | TAOApp should                                                                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sign text / Sign in (SIWS)                    | show the text or the sign-in domain, sign after the App Lock check (Face ID or PIN); the log says `signature valid`                                          |
| SIWS for another domain                       | refuse it (`4000`): the sign-in is for another domain                                                                                                        |
| Transfer / Add stake / Batch / Proxy / Remark | show the call decoded, nested calls under their wrapper; with _Submit_ the hash is logged                                                                    |
| Raw call                                      | show the call decoded from this chain's metadata                                                                                                             |
| Rename an account in TAOApp                   | the Result says the names were updated; the Account list shows the new name                                                                                  |
| MEV Shield · Direct shield                    | TAOApp asks twice: the inner transaction, then _Submit encrypted_ (an encrypted transaction, shown by size); the Result says `Shielded transaction executed` |
| MEV Shield · Via relay                        | TAOApp asks once (the call, batched with the relay's fee); the relay wraps and pays; the Result says `Shielded transaction executed`                         |
| Traps                                         | refuse, and the log says `refused, as it should be`                                                                                                          |

## MEV Shield relay (Testnet)

_Via relay_ posts to `/relay`, which Vite proxies to a relay on `127.0.0.1:8787` — run the
local relay using [the relay guide](../../docs/relay.md) first. The relay signs with its own account, so the
account you sign with on the page must be **another** one: the relay account and the user
cannot share a nonce. Use only Testnet accounts for development, and configure a relay you control or are authorized to use.
