# Contributing to TAOApp Mobile

Contributions are welcome. For substantial changes, open an issue describing the behavior
you want to change so maintainers and contributors can discuss scope before implementation.
For sensitive security reports, follow [SECURITY.md](SECURITY.md).

## Local setup

Follow the [README](README.md) and [development guide](docs/development.md). Bring your own
service configuration and credentials where required. Never commit `.env.local`, signing
credentials, device tokens, wallet secrets, or personal test data.

## Making a change

1. Create a branch with a focused change.
2. Follow [AGENTS.md](AGENTS.md) and the [UI rules](docs/ui-rules.md).
3. Add or update tests for changed behavior. Wallet amounts, signing, authentication, and
   network boundaries need particular care.
4. Update documentation when setup, configuration, or public integration behavior changes.
5. Run `yarn typecheck`, `yarn test --runInBand`, and `yarn format:check`. Include any failures
   or checks you could not run in the pull request.

UI changes should include screenshots and the platform tested. Changes to native modules
should explain which native builds or device checks ran. The E2E suites require dedicated
test devices and clear app data; see [e2e/README.md](e2e/README.md) before running them.

## Pull requests

Explain the problem, the resulting behavior, and how you verified it. Keep unrelated changes
separate. Use a conventional prefix such as `fix:`, `feat:`, or `docs:` in the pull request
title.

By contributing, you agree that your contributions are licensed under the repository's
[MIT License](LICENSE). Include the appropriate license and attribution when introducing
third-party code or assets, and update [Third-party notices](THIRD_PARTY_NOTICES.md).
