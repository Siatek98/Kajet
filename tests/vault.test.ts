import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VaultFs } from '../server/src/vaultFs.js';
import { VaultIndexer } from '../server/src/indexer.js';

let dir: string;
let vault: VaultFs;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kajet-test-'));
  await fs.mkdir(path.join(dir, 'vault'));
  vault = new VaultFs(path.join(dir, 'vault'), path.join(dir, 'history'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('VaultFs', () => {
  it.each(['../secret.md', 'a/../../secret.md', '..\\secret.md', '../vault-other/x.md'])(
    'refuses a path outside the vault: %s',
    async (p) => {
      expect(() => vault.resolveSafe(p)).toThrow(/outside vault/);
      await expect(vault.writeText(p, 'x')).rejects.toThrow();
    },
  );

  it('treats a leading slash as relative to the vault', () => {
    expect(vault.resolveSafe('/etc/passwd')).toBe(path.join(dir, 'vault/etc/passwd'));
  });

  it('does not overwrite an existing note on create or rename', async () => {
    await vault.createFile('a.md', 'A');
    await vault.createFile('b.md', 'B');
    await expect(vault.createFile('a.md', 'new')).rejects.toThrow();
    await expect(vault.rename('a.md', 'b.md')).rejects.toThrow();
    expect((await vault.readText('a.md')).content).toBe('A');
    expect((await vault.readText('b.md')).content).toBe('B');
  });

  it('keeps both notes when names collide in the trash', async () => {
    for (const text of ['one', 'two']) {
      await vault.createFile('n.md', text);
      await vault.trash('n.md');
    }
    const trash = path.join(dir, 'vault/.trash');
    expect((await fs.readdir(trash)).sort()).toEqual(['n 1.md', 'n.md']);
    expect(await fs.readFile(path.join(trash, 'n 1.md'), 'utf8')).toBe('two');
  });

  it('stores the previous content as a snapshot outside the vault', async () => {
    await vault.createFile('n.md', 'old');
    await vault.writeText('n.md', 'new');
    const [snap] = await vault.listSnapshots('n.md');
    expect(await vault.readSnapshot('n.md', snap.id)).toBe('old');
    await expect(vault.readSnapshot('n.md', '../../x')).rejects.toThrow(/Invalid/);
    expect(await fs.readdir(path.join(dir, 'vault'))).toEqual(['n.md']);
  });

  it('updates wikilinks on rename and keeps headings, aliases and embeds', async () => {
    await vault.createFile('dir/Old.md', 'self');
    await vault.createFile('x.md', '[[Old]] [[dir/Old#H|alias]] ![[Old]] [[Older]]');
    await vault.rename('dir/Old.md', 'dir/New.md');
    expect(await vault.updateWikilinksOnRename('dir/Old.md', 'dir/New.md', ['dir/Old.md', 'x.md'])).toEqual(['x.md']);
    expect((await vault.readText('x.md')).content).toBe('[[New]] [[dir/New#H|alias]] ![[New]] [[Older]]');
  });
});

describe('VaultIndexer', () => {
  it('extracts tags, headings, aliases and resolved links, ignoring code', async () => {
    await vault.createFile('Target.md', '');
    await vault.createFile(
      'n.md',
      '---\ntags: [alpha]\naliases: [Other]\n---\n# Title\n#beta #123 #ffffff\n[[Target|t]] [[Missing]]\n```\n#code [[Target]]\n# no\n```\n',
    );
    const idx = new VaultIndexer(vault.vaultRoot);
    await idx.rebuild();
    const meta = idx.getNoteMeta('n.md')!;
    expect(meta.tags).toEqual(['alpha', 'beta']);
    expect(meta.aliases).toEqual(['Other']);
    expect(meta.headings.map((h) => h.text)).toEqual(['Title']);
    expect(meta.links.map((l) => l.resolvedPath)).toEqual(['Target.md', null]);
  });

  it('prefers a note in the same folder, then the shortest path', async () => {
    for (const p of ['deep/er/N.md', 'a/N.md', 'a/src.md', 'b/src.md']) await vault.createFile(p, '');
    const idx = new VaultIndexer(vault.vaultRoot);
    await idx.rebuild();
    expect(idx.resolveWikilink('N', 'a/src.md')).toBe('a/N.md');
    expect(idx.resolveWikilink('N', 'b/src.md')).toBe('a/N.md');
  });

  it('does not index .obsidian or .trash', async () => {
    await vault.createFile('.trash/t.md', '');
    await vault.createFile('.obsidian/o.md', '');
    const idx = new VaultIndexer(vault.vaultRoot);
    await idx.rebuild();
    expect(idx.getAllMarkdownPaths()).toEqual([]);
  });
});
