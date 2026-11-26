"""
Runs only the relay router, against Testnet, so the external MEV Shield mode can be
exercised without a deployed backend.

Everything it needs is what `api/main.py` puts on `request.state` at startup; nothing else
from the API is involved. See docs/relay.md for how to run it and how to point
the app at it.

The router is loaded by file path rather than imported as a module, because
`api/routers/__init__.py` pulls in ClickHouse and the rest of the API — none of which the
relay needs.
"""
import os
from contextlib import asynccontextmanager

from async_substrate_interface import AsyncSubstrateInterface
from bittensor_wallet.keypair import Keypair
from fastapi import FastAPI, Request

TAOAPP = os.environ["TAOAPP_PATH"]
RPC = os.environ["RPC_ENDPOINT"]
MNEMONIC = os.environ["RELAY_ACCOUNT_MNEMONIC"]

# Loaded by path on purpose: importing it as `api.routers.relay.relay` runs
# `api/routers/__init__.py`, which pulls in ClickHouse and the rest of the API. The relay
# router itself needs none of that.
import importlib.util

_spec = importlib.util.spec_from_file_location(
    "relay_router_module", os.path.join(TAOAPP, "api", "routers", "relay", "relay.py")
)
_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_module)
relay_router = _module.router


state = {}


@asynccontextmanager
async def lifespan(app: FastAPI):
    client = AsyncSubstrateInterface(url=RPC)
    await client.initialize()
    # The router reads the live-chain client as `lite_substrate_client` since the API split
    # its RPC into lite and archive endpoints (taoapp 52a89167).
    state["lite_substrate_client"] = client
    state["relay_keypair"] = Keypair.create_from_mnemonic(MNEMONIC)
    # No memcached: every use site accepts None, which costs a shared rate-limit and
    # nonce cache that one client does not need.
    state["memcached_client"] = None
    print(f"[relay-local] rpc={RPC} relay={state['relay_keypair'].ss58_address}", flush=True)
    yield
    await client.close()


app = FastAPI(lifespan=lifespan)


@app.middleware("http")
async def attach_state(request: Request, call_next):
    for key, value in state.items():
        setattr(request.state, key, value)
    return await call_next(request)


app.include_router(relay_router, prefix="/api/relay")


@app.get("/health")
async def health():
    return {"relay": state["relay_keypair"].ss58_address, "rpc": RPC}
