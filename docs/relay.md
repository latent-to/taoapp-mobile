# Running a local Testnet MEV relay

The mobile repository includes a development harness at `scripts/relay-local.py`. It loads
only the relay router from a separate compatible TAO API checkout, so you can exercise
external MEV Shield submission on Testnet. The API implementation is not bundled here.

This harness is for local testing. It uses no shared Memcached rate-limit or nonce cache
and should not be exposed as a production relay.

## Requirements

- A compatible API checkout containing `api/routers/relay/relay.py`.
- Python and the packages imported by that router and the harness.
- Access to the Testnet RPC endpoint.
- A new, disposable sr25519 account funded only with Testnet tokens. Supply its mnemonic
  locally; do not use a production wallet or commit the mnemonic.

The following environment is a starting point for the router this harness targets. If your
API checkout has changed its imports, use its dependency versions:

```bash
uv venv --python 3.12 /tmp/relay-venv
uv pip install --python /tmp/relay-venv/bin/python \
    fastapi uvicorn pydantic aiomcache aio-substrate-interface==3.1.0 bittensor_wallet==4.1.0
```

## Start the relay

Run from the mobile repository root. Set `TAOAPP_PATH` to your API checkout. In Bash, read
an existing disposable Testnet mnemonic without putting it in command history:

```bash
export TAOAPP_PATH=/path/to/your/tao-api-checkout
export RPC_ENDPOINT=wss://test.finney.opentensor.ai:443
read -r -s -p "Disposable Testnet relay mnemonic: " RELAY_ACCOUNT_MNEMONIC
export RELAY_ACCOUNT_MNEMONIC
PYTHONPATH="$TAOAPP_PATH:$PWD/scripts" \
    /tmp/relay-venv/bin/python -m uvicorn relay-local:app --host 127.0.0.1 --port 8787
```

For a phone on the same trusted network, bind to an address it can reach and use that
address in the app. Confirm the relay account and endpoint before submitting a test:

```bash
curl -s http://127.0.0.1:8787/health
```

The router may enforce rate limits. For a dedicated local test environment, its
`RELAY_RATE_LIMIT_REQUESTS` and `RELAY_RATE_LIMIT_GLOBAL_REQUESTS` variables can adjust those
limits; consult the API implementation for their behavior.

## Connect the app

In More → Developers, enable Developer mode, choose Testnet or Custom, and open
**Dev MEV Shield Relay**. Enter the reachable URL ending in `/api/relay/submit`.
The relay option appears in the swap's Advanced panel; clearing the field removes it.
The override applies only to Testnet and custom profiles. Finney uses the relay configuration
from the build.

The development override assumes a zero-fee relay, so it sets `feeRao: 0` with no fee address.
It does not add a fee transfer to the inner call. The relay account still needs enough test
tokens to pay the outer extrinsic's chain fee.

Use a development build for local cleartext HTTP. Production Android builds disable
cleartext traffic; deployment endpoints need HTTPS. If an emulator cannot reach the host,
configure the appropriate host address or port forwarding.

The [WalletConnect test site](../tools/wc-test-dapp/README.md) also supports a local relay
through its Vite `/relay` proxy.

## What a successful relay response means

The relay signs and submits `MevShield.submit_encrypted` using its own account. The ciphertext
contains the user's signed inner transaction, which the relay cannot inspect. Inclusion of
that wrapper proves only that the wrapper reached the chain; it does not prove that the
inner operation executed.

The app monitors the inner transaction's hash, starting at the block reported by the relay.
When validating a flow, check the inner transaction, dispatch result, events, balances, and
fees separately from the HTTP response and wrapper inclusion. Key rotation and block timing
can affect whether an encrypted inner call is executed; use the chain result as the evidence.
