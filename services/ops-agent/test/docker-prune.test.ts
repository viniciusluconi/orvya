import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentConfig } from '../src/config';
import type { DockerClient } from '../src/docker';
import { DockerOps } from '../src/docker-ops';
import { JobRegistry } from '../src/jobs';

// "Limpar cache Docker" com imagens não usadas não pode apagar o rollback do redeploy nem o cliente de restauração.
test('prune de imagens não usadas preserva orvya/* e imagens em uso', async () => {
  const calls: string[] = [];
  const images = [
    { Id: 'sha256:rollback', RepoTags: ['orvya/api:rollback-20261107T000000Z'], Size: 10 },
    { Id: 'sha256:old-api', RepoTags: ['orvya/api:1.1.3'], Size: 10 },
    { Id: 'sha256:in-use', RepoTags: ['postgres:16-alpine'], Size: 10 },
    { Id: 'sha256:stale', RepoTags: ['busybox:latest'], Size: 7 },
  ];
  const docker = {
    async json(method: string, path: string) {
      calls.push(`${method} ${path}`);
      if (path === '/images/json') return images;
      if (path === '/containers/json') return [{ ImageID: 'sha256:in-use', Names: ['/pg'] }];
      if (method === 'DELETE') return [{ Deleted: decodeURIComponent(path.split('/').pop()!) }];
      if (path.endsWith('/prune')) return { ImagesDeleted: [], ContainersDeleted: [], NetworksDeleted: [], SpaceReclaimed: 0 };
      throw new Error(`inesperado: ${method} ${path}`);
    },
  } as unknown as DockerClient;
  const jobs = new JobRegistry(null);
  const ops = new DockerOps(docker, {} as AgentConfig, jobs, { memBytes: 1, cpuCount: 1 });
  const { jobId } = ops.pruneImages('unused', { actor: 'test', operationId: 'op' });
  while (jobs.get(jobId).status === 'RUNNING') await new Promise((r) => setTimeout(r, 5));
  assert.equal(jobs.get(jobId).status, 'SUCCEEDED');
  assert.deepEqual(calls.filter((c) => c.startsWith('DELETE')), ['DELETE /images/sha256%3Astale']);
  assert.equal(calls.some((c) => c.startsWith('POST /images/prune')), false);
  assert.equal((jobs.get(jobId).result as { SpaceReclaimed: number }).SpaceReclaimed, 7);
});
