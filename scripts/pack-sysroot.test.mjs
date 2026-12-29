// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { absolutePaths, gioModules, isPageAligned, loadAlignments, rewritePc } from './pack-sysroot.mjs';

const NDK_LIBZ =
    '/opt/ndk/toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib/aarch64-linux-android/21/libz.so';

test('prefix becomes relative to the .pc file', () => {
    const out = rewritePc('prefix=/\nexec_prefix=/\nlibdir=${prefix}/lib/arm64-v8a', 'arm64-v8a');
    assert.equal(out, 'prefix=${pcfiledir}/../../..\nexec_prefix=${prefix}\nlibdir=${prefix}/lib/arm64-v8a');
});

test('includedir moves under include/<abi>, subdirectories kept', () => {
    const out = rewritePc('includedir=${prefix}/include\nx=${prefix}/include/libpng16\ny=${prefix}/includes', 'x86_64');
    assert.equal(out, 'includedir=${prefix}/include/x86_64\nx=${prefix}/include/x86_64/libpng16\ny=${prefix}/includes');
});

test('the NDK libz path becomes -lz', () => {
    const out = rewritePc(`Libs.private: -lm ${NDK_LIBZ} -pthread`, 'arm64-v8a');
    assert.equal(out, 'Libs.private: -lm -lz -pthread');
});

test('-I of the NDK sysroot include dir is dropped', () => {
    const out = rewritePc('Cflags: -I${includedir} -I/opt/ndk/toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/include', 'x86_64');
    assert.equal(out, 'Cflags: -I${includedir}');
});

test('an absolute path left in Cflags or Libs is reported, variables are not', () => {
    const text = 'sysconfdir=/etc\nCflags: -I${includedir}\nLibs: -L/usr/lib -lfoo';
    assert.deepEqual(absolutePaths('foo.pc', text), ['foo.pc:3: Libs: -L/usr/lib -lfoo']);
});

test('OpenSSL\'s .pc files take the same rewrite', () => {
    const pc = 'prefix=/\nexec_prefix=${prefix}\nlibdir=${exec_prefix}/lib/x86_64\nincludedir=${prefix}/include \n';
    const text = rewritePc(pc, 'x86_64');
    assert.match(text, /^prefix=\$\{pcfiledir\}\/\.\.\/\.\.\/\.\.$/m);
    assert.match(text, /^includedir=\$\{prefix\}\/include\/x86_64 $/m);
});

test('gioModules lists the loadable modules, sorted, and nothing else', () => {
    const lib = mkdtempSync(join(tmpdir(), 'gio-modules-'));
    try {
        assert.deepEqual(gioModules(lib), []);
        mkdirSync(join(lib, 'gio', 'modules'), { recursive: true });
        for (const name of ['libgioopenssl.so', 'giomodule.cache', 'libgioenvironmentproxy.so', 'notes.txt']) {
            writeFileSync(join(lib, 'gio', 'modules', name), '');
        }
        assert.deepEqual(gioModules(lib), ['libgioenvironmentproxy.so', 'libgioopenssl.so']);
    } finally {
        rmSync(lib, { recursive: true, force: true });
    }
});

test('LOAD alignments are read from llvm-readelf -lW, other segments are not', () => {
    const output = (align) => `Program Headers:
  Type           Offset   VirtAddr           PhysAddr           FileSiz  MemSiz   Flg Align
  PHDR           0x000040 0x0000000000000040 0x0000000000000040 0x000230 0x000230 R   0x8
  LOAD           0x000000 0x0000000000000000 0x0000000000000000 0x0063bc 0x0063bc R   ${align}
  LOAD           0x0063c0 0x00000000000073c0 0x00000000000073c0 0x007d10 0x007d10 R E ${align}
  GNU_RELRO      0x00e0d0 0x00000000000100d0 0x00000000000100d0 0x000718 0x000f30 R   0x1

 Section to Segment mapping:
   01     .dynsym .text`;
    assert.deepEqual(loadAlignments(output('0x4000')), [0x4000, 0x4000]);
    assert.ok(isPageAligned(loadAlignments(output('0x4000'))));
    assert.ok(isPageAligned(loadAlignments(output('0x10000'))));
    assert.ok(!isPageAligned(loadAlignments(output('0x1000'))));
});

test('one 4 KB segment, or none read at all, is not aligned', () => {
    assert.ok(!isPageAligned([0x4000, 0x1000]));
    assert.ok(!isPageAligned([]));
});

test('host-typelibs compiles included namespaces the build lacks', { skip: !existsSync('/usr/share/gir-1.0/cairo-1.0.gir') }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'host-typelibs-'));
    try {
        mkdirSync(join(dir, 'build'));
        mkdirSync(join(dir, 'out'));
        writeFileSync(join(dir, 'build', 'X-1.0.gir'), '<repository><include name="cairo" version="1.0"/></repository>');
        for (const ns of ['GLib-2.0', 'GObject-2.0']) writeFileSync(join(dir, 'out', `${ns}.typelib`), '');
        const helper = join(dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'host-typelibs');
        const out = execFileSync(helper, [join(dir, 'build'), join(dir, 'out'), join(dir, 'tmp')], { encoding: 'utf8' });
        assert.equal(out, 'cairo-1.0\n');
        assert.ok(existsSync(join(dir, 'out', 'cairo-1.0.typelib')));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
