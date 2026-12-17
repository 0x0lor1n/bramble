import { describe, expect, it, vi } from "vitest";

// CRYPTO_ENCRYPT_BATCH encrypts every entry of a save inside ONE load-the-vek section and answers in
// order, so a save is one round trip to the crypto host instead of one per entry.

const { loads, stub } = vi.hoisted(() => {
	const loads: string[] = [];
	const stub = {
		unlock_with_vek: (vek: string) => loads.push(vek),
		encrypt_entry: (json: string) => ({
			ciphertext: `ct:${json}`,
			iv: "iv",
			wrappedDek: "wd",
			dekIv: "di",
		}),
	};
	return { loads, stub };
});

vi.mock("./wasm-loader", () => ({ loadWasm: async () => stub }));

import { handleHostMessage } from "./offscreen-core";

describe("offscreen CRYPTO_ENCRYPT_BATCH", () => {
	it("encrypts every entry in order, loading the vek once", async () => {
		loads.length = 0;
		const res = await handleHostMessage("CRYPTO_ENCRYPT_BATCH", {
			plaintextJsons: ["a", "b", "c"],
			vekB64: "vek",
		});
		expect(res).toEqual({
			ok: true,
			data: ["a", "b", "c"].map((p) => ({
				ciphertext: `ct:${p}`,
				iv: "iv",
				wrappedDek: "wd",
				dekIv: "di",
			})),
		});
		expect(loads).toEqual(["vek"]);
	});

	it("answers an empty vault with no entries", async () => {
		const res = await handleHostMessage("CRYPTO_ENCRYPT_BATCH", {
			plaintextJsons: [],
			vekB64: "vek",
		});
		expect(res).toEqual({ ok: true, data: [] });
	});

	it("refuses a batch without the vault's key", async () => {
		const res = await handleHostMessage("CRYPTO_ENCRYPT_BATCH", { plaintextJsons: ["a"] });
		expect(res.ok).toBe(false);
	});
});
