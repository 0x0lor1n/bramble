import { afterEach, describe, expect, it, vi } from "vitest";
import { base64ToBytes, bytesToBase64, sameBytes } from "./bytes";

const bytes = (n: number, seed = 7) =>
	Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255);
// The plain one-character-at-a-time encoding, as the reference.
const reference = (b: Uint8Array) => btoa(Array.from(b, (c) => String.fromCharCode(c)).join(""));
const decodeReference = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

describe("sameBytes", () => {
	it("is true for the same bytes, at every length a word compare leaves a tail at", () => {
		for (let n = 0; n <= 9; n++) expect(sameBytes(bytes(n), bytes(n))).toBe(true);
		expect(sameBytes(bytes(100_003), bytes(100_003))).toBe(true);
	});

	it("finds a difference anywhere: first, middle, last, and in the tail", () => {
		for (const at of [0, 4, 50_000, 100_000, 100_002]) {
			const other = bytes(100_003);
			other[at] = (other[at] ?? 0) ^ 1;
			expect(sameBytes(bytes(100_003), other)).toBe(false);
		}
	});

	it("is false for different lengths", () => {
		expect(sameBytes(bytes(8), bytes(9))).toBe(false);
		expect(sameBytes(new Uint8Array(0), bytes(1))).toBe(false);
	});

	// A view into a larger buffer (a subarray, a file's slice) can start at any byte.
	it("compares views that don't start on a word", () => {
		const a = bytes(41).subarray(1);
		const b = new Uint8Array(43).subarray(3);
		b.set(a);
		expect(sameBytes(a, b)).toBe(true);
		b[39] = (b[39] ?? 0) ^ 1;
		expect(sameBytes(a, b)).toBe(false);
	});
});

describe("base64", () => {
	afterEach(() => {
		delete (Uint8Array.prototype as { toBase64?: unknown }).toBase64;
		delete (Uint8Array as { fromBase64?: unknown }).fromBase64;
	});

	it("encodes and decodes like the standard, at every padding and across several slices", () => {
		for (const n of [0, 1, 2, 3, 4, 5, 32_767, 32_768, 32_769, 100_003]) {
			const b = bytes(n);
			expect(bytesToBase64(b)).toBe(reference(b));
			expect(base64ToBytes(reference(b))).toEqual(b);
		}
	});

	it("encodes a view of part of a buffer, not the whole buffer", () => {
		const whole = bytes(100);
		expect(bytesToBase64(whole.subarray(10, 20))).toBe(reference(whole.subarray(10, 20)));
	});

	// Chrome 140, Firefox 133 and Safari 18.2 have their own, many times faster than the JS.
	it("uses the engine's own base64 where it has one", () => {
		const toBase64 = vi.fn(function (this: Uint8Array) {
			return reference(this);
		});
		const fromBase64 = vi.fn(decodeReference);
		Object.assign(Uint8Array.prototype, { toBase64 });
		Object.assign(Uint8Array, { fromBase64 });
		const b = bytes(1000);
		expect(bytesToBase64(b)).toBe(reference(b));
		expect(base64ToBytes(reference(b))).toEqual(b);
		expect(toBase64).toHaveBeenCalledTimes(1);
		expect(fromBase64).toHaveBeenCalledTimes(1);
	});

	it("refuses text that isn't base64", () => {
		expect(() => base64ToBytes("not base64!")).toThrow();
	});
});
