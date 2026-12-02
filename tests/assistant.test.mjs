import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './helpers.mjs';

test('the public assistant sends catalog facts and bounded questions to OpenAI', async (t) => {
  const f = await fixture();
  t.after(f.close);
  const question = { locale: 'ru', question: 'Как записаться?' };
  const ask = (body) => f.request('/assistant', { method: 'POST', body });

  assert.equal((await f.request('/catalog')).body.assistantAvailable, false);
  assert.equal((await ask(question)).status, 503);

  f.config.openaiApiKey = 'fixture-only-key';
  const { body: catalog } = await f.request('/catalog');
  assert.equal(catalog.assistantAvailable, true);
  assert.doesNotMatch(JSON.stringify(catalog), /fixture-only-key/);

  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    if (url !== 'https://api.openai.com/v1/responses') return originalFetch(url, options);
    calls++;
    assert.equal(options.headers.Authorization, 'Bearer fixture-only-key');
    const payload = JSON.parse(options.body);
    assert.equal(payload.store, false);
    assert.match(payload.instructions, /Консультация стоматолога/);
    assert.doesNotMatch(payload.instructions, /dentlux\.example|264-18-36/);
    assert.deepEqual(JSON.parse(payload.input), {
      question: 'Как записаться?',
      previousQuestions: ['Какие есть услуги?'],
    });
    if (calls === 2) return Response.json({ error: 'test provider error' }, { status: 429 });
    return Response.json({
      status: 'completed',
      output: [
        {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'Выберите услугу и удобный слот.' }],
        },
      ],
    });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const invalid = await ask({ ...question, question: 'Мой телефон +7 (700) 000-00-00' });
  assert.deepEqual(invalid.body, { error: 'ASSISTANT_CONTACT_DETAILS' });
  assert.equal(invalid.status, 400);
  assert.equal(calls, 0);

  const withContext = { ...question, previousQuestions: ['Какие есть услуги?'] };
  const result = await ask(withContext);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { answer: 'Выберите услугу и удобный слот.' });
  const failure = await ask(withContext);
  assert.equal(failure.status, 503);
  assert.deepEqual(failure.body, { error: 'ASSISTANT_UNAVAILABLE' });
  assert.equal(calls, 2);
});
