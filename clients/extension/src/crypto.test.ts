import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendMessage = vi.fn(async (_message: unknown) => ({ ok: true, data: true }));

beforeEach(() => {
	vi.resetModules();
	vi.stubGlobal("chrome", { runtime: { sendMessage } });
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe("unwrapping a password slot", () => {
	const slot = {
		password: "pw",
		saltB64: "s",
		slotIdB64: "id",
		magicVersion: new Uint8Array([1, 2]),
		verifierB64: "v",
		wrapIvB64: "w",
		wrappedVekB64: "k",
	};
	const sent = () => sendMessage.mock.calls.at(-1)?.[0] as { payload: Record<string, unknown> };

	it("tells the background when the key replaces the loaded one", async () => {
		const { extensionCrypto } = await import("./crypto");
		const crypto = extensionCrypto.withVault?.("v1") ?? extensionCrypto;
		await crypto.unwrapVekPassword({ ...slot, replacesKey: true });
		expect(sent()).toMatchObject({ vaultId: "v1", payload: { replacesKey: true } });

		await crypto.unwrapVekPassword(slot);
		expect(sent().payload).not.toHaveProperty("replacesKey");
	});
});

describe("a refused operation", () => {
	// The router answers a throw with String(err); a screen matches the code at the start.
	it("rejects with the background's words alone", async () => {
		sendMessage.mockResolvedValueOnce({
			ok: false,
			error: "Error: vek_persistence_failed: install",
		} as never);
		const { extensionCrypto } = await import("./crypto");
		await expect(extensionCrypto.rotateVek()).rejects.toThrow(/^vek_persistence_failed: install$/);
	});
});

describe("encrypting a save's entries", () => {
	it("sends them all in one message and answers in order", async () => {
		const sealed = [{ ciphertext: "1" }, { ciphertext: "2" }];
		sendMessage.mockResolvedValueOnce({ ok: true, data: sealed } as never);
		const { extensionCrypto } = await import("./crypto");
		const crypto = extensionCrypto.withVault?.("v1") ?? extensionCrypto;
		await expect(crypto.encryptEntries?.(["a", "b"])).resolves.toEqual(sealed);
		expect(sendMessage).toHaveBeenCalledTimes(1);
		expect(sendMessage.mock.calls[0]?.[0]).toMatchObject({
			type: "CRYPTO_ENCRYPT_BATCH",
			vaultId: "v1",
			payload: { plaintextJsons: ["a", "b"] },
		});
	});
});
