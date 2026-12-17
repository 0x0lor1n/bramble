// node --test scripts/page-alignment.test.ts

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deflateRawSync } from "node:zlib";
import { apkProblems, elfProblems } from "./page-alignment.ts";

const PT_LOAD = 1;
const PT_GNU_RELRO = 0x6474e552;

type Phdr = { type: number; offset: number; vaddr: number; memsz: number; align: number };

/** A 64-bit little-endian ELF that is only a header and its program headers. */
function elf(phdrs: Phdr[]): Buffer {
	const b = Buffer.alloc(64 + 56 * phdrs.length);
	b.write("\x7fELF", 0, "latin1");
	b[4] = 2; // ELFCLASS64
	b[5] = 1; // little-endian
	b.writeBigUInt64LE(64n, 0x20); // e_phoff
	b.writeUInt16LE(56, 0x36); // e_phentsize
	b.writeUInt16LE(phdrs.length, 0x38); // e_phnum
	phdrs.forEach((p, i) => {
		const o = 64 + 56 * i;
		b.writeUInt32LE(p.type, o);
		b.writeBigUInt64LE(BigInt(p.offset), o + 8);
		b.writeBigUInt64LE(BigInt(p.vaddr), o + 16);
		b.writeBigUInt64LE(BigInt(p.memsz), o + 32);
		b.writeBigUInt64LE(BigInt(p.memsz), o + 40);
		b.writeBigUInt64LE(BigInt(p.align), o + 48);
	});
	return b;
}

// JNA 5.19.1's arm64 libjnidispatch.so, which loads on 16 KB pages.
const jna519 = elf([
	{ type: PT_LOAD, offset: 0, vaddr: 0, memsz: 0x25338, align: 0x4000 },
	{ type: PT_LOAD, offset: 0x27b98, vaddr: 0x2bb98, memsz: 0x0ee8, align: 0x4000 },
	{ type: PT_GNU_RELRO, offset: 0x27b98, vaddr: 0x2bb98, memsz: 0x468, align: 1 },
]);
// JNA 5.14.0's: 64 KB segments, but RELRO ends on an 8 KB boundary. A 16 KB-page phone refuses it
// with "program alignment (8192) cannot be smaller than system page size (16384)".
const jna514 = elf([
	{ type: PT_LOAD, offset: 0, vaddr: 0, memsz: 0x25338, align: 0x10000 },
	{ type: PT_LOAD, offset: 0x25ba0, vaddr: 0x35ba0, memsz: 0x0ee0, align: 0x10000 },
	{ type: PT_GNU_RELRO, offset: 0x25ba0, vaddr: 0x35ba0, memsz: 0x460, align: 1 },
]);

describe("elfProblems", () => {
	it("passes a library a 16 KB-page phone loads", () => {
		assert.deepEqual(elfProblems(jna519), []);
	});

	it("catches a RELRO segment that ends off a 16 KB boundary", () => {
		assert.deepEqual(elfProblems(jna514), ["RELRO ends at 0x36000, 8 KB-aligned"]);
	});

	it("catches a segment aligned to 4 KB", () => {
		const old = elf([{ type: PT_LOAD, offset: 0, vaddr: 0, memsz: 0x1000, align: 0x1000 }]);
		assert.deepEqual(elfProblems(old), ["a LOAD segment is aligned to 4 KB"]);
	});

	it("rejects what isn't a 64-bit ELF", () => {
		assert.throws(() => elfProblems(Buffer.from("not an elf")), /not a 64-bit ELF/);
	});
});

/** A zip of the given files, each stored or deflated, without checksums (the reader ignores them). */
function zip(files: { name: string; data: Buffer; deflate?: boolean }[]): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;
	for (const f of files) {
		const body = f.deflate ? deflateRawSync(f.data) : f.data;
		const name = Buffer.from(f.name);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(f.deflate ? 8 : 0, 8);
		local.writeUInt32LE(body.length, 18);
		local.writeUInt32LE(f.data.length, 22);
		local.writeUInt16LE(name.length, 26);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(f.deflate ? 8 : 0, 10);
		central.writeUInt32LE(body.length, 20);
		central.writeUInt32LE(f.data.length, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt32LE(offset, 42);
		locals.push(local, name, body);
		centrals.push(central, name);
		offset += local.length + name.length + body.length;
	}
	const cd = Buffer.concat(centrals);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(cd.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, cd, end]);
}

describe("apkProblems", () => {
	it("checks every 64-bit library, stored or deflated, and nothing else", () => {
		const apk = zip([
			{ name: "lib/arm64-v8a/libvault_crypto.so", data: jna519 },
			{ name: "lib/arm64-v8a/libjnidispatch.so", data: jna514 },
			{ name: "lib/x86_64/libjnidispatch.so", data: jna514, deflate: true },
			// 32-bit ABIs never run on 16 KB pages, and these aren't ELF at all here.
			{ name: "lib/armeabi-v7a/libjnidispatch.so", data: Buffer.from("32-bit") },
			{ name: "assets/public/index.html", data: Buffer.from("<html>") },
		]);
		assert.deepEqual(apkProblems(apk), [
			"lib/arm64-v8a/libjnidispatch.so: RELRO ends at 0x36000, 8 KB-aligned",
			"lib/x86_64/libjnidispatch.so: RELRO ends at 0x36000, 8 KB-aligned",
		]);
	});

	it("passes an apk whose libraries all load", () => {
		assert.deepEqual(
			apkProblems(zip([{ name: "lib/x86_64/libvault_crypto.so", data: jna519 }])),
			[],
		);
	});

	it("says so when an apk has no 64-bit library to check", () => {
		assert.throws(() => apkProblems(zip([])), /no 64-bit native libraries/);
	});
});
