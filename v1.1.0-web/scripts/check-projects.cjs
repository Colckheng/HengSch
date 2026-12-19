// Run after npm run build:web. Requires Playwright on the Node module path.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter, once } = require('node:events');
const { createBridge } = require('../../services/sync-bridge/src/server');

const dist = path.resolve(__dirname, '../dist');
const token = 'projects-local-test';
const errors = [];
const requests = [];
const mockEvents = new EventEmitter();
const sample = {
  id: 'local', name: '城市声音地图', status: 'active', progress: 0, progressMode: 'auto',
  createdAt: Date.now(), updatedAt: Date.now(), deviceId: 'demo', order: 0
};
const seed = { projects: [sample], milestones: [], logs: [] };

async function testPage(browser, origin, width, reducedMotion, enabled = false, initial = seed, height = 844) {
  const page = await browser.newPage({
    viewport: { width, height }, isMobile: width <= 640, hasTouch: width <= 640,
    serviceWorkers: 'block', reducedMotion
  });
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  // Serve the production bundle in an isolated context. Only the loopback bridge receives requests.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (['/sync', '/projects', '/ai/projects'].includes(url.pathname)) return route.continue();
    const file = path.join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
    return route.fulfill({ path: file });
  });
  await page.addInitScript(({ seed, enabled, token }) => {
    if (localStorage.projects) return;
    localStorage.projects = JSON.stringify(seed);
    localStorage.syncConfig = JSON.stringify({ enabled, serverUrl: location.origin, token });
  }, { seed: initial, enabled, token });
  await page.goto(origin);
  await page.locator('.section-tab').last().click();
  await page.locator('.project-card').waitFor();
  return page;
}

async function layouts(browser, origin) {
  for (const width of [320, 360, 375, 390, 640, 641, 768, 1024, 1280]) {
    const reduced = width === 375 || width === 768;
    const page = await testPage(browser, origin, width, reduced ? 'reduce' : 'no-preference');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    if (width <= 640) {
      const actions = page.locator('.project-card-actions');
      assert.equal(await actions.evaluate(el => getComputedStyle(el).opacity), '1');
      await actions.locator('.edit').tap();
    } else {
      await page.locator('.project-card').hover();
      await page.locator('.project-card-actions .edit').press('Enter');
    }
    await page.locator('#project-name').waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 1);
    await page.keyboard.press('Escape');
    await page.locator('.project-open').click();
    assert.equal(await page.locator('.project-detail').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await page.locator('.progress-input input').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.projects).projects[0].progressMode), 'auto');
    const formHeight = () => page.locator('.project-detail-controls').evaluate(el => el.offsetHeight);
    const initialHeight = await formHeight();
    await page.locator('.progress-input input').fill('60');
    await page.keyboard.press('Enter');
    await page.locator('.progress-auto').waitFor();
    assert.equal(await formHeight(), initialHeight, 'Switching to manual mode should not push milestones down');
    await page.locator('.progress-auto').click();
    assert.equal(await page.locator('.progress-input input').inputValue(), '0');
    await page.locator('.project-detail .modal-footer button').filter({ hasText: '编辑' }).click();
    await page.locator('#project-name').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.project-open').evaluate(el => document.activeElement === el), true);
    const ai = page.locator('.foot-ai');
    const panel = page.locator('.project-ai');
    const card = page.locator('.project-card');
    const before = await card.boundingBox();
    await ai.click();
    await panel.waitFor({ state: 'visible' });
    assert.equal(await page.locator('.app-container').evaluate(el => el.inert), width <= 640);
    if (reduced) {
      assert.equal(await panel.evaluate(el => getComputedStyle(el).transform), 'none');
      assert.equal(await page.evaluate(() => document.getAnimations().some(a => a.effect.getTiming().duration > 1)), false);
    } else {
      assert.match(await panel.evaluate(el => getComputedStyle(el).transitionProperty), /transform/);
    }
    assert.deepEqual(await card.boundingBox(), before);
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'hidden' });
    assert.equal(await ai.evaluate(el => document.activeElement === el), true);
    assert.equal(await panel.evaluate(el => el.inert), true);
    await page.close();
    console.log('layout + focus', width, reduced ? 'reduced' : 'normal');
  }
}

async function narrowDialogs(browser, origin) {
  const longProject = { ...sample, name: 'A'.repeat(120), summary: '目标'.repeat(220) };
  const small = await testPage(browser, origin, 320, 'reduce', false, { ...seed, projects: [longProject] }, 480);
  await small.locator('.project-open').tap();
  const detail = small.locator('.project-detail');
  assert.equal(await detail.locator('.modal-close').evaluate(el => document.activeElement === el), true);
  assert.equal(await detail.locator('.modal-body').evaluate(el =>
    el.scrollHeight > el.clientHeight && el.scrollTop === 0 && el.scrollWidth <= el.clientWidth
  ), true, 'Long details should open at the top without horizontal scroll');
  await small.keyboard.press('Escape');

  await small.locator('.footer-add').tap();
  const form = small.locator('.project-form');
  await form.locator('.modal-body').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await form.locator('button[type=submit]').tap();
  await form.locator('#project-name-error[role=alert]').waitFor();
  assert.equal(await form.locator('#project-name').evaluate(el =>
    document.activeElement === el && el.getAttribute('aria-invalid') === 'true' &&
    el.getAttribute('aria-describedby') === 'project-name-error'
  ), true);
  assert.equal(await form.locator('.modal-body').evaluate(body => {
    const frame = body.getBoundingClientRect();
    return ['#project-name', '#project-name-error'].every(selector => {
      const box = body.querySelector(selector).getBoundingClientRect();
      return box.top >= frame.top && box.bottom <= frame.bottom;
    });
  }), true, 'Name and error should both be visible after an empty submission');
  await small.close();

  // This title wraps when the percentage gains a digit unless space is reserved.
  const manual = { ...sample, name: '世界自然遗产巡回摄影A', progressMode: 'manual', progress: 99 };
  const page = await testPage(browser, origin, 390, 'reduce', false, { ...seed, projects: [manual] }, 650);
  await page.locator('.project-open').tap();
  const controls = page.locator('.project-detail-controls');
  const before = await controls.boundingBox();
  const progress = page.locator('.progress-input input');
  await progress.fill('100');
  await progress.press('Escape');
  assert.equal(await progress.inputValue(), '99');
  await progress.fill('100');
  await progress.press('Enter');
  await page.locator('.project-detail-progress .odo[aria-label="100"]').waitFor();
  assert.deepEqual(await controls.boundingBox(), before, '99% to 100% should not move project controls');
  await page.close();
  console.log('narrow dialogs: long details, invalid submission, stable 99% to 100%');
}

async function workflow(browser, origin) {
  const page = await testPage(browser, origin, 1280, 'no-preference', true);
  const projects = () => page.evaluate(() => JSON.parse(localStorage.projects));
  const send = async text => {
    await page.locator('.project-ai-form input').fill(text);
    await page.locator('.project-ai-form button').click();
  };

  // A second client wins initial creation. The Web client must read again and merge both projects.
  const writes = [];
  page.on('response', res => {
    if (res.request().method() === 'PUT' && res.url().includes('/projects?')) writes.push(res.status());
  });
  await page.route('**/projects?*', async route => {
    const remote = { ...sample, id: 'remote', name: '第二台设备', order: 1 };
    const result = await fetch(origin + '/projects?etag=', {
      method: 'PUT', headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify({ ...seed, version: 1, projects: [remote] })
    });
    assert.equal(result.status, 200);
    await route.continue();
  }, { times: 1 });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('.foot-sync').filter({ hasText: 'SYNCED' }).waitFor();
  assert.deepEqual(writes, [409, 200]);
  assert.deepEqual((await projects()).projects.map(p => p.id), ['local', 'remote']);

  await page.locator('.footer-add').click();
  await page.locator('#project-name').fill('书店图录');
  await page.locator('dialog[open] button[type=submit]').click();
  const inserted = page.locator('.project-card[data-inserted] .project-open');
  await inserted.waitFor();
  assert.equal(await inserted.evaluate(el => document.activeElement === el), true);
  await page.locator('.project-open').first().click();
  await page.locator('.inline-add input').fill('实地录音');
  await page.locator('.inline-add button').click();
  await page.locator('.milestone-row select').selectOption('doing');
  await page.locator('.log-form input').fill('完成首轮采样');
  await page.locator('.log-form button').click();
  assert.equal(await page.locator('.project-detail-progress .odo').innerText().then(t => t.replace(/\s/g, '')), '50');
  assert.equal((await projects()).projects[0].progress, 50);
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('.section-tab').last().click();
  await page.locator('.project-card-title').filter({ hasText: '书店图录' }).waitFor();
  assert.equal((await projects()).logs[0].text, '完成首轮采样');
  assert.equal(await page.locator('.project-progress-line b').first().innerText(), '50%');
  const track = page.locator('.project-progress-track span').first();
  assert.equal(await track.evaluate(el => getComputedStyle(el).transitionProperty), 'transform');
  await page.locator('.todo-container').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const bar = await track.boundingBox();
  await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.locator('.project-detail').waitFor();
  await page.keyboard.press('Escape');

  await page.locator('.foot-ai').click();
  await send('改进度');
  await page.locator('.ai-proposal').waitFor();
  const proposal = await page.locator('.ai-proposal').innerText();
  assert.match(proposal, /城市声音地图/);
  assert.match(proposal, /50% → 75%（手动）/);
  assert.match(proposal, /确认后写入/);
  assert.equal(requests[0].snapshot.projects[0].progress, 50);
  assert.equal((await projects()).projects[0].progress, 50);
  assert.equal(await page.locator('.project-ai-form input').isEditable(), false);
  await page.locator('.ai-proposal .button-secondary').click();
  assert.equal(await page.locator('.project-ai').evaluate(el => el.contains(document.activeElement)), true);
  assert.equal((await projects()).projects[0].progress, 50);
  await send('确认测试');
  await page.locator('.ai-proposal .button-primary').click();
  assert.equal(await page.locator('.project-ai').evaluate(el => el.contains(document.activeElement)), true);
  assert.equal((await projects()).projects[0].progress, 75);
  assert.equal((await projects()).logs.length, 2);

  await send('长提案');
  const changes = page.locator('.ai-proposal li');
  await changes.first().waitFor();
  assert.equal(await changes.count(), 8);
  assert.match(await changes.first().innerText(), /实地录音 · 已完成/);
  assert.match(await changes.last().innerText(), /同时删除全部里程碑和日志/);
  assert.equal(await page.locator('.project-ai-body').evaluate(body => {
    const first = body.querySelector('.ai-proposal li').getBoundingClientRect();
    const frame = body.getBoundingClientRect();
    return first.top >= frame.top && first.bottom <= frame.bottom && body.scrollWidth <= body.clientWidth;
  }), true, 'A long proposal should start at the first change');
  await page.locator('.ai-proposal .button-secondary').click();
  assert.equal((await projects()).projects.length, 3);
  assert.equal((await projects()).logs.length, 2);
  await send('字段错误');
  await page.locator('.ai-error').filter({ hasText: '项目名称' }).waitFor();
  assert.equal(await page.locator('.ai-proposal').count(), 0);

  const arrived = once(mockEvents, 'started', { signal: AbortSignal.timeout(5000) });
  const finished = once(mockEvents, 'finished', { signal: AbortSignal.timeout(5000) });
  await send('等待');
  await arrived;
  await page.locator('.ai-thinking').waitFor();
  const aborted = page.waitForEvent('requestfailed', req => req.url().endsWith('/ai/projects'));
  await page.keyboard.press('Escape');
  await page.locator('.project-ai:not(.is-open)').waitFor({ state: 'attached' });
  await page.locator('.foot-ai').click();
  await page.waitForFunction(() => document.querySelector('.project-ai.is-open') !== null);
  await Promise.all([aborted, finished]);
  assert.equal(await page.locator('.ai-msg, .ai-proposal, .ai-error').count(), 0);
  await send('非法动作');
  await page.locator('.ai-error').filter({ hasText: '整批' }).waitFor();
  assert.equal(await page.locator('.ai-proposal').count(), 0);
  assert.equal((await projects()).projects[0].progress, 75);
  await page.locator('.section-tab').first().click();
  await page.locator('.project-ai').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.app-container').evaluate(el => el.inert), false);
  await page.close();
  console.log('409 retry, create, persistence, progress, AI confirmation/cancel, interrupted close passed');
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-web-'));
  const server = createBridge({
    file: path.join(dir, 'sync.json'), env: {}, token,
    aiClient: async request => {
      requests.push(request);
      const text = request.messages.at(-1).content;
      if (text === '长提案') {
        const milestoneId = request.snapshot.projects[0].milestones[0].id;
        return { reply: '请逐条核对', actions: [
          { type: 'milestone.update', milestoneId, patch: { status: 'done' } },
          { type: 'project.create', draft: { name: '新项目', status: 'active' } },
          { type: 'project.update', projectId: 'local', patch: { name: '城市声音', progressMode: 'auto' } },
          { type: 'log.add', projectId: 'local', text: 'X'.repeat(600) },
          { type: 'milestone.add', projectId: 'local', title: '线上发布' },
          { type: 'milestone.delete', milestoneId },
          { type: 'progress.set', projectId: 'local', progress: 100 },
          { type: 'project.delete', projectId: 'remote' }
        ] };
      }
      if (text === '字段错误') {
        return { reply: '格式错误', actions: [{ type: 'project.update', projectId: 'local', patch: { name: {} } }] };
      }
      if (text === '等待') {
        mockEvents.emit('started');
        await new Promise(resolve => setTimeout(resolve, 500));
        mockEvents.emit('finished');
      }
      if (text === '非法动作') {
        return { reply: '混合提案', actions: [
          { type: 'progress.set', projectId: 'local', progress: 100 },
          { type: 'project.delete', projectId: 'unknown' }
        ] };
      }
      return { reply: '准备更新进度', actions: [{ type: 'progress.set', projectId: 'local', progress: 75, note: '确认后写入' }] };
    }
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
    await layouts(browser, origin);
    await narrowDialogs(browser, origin);
    await workflow(browser, origin);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
