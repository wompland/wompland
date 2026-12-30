import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { it } from 'node:test';

it('ends each part once and in order, though telemetry fails and a second signal comes', async () => {
  const womp = spawn(process.execPath, [resolve(import.meta.dirname, 'womp.fixture.ts')], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  womp.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString();
    if (output === 'ready\n') womp.kill('SIGTERM');
    if (output.endsWith('no new requests\n')) womp.kill('SIGINT');
  });
  const [exitCode] = (await once(womp, 'close')) as [number | null];
  assert.equal(exitCode, 0);
  assert.deepEqual(output.trim().split('\n'), [
    'ready',
    'SIGTERM: shutting down',
    'no new requests',
    'requests done',
    'work done',
    'telemetry fails',
    'store closed',
  ]);
});
