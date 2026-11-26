# Localnet e2e: specification

The app on an iOS simulator or an Android emulator against a real Subtensor chain in Docker. The
same specs and flows serve both; `E2E_PLATFORM` picks the device. Maestro drives the screens,
`ChainHarness` reads the chain, and Playwright Test is only the runner: it owns the fixtures, the
timeouts and the report, and opens no browser.

## What a test must be

- **One test, one localnet, one Maestro session.** Metro is shared and serves a bundle built once.
  A test starts on a wiped wallet (`clearState`), and `test.use({ persistentMaestro: true })` keeps
  one driver for it.
- **A user's story.** Steps happen in the order a person would do them. A step with no later use
  and no proof does not exist. Related checks live in one story, so setup is not repeated.
- **Through the UI.** Whatever the app can do, the test does on the screen, and the chain is only
  read. Two exceptions: the world the app cannot make (a subnet and its stake), and an actor whose
  key is not on this phone (a co-signer on another phone), said beside the call.
- **The chain is the proof.** Each stage accounts for every rao of everyone involved: free,
  reserved, nonce, the fee's payer, the events, what storage holds. "Grew" or "is less" proves
  little when something can be stated exactly. A chain event names who, how much and where; a stake
  total alone can move by itself (a subnet owner earns on every epoch).
- **A refusal is attempted, not assumed.** The gesture is made, then the chain shows nothing moved.
- **Written to fail.** Before keeping a check, ask whether it passes with the behaviour broken. An
  empty field's placeholder reads as its text; a screen under a pushed one is already in the tree.

## Changing the tests

Keep each test focused on a user-visible outcome. Review its flows and chain assertions
alongside the application code, then run the affected story on the relevant platform.
State which platform and service configuration you tested in your contribution.

## What keeps them fast

A wait is for something specific, never a pause.

- **Never ask the screen what the test knows.** In Maestro a `when: visible` that comes out false
  waits up to 7 s. Pass what is known (`ON_WALLET`, `ITEM_OPEN`), or track it (`PhoneWalk`).
- **Leaving a screen is proved by its title going** (`notVisible`). Its parent is in the tree all
  along, and a tap during the slide is lost.
- **A toast covers the top of the screen**: "Confirming …" until the chain answers, then its verdict
  for 8 s. Taps on the account header and Back land on it. `toast_gone.yaml` follows every signature.
- **Select by id** where a label can be something else: Maestro's text ignores case and is a full
  regex, and "finish" is a seed word.
- **`eraseText` removes 50 characters** unless told how many.
- Maestro costs about 1.3 s per action whatever its settle options say; only fewer actions help.

## Two platforms

One spec, one flow for both. A flow branches only where the platforms behave differently, and says
why beside the branch:

- **A control's state.** iOS speaks it in the accessibility value, which Maestro reads as text
  (`1`, `radio button, checked`); Android sets `checked`. Read it through `expect_checked.yaml`, set
  it through `set_checked.yaml`. A stepper's value reads `2 of 3` on iOS and `Approvals needed, 2
of 3` on Android.
- **What iOS alone raises:** the alert when the app changes its icon, the confirmation before a link
  opens the app, the save-password sheet. Turning App Lock on asks for the device passcode only on
  a device that has one (`enableCeremony` in `src/lib/app-lock.ts`): the simulator does, the AVD has
  no screen lock.
- **What Android alone raises:** its clipboard preview over the foot of the screen for a few seconds
  after the app copies (`clipboard_overlay_gone.yaml`).
- **The clipboard and the network**, in the harness (`fixtures/device.ts`): see Run it.

## The tests

| Spec              | Coverage                                                                             |
| ----------------- | ------------------------------------------------------------------------------------ |
| `wallet-multisig` | Direct and pure-proxy signers, shared setups, approvals, execution, and cancellation |
| `proxy-in-use`    | Staking and Any proxy access, delegate signing, and revocation                       |
| `pure-proxy`      | Creation, funding, balance-aware removal, and destruction                            |
| `delayed-proxy`   | Announcement, maturity, execution, restart, and rejection                            |
| `delayed-stake`   | Delayed staking and the resulting chain events                                       |
| `plain-send`      | Transfers, exact maximums, fees, and insufficient-balance refusal                    |
| `owned-localnet`  | Container ownership and teardown isolation, without a device                         |

A form opens on subnet 0, where staking is refused; a test always picks its own subnet first.
A node of one's own that is not proven as Finney keeps a call's bytes in memory, so a call announced
before a restart cannot be executed after it (`custom-rpc.ts`, `pending-center.ts`).

## Run it

Metro, without the dev tools, once for all the tests:

```bash
DEV_SERVER_LABEL="<branch> :8090" npx expo start --dev-client --no-dev --minify --port 8090
```

A test on iOS:

```bash
E2E_SIMULATOR_UDID=<udid> \
E2E_METRO_URL=http://localhost:8090 \
yarn e2e:localnet specs/pure-proxy.spec.ts
```

The same test on Android:

```bash
E2E_PLATFORM=android \
E2E_EMULATOR_SERIAL=emulator-5590 \
E2E_METRO_URL=http://localhost:8090 \
yarn e2e:localnet specs/pure-proxy.spec.ts
```

Set `JAVA_HOME` and `ANDROID_HOME` for your installed toolchains, and add Maestro to `PATH`
(or set `E2E_MAESTRO_BIN`). `--grep '<title>'` picks one test of a file.
Do not start Metro with `CI=1` when you need file watching.
A spec that asks only for `localnet` or `chain` needs no device.

Before a run:

- **Docker Desktop is running.** The harness never starts it.
- **Configure `.env.local` for your own services.** The app opens on Finney before the harness
  selects the local node. Backend failures can obscure the test UI, so provide a compatible
  reachable API and a client key if your API requires it. No hosted credentials are bundled.
- **The device is booted and has a development build of this checkout** (below). A release build
  embeds its own bundle; the harness refuses it.
- **The emulator runs with its clipboard bridge**, started as
  `emulator -avd <avd> -port 5590 -grpc 8590 -grpc-use-token`. A test reads what the app copied
  through it (`fixtures/emulator-clipboard.ts`): `adb` has no clipboard command. With the token the
  bridge listens on 127.0.0.1 only.
- **The AVD has sufficient RAM, a hardware keyboard (`hw.keyboard=yes`), no screen lock, system
  animations off and stylus handwriting off** (`settings put secure stylus_handwriting_enabled 0`).
  The harness sets the animation scales again before each test: they are Android's Reduce Motion.
- **App Lock is off, or set to the harness's test PIN** (the `E2E_APP_LOCK_PIN` constant in `fixtures/config.ts`). On
  iOS the lock lives in the keychain, which `clearState` does not reach.
- **Enough resources are available.** Run one platform at a time to reduce device and chain timing contention.
- **No other iOS Maestro run on this Mac**, from another checkout. Maestro's iOS driver listens on the
  fixed `127.0.0.1:22087`, which every simulator shares: a second run drives the first one's
  simulator, and its `launchApp` kills the other run's app mid-flow. Emulators each get their own.

A development build, on iOS (CocoaPods needs a UTF-8 locale):

```bash
npx expo prebuild -p ios
(cd ios && LANG=en_US.UTF-8 pod install)
xcodebuild -workspace ios/TAOApp.xcworkspace -scheme TAOApp -configuration Debug \
  -sdk iphonesimulator -derivedDataPath ios/build-debug-sim build
xcrun simctl install <udid> ios/build-debug-sim/Build/Products/Debug-iphonesimulator/TAOApp.app
```

On Android:

```bash
npx expo prebuild -p android
(cd android && SENTRY_DISABLE_AUTO_UPLOAD=true ./gradlew assembleDebug)
adb -s emulator-5590 install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Avoid typing into or interacting with the simulator while Maestro is driving it.

`e2e/localnet/test-results` is excluded from Metro (`metro.config.js`): files written there during a
run would otherwise reach the app as an empty hot update, and its Refreshing window takes taps.

## ⚠️ Every test wipes the app on the device

`openApp()` begins with `clearState`, which deletes every account on that simulator or emulator.
That is why `E2E_SIMULATOR_UDID` and `E2E_EMULATOR_SERIAL` have no default: run it only on a device
you are willing to lose.

## Environment

| Variable                | Default                                         | What for                             |
| ----------------------- | ----------------------------------------------- | ------------------------------------ |
| `E2E_PLATFORM`          | `ios`                                           | `ios` or `android`: which device     |
| `E2E_SIMULATOR_UDID`    | none, required by `phone` on iOS                | The simulator Maestro drives         |
| `E2E_EMULATOR_SERIAL`   | none, required by `phone` on Android            | The emulator Maestro drives          |
| `ANDROID_HOME`          | none                                            | Where `adb` is found                 |
| `E2E_ADB_BIN`           | `$ANDROID_HOME/platform-tools/adb`, else `adb`  | `adb`, when it is elsewhere          |
| `E2E_METRO_URL`         | `http://localhost:8081`                         | Metro the dev client loads from      |
| `E2E_MAESTRO_BIN`       | `maestro`                                       | The Maestro CLI                      |
| `E2E_APP_ID`            | `app.tao.ios`, `com.taoapp.mobile` on Android   | The app's bundle id or package       |
| `E2E_APP_SCHEME`        | `taoapp`                                        | The scheme the dev-client link opens |
| `LOCALNET_IMAGE_NAME`   | `ghcr.io/raofoundation/subtensor-localnet:main` | The node image                       |
| `E2E_SKIP_DOCKER_PULL`  | unset                                           | `1` uses the image already pulled    |
| `E2E_LOCALNET_RUN_ARGS` | none                                            | Extra arguments to the node          |

The node publishes its RPC on a random `127.0.0.1` port, which the simulator shares with the Mac.
The emulator's `127.0.0.1` is the emulator itself: the harness reverses Metro's port and the node's
to the Mac (`adb reverse`), so the app dials the node at the very address the chain is read from,
and removes only the reverses it added.
Configured limits: 15 minutes per test on iOS, 20 on Android, 5 per flow, 30 seconds per UI
wait, no retries, and one worker. See `playwright.config.ts` and `fixtures/config.ts`.

## Layout

```
e2e/localnet/
├── playwright.config.ts   the runner: one worker, no browser
├── tsconfig.json          node types
├── fixtures/              localnet, chain, phone (and its device: simulator or emulator) and the
│                          Playwright fixtures that join them
├── pages/                 one function per user step; `PhoneWalk` tracks where the phone stands
├── flows/*.yaml           Maestro sub-flows, the bodies of those functions
└── specs/                 the tests above
```
