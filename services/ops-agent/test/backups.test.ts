import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_CONFIG } from '../src/config';
import { JobRegistry } from '../src/jobs';
import { SystemOps } from '../src/system';

test('backup list exposes completed metadata without opening secrets or incomplete sets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orvya-backup-index-'));
  try {
    mkdirSync(join(dir, '.pending', 'secrets'), { recursive: true });
    writeFileSync(join(dir, '.pending', 'database.dump'), 'partial');writeFileSync(join(dir, '.pending', 'secrets', 'env'), 'PRIVATE');
    const system = new SystemOps({ ...DEFAULT_CONFIG, backupsDir: dir }, new JobRegistry(null));
    assert.deepEqual(system.backups(), []);
    const row = { file: 'daily/orvya-2026-10-29T03-15-00-000Z-1234abcd', sizeBytes: 100, createdAt: '2026-10-29T03:15:00Z', kind: 'bundle' };
    writeFileSync(join(dir, 'index.json'), JSON.stringify({ version: 1, backups: [row] }));
    assert.deepEqual(system.backups(), [row]);
    assert.equal(JSON.stringify(system.backups()).includes('PRIVATE'), false);
    const vps = { file: 'vps-20261106T031500Z', sizeBytes: 100, createdAt: '2026-11-06T03:15:00Z', kind: 'bundle' };
    writeFileSync(join(dir, 'index.json'), JSON.stringify({ version: 1, backups: [vps] }));
    assert.deepEqual(system.backups(), [vps]);
    writeFileSync(join(dir, 'index.json'), JSON.stringify({ version: 1, backups: [{ ...row, file: '../secrets/env' }] }));
    assert.throws(() => system.backups(), { code: 'BACKUP_INDEX_INVALID' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('legacy listing skips symlinked directories and private/pending files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orvya-backup-legacy-')), other = mkdtempSync(join(tmpdir(), 'orvya-private-'));
  try {
    writeFileSync(join(other, 'private.dump'), 'private');symlinkSync(other, join(dir, 'linked'));
    writeFileSync(join(dir, 'orvya-legacy.dump'), 'legacy');
    const rows = new SystemOps({ ...DEFAULT_CONFIG, backupsDir: dir }, new JobRegistry(null)).backups();
    assert.equal(rows.length, 1);assert.equal(rows[0].file, 'orvya-legacy.dump');
  } finally { rmSync(dir, { recursive: true, force: true });rmSync(other, { recursive: true, force: true }); }
});
