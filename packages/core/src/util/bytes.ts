// Byte <-> base64 / hex conversions. The single home for these; do not re-implement
// them. nostr.ts works in hex (wire format), the wasm + storage in base64.

const HEX = "0123456789abcdef";

// A vault file is megabytes, converted several times per open and per save. The engine's own
// base64 (Chrome 140, Firefox 133, Safari 18.2) is used where it exists; elsewhere the JS below,
// which turns bytes into text in slices rather than one character at a time (9 MB: 320 -> 36 ms).
type Base64Bytes = Uint8Array & { toBase64?(): string };
type Base64Ctor = { fromBase64?(b64: string): Uint8Array };

/** Bytes per String.fromCharCode call: well under every engine's argument limit. */
const CHARS_PER_CALL = 0x8000;

export function bytesToBase64(bytes: Uint8Array): string {
	const native = (bytes as Base64Bytes).toBase64;
	if (typeof native === "function") return native.call(bytes);
	let s = "";
	for (let i = 0; i < bytes.length; i += CHARS_PER_CALL) {
		s += String.fromCharCode.apply(
			null,
			bytes.subarray(i, i + CHARS_PER_CALL) as unknown as number[],
		);
	}
	return btoa(s);
}

export function base64ToBytes(b64: string): Uint8Array {
	const native = (Uint8Array as unknown as Base64Ctor).fromBase64;
	if (typeof native === "function") return native.call(Uint8Array, b64);
	const s = atob(b64);
	const out = new Uint8Array(s.length);
	for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
	return out;
}

/** Whether two byte arrays hold the same bytes. Compares 32-bit words where both views start on a
 *  word: a byte at a time took ~60 ms on a 9 MB vault file, words ~3 ms. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let i = 0;
	if (a.byteOffset % 4 === 0 && b.byteOffset % 4 === 0) {
		const words = a.length >>> 2;
		const x = new Uint32Array(a.buffer, a.byteOffset, words);
		const y = new Uint32Array(b.buffer, b.byteOffset, words);
		for (let w = 0; w < words; w++) if (x[w] !== y[w]) return false;
		i = words << 2;
	}
	for (; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

export function bytesToHex(bytes: Uint8Array): string {
	let s = "";
	for (const b of bytes) s += HEX[b >> 4]! + HEX[b & 15]!;
	return s;
}

export function hexToBytes(hex: string): Uint8Array {
	const out = new Uint8Array(hex.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
}

export const hexToBase64 = (hex: string): string => bytesToBase64(hexToBytes(hex));
export const base64ToHex = (b64: string): string => bytesToHex(base64ToBytes(b64));

// base64url (RFC 4648 §5, unpadded): the WebAuthn wire encoding. The Rust core and
// storage use STANDARD base64, so these convert at the WebAuthn boundary.
export const base64ToBase64Url = (b64: string): string =>
	b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const base64UrlToBase64 = (b64url: string): string => {
	const rem = b64url.length % 4;
	return b64url.replace(/-/g, "+").replace(/_/g, "/") + (rem ? "=".repeat(4 - rem) : "");
};
export const bytesToBase64Url = (bytes: Uint8Array): string =>
	base64ToBase64Url(bytesToBase64(bytes));
export const base64UrlToBytes = (b64url: string): Uint8Array =>
	base64ToBytes(base64UrlToBase64(b64url));
