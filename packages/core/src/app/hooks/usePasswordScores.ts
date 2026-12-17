import { useEffect, useRef, useState } from "react";
import type { Entry, LoginEntry } from "../../hooks/useVault";
import type { StrengthScore } from "../../util/password-strength";
import { scorePasswords } from "../../util/score-off-thread";

/**
 * Scores by entry object. An edit makes a new object, so it is scored again, and a lock drops the
 * entries and these with them: no password is held here that the vault isn't holding already.
 */
const scored = new WeakMap<LoginEntry, StrengthScore>();

const NONE: ReadonlyMap<string, StrengthScore> = new Map();

function scoreable(e: Entry): e is LoginEntry {
	return e.type === "login" && e.password.length > 0 && e.archivedAt === undefined;
}

function sameScores(a: ReadonlyMap<string, StrengthScore>, b: ReadonlyMap<string, StrengthScore>) {
	if (a.size !== b.size) return false;
	for (const [id, score] of a) if (b.get(id) !== score) return false;
	return true;
}

/**
 * zxcvbn scores of the live logins' passwords, by entry id. A vault's worth is scored off the
 * page's thread (score-off-thread.ts), and the result arrives whole once it is done. Until then
 * the previous scores stand.
 */
export function usePasswordScores(entries: readonly Entry[]): ReadonlyMap<string, StrengthScore> {
	const [scores, setScores] = useState(NONE);
	// Scores still being made, by entry object. A change that lands meanwhile (a breach mark, a
	// sync, an edit) waits for them instead of scoring the same logins again, so a vault that keeps
	// changing still finishes.
	const pending = useRef(new WeakMap<LoginEntry, Promise<StrengthScore>>());

	useEffect(() => {
		let current = true;
		const known = new Map<string, StrengthScore>();
		const waits: Promise<unknown>[] = [];
		const todo: LoginEntry[] = [];
		for (const e of entries) {
			if (!scoreable(e)) continue;
			const score = scored.get(e);
			const coming = pending.current.get(e);
			if (score !== undefined) known.set(e.id, score);
			else if (coming) waits.push(coming.then((s) => known.set(e.id, s)));
			else todo.push(e);
		}
		const publish = () => setScores((prev) => (sameScores(prev, known) ? prev : known));
		if (todo.length > 0) {
			// Several logins sharing a password are scored once.
			const passwords = [...new Set(todo.map((e) => e.password))];
			const batch = scorePasswords(passwords).then(
				(s) => new Map(passwords.map((p, i) => [p, s[i] as StrengthScore])),
			);
			for (const e of todo) {
				const coming = batch.then((byPassword) => {
					const s = byPassword.get(e.password) as StrengthScore;
					scored.set(e, s);
					return s;
				});
				pending.current.set(e, coming);
				// Settled either way: a batch that failed is tried again by the next change.
				const settle = () => pending.current.delete(e);
				coming.then(settle, settle);
				waits.push(coming.then((s) => known.set(e.id, s)));
			}
		}
		if (waits.length === 0) {
			publish();
			return;
		}
		Promise.all(waits).then(
			() => {
				if (current) publish();
			},
			() => {
				// The estimator failed to load: the list shows no strength, as before it had any.
			},
		);
		return () => {
			current = false;
		};
	}, [entries]);

	return scores;
}
