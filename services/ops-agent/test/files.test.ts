import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { maskCommand, ProcReader } from '../src/proc';
import { readFileBackward } from '../src/system';
import { ipAllowed } from '../src/net';
import { demux, redactEnv, computeStats } from '../src/docker';

test('readFileBackward pagina por cursor e filtra por substring', () => {
  const dir = mkdtempSync(join(tmpdir(), 'opsagent-'));
  const f = join(dir, 'x.log');
  writeFileSync(f, Array.from({ length: 10 }, (_, i) => `linha ${i}${i % 3 === 0 ? ' ERROR' : ''}`).join('\n') + '\n');
  const p1 = readFileBackward(f, { cursor: null, needle: '', limit: 4 });
  assert.deepEqual(p1.lines.map((l) => l.message), ['linha 9 ERROR', 'linha 8', 'linha 7', 'linha 6 ERROR']);
  const p2 = readFileBackward(f, { cursor: Number(p1.nextCursor), needle: '', limit: 4 });
  assert.deepEqual(p2.lines.map((l) => l.message), ['linha 5', 'linha 4', 'linha 3 ERROR', 'linha 2']);
  const p3 = readFileBackward(f, { cursor: Number(p2.nextCursor), needle: '', limit: 4 });
  assert.deepEqual(p3.lines.map((l) => l.message), ['linha 1', 'linha 0 ERROR']);
  assert.equal(p3.nextCursor, null);
  const err = readFileBackward(f, { cursor: null, needle: 'error', limit: 50 });
  assert.equal(err.lines.length, 4);
});

test('maskCommand mascara segredos e limita a 200 caracteres', () => {
  assert.equal(maskCommand('node app.js --password=abc123 --port 80'), 'node app.js --password=•••• --port 80');
  assert.equal(maskCommand('redis-server --requirepass s3cr3t'), 'redis-server --requirepass ••••');
  assert.equal(maskCommand('psql postgresql://user:pw@db/x'), 'psql postgresql://user:••••@db/x');
  assert.equal(maskCommand('env API_TOKEN=xyz run'), 'env API_TOKEN=•••• run');
  assert.equal(maskCommand('a'.repeat(300)).length, 200);
});

test('ProcReader lê fixtures de /proc', () => {
  const root = mkdtempSync(join(tmpdir(), 'proc-'));
  writeFileSync(join(root, 'stat'), 'cpu  100 0 100 700 100 0 0 0 0 0\ncpu0 50 0 50 350 50 0 0 0 0 0\ncpu1 50 0 50 350 50 0 0 0 0 0\nbtime 1700000000\n');
  writeFileSync(join(root, 'meminfo'), 'MemTotal: 1000 kB\nMemFree: 100 kB\nMemAvailable: 400 kB\nBuffers: 10 kB\nCached: 200 kB\nSwapTotal: 100 kB\nSwapFree: 75 kB\n');
  writeFileSync(join(root, 'loadavg'), '0.50 0.40 0.30 1/100 1234\n');
  writeFileSync(join(root, 'uptime'), '3600.55 7000.00\n');
  writeFileSync(join(root, 'mounts'), '/dev/sda1 / ext4 rw 0 0\n/dev/sda1 /var/lib/docker ext4 rw 0 0\noverlay /var/lib/docker/overlay2/x overlay rw 0 0\ntmpfs /run tmpfs rw 0 0\n');
  const pr = new ProcReader(root, root);
  assert.deepEqual(pr.cpuTimes().all, [800, 1000]);
  assert.equal(pr.cpuTimes().cores.length, 2);
  const m = pr.meminfo();
  assert.equal(m.mem.total, 1000 * 1024);
  assert.equal(m.mem.used, 600 * 1024);
  assert.equal(m.swap.used, 25 * 1024);
  assert.deepEqual(pr.loadavg(), { '1': 0.5, '5': 0.4, '15': 0.3 });
  assert.equal(pr.uptimeSeconds(), 3600);
  const mounts = pr.mounts(() => ({ bsize: 4096, blocks: 1000, bfree: 250, bavail: 200, files: 100, ffree: 40 }));
  assert.equal(mounts.length, 1);
  assert.equal(mounts[0].mount, '/');
  assert.equal(mounts[0].used, 750 * 4096);
  assert.equal(mounts[0].inodesUsed, 60);
});

test('ProcReader mede a raiz overlay sem incluir camadas internas do Docker', () => {
  const root = mkdtempSync(join(tmpdir(), 'proc-overlay-'));
  writeFileSync(join(root, 'mounts'), 'overlay / overlay rw 0 0\noverlay /var/lib/docker/overlay2/x overlay rw 0 0\ntmpfs /run tmpfs rw 0 0\n');
  const mounts = new ProcReader(root, root).mounts(() => ({ bsize: 4096, blocks: 1000, bfree: 250, bavail: 200, files: 100, ffree: 40 }));
  assert.equal(mounts.length, 1);
  assert.equal(mounts[0].mount, '/');
  assert.equal(mounts[0].fs, 'overlay');
  assert.equal(mounts[0].used, 750 * 4096);
});

test('ipAllowed aceita loopback e redes Docker, recusa IP público', () => {
  const c = ['127.0.0.0/8', '::1/128', '172.16.0.0/12'];
  assert.equal(ipAllowed('127.0.0.1', c), true);
  assert.equal(ipAllowed('::ffff:172.18.0.5', c), true);
  assert.equal(ipAllowed('::1', c), true);
  assert.equal(ipAllowed('172.32.0.1', c), false);
  assert.equal(ipAllowed('187.77.254.73', c), false);
});

test('demux de logs Docker, stats e redação de env', () => {
  const frame = (t: number, s: string) => Buffer.concat([Buffer.from([t, 0, 0, 0]), Buffer.from([0, 0, 0, Buffer.byteLength(s)]), Buffer.from(s)]);
  const d = demux(Buffer.concat([frame(1, 'ola\n'), frame(2, 'erro\n')]), false);
  assert.deepEqual(d, [{ stream: 'stdout', text: 'ola\n' }, { stream: 'stderr', text: 'erro\n' }]);
  assert.deepEqual(redactEnv(['A=1', 'DB_PASSWORD=x', 'API_KEY=y']), ['A=1', 'DB_PASSWORD=••••', 'API_KEY=••••']);
  assert.deepEqual(redactEnv(['A=1'], true), ['A=••••']);
  const st = computeStats({ cpu_stats: { cpu_usage: { total_usage: 200 }, system_cpu_usage: 2000, online_cpus: 2 }, precpu_stats: { cpu_usage: { total_usage: 100 }, system_cpu_usage: 1000 }, memory_stats: { usage: 1000, limit: 5000, stats: { inactive_file: 200 } } });
  assert.equal(st.cpuPct, 20);
  assert.equal(st.memUsage, 800);
});
