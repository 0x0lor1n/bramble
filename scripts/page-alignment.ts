// Phones with 16 KB memory pages refuse to load a native library whose segments don't line up on
// 16 KB, and Bramble then crashes at launch, before any screen shows. The loader judges where a
// segment ENDS as well as its p_align: JNA 5.14's libjnidispatch.so had 64 KB segments, but its
// RELRO ended on an 8 KB boundary, so bionic said "program alignment (8192) cannot be smaller than
// system page size (16384)". Every 64-bit library in the apk is checked before a release is signed.
//
// node scripts/page-alignment.ts <apk>

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

const PAGE = 16384;
const PT_LOAD = 1;
const PT_GNU_RELRO = 0x6474e552;

/** The largest power of two that divides n, in KB, for the message. */
const boundaryKb = (n: bigint) => Number(n & -n) / 1024;

/** What a 16 KB-page loader would refuse in one 64-bit ELF; empty when it loads. */
export function elfProblems(elf: Buffer): string[] {
	if (elf.length < 64 || elf.toString("latin1", 0, 4) !== "\x7fELF" || elf[4] !== 2 || elf[5] !== 1)
		throw new Error("not a 64-bit ELF");
	const phoff = Number(elf.readBigUInt64LE(0x20));
	const phentsize = elf.readUInt16LE(0x36);
	const phnum = elf.readUInt16LE(0x38);
	const page = BigInt(PAGE);
	const problems = new Set<string>();
	for (let i = 0; i < phnum; i++) {
		const o = phoff + i * phentsize;
		const type = elf.readUInt32LE(o);
		const offset = elf.readBigUInt64LE(o + 8);
		const vaddr = elf.readBigUInt64LE(o + 16);
		const memsz = elf.readBigUInt64LE(o + 40);
		const align = elf.readBigUInt64LE(o + 48);
		if (type === PT_LOAD) {
			if (align < page) problems.add(`a LOAD segment is aligned to ${Number(align) / 1024} KB`);
			else if ((vaddr - offset) % page !== 0n)
				problems.add(
					`a LOAD segment at 0x${vaddr.toString(16)} can't be mapped from its file offset`,
				);
		}
		if (type === PT_GNU_RELRO) {
			const end = vaddr + memsz;
			if (end % page !== 0n)
				problems.add(`RELRO ends at 0x${end.toString(16)}, ${boundaryKb(end)} KB-aligned`);
		}
	}
	return [...problems];
}

/** Each file in a zip, by name. Enough of the format for an apk: no zip64, no encryption. */
function* zipEntries(zip: Buffer): Generator<{ name: string; data: () => Buffer }> {
	let end = zip.length - 22;
	while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
	if (end < 0) throw new Error("not a zip file");
	const count = zip.readUInt16LE(end + 10);
	let p = zip.readUInt32LE(end + 16);
	for (let i = 0; i < count; i++) {
		if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error("broken zip central directory");
		const method = zip.readUInt16LE(p + 10);
		const size = zip.readUInt32LE(p + 20);
		const nameLen = zip.readUInt16LE(p + 28);
		const local = zip.readUInt32LE(p + 42);
		const name = zip.toString("utf8", p + 46, p + 46 + nameLen);
		p += 46 + nameLen + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
		yield {
			name,
			data: () => {
				const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
				const body = zip.subarray(start, start + size);
				if (method === 0) return body;
				if (method === 8) return inflateRawSync(body);
				throw new Error(`${name}: zip method ${method}`);
			},
		};
	}
}

/** "<path>: <problem>" for every 64-bit native library in an apk that a 16 KB-page phone refuses. */
export function apkProblems(apk: Buffer): string[] {
	const problems: string[] = [];
	let checked = 0;
	for (const entry of zipEntries(apk)) {
		// 32-bit ABIs don't run on 16 KB-page phones.
		if (!/^lib\/(arm64-v8a|x86_64)\/[^/]+\.so$/.test(entry.name)) continue;
		checked++;
		for (const problem of elfProblems(entry.data())) problems.push(`${entry.name}: ${problem}`);
	}
	if (checked === 0) throw new Error("no 64-bit native libraries in the apk");
	return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const apk = process.argv[2];
	if (!apk) {
		console.error("usage: node scripts/page-alignment.ts <apk>");
		process.exit(2);
	}
	const problems = apkProblems(readFileSync(apk));
	for (const p of problems) console.error(p);
	if (problems.length) {
		console.error(`${apk} won't open on phones with 16 KB pages`);
		process.exit(1);
	}
	console.log(`${apk}: every 64-bit native library loads on 16 KB pages`);
}
