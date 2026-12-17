/** @vitest-environment happy-dom */
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Entry, LoginEntry } from "../../hooks/useVault";
import { usePasswordScores } from "./usePasswordScores";

const h = vi.hoisted(() => ({ calls: [] as string[] }));

// Long passwords score 4, short ones 1; every call is recorded.
vi.mock("../../util/password-strength", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../util/password-strength")>()),
	loadPasswordScorer: async () => (password: string) => {
		h.calls.push(password);
		return password.length >= 12 ? 4 : 1;
	},
}));

// Each batch handed to the off-thread scorer and its signal, held back while `hold` is set.
const off = vi.hoisted(() => ({
	hold: false,
	calls: [] as string[][],
	signals: [] as (AbortSignal | undefined)[],
	held: [] as (() => void)[],
}));
vi.mock("../../util/score-off-thread", async (importOriginal) => {
	const real = await importOriginal<typeof import("../../util/score-off-thread")>();
	return {
		scorePasswords: async (...args: Parameters<typeof real.scorePasswords>) => {
			off.calls.push([...args[0]]);
			off.signals.push(args[1]?.signal);
			if (off.hold) await new Promise<void>((resume) => off.held.push(resume));
			return real.scorePasswords(...args);
		},
	};
});

afterEach(() => {
	cleanup();
	h.calls = [];
	off.hold = false;
	off.calls = [];
	off.signals = [];
	off.held = [];
});

const login = (id: string, password: string, over: Partial<LoginEntry> = {}): LoginEntry => ({
	id,
	type: "login",
	name: id,
	urls: [],
	username: "u",
	password,
	...over,
});

describe("usePasswordScores", () => {
	it("scores each live login's password by entry id", async () => {
		const entries: Entry[] = [login("weak", "hunter2"), login("strong", "4z8Kq-Vb2Tn-9wRx")];
		const { result } = renderHook(() => usePasswordScores(entries));
		await waitFor(() => expect(result.current.size).toBe(2));
		expect(result.current.get("weak")).toBe(1);
		expect(result.current.get("strong")).toBe(4);
	});

	it("leaves out archived logins, empty passwords and other types", async () => {
		const entries: Entry[] = [
			login("live", "hunter2"),
			login("archived", "hunter2", { archivedAt: 1 }),
			login("empty", ""),
			{ id: "note", type: "note", name: "note", notes: "hunter2" },
		];
		const { result } = renderHook(() => usePasswordScores(entries));
		await waitFor(() => expect(result.current.size).toBe(1));
		expect([...result.current.keys()]).toEqual(["live"]);
	});

	it("scores a password shared by several logins once", async () => {
		const entries: Entry[] = [login("a", "same-pass"), login("b", "same-pass")];
		const { result } = renderHook(() => usePasswordScores(entries));
		await waitFor(() => expect(result.current.size).toBe(2));
		expect(h.calls).toEqual(["same-pass"]);
	});

	// Every edit hands the list a new array; only the changed login is new.
	it("does not score an unchanged login again", async () => {
		const kept = login("kept", "hunter2");
		const { result, rerender } = renderHook(({ entries }) => usePasswordScores(entries), {
			initialProps: { entries: [kept] as Entry[] },
		});
		await waitFor(() => expect(result.current.size).toBe(1));
		rerender({ entries: [kept, login("added", "4z8Kq-Vb2Tn-9wRx")] });
		await waitFor(() => expect(result.current.size).toBe(2));
		expect(h.calls).toEqual(["hunter2", "4z8Kq-Vb2Tn-9wRx"]);
	});

	it("rescores a login whose password changed", async () => {
		const { result, rerender } = renderHook(({ entries }) => usePasswordScores(entries), {
			initialProps: { entries: [login("a", "hunter2")] as Entry[] },
		});
		await waitFor(() => expect(result.current.get("a")).toBe(1));
		rerender({ entries: [login("a", "4z8Kq-Vb2Tn-9wRx")] });
		await waitFor(() => expect(result.current.get("a")).toBe(4));
	});

	it("drops a login that is gone", async () => {
		const kept = login("kept", "hunter2");
		const { result, rerender } = renderHook(({ entries }) => usePasswordScores(entries), {
			initialProps: { entries: [kept, login("gone", "hunter2")] as Entry[] },
		});
		await waitFor(() => expect(result.current.size).toBe(2));
		rerender({ entries: [kept] });
		await waitFor(() => expect(result.current.has("gone")).toBe(false));
	});

	// Breach marks, a sync or an edit can land while a vault is being scored. Starting over each
	// time would never finish a vault that keeps changing.
	it("finishes a vault that changes while it is scored, scoring each password once", async () => {
		off.hold = true;
		const a = login("a", "hunter2");
		const b = login("b", "4z8Kq-Vb2Tn-9wRx");
		const { result, rerender } = renderHook(({ entries }) => usePasswordScores(entries), {
			initialProps: { entries: [a, b] as Entry[] },
		});
		await waitFor(() => expect(off.calls).toHaveLength(1));
		rerender({ entries: [a, b, login("c", "correct-horse")] });
		await waitFor(() => expect(off.calls).toHaveLength(2));
		expect(off.signals[0]?.aborted).toBe(false);
		off.hold = false;
		for (const resume of off.held.splice(0)) resume();
		await waitFor(() => expect(result.current.size).toBe(3));
		expect(off.calls).toEqual([["hunter2", "4z8Kq-Vb2Tn-9wRx"], ["correct-horse"]]);
	});

	// A lock empties the list: scoring nobody is waiting for stops there, not when it finishes.
	it("ends the scoring in progress when the vault locks", async () => {
		off.hold = true;
		const { rerender } = renderHook(({ entries }) => usePasswordScores(entries), {
			initialProps: { entries: [login("a", "hunter2")] as Entry[] },
		});
		await waitFor(() => expect(off.calls).toHaveLength(1));
		rerender({ entries: [] });
		expect(off.signals[0]?.aborted).toBe(true);
	});

	it("scores a login again when it comes back after its scoring was ended", async () => {
		off.hold = true;
		const a = login("a", "hunter2");
		const { result, rerender } = renderHook(({ entries }) => usePasswordScores(entries), {
			initialProps: { entries: [a] as Entry[] },
		});
		await waitFor(() => expect(off.calls).toHaveLength(1));
		rerender({ entries: [] });
		rerender({ entries: [a] });
		await waitFor(() => expect(off.calls).toHaveLength(2));
		off.hold = false;
		for (const resume of off.held.splice(0)) resume();
		await waitFor(() => expect(result.current.get("a")).toBe(1));
	});

	it("ends the scoring in progress when the list goes away", async () => {
		off.hold = true;
		const { unmount } = renderHook(() => usePasswordScores([login("a", "hunter2")]));
		await waitFor(() => expect(off.calls).toHaveLength(1));
		unmount();
		expect(off.signals[0]?.aborted).toBe(true);
	});

	it("gets through a large vault", async () => {
		const entries: Entry[] = Array.from({ length: 500 }, (_, i) => login(`e${i}`, `pw-${i}`));
		const { result } = renderHook(() => usePasswordScores(entries));
		await waitFor(() => expect(result.current.size).toBe(500));
	});
});
