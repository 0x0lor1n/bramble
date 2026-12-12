import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// A master password from `--unlock-password-file`. The shell parks it and only signals that one is
// waiting (src-tauri/src/cli_unlock.rs); taking it on subscribe covers a password given at launch.

/** Unlock with each password the shell is handed. Returns an unsubscribe. */
export function onCliUnlock(unlock: (password: string) => Promise<void>): () => void {
	const take = () =>
		void invoke<string | null>("cli_unlock_take")
			.then(async (password) => {
				if (password === null) return;
				try {
					await unlock(password);
					await invoke("cli_unlock_result", { unlocked: true });
				} catch (e) {
					const reason = e instanceof Error ? e.message : String(e);
					await invoke("cli_unlock_result", { unlocked: false, reason });
				}
			})
			.catch((e) => console.error("[unlock] cli unlock:", e));

	const stop = listen("cli-unlock", take);
	take();
	return () => {
		void stop.then((unlisten) => unlisten()).catch(() => {});
	};
}
