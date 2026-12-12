import { beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for the shell's park (src-tauri/src/cli_unlock.rs): one password, taken once.
const h = vi.hoisted(() => ({
	parked: null as string | null,
	results: [] as unknown[],
	listeners: new Map<string, () => void>(),
}));

vi.mock("@tauri-apps/api/core", () => ({
	invoke: async (cmd: string, args?: unknown) => {
		if (cmd === "cli_unlock_take") {
			const password = h.parked;
			h.parked = null;
			return password;
		}
		if (cmd === "cli_unlock_result") return void h.results.push(args);
		throw new Error(`unexpected ${cmd}`);
	},
}));

vi.mock("@tauri-apps/api/event", () => ({
	listen: async (name: string, cb: () => void) => {
		h.listeners.set(name, cb);
		return () => h.listeners.delete(name);
	},
}));

const { onCliUnlock } = await import("./cli-unlock");

beforeEach(() => {
	h.parked = null;
	h.results = [];
	h.listeners.clear();
});

describe("onCliUnlock", () => {
	it("unlocks with a password given at launch and reports it", async () => {
		h.parked = "hunter2";
		const unlock = vi.fn(async () => {});
		const stop = onCliUnlock(unlock);
		await vi.waitFor(() => expect(h.results).toEqual([{ unlocked: true }]));
		expect(unlock).toHaveBeenCalledExactlyOnceWith("hunter2");
		stop();
	});

	it("takes a forwarded password on the event and reports a refusal", async () => {
		const unlock = vi.fn(async () => {
			throw new Error("Incorrect master password");
		});
		const stop = onCliUnlock(unlock);
		await vi.waitFor(() => expect(h.listeners.has("cli-unlock")).toBe(true));
		expect(unlock).not.toHaveBeenCalled();

		h.parked = "wrong";
		h.listeners.get("cli-unlock")?.();
		await vi.waitFor(() =>
			expect(h.results).toEqual([{ unlocked: false, reason: "Incorrect master password" }]),
		);
		expect(unlock).toHaveBeenCalledExactlyOnceWith("wrong");
		stop();
	});
});
