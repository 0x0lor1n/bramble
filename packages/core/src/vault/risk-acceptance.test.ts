import { describe, expect, it } from "vitest";
import type { LoginEntryData } from "../hooks/useVault";
import {
	acceptedRisks,
	acceptRisks,
	openRisks,
	passwordFingerprint,
	strengthFingerprint,
} from "./risk-acceptance";

const login = (over: Partial<LoginEntryData> = {}): LoginEntryData => ({
	type: "login",
	name: "Bank",
	urls: [],
	username: "u",
	password: "1234",
	...over,
});

describe("passwordFingerprint", () => {
	it("is SHA-256 in hex, so it never holds the password itself", () => {
		expect(passwordFingerprint("1234")).toBe(
			"03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4",
		);
	});
});

describe("acceptedRisks", () => {
	it("is empty for a login nobody accepted", () => {
		expect([...acceptedRisks(login())]).toEqual([]);
	});

	it("holds the accepted kinds while the password is the one they were accepted for", () => {
		const accepted = login({ riskAccepted: acceptRisks(login(), ["weak", "breached"], 5) });
		expect(acceptedRisks(accepted)).toEqual(new Set(["weak", "breached"]));
	});

	it("is empty once the password has changed, by any path", () => {
		const accepted = login({ riskAccepted: acceptRisks(login(), ["weak"], 5) });
		expect([...acceptedRisks({ ...accepted, password: "5678" })]).toEqual([]);
	});
});

describe("openRisks", () => {
	it("is every current warning, worst first, when none is accepted", () => {
		expect(openRisks(login(), ["weak", "breached", "reused"])).toEqual([
			"breached",
			"reused",
			"weak",
		]);
	});

	it("leaves out the accepted ones", () => {
		const accepted = login({ riskAccepted: acceptRisks(login(), ["weak"], 5) });
		expect(openRisks(accepted, ["weak"])).toEqual([]);
	});

	it("keeps a warning that wasn't there when the risk was accepted", () => {
		const accepted = login({ riskAccepted: acceptRisks(login(), ["weak"], 5) });
		expect(openRisks(accepted, ["weak", "breached"])).toEqual(["breached"]);
	});
});

describe("acceptRisks", () => {
	it("records the kinds worst first, deduplicated, with the time", () => {
		expect(acceptRisks(login(), ["weak", "breached", "weak"], 42)).toEqual({
			kinds: ["breached", "weak"],
			fingerprint: passwordFingerprint("1234"),
			at: 42,
		});
	});
});

describe("strengthFingerprint", () => {
	// Every login remembers one, so it is kept short: enough to tell its password changed.
	it("is the first 16 hex characters of the password's fingerprint", () => {
		expect(strengthFingerprint("1234")).toBe("03ac674216f3e15c");
		expect(strengthFingerprint("12345")).not.toBe(strengthFingerprint("1234"));
	});
});
