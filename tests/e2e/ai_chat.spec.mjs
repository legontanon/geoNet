// AI Architect chat end to end: browser -> /api/ai/proxy -> fake streaming LLM -> action execution.
import { test, expect } from '@playwright/test';
import http from 'node:http';
import { watchPage, waitForBoard } from './helpers.mjs';

const REPLY = 'Here are the themes.\n\n```net3-action\n{"op":"list_objects","kind":"themes"}\n```\n';

let llm, llmUrl;
const requests = [];

test.beforeAll(async () => {
  llm = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', async () => {
      requests.push(JSON.parse(body));
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (let i = 0; i < REPLY.length; i += 12) {
        const ev = { choices: [{ delta: { content: REPLY.slice(i, i + 12) }, finish_reason: null }] };
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
        await new Promise(r => setTimeout(r, 10));
      }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise(r => llm.listen(0, '127.0.0.1', r));
  llmUrl = `http://127.0.0.1:${llm.address().port}/v1/chat/completions`;
});

test.afterAll(() => new Promise(r => llm.close(r)));

test('chat streams a reply through the proxy and runs its action', async ({ page }) => {
  const problems = watchPage(page);
  await page.addInitScript(url => {
    localStorage.setItem('net3_ai_settings_v1', JSON.stringify({ modelUrl: url, useProxy: true, autoRunActions: true }));
  }, llmUrl);
  await page.goto('/index.html?mesh=ico_20&seed=chat');
  await waitForBoard(page, 20);

  await page.locator('.n3c-pill').click();
  await page.locator('#n3c-input').fill('show me the themes');
  await page.locator('#n3c-send').click();

  const msgs = page.locator('#n3c-msgs');
  await expect(msgs.locator('.n3c-msg.assistant').last()).toContainText('Here are the themes.');
  await expect(msgs.getByRole('button', { name: '▶ list_objects' })).toBeVisible();
  await expect(msgs.locator('details summary').last()).toHaveText('✓ list_objects');
  await expect(msgs.locator('.n3c-msg.tool').last()).toContainText('emerald_matrix');

  const sent = requests.at(-1);
  expect(sent.stream).toBe(true);
  expect(sent.messages[0].role).toBe('system');
  expect(sent.messages[0].content).toContain('Active Level Context');
  expect(sent.messages.at(-1)).toEqual({ role: 'user', content: 'show me the themes' });
  expect(problems).toEqual([]);
});
