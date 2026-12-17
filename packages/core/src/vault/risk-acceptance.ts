// Accepted warnings on a login's password. See docs/accept-risk.md.
//
// An acceptance names the password it was given for by fingerprint, so a new password voids it
// whichever path changed it (an edit, the save prompt, an import, another device, an older build
// that carries the field through without knowing it).

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { LoginEntryData, LoginRisk, RiskAcceptance } from "../hooks/useVault";

/** Worst first: the order a login's health is read in. */
export const LOGIN_RISKS: readonly LoginRisk[] = ["breached", "reused", "weak"];

export function passwordFingerprint(password: string): string {
	return bytesToHex(sha256(new TextEncoder().encode(password)));
}

/** The fingerprint a remembered strength score keeps. Every login has one, so it is short: enough
 *  to tell the password changed, and less of a hash to hold. */
export function strengthFingerprint(password: string): string {
	return passwordFingerprint(password).slice(0, 16);
}

const NONE: ReadonlySet<LoginRisk> = new Set();

/** By entry object: an edit makes a new one, and a lock drops them all. */
const cache = new WeakMap<LoginEntryData, ReadonlySet<LoginRisk>>();

/** The warnings accepted for the login's current password; none once the password has changed. */
export function acceptedRisks(login: LoginEntryData): ReadonlySet<LoginRisk> {
	const accepted = login.riskAccepted;
	if (!accepted) return NONE;
	let kinds = cache.get(login);
	if (!kinds) {
		kinds =
			accepted.fingerprint === passwordFingerprint(login.password) ? new Set(accepted.kinds) : NONE;
		cache.set(login, kinds);
	}
	return kinds;
}

/** The login's current warnings that aren't accepted, worst first. */
export function openRisks(login: LoginEntryData, current: readonly LoginRisk[]): LoginRisk[] {
	const accepted = acceptedRisks(login);
	return LOGIN_RISKS.filter((kind) => current.includes(kind) && !accepted.has(kind));
}

/** An acceptance of `kinds` for the login's current password. */
export function acceptRisks(
	login: Pick<LoginEntryData, "password">,
	kinds: readonly LoginRisk[],
	at: number,
): RiskAcceptance {
	return {
		kinds: LOGIN_RISKS.filter((kind) => kinds.includes(kind)),
		fingerprint: passwordFingerprint(login.password),
		at,
	};
}
