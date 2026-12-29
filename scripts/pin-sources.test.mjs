// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pinCheckouts } from './pin-sources.mjs';

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

/** An upstream with two commits; answers its URL and the first commit, which is not the tip. */
function floating(root, name) {
    const upstream = join(root, 'upstream', name);
    mkdirSync(upstream, { recursive: true });
    git(upstream, 'init', '-q', '-b', 'main');
    git(upstream, 'config', 'user.email', 't@example.org');
    git(upstream, 'config', 'user.name', 't');
    // What the real upstreams' GitLab allows, and a file:// remote does not by default.
    git(upstream, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    writeFileSync(join(upstream, 'f'), '1');
    git(upstream, 'add', 'f');
    git(upstream, 'commit', '-qm', 'one');
    const first = git(upstream, 'rev-parse', 'HEAD');
    writeFileSync(join(upstream, 'f'), '2');
    git(upstream, 'commit', '-qam', 'two');
    return { url: `file://${upstream}`, first };
}

test('the checkouts are created at the commits the manifest records', () => {
    const root = mkdtempSync(join(tmpdir(), 'pin-sources-'));
    const pango = floating(root, 'pango');
    const freetype = floating(root, 'freetype');
    const done = pinCheckouts(
        join(root, 'subprojects'),
        { pango: { git: pango.first }, freetype: { git: freetype.first } },
        { pango: pango.url, freetype: freetype.url },
    );
    assert.equal(done.length, 2);
    assert.equal(git(join(root, 'subprojects', 'pango'), 'rev-parse', 'HEAD'), pango.first);
    assert.equal(git(join(root, 'subprojects', 'freetype'), 'rev-parse', 'HEAD'), freetype.first);
});

test('a missing commit, or a checkout that is already there, fails loudly', () => {
    const root = mkdtempSync(join(tmpdir(), 'pin-sources-'));
    const { url, first } = floating(root, 'pango');
    const subprojects = join(root, 'subprojects');
    assert.throws(() => pinCheckouts(subprojects, { pango: {} }, { pango: url }), /no git commit for pango/);
    pinCheckouts(subprojects, { pango: { git: first } }, { pango: url });
    assert.throws(() => pinCheckouts(subprojects, { pango: { git: first } }, { pango: url }), /already exists/);
});
