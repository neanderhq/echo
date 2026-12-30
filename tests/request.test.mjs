import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const { outputText } = ts.transpileModule(readFileSync(new URL('../lib/echo/request.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { api } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
const answers = (t, reply) => t.mock.method(globalThis, 'fetch', async () => reply());

test('an interrupted answer with status 200 is an error, never data', async t => {
  answers(t, () => new Response('{"members":'));
  await assert.rejects(api('/members'), { status: 0, message: /interrupted/ });
});

test('a lost connection has a readable message', async t => {
  answers(t, () => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(api('/members'), { status: 0, message: /interrupted/ });
});

test('refusals keep their status and message, even without a readable body', async t => {
  answers(t, () => Response.json({ error: 'You do not have access.' }, { status: 403 }));
  await assert.rejects(api('/members'), { status: 403, message: 'You do not have access.' });
  t.mock.restoreAll();
  answers(t, () => new Response('<html>', { status: 502 }));
  await assert.rejects(api('/members'), { status: 502, message: /could not complete/ });
});

test('a cancelled request is passed on as cancelled, whenever it was cancelled', async t => {
  const controller = new AbortController();
  answers(t, () => {
    controller.abort();
    return new Response(new ReadableStream({ start(stream) { stream.error(controller.signal.reason); } }));
  });
  await assert.rejects(api('/members', { signal: controller.signal }), { name: 'AbortError' });
});
