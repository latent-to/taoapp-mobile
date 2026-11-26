# Third-party notices

The root [MIT license](LICENSE) covers TAOApp's original code and documentation,
including its first-party native modules and test application. Third-party
software, fonts, and artwork retain their own licenses; the root license does
not relicense them. Names and marks identify their respective owners and do not
grant trademark rights or imply endorsement.

This is a source release. Dependencies are installed from the lockfiles rather
than vendored. Before distributing an app binary or a bundled test application,
include the licenses and notices for the actual JavaScript and native components
and fonts in that build. This file identifies copied assets and notable
dependency terms; it is not a complete inventory of every transitive dependency.

## Copied and adapted icon contours

`src/icons/contours.ts` contains Feather 4.29.2 and Tabler Icons 3.24.0 contours,
converted into the app's drawing data. `src/icons/glyphs.ts` also uses these
contours in composed, filled, and badged variants. The source identifies the
upstream sets; their copyright and permission notices are preserved here:

| Source                                                                     | Copyright                          | License copy                                |
| -------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------- |
| [Feather 4.29.2](https://github.com/feathericons/feather/tree/v4.29.2)     | Copyright (c) 2013-2023 Cole Bemis | [MIT](LICENSES/Feather-4.29.2-MIT.txt)      |
| [Tabler Icons 3.24.0](https://github.com/tabler/tabler-icons/tree/v3.24.0) | Copyright (c) 2020-2024 Paweł Kuna | [MIT](LICENSES/Tabler-Icons-3.24.0-MIT.txt) |

## Fonts

The app obtains fonts through `@expo-google-fonts/onest` 0.4.1 and
`@expo-google-fonts/jetbrains-mono` 0.4.1. Their package code is MIT, while the
fonts are under the SIL Open Font License 1.1. Preserve the font copyrights and
OFL text when packaging the fonts, and keep modified fonts under the OFL.

| Component                                                    | Copyright                                         | License copy                                   |
| ------------------------------------------------------------ | ------------------------------------------------- | ---------------------------------------------- |
| Expo Google Fonts package code                               | Copyright (c) 2020 Expo                           | [MIT](LICENSES/Expo-Google-Fonts-MIT.txt)      |
| [Onest](https://github.com/googlefonts/onest)                | Copyright 2021 The Onest Project Authors          | [OFL 1.1](LICENSES/Onest-OFL-1.1.txt)          |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | Copyright 2020 The JetBrains Mono Project Authors | [OFL 1.1](LICENSES/JetBrains-Mono-OFL-1.1.txt) |

The license copies above come from the exact 0.4.1 packages in `yarn.lock`.

## WalletConnect Community License

The mobile app and `tools/wc-test-dapp` resolve `@walletconnect/sign-client`,
`@walletconnect/core`, `@walletconnect/types`, and `@walletconnect/utils` to
2.23.7. These packages use the **WalletConnect Community License Agreement**,
release date 20 August 2025, rather than MIT or Apache-2.0. The identical license
file from all four published packages is preserved in
[LICENSES/WalletConnect-Community-2.23.7.md](LICENSES/WalletConnect-Community-2.23.7.md).

Portions © 2025 Reown, Inc. All Rights Reserved

The license expressly leaves application and wallet ownership with their
creators. It separately requires attribution, a license copy, applicable
branding, and use of Reown's gateway infrastructure. It also imposes conditions
on SDK modifications and commercial use, including thresholds currently stated
in that license as 500 monthly active users or 2,500,000 monthly RPCs. Read the
complete terms and the [upstream license update](https://docs.walletconnect.com/license-update)
before distributing or operating a build with this integration. The MIT license
for TAOApp does not remove these conditions, and the complete dependency stack
must not be described as exclusively MIT or unrestricted open-source software.

## Sentry build tools

The installed `@sentry/react-native` SDK declares MIT. Its build and source-map
upload tooling also installs `@sentry/cli` 3.8.0 and, through
`@sentry/bundler-plugins`, 2.58.6, including matching platform binaries. Those
CLI packages use **FSL-1.1-MIT**, not an immediately unrestricted MIT grant.

Copyright 2008-2025 Functional Software, Inc. dba Sentry

The [included CLI license](LICENSES/Sentry-CLI-FSL-1.1-MIT.txt) permits
noncompeting purposes and grants MIT rights on the second anniversary of each
version's availability. It also requires preserving the terms when
redistributing the tool. This applies to the CLI and its derivatives; it does
not relicense TAOApp's original source. The matching 3.8.0 and 2.58.6 packages
contained identical license text at the time of this review.

## Other dependency licenses

The lockfiles include software with permissive licenses other than MIT. For
example, Ledger Device SDK packages use Apache-2.0, and `pako` 3.0.1 declares
MIT AND Zlib. Preserve the relevant package licenses and notices in distributions
that contain them, including those of native libraries pulled in during builds.
The mobile build also installs MPL-2.0 `lightningcss` 1.31.1, CC-BY-4.0
`caniuse-lite` browser data, and Beerware `react-native-fit-image` 1.5.5; retain
their applicable notices and satisfy their respective distribution conditions.

The separate `tools/wc-test-dapp/package-lock.json` also resolves:

- `@substrate/connect` 0.8.11, `@substrate/connect-extension-protocol` 2.2.2,
  and `@substrate/connect-known-chains` 1.10.3: GPL-3.0-only.
- `smoldot` 2.0.26: GPL-3.0-or-later WITH Classpath-exception-2.0.
- `lightningcss` 1.33.0 and its platform packages: MPL-2.0.

These are dependency declarations, not relicensed copies. Determine what a
particular test-app build actually includes and satisfy those licenses before
publishing that bundle; its first-party source being MIT does not replace the
dependencies' requirements. The mobile app uses its own separate `yarn.lock`.

## Runtime images and protocol data

Subnet logos supplied through network metadata belong to their respective
owners and are not covered by this repository's MIT license. Unattributed
bundled subnet and TAO logo copies have been omitted from this source release;
the app uses its project icon as the local fallback. Check the rights to any
additional imagery before adding it to a distributed app.

`src/lib/subnet-owner-profile-dictionary.v1.ts` contains the same frozen
dictionary bytes as the TAOApp web app's
`frontend/lib/subnet-identity/dictionary.v1.ts`. The web dictionary is
generated by `frontend/scripts/build-identity-dictionary.mjs` from TAOApp's
`clickhouse/seed/subnet_about_content.sql`, protocol vocabulary, and JSON schema.
It is retained unchanged because it is part of the TAOAppv1 wire format:
changing its bytes would break decoding of existing on-chain payloads. Its
SHA-256 is `b6b934272c4d315ec32051797f9b024d34e33fa0570cccfafd8cc68acc1d8c6d`.
Names and profile descriptions in this dictionary are compatibility data,
not a grant of rights to third-party brands.
