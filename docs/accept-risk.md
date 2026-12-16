# Accept risk

Design, not built. Closes #314 (and #373, closed as its duplicate).

A login that is weak, reused or in a known breach counts as at risk forever,
even when its owner can't do anything about it: a bank that only takes a
4-digit PIN, a door code, a shared Wi-Fi password. Those logins crowd the at-risk
list, and a list that never empties trains people to stop reading it. #373 put
it plainly: once warnings are always there, the new ones get ignored too.

**Accept risk** lets the owner look at a login, decide its risk is fine, and take
it out of the at-risk count. The acceptance holds only for the password and the
warnings it was given for. A new password, or a new warning on the same password,
puts the login back at risk.

## Goals

- One deliberate action on a login takes it out of **N at risk**, the row badge
  and the Overview count.
- The decision follows the password: changing it, on any device, by any path
  (edit, save prompt, import, sync), voids the acceptance with no extra code on
  those paths.
- A warning that wasn't there when the risk was accepted still shows. A weak PIN
  accepted before breach checks were on is at risk again once the check finds
  it in a breach.
- Easy to undo, and the accepted logins stay findable.
- Syncs with the login, like everything else on it.

## Non-goals

- Name patterns or a regex that pre-accepts logins (#314's second idea).
  Accepting is one click per login, and the requester said themselves weak
  passwords don't arrive daily.
- Accepting several logins at once from a selection.
- The full health dashboard (#378). That work should read the same helper, so
  it can show accepted logins as their own group.

## Anti-goals

- A silent global rule. Nothing may hide a login's risk unless someone looked
  at that login.
- An acceptance outliving the password it was given for.
- Hiding the facts. An accepted login still says it's weak, reused or breached
  in its detail view; it just stops shouting.

## Approaches

**A. Accept on the login, tied to its password and its current warnings (chosen).**
The login stores which warnings were accepted and a fingerprint of the password
they were accepted for. It counts as accepted only while the fingerprint matches
and no warning outside that set is present. Costs a new optional field and a
few lines in the health rule; gets every goal above, including the sync and
older-app cases, for free.

**B. A predefined tag** (floated on #314). Reuses tags and the `#tag` filter, so
almost nothing new to build. Dropped because a tag doesn't follow the password:
a PIN changed to something else, or a weak password that later shows up in a
breach, stays silenced, which is exactly #373's worry. It also needs a name that
reads right in every language while staying one tag (rseichter's point on #314),
can collide with a tag the user already has, and travels into exports to other
password managers as a stray tag.

**C. A name pattern in Settings** (#314's regex). Zero clicks for people who name
their PINs consistently. Dropped as the anti-goal above: a new login whose name
happens to match is hidden without anyone looking at it, and a regex field isn't
something most people can use.

Also considered: accepting a reused password once for every login that shares
it. Dropped because one click quietly changing other logins is surprising; the
reuse line already lists the others, and each takes one click.

## Design

### Data

`LoginEntryData` gains one optional field:

```ts
/** The owner's OK to keep this login's warnings. Applies only while the password matches. */
riskAccepted?: {
	kinds: ("breached" | "reused" | "weak")[];
	/** SHA-256 of the password it was given for, hex. */
	fingerprint: string;
	at: number;
};
```

The fingerprint, not a copy of the password, so the password field stays the
only place the password lives. It sits inside the encrypted entry like
everything else. `@noble/hashes` is already a core dependency, so it's
synchronous and can run in the list's render path; cache it per entry object
in a `WeakMap`, the way `usePasswordScores` caches scores.

### The rule

A small pure module, `packages/core/src/vault/risk-acceptance.ts`, owns it:

- `loginRisks(entry, leaked, reuseGroup, score)`: every warning the login has
  now, not only the worst.
- `acceptedRisks(entry)`: the accepted kinds, or none when the fingerprint
  doesn't match the current password.
- Open warnings = current minus accepted.

`LoginHealth` gains `"accepted"`: a login with warnings, all of them accepted.
Otherwise health is the worst open warning, as today. `isAtRisk` keeps its
meaning (not strong, not accepted), so the status bar, the Overview and the
`atRisk` filter need no change of their own. `riskOf` returns no badge for
`"accepted"`. `HEALTH_FILTERS` gains `"accepted"` and `VaultHome` lets it through.

### Where the button is

Only in the login's detail view, under **Password**, after the warning lines.
That's where the reasons are on screen, so accepting always follows looking
(#373: "dismiss the warning after the inspection"). No confirmation dialog: it's
one click to undo, and the facts stay visible.

At risk:

```
Password                          ••••••••••••   [copy] [Aa] [eye]
Weak password                                         (warning)
Another login uses this password                      (warning, link)
Accept risk                                           (link button)
Checked for breaches 3 days ago                       (muted)
```

Accepted:

```
Password                          ••••••••••••   [copy] [Aa] [eye]
Weak password                                         (muted)
Another login uses this password                      (muted, still a link)
In a known data breach                                (muted)
Risk accepted · Warn me again                         (muted + link)
Checked for breaches 3 days ago                       (muted)
```

- **Accept risk** accepts every warning the login has right now and stores the
  current password's fingerprint.
- The red "This password appeared in a known data breach." alert at the top
  goes away once the breach is accepted; the muted **In a known data breach**
  line under Password takes its place, so the fact is still on the login.
- Partly accepted (say weak accepted, breach found since): the accepted lines
  are muted, the new one keeps its warning colour and the alert, and **Accept
  risk** shows again. Using it adds the new kind.
- **Warn me again** removes the field.

### Finding accepted logins

While the list shows the logins at risk, the status bar adds a link when there
are any:

```
● 3 at risk   Show all items   2 accepted                ● Synced 2 min ago
```

**2 accepted** narrows the list to them (`health=accepted`); from there **Show
all items** goes back as it does today. With every risk accepted, the at-risk
list's empty state "No logins at risk." keeps that link too, so the accepted
ones are never out of reach. Accepted rows carry no badge.

### Writes, sync and files

- **Accepting** is its own mutation beside `setBreaches`, `setTags` and
  `setIcons` in the vault mutations, and like the breach write-back it doesn't
  bump `updatedAt` (it isn't an edit of the login, and "Recently updated"
  shouldn't jump).
- **Edits** carry the field through when the password is unchanged (editing a
  website or username keeps the acceptance) and drop it when the password
  changes. The fingerprint makes a missed path harmless, so this is hygiene, not
  the safety rule.
- **Sync**: a part of its own in `parts.ts` (not in `NOT_PARTS`), so an accept
  on one device and an edit on another both survive a combine. If a combine
  pairs it with a different password, the fingerprint voids it. An older app
  drops the unknown field when it rewrites the entry, which only brings the
  warning back.
- **Imports**: add it to `METADATA_KEYS` in `entry-identity.ts`, like `tags`
  and `breach`, so re-importing a file still matches the login.
- **Duplicate** drops it, like `breach` and `passkeys`: the copy is a new login
  and now reuses the password.
- **Exports**: a `.bramble` backup keeps it; other formats pick their own
  fields and leave it out.

### UI strings

New: **Accept risk**, **Risk accepted**, **Warn me again**, **In a known data
breach**, **{count} accepted**. Shown to the user before translating, then the
usual extract, translate, compile.

### Help

`website/src/content/docs/what-you-can-store.mdx`, **Password warnings** gains a
paragraph gated on the commit: what Accept risk does, that a new password or a
new warning brings the login back, Warn me again, and the **N accepted** link.

### Tests

- Unit: `risk-acceptance.ts` (fingerprint mismatch voids it; a new kind is open;
  all accepted is `"accepted"`; no field is today's behaviour) and
  `list-item.ts` health.
- e2e: extend `e2e/extension/password-health.spec.ts`: a weak login, Accept
  risk, the count drops and the badge goes; Warn me again brings it back;
  change the password and it's at risk again.

## Calls I made

- Approach A over the tag idea on #314, for the reasons above.
- All three warnings can be accepted, breached included: every 4-digit PIN is in
  a breach, so leaving breaches out would leave #314's main case unsolved.
- Per login, not per reused group.
- Detail view only; no row-menu shortcut.
- No feature flag: it's small, opt-in per login, and one click to undo.

## Left to the builder

- Exactly where `carry the field through, drop on a password change` lives (the
  way `breach` is carried today, or a single writer like `password-changelog.ts`).
- Whether a login with `weak` accepted but not yet scored after unlock reads as
  accepted or unscored for that moment.
- What `combine-into.ts` keeps when merging two logins (keeping it is harmless:
  the fingerprint decides).
