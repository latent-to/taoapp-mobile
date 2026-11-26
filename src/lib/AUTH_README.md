# Mobile authentication

Savant session APIs use a wallet-bound JWT carried in an `Authorization: Bearer` header.
The compatible API service issues and verifies the sign-in challenge; it is configured
through `API_BASE_URL`. No hosted credentials are included in this repository.

## Flow

1. `getNonce(address)` requests `/api/auth/nonce/{address}` and receives a sign-in message
   and challenge token.
2. `authenticate(address, signMessage)` parses that message and verifies that it names the
   requested account and an allowed TAOApp domain before asking the wallet to sign it.
3. `verifySignature()` posts the exact message, signature, address, and challenge token to
   `/api/auth/verify`.
4. A token is stored only if the response and decoded token name the requested address and
   another sign-in has not replaced the token slot while signing was pending.

The allowed sign-in domains are defined by `isTaoAppHost` in
`walletconnect/dapp-protocol.ts`. A fork using a different identity must coordinate its
backend's sign-in messages with that validation and its tests; changing `API_BASE_URL`
alone does not change the allowed sign-in identity.

## Modules

| Module                        | Responsibility                                        |
| ----------------------------- | ----------------------------------------------------- |
| `auth-service.ts`             | Challenge, signature verification, status, and logout |
| `auth-storage.ts`             | Token storage, expiry, and address matching           |
| `secure-storage.ts`           | Physical-device storage and development fallback      |
| `../hooks/use-auth-status.ts` | UI state and authentication actions                   |
| `tao-api-service.ts`          | Address-bound Savant session requests                 |
| `api-client.ts`               | Transport and handling of authenticated MCP failures  |

`useAuthStatus()` returns `authenticated`, `address`, `expiresAt`, `isLoading`, `error`,
`authenticate`, `logout`, and `refresh`. It refreshes on mount and when `refresh()` is called.
The signing callback passed to `authenticate` must sign the server's message through the
app's normal user-authorized signing flow.

## Address scope and expiry

There is one token slot. Changing the active account does not delete it, but an operation
for another account must not reuse it. `isAuthenticatedForAddress` and
`getAuthTokenForAddress` enforce this distinction. A token is considered expired five
minutes before its `exp` claim; the server determines its actual lifetime.

Savant session calls attach the matching token explicitly. Do not add a global interceptor
that sends it to unrelated endpoints. A 401 from an `/api/beta/mcp/*` request clears only
the token that request actually used, if it is still the current token. A stale failure
must not sign a later session out.

## Storage and security boundaries

On physical devices, this app writes through `expo-secure-store` with
`WHEN_UNLOCKED_THIS_DEVICE_ONLY`. In nonphysical development environments it deliberately
uses AsyncStorage. This is an application choice in `secure-storage.ts`, not a claim that
SecureStore can never run in a simulator. The physical-device read path also checks the
legacy AsyncStorage slot when the secure slot is empty.

AsyncStorage is not protected storage for wallet secrets or production session tokens.
Use disposable accounts in development, do not log tokens or mnemonic material, and do not
assume device storage protects data on a compromised device.

The client decodes JWT claims for address and expiry checks; it does not cryptographically
verify the token. Authorization remains the server's responsibility. Use HTTPS for deployed
services. Logout removes the token from the applicable storage backends; a physical-device
secure deletion failure is surfaced to the caller.
