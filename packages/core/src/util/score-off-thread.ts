// Scoring a vault's passwords off the page's thread. zxcvbn takes most of a millisecond a password,
// so 2000 logins took 1.5 s in one thread; split across a few module workers they score in
// parallel. Each worker loads its own estimator and is ended once it answers, within a second, so
// none is cancelled. A share whose worker can't start or stops is scored on the page, in slices
// that let it breathe; so are a few passwords, which aren't worth a worker loading the dictionary.

import { loadPasswordScorer, type StrengthScore } from "./password-strength";

/** Fewer than this are scored on the page. */
const OFF_THREAD_FROM = 200;
const MAX_WORKERS = 4;
/** A worker for every this many passwords, up to MAX_WORKERS. */
const PER_WORKER = 250;
/** How long scoring on the page may hold it before it yields: about half a frame. */
const SLICE_MS = 8;

function spawnScoreWorker(): Worker {
	return new Worker(new URL("./score-worker.ts", import.meta.url), { type: "module" });
}

const yieldToPage = () => new Promise((resolve) => setTimeout(resolve, 0));

async function scoreOnPage(passwords: readonly string[]): Promise<StrengthScore[]> {
	const score = await loadPasswordScorer();
	const scores: StrengthScore[] = [];
	let sliceStart = performance.now();
	for (const password of passwords) {
		scores.push(score(password));
		if (performance.now() - sliceStart > SLICE_MS) {
			await yieldToPage();
			sliceStart = performance.now();
		}
	}
	return scores;
}

function scoreInWorker(share: readonly string[], spawn: () => Worker): Promise<StrengthScore[]> {
	let worker: Worker;
	try {
		worker = spawn();
	} catch {
		return scoreOnPage(share);
	}
	return new Promise((resolve, reject) => {
		const onPage = () => {
			worker.terminate();
			scoreOnPage(share).then(resolve, reject);
		};
		worker.onmessage = (e: MessageEvent) => {
			const scores = e.data?.scores;
			if (!Array.isArray(scores) || scores.length !== share.length) return onPage();
			worker.terminate();
			resolve(scores);
		};
		worker.onerror = (e) => {
			e.preventDefault();
			onPage();
		};
		worker.onmessageerror = onPage;
		worker.postMessage({ passwords: share });
	});
}

function workerCount(passwords: number): number {
	if (passwords < OFF_THREAD_FROM || typeof Worker === "undefined") return 0;
	const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 2;
	return Math.max(1, Math.min(MAX_WORKERS, cores - 1, Math.ceil(passwords / PER_WORKER)));
}

/** zxcvbn scores of `passwords`, in their order. */
export async function scorePasswords(
	passwords: readonly string[],
	{ spawn = spawnScoreWorker }: { spawn?: () => Worker } = {},
): Promise<StrengthScore[]> {
	const pool = workerCount(passwords.length);
	if (pool === 0) return scoreOnPage(passwords);
	const size = Math.ceil(passwords.length / pool);
	const shares = Array.from({ length: pool }, (_, i) => passwords.slice(i * size, (i + 1) * size));
	return (await Promise.all(shares.map((share) => scoreInWorker(share, spawn)))).flat();
}
