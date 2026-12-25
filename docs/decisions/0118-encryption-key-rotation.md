# 0118 — Stored secrets carry a key id, are bound to their owner, and can be rotated

**Status:** accepted and built (2026-12-25, issue #721)

## Context
AI keys and notification channels are encrypted with AES-256-GCM under `SETTINGS_ENC_KEY`. The ciphertext had no key id, only one key was
ever tried, and nothing tied a value to its user. After a key change every stored AI key silently left the routing while Settings still
showed it Active, replacing it answered 404, and channels stopped delivering with no signal.

## Decision
- **Format:** `v1.<key id>.<iv>.<ciphertext>.<tag>`. The key id is the first 8 hex characters of the key's SHA-256. The user id and field
  name are the GCM additional data, so a value copied to another user or field does not decrypt.
- **Rotation:** `SETTINGS_ENC_KEY` is the only key that encrypts; `SETTINGS_ENC_KEY_PREVIOUS` (comma separated) holds retired keys that
  still decrypt. The variable keeps its name, rather than the `SETTINGS_ENC_KEYS` list #721 suggested, so nothing needs reconfiguring.
- **Old values** (`iv.ciphertext.tag`) are still read, trying each key; they gain the binding when next saved or re-encrypted.
- **Unreadable values** are not dropped silently: a key shows **Re-enter key** (status `undecryptable`) and can be replaced, a channel
  says **Re-enter to reconnect**, and the server logs the first failure per field without the user or value.
- **`scripts/reencrypt-secrets.mjs`** moves stored values to the current key (dry run unless `--apply`; counts only; each update is
  conditional on the value it read).

## Consequences
- **One-way for rollback:** a build from before this cannot read a value saved after it. If the app is rolled back, those users must enter
  their key or channel again.
- Rotating: set the new key, move the old one to `SETTINGS_ENC_KEY_PREVIOUS`, deploy, run the script with `--apply`, then remove the old one.
- A lost key is still unrecoverable; users re-enter.
