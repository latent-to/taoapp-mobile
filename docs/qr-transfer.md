# QR transfer frames

A wallet backup (`.tawb`, the envelope `export_backup` produces), or a single account, can travel
from the browser extension to the mobile app as a looping series of QR codes. This document is the
protocol the mobile collector implements: a compatible sender writes frames and the phone
collects them. The fixtures in this repository pin the byte format and envelope behavior.
Coordinate protocol changes with other implementations before changing the version.

## What is carried

The message is an envelope serialised as compact JSON, UTF-8. The frames only move bytes and prove
they arrived whole; the envelope's `format` says what they carry.

- **`taoapp-wallet-backup`** — the whole wallet. The transfer does not change the backup: the same
  KDF, cipher and ciphertext, and the phone opens it with the backup password exactly as it opens a
  file.
- **`taoapp-account-transfer`** — one account. The same envelope and vault encryption
  (PBKDF2-SHA256, 600 000 iterations, AES-GCM), with `accountCount: 1`, no hint, and a plaintext of
  `{ "version": 1, "accounts": [<one vault account>] }`; a Pure Proxy also carries
  `"networkData": { <genesis>: { "pureProxyMetas": [<its own entries>] } }` for every network the
  vault keeps its creation metadata on (the phone proves the account by it and needs it to destroy
  the account), and only its own entries. It is sealed with a one-time confirmation
  code of 16 random digits (`TRANSFER_CODE_DIGITS`), not a password: the extension shows it only in
  place of the QR codes, the phone takes it on its number pad. The phone opens this format only from
  the camera, accepts exactly one account, and checks the address against the key exactly as for a
  backup. Any account goes, exactly as the vault stores it; the phone decides — it adds what it
  supports and shows why it cannot take the rest, with the same reasons as in a backup.
- **`taoapp-multisig-setup`** — a multisig's shared setup. Compact JSON
  `{ "format": "taoapp-multisig-setup", "version": 1, "setup": "taomsig:v1:…" }`, where `setup` is
  the encrypted string exactly as the extension's Copy gives it — still sealed with its own
  passphrase, which travels apart and is typed on the phone. The extension shows it from Export
  Multisig Setup ("Share via QR code"), at the single account's frame size; the phone reads it on
  Import Multisig Setup ("Scan QR") and puts the string in the field, exactly as Paste would. The
  phone takes this format only there, and a series of another format there is refused.

## Frame

```text
tawbqr:1:<sha256>:<index>/<total>:<byteLength>:<chunk>
```

| Field        | Meaning                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------ |
| `tawbqr:1`   | Format and version.                                                                        |
| `sha256`     | SHA-256 of the whole message, 64 lowercase hex characters. Also names the transfer.        |
| `index`      | Which part this is, from 1.                                                                |
| `total`      | How many parts the message has.                                                            |
| `byteLength` | Length of the whole message in bytes.                                                      |
| `chunk`      | This part's bytes, standard base64 with padding, canonical (one spelling per byte string). |

Numbers are positive decimal integers without leading zeros. Every part but the last carries the
same number of bytes; the last carries the remainder.

## Sender (extension)

- Splits the message by bytes, not characters — a multibyte character may straddle two frames.
- Shows the frames in a loop; the phone has no way to answer, so nothing is ever acknowledged.
- Refuses a message past the receiver's sanity ceilings rather than show a series the phone drops.

## Receiver (mobile app)

- Rejects a frame that does not match the grammar, has `index > total`, `total > byteLength`, or
  passes a sanity ceiling.
- The first valid frame fixes the transfer (`sha256`, `total`, `byteLength`). Frames of another
  transfer are reported and ignored, never mixed in.
- Frames arrive in any order and any number of times; a repeat with the same bytes changes nothing.
- A part that arrives again with different bytes, totals that disagree, or parts that add up to
  more than `byteLength` end the collection as a conflict.
- With every part in, the bytes must have exactly `byteLength` bytes and hash to `sha256`; anything
  else ends it as corrupt. Only then is the message handed to the backup restore.

## Sanity ceilings

Not a budget — a larger backup is simply more frames — but limits that stop a garbage frame from
making the phone hold memory or loop over parts on its word:

| Constant                        | Value             |
| ------------------------------- | ----------------- |
| `QR_TRANSFER_MAX_MESSAGE_BYTES` | 4 MiB (4 194 304) |
| `QR_TRANSFER_MAX_FRAMES`        | 16 384            |

## Shared fixture

`scripts/qr-transfer-fixture.mjs` prints the fixture with Node's own `crypto` and `Buffer`,
independently of either app's code. Each repository keeps a byte-identical copy of its output and
pins the file's SHA-256 in its tests, next to the encoder (extension) or the collector (mobile):

- extension: `src/domain/__tests__/fixtures/qr-transfer-frames.json`, `src/domain/qr-transfer.ts`
- mobile: `src/lib/__tests__/fixtures/qr-transfer-frames.json`, `src/lib/qr-transfer.ts`

Changing the format means a new version in the header, a regenerated fixture and a new pinned hash
in both repositories together.

`scripts/account-transfer-vector.mjs` does the same for the single-account envelope: one account
sealed with a known code, fixed salt and IV. The extension seals the same account with that salt
and IV and must produce the vector byte for byte; the phone must open it with the code. Both copies
are pinned by SHA-256:

- extension: `src/domain/__tests__/fixtures/account-transfer-vector.json`
- mobile: `src/lib/__tests__/fixtures/account-transfer-vector.json`

## Where it lives

- **Extension, one account:** Manage accounts → an account's menu → Transfer to TAOApp Mobile —
  a sheet like Export seed: password or passkey, then the codes and the confirmation code.
- **Extension, the whole wallet:** Settings → Backup & Restore → Transfer to TAOApp Mobile — its own
  screen, beside the backup file. The same `export_backup` runs (wallet or custom password; no hint,
  as the phone asks right away); the envelope is shown instead of downloaded and is held only by
  that screen. The screen says which password the phone will ask for. `BackupQrDisplay` draws the
  codes.
- **Mobile:** one scanner for both — Transfer from extension among the standard ways to add an
  account, or More → Backup & Restore → Transfer from extension. Both open the restore flow on the
  camera, behind the wallet PIN. A whole wallet asks for the “Extension password”, the words the
  extension's screen uses when it says which password to enter; one account asks for the
  confirmation code and is added as soon as it opens. `QrTransferScanner` collects the frames and
  hands the verified text to the restore flow, which lets the user pick accounts:
    - software accounts bring their keys;
    - watch-only accounts follow their address;
    - Ledger accounts are added from their public descriptor (the extension and the app use the same
      Polkadot app, ed25519 and `m/44'/354'/account'/0'/offset'`). The key is checked against the
      device on the first connection and before every signature; the first connection — by hand,
      from the account or the Connect Ledger button where Send, Swap or a subnet asks for one,
      since there is no device to reach automatically yet — records which device it is. The model
      the extension saw over USB names it until then. A model without Bluetooth (Nano S, Nano S
      Plus) can never reach a phone, so its account is not offered.

## Display

How the series is shown is the sender's setting; the receiver accepts any chunk size. Current values
(`src/shared/constants.ts` in the extension) keep each code sparser than the animated signing QR the
extension already shows to Polkadot Vault (1024-byte frames, level L), and change as fast as the
metadata QR Vault reads (67 ms). A missed frame only costs another short loop, since parts arrive in
any order:

| Constant                                 | Value | Result                                                                |
| ---------------------------------------- | ----- | --------------------------------------------------------------------- |
| `QR_TRANSFER_CHUNK_BYTES`                | 512   | about 770 characters per frame                                        |
| `ACCOUNT_TRANSFER_CHUNK_BYTES`           | 256   | one account: QR version 14, 243 × 243 px, fits the popup sheet        |
| `QR_TRANSFER_ERROR_CORRECTION`           | L     | QR version 19 (93 modules)                                            |
| `QR_TRANSFER_MODULE_PX`                  | 3     | 303 × 303 px with the quiet zone                                      |
| `QR_TRANSFER_QUIET_ZONE_MODULES`         | 4     |                                                                       |
| `QR_TRANSFER_FRAME_INTERVAL_MS`          | 67    | a 20-account backup loops in about 1.2 s                              |
| `QR_TRANSFER_REDUCED_MOTION_INTERVAL_MS` | 400   | with reduced motion: under three changes a second, about 7 s per loop |

One QR version is used for the whole series, so the code never changes size between frames.
