# TAOApp Mobile

An open-source React Native and Expo client for Bittensor. The app includes subnet and
market views, wallet accounts, transfers and staking, Ledger connectivity, multisig and
proxy signing, WalletConnect, and Savant chat integration.

The mobile client is licensed under the [MIT License](LICENSE). Dependencies and bundled
third-party materials retain their own licenses; see [Third-party notices](THIRD_PARTY_NOTICES.md).

## Requirements

- Node.js at the version pinned in [`.nvmrc`](.nvmrc) and Yarn Classic 1.22.
- For iOS: macOS, Xcode with an iOS Simulator runtime, and CocoaPods.
- For Android: Android Studio, an Android SDK, a compatible JDK, and an emulator or device.
- A compatible TAO API backend for market data and other backend features. Savant also
  needs its MCP service. These services are not included in this repository.

Native wallet, Bluetooth, secure storage, notification, and integrity features require a
development build. Expo Go is not a substitute. The web target is useful for UI work but
does not validate native wallet behavior.

## Quick start

```bash
git clone https://github.com/latent-to/taoapp-mobile-open.git
cd taoapp-mobile-open
nvm use
yarn install --frozen-lockfile
cp .env.example .env.local
```

Edit `.env.local` for your services, then build and run one platform:

```bash
yarn ios
# or
yarn android
```

For later development sessions, start Metro with `yarn start --dev-client`. For a browser
preview, use `yarn web`.

The default service addresses are `http://localhost:8000` for the API and
`http://localhost:8080` for MCP. On a physical device, use an address the device can reach;
`localhost` refers to the device itself. Android emulators need an appropriate host address
or port forwarding. Restart Metro after changing environment variables, and rebuild after
changing native configuration.

## Configuration and service limits

[`app.config.js`](app.config.js) reads the variables documented in [`.env.example`](.env.example).
The main settings are:

| Variable                       | Purpose                                               |
| ------------------------------ | ----------------------------------------------------- |
| `API_BASE_URL`                 | Your compatible API endpoint                          |
| `MCP_SERVER_URL`               | Your Savant/MCP endpoint                              |
| `TAO_API_KEY`                  | Optional client API key, if your backend requires one |
| `WALLETCONNECT_PROJECT_ID`     | Your WalletConnect project, required to connect sites |
| `NOTIFICATIONS_API_URL`        | Optional notification registration service            |
| `SENTRY_DSN`                   | Optional error reporting destination                  |
| `EXPO_OWNER`, `EAS_PROJECT_ID` | Your Expo account and project for EAS features        |

No hosted TAOApp service credentials are provided. A client build alone does not provide
market history, AI responses, push delivery, or other server functionality. Testnet and
custom-node behavior is defined in `src/backendless`; features that require Finney backend
data are unavailable there.

Values copied into Expo `extra`, including `TAO_API_KEY`, are readable from the built app.
Use only credentials intended for a distributed client. Signing keys, service-account
files, Sentry upload tokens, and release credentials must stay outside source control.

## Development

```bash
yarn typecheck
yarn test --runInBand
yarn format:check
```

Native compilation and device testing are separate checks:

```bash
yarn build:ios
```

`build:ios` regenerates the iOS project and compiles for the simulator without code signing.
It requires the iOS toolchain. See the [development guide](docs/development.md),
[Maestro tests](e2e/README.md), and [localnet tests](e2e/localnet/README.md).

## Distribution

Create your own Expo/EAS, Apple, Firebase, WalletConnect, and reporting projects as needed.
The repository does not contain release signing credentials or a configured store submission.
EAS updates are disabled by default; `EAS_UPDATE_ENABLED=true` opts into updates from your
own `EAS_PROJECT_ID`.

The source still contains TAOApp branding and native identifiers. Before distributing a
fork, configure your own application identity, signing, app groups, Watch companion,
notification credentials, and verified links together. See [building a fork](docs/development.md#building-a-fork).

## Project layout

| Path                                         | Contents                                    |
| -------------------------------------------- | ------------------------------------------- |
| `src/backendless/`                           | Testnet and custom-node behavior            |
| `src/components/`, `src/screens/`            | Shared controls and screens                 |
| `src/config/`, `src/contexts/`, `src/hooks/` | Configuration and application state         |
| `src/lib/`, `src/wallets/`                   | Chain, storage, signing, and wallet logic   |
| `src/theme/`, `src/icons/`                   | Design system and icon data                 |
| `src/settings/`, `src/more/`                 | Settings and navigation declarations        |
| `native/`, `plugins/`                        | Native integrations and Expo config plugins |
| `e2e/`                                       | Maestro and localnet integration tests      |
| `tools/wc-test-dapp/`                        | WalletConnect integration test site         |

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and the code conventions in [AGENTS.md](AGENTS.md).
The [WalletConnect integration guide](docs/dapp-integration.md) documents the contract
for sites connecting to the wallet. For security reports, see [SECURITY.md](SECURITY.md).
