// The scoring worker: scores one share of a vault's passwords and answers once. Spawned and ended
// by score-off-thread.ts, so it holds them only until it answers.

import { loadPasswordScorer } from "./password-strength";

self.onmessage = async (e: MessageEvent<{ passwords: string[] }>) => {
	try {
		const score = await loadPasswordScorer();
		self.postMessage({ scores: e.data.passwords.map(score) });
	} catch {
		// No scores: the page scores this share itself.
		self.postMessage({ scores: null });
	}
};
