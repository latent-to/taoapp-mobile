# Maestro UI tests

The flows in `e2e/flows/` exercise the installed native app with Maestro. The
[localnet suite](localnet/README.md) has a separate Playwright runner and Docker setup.

## Before running

Use a dedicated simulator or emulator. Every flow starts with `clearState`, which deletes
app data, accounts, and simulator-stored wallet secrets. This is destructive even when
running against a release build. Do not run these flows on a device holding real wallets.
App Lock can persist in iOS Keychain outside that reset; turn it off on the test device.

Install the project dependencies and a native build using the [development guide](../docs/development.md).
Install the Maestro CLI and its required Java runtime following the
[Maestro documentation](https://docs.maestro.dev/). Boot the simulator or emulator before running.

The flows expect the app itself to open immediately after launch. Clearing state also resets
the Expo development client's remembered Metro URL, so a development build can return to its
launcher and stall these flows. An embedded-bundle simulator build avoids that launcher:

```bash
npx expo prebuild --platform ios
SENTRY_DISABLE_AUTO_UPLOAD=true xcodebuild \
  -workspace ios/TAOApp.xcworkspace -scheme TAOApp -configuration Release \
  -sdk iphonesimulator -destination "generic/platform=iOS Simulator" \
  -derivedDataPath ios/build-release CODE_SIGNING_ALLOWED=NO build
xcrun simctl install <simulator-udid> ios/build-release/Build/Products/Release-iphonesimulator/TAOApp.app
```

The market, subnet, and Savant flows require functioning services and any credentials your
services need. Configure `.env.local` before building. An unavailable backend is not evidence
of a UI regression. On Android, production builds need HTTPS service endpoints.

## Run

Pass the installed application's ID to every flow:

```bash
export APP_ID=app.tao.ios
# Android: export APP_ID=com.taoapp.mobile
maestro test -e APP_ID="$APP_ID" e2e/flows/01_first_launch.yaml
maestro test -e APP_ID="$APP_ID" e2e/flows/*.yaml
```

If a fork uses different native identifiers, use its ID instead. Ensure Maestro targets the
intended device when more than one is attached.

## Coverage

| Flow                    | Purpose                                       |
| ----------------------- | --------------------------------------------- |
| `01_first_launch.yaml`  | Welcome, tabs, and start-page preferences     |
| `02_subnets.yaml`       | Subnet browsing, watchlist, and table columns |
| `03_settings.yaml`      | Display currency and swap preferences         |
| `04_watch_account.yaml` | Watch-only account creation and wallet views  |
| `05_savant.yaml`        | Savant chat integration                       |
| `06_swap_doors.yaml`    | Swap entry points and watch-only restrictions |
| `07_swap_settings.yaml` | Swap controls and a quoted trade              |

The listed flows describe intended coverage; running them requires the platform and services
above. Record actual execution results separately when contributing a change.

## Adding a flow

Name a flow `##_description.yaml`, use `appId: ${APP_ID}`, and start with `clearState`,
`launchApp`, then `runFlow: ../helpers/app_ready.yaml`. That helper waits for the welcome
screen or tabs and finishes on the tabs. Use stable, descriptive `testID` selectors and
wait for a specific visible state rather than adding arbitrary sleeps.

```yaml
appId: ${APP_ID}
---
- clearState
- launchApp
- runFlow: ../helpers/app_ready.yaml
- tapOn:
      id: MetricsTab
- extendedWaitUntil:
      visible:
          id: TAOPrice
      timeout: 30000
```

Use `maestro studio` or `maestro hierarchy` to inspect selectors. Keep screenshots, recordings,
and logs containing test-device data out of Git. For transaction behavior, pair UI assertions
with chain checks in the [localnet suite](localnet/README.md).
