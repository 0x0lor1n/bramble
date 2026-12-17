# Keeping the vault open in the extension while it's unlocked

Status: design, 2026-12-16. Not built.

## Why

The extension's popup is a new page every time someone clicks the toolbar icon, and every new page
reads the whole vault file, has the crypto host decrypt it, and decrypts every entry again. Measured
on a 10,000-login vault (after the batch encrypt and score workers landed): about 1.5 s on Firefox
and 1.6 s on Chromium before the list shows, on every click, unlocked or not. Desktop and mobile are
one long-lived page each and decrypt once per unlock, so this is the extension's problem only.

The owner decided (2026-12-16): keep the vault decrypted while it is unlocked, and remember strength
scores (that half is built: `strength` on each login, docs/sync-conflicts.md).

## Where it can live

"While unlocked" rules out the background's memory:

- Firefox runs the background as an event page, the only kind Manifest V3 allows, and unloads it
  "after a few seconds of inactivity"; an open port doesn't keep it (MDN, Background scripts). The
  crypto host runs inside it on Firefox, so it goes too.
- Chrome's background is a service worker, stopped after about 30 s idle. The offscreen document
  (the crypto host there) has no time limit for the reasons we create it with, but Firefox has no
  offscreen document, so it would only solve Chrome.

`storage.session` survives both: browser memory, never written to disk, cleared when the browser
closes, and only the extension's own pages can read it (we never widen its access level, so content
scripts can't). The vault key already lives there (`vault.vek:<id>`), so a decrypted copy beside it
exposes nothing new: whoever can read one can read the other. Its cap is 10 MB on both browsers.

So: **a gzip-compressed copy of the decrypted vault in `storage.session`, one key per vault.**

## What it holds

`vault.open:<id>` → `{ iv, gz }`:

- `iv`: the outer IV of the vault file it was taken from, base64. Every write uses a fresh random IV,
  so it names one exact file.
- `gz`: base64 of the gzip (`CompressionStream`) of the JSON of what `openEntries` returns after
  decrypting: the entries payload with each entry's plaintext in place of its ciphertext, plus the
  stamps it carries. Not the `diskSeen` bytes; the page reads those from the file as it does now.

Estimated at 10,000 logins: ~5 MB of JSON, ~1-1.5 MB gzipped, ~2 MB as base64. Room to about 50,000
logins before the cap; past it, the copy isn't written and the vault opens as it does now.

## Using it

On open, the page reads the vault file as now (it needs `diskSeen` anyway: ~50 ms Chromium, ~130-250
ms Firefox at 10,000), then reads `vault.open:<id>`. If its `iv` is the file's IV, it decompresses and
parses that instead of the outer decrypt and the entry decrypt. Otherwise it opens the vault as now
and writes the copy. Estimated 10,000-login open: ~0.3-0.4 s instead of 1.5-1.6 s.

The IV check is the whole correctness argument: the copy is only ever used for the exact file it
came from, so a save from another page, the background (a login saved from a site, a passkey), or a
sync merge makes it miss rather than lie.

## Writing it

- After a successful open that decrypted the file.
- After a save, from the state `persist` returns (the state it wrote, merged or not) and the IV of
  the bytes it wrote. Never from the state before the save. Off the save's path: after the commit,
  and a failed copy write is ignored.
- Nothing else writes it. A background save doesn't, so the next open misses once and rewrites it.

## Clearing it

Every lock path removes `vault.open:<id>` beside `vault.vek:<id>`: the lock button, auto-lock, idle,
a vault switch that locks, deleting the vault, and the "lock everything" paths that clear the VEK
map. Clearing on lock is the point of "while unlocked", so it goes in the same function that drops
the VEK, not beside each caller. A browser restart clears session storage by itself.

## Cost it adds

- Each save writes ~2 MB to `storage.session` after the save, and `storage.session.onChanged`
  carries it to the extension's own pages (popup, options, background), never to web pages.
- Compressing ~5 MB of JSON: tens of milliseconds, native (`CompressionStream`).

## Approaches considered

1. **The background's memory, or the crypto host's.** No copy at rest anywhere. Lost within seconds
   on Firefox, so it doesn't deliver "while unlocked" on the owner's own browser. Chrome only.
2. **`storage.session`, compressed** (chosen). Works the same on both browsers, survives the
   background unloading, and adds no exposure beyond the key already kept there.
3. **`storage.session` uncompressed.** Simpler, but 5-10 MB at 10,000 logins against a 10 MB cap
   that counts memory, not bytes.

## Tests the build needs

- Unit: the copy is used only when its IV matches; a mismatched or missing copy opens normally and
  writes one; a save writes the copy from the state it wrote; every lock path clears it.
- e2e (extension): open, lock, the copy is gone; a login saved from a site (background write) makes
  the next open miss and still show it; two windows saving in turn never show each other stale data.
- A throwaway 10,000-login measurement before and after, both browsers.

## Left to the builder

The JSON shape inside `gz` (whatever `openEntries` needs to skip both decrypts), and where in the
lock taxonomy the removal sits, as long as it is the same place that drops the VEK.
