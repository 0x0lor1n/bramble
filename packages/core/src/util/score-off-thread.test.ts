import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scorePasswords } from "./score-off-thread";

// A vault's worth of passwords is scored by a few workers in parallel, each ended once it answers;
// a share whose worker can't start or stops is scored on the page, and a few are scored there
// without a worker at all.

// The page's own scorer answers 0, so a score shows where it was made.
vi.mock("./password-strength", async (original) => ({
	...(await original<typeof import("./password-strength")>()),
	loadPasswordScorer: async () => () => 0,
}));

const workerScore = (p: string) => (p.length % 4) + 1;

function fakeWorker(crash = false) {
	const w = {
		terminated: false,
		posted: [] as { passwords: string[] }[],
		onmessage: null as ((e: { data: unknown }) => void) | null,
		onerror: null as ((e: { preventDefault(): void }) => void) | null,
		onmessageerror: null as ((e: unknown) => void) | null,
		postMessage(msg: { passwords: string[] }) {
			w.posted.push(msg);
			queueMicrotask(() => {
				if (w.terminated) return;
				if (crash) w.onerror?.({ preventDefault() {} });
				else w.onmessage?.({ data: { scores: msg.passwords.map(workerScore) } });
			});
		},
		terminate() {
			w.terminated = true;
		},
	};
	return w;
}

const passwords = (n: number) => Array.from({ length: n }, (_, i) => `password-${i}`);

beforeEach(() => {
	vi.stubGlobal("Worker", class {});
	vi.stubGlobal("navigator", { hardwareConcurrency: 8 });
});
afterEach(() => vi.unstubAllGlobals());

describe("scorePasswords", () => {
	it("splits a vault's passwords across workers and answers in their order", async () => {
		const workers: ReturnType<typeof fakeWorker>[] = [];
		const spawn = () => {
			const w = fakeWorker();
			workers.push(w);
			return w as unknown as Worker;
		};
		const all = passwords(2000);
		const scores = await scorePasswords(all, { spawn });
		expect(scores).toEqual(all.map(workerScore));
		expect(workers.length).toBe(4);
		expect(workers.flatMap((w) => w.posted.flatMap((m) => m.passwords))).toEqual(all);
		expect(workers.every((w) => w.terminated)).toBe(true);
	});

	it("scores a few passwords on the page without starting a worker", async () => {
		const spawn = vi.fn(() => fakeWorker() as unknown as Worker);
		expect(await scorePasswords(["a", "bb"], { spawn })).toEqual([0, 0]);
		expect(spawn).not.toHaveBeenCalled();
	});

	it("scores on the page where no worker can start", async () => {
		const spawn = () => {
			throw new Error("no workers here");
		};
		expect(await scorePasswords(passwords(1000), { spawn })).toEqual(Array(1000).fill(0));
	});

	it("scores a stopped worker's share on the page and keeps the others' answers", async () => {
		let n = 0;
		const spawn = () => fakeWorker(n++ === 1) as unknown as Worker;
		const all = passwords(2000);
		const scores = await scorePasswords(all, { spawn });
		expect(scores.slice(0, 500)).toEqual(all.slice(0, 500).map(workerScore));
		expect(scores.slice(500, 1000)).toEqual(Array(500).fill(0));
		expect(scores.slice(1000)).toEqual(all.slice(1000).map(workerScore));
	});

	it("ends every worker when the caller leaves", async () => {
		const workers: ReturnType<typeof fakeWorker>[] = [];
		const spawn = () => {
			const w = fakeWorker();
			w.postMessage = (msg) => {
				w.posted.push(msg);
			};
			workers.push(w);
			return w as unknown as Worker;
		};
		const leave = new AbortController();
		const scoring = scorePasswords(passwords(2000), { spawn, signal: leave.signal });
		leave.abort();
		await expect(scoring).rejects.toThrow(/left/);
		expect(workers).toHaveLength(4);
		expect(workers.every((w) => w.terminated)).toBe(true);
	});

	it("stops scoring on the page when the caller leaves", async () => {
		const leave = new AbortController();
		leave.abort();
		await expect(scorePasswords(["a", "bb"], { signal: leave.signal })).rejects.toThrow(/left/);
	});
});
