# Reporting a vulnerability

Do not put wallet seeds, private keys, access tokens, personal account data, or an
unpatched vulnerability in a public issue or pull request.

Use this repository's **Security → Report a vulnerability** option when private
reporting is enabled. If that option is unavailable, ask a repository maintainer
for a private reporting channel without disclosing the vulnerability itself.

Include the affected version or commit, expected and actual behavior, and a
minimal reproduction using synthetic accounts. Never send real wallet recovery
material. Reports involving key storage, signing, authentication, backups, or
transaction construction are especially useful.

This source release does not provide a security audit, a support SLA, or a bug
bounty commitment. Use development accounts for testing; the chain's well-known
Alice/Bob test keys and repository fixtures must never hold real funds.
