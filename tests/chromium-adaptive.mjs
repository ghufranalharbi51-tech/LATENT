import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { contrastErrorThreshold, dwellRules } from '../src/adaptive/rules.ts';

const url = process.argv[2] ?? 'http://127.0.0.1:4173/';
const output = process.env.LATENT_SCREENSHOTS;
const emailDelay = dwellRules['evaluator-email-hesitation'].delayMs;
const proposalDelay = dwellRules['proposal-hesitation'].delayMs;
const emailHint = '[data-kind="evaluator-email-hesitation"]';
const proposalHint = '[data-kind="proposal-hesitation"]';

test('adaptive UX in Chromium', { timeout: 50_000 }, async t => {
  const profile = await mkdtemp(tmpdir() + '/latent-adaptive-chrome-');
  const chromium = spawn(process.env.LATENT_CHROMIUM ?? 'chromium', ['--headless', '--hide-scrollbars', '--no-sandbox', '--disable-dev-shm-usage',
    '--no-proxy-server', '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
  const browserExit = once(chromium, 'close');
  let socket;

  try {
    let port;
    for (let attempt = 0; !port && attempt < 100; attempt++) {
      port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0];
      if (!port) await delay(50);
    }
    assert.ok(port, 'Chromium DevTools port opened');
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await once(socket, 'open');
    let nextId = 0;
    const commands = new Map();
    const events = new Map();
    const exceptions = [];
    const apiCalls = [];

    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
      if (message.method === 'Network.requestWillBeSent' && new URL(message.params.request.url).pathname.startsWith('/api/')) {
        apiCalls.push(message.params.request.url);
      }
      commands.get(message.id)?.(message);
      commands.delete(message.id);
      events.get(message.method)?.();
      events.delete(message.method);
    };

    function send(method, params) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        commands.set(id, message => message.error ? reject(new Error(message.error.message)) : resolve(message.result));
        socket.send(JSON.stringify({ id, method, params }));
      });
    }

    async function evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true });
      assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
      return result.result.value;
    }

    async function waitFor(expression) {
      for (let attempt = 0; attempt < 80; attempt++) {
        if (await evaluate(expression)) return;
        await delay(30);
      }
      assert.fail(`Browser condition not met: ${expression}`);
    }

    async function advance(milliseconds) {
      const expired = new Promise(resolve => events.set('Emulation.virtualTimeBudgetExpired', resolve));
      await send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget: milliseconds });
      await expired;
    }

    async function pressEnter() {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    }

    const focus = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    const exists = selector => evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const content = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`);
    const highContrast = () => evaluate("document.querySelector('.adaptive-root').dataset.highContrast === 'true'");
    const resize = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    async function screenshot(name, scrollTo) {
      if (!output) return;
      if (scrollTo) await evaluate(`document.querySelector(${JSON.stringify(scrollTo)}).scrollIntoView({ block: 'center' })`);
      const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      await writeFile(join(output, `${name}.png`), Buffer.from(data, 'base64'));
    }

    if (output) await mkdir(output, { recursive: true });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-contrast', value: 'no-preference' }] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      const fetchAsset = window.fetch.bind(window);
      let signedIn = false;
      window.fetch = (resource, init) => {
        if (new URL(resource, location.href).pathname !== '/api/session') return fetchAsset(resource, init);
        if (init.method === 'POST') {
          const { email, password } = JSON.parse(init.body);
          signedIn = email === 'evaluator@example.test' && password === 'synthetic-browser-password';
          if (!signedIn) return Promise.resolve(Response.json({code:'invalid_credentials'}, {status:401}));
        }
        return Promise.resolve(signedIn ? Response.json({expiresAt:new Date(Date.now() + 7200000).toISOString()})
          : Response.json({code:'session_required'}, {status:401}));
      };
      let testVisible = true;
      Object.defineProperty(document, 'visibilityState', { get: () => testVisible ? 'visible' : 'hidden' });
      window.setAdaptiveTestVisibility = value => {
        testVisible = value;
        document.dispatchEvent(new Event('visibilitychange'));
      };
    ` });
    await resize(390, 900);
    assert.equal((await send('Page.navigate', { url })).errorText, undefined);
    await waitFor("Boolean(document.querySelector('#login-email')) && document.hasFocus() && document.fonts.status === 'loaded'");

    await t.test('Evaluator email offers contextual help after dwell and cancels on blur', async () => {
      await focus('#login-email');
      await advance(emailDelay - 500);
      assert.equal(await exists(emailHint), false);
      await focus('#login-password');
      await advance(600);
      assert.equal(await exists(emailHint), false);
      await focus('#login-email');
      await advance(emailDelay + 50);
      assert.match(await content(emailHint), /email address provided by your study organizer/);
      assert.equal(await evaluate('document.activeElement.id'), 'login-email');
      assert.match(await evaluate("document.activeElement.getAttribute('aria-describedby')"), /login-email-guidance/);
      assert.equal(await highContrast(), false);
      assert.equal(await evaluate('document.documentElement.scrollWidth'), 390);
      await screenshot('01-evaluator-email-hesitation', emailHint);

      await focus(emailHint + ' button');
      await pressEnter();
      assert.equal(await exists(emailHint), false);
      assert.equal(await evaluate('document.activeElement.id'), 'login-email');
      await advance(emailDelay + 50);
      assert.equal(await exists(emailHint), false);
    });

    await t.test('five failed sign-ins trigger explained contrast and a manual override', async () => {
      await resize(1440, 950);
      for (let attempt = 1; attempt < contrastErrorThreshold; attempt++) {
        await click('.login-card [type=submit]');
        assert.equal(await highContrast(), false, `after attempt ${attempt}`);
        if (attempt === 2) {
          assert.match(await content('.login-card [data-kind=login-required]'), /required sign-in fields/);
          assert.equal(await evaluate("document.querySelectorAll('.login-field .adaptive-field-hint').length"), 2);
        }
      }
      await click('.login-card [type=submit]');
      assert.equal(await highContrast(), true);
      assert.match(await content('.adaptive-contrast-notice [role=status]'), /5 failed sign-in attempts within 60 seconds/);
      await screenshot('02-automatic-contrast', '.adaptive-contrast-notice');
      await focus('.adaptive-contrast-notice button');
      await pressEnter();
      assert.equal(await highContrast(), false);
      assert.equal(await evaluate('document.activeElement.id'), 'login-email');
      for (let attempt = 0; attempt < contrastErrorThreshold; attempt++) await click('.login-card [type=submit]');
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-contrast', value: 'more' }] });
      assert.equal(await highContrast(), false);
      await click('.adaptive-tool-trigger');
      assert.match(await content('.adaptive-contrast [role=status]'), /off by your choice/);
      const log = await content('.adaptive-log-entries');
      assert.match(log, /Hesitation.*Dismissed.*Possible hesitation.*12 seconds/s);
      assert.match(log, /Accessibility.*5 failed sign-in attempts within 60 seconds/s);
      assert.match(log, /manual high-contrast control was set/);
      await evaluate(`(() => {
        const items = document.querySelector('.adaptive-log-entries');
        const activation = [...items.children].find(item => item.textContent.includes('5 failed sign-in attempts'));
        items.scrollTop = activation.offsetTop - items.firstElementChild.offsetTop;
      })()`);
      await screenshot('03-manual-override-and-friction-log', '.ux-workbench');

      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-contrast', value: 'no-preference' }] });
      await advance(80);
      await waitFor("!matchMedia('(prefers-contrast: more)').matches");
      await click('.adaptive-contrast button');
      assert.equal(await evaluate("document.activeElement.type"), 'checkbox');
      await advance(100);
      await waitFor("document.querySelector('.adaptive-root').dataset.highContrast === 'false'");
      await click('.adaptive-tool-close');
      await focus('#login-email');
      await send('Input.insertText', { text: 'evaluator@example.test' });
      await focus('#login-password');
      await send('Input.insertText', { text: 'synthetic-browser-password' });
      await advance(100);
      await click('.login-card [type=submit]');
      await advance(100);
      await waitFor("document.querySelector('main').id === 'dashboard'");
    });

    await t.test('proposal dwell restarts on input and visibility change and is cleaned up on navigation', async () => {
      await click('a[href^="#decision-assistant/"]');
      await advance(80);
      await waitFor("Boolean(document.querySelector('#assistant-proposal'))");
      await focus('#assistant-proposal');
      await advance(proposalDelay - 200);
      assert.equal(await exists(proposalHint), false);

      await send('Input.insertText', { text: ' ' });
      await advance(300);
      assert.equal(await exists(proposalHint), false, 'input restarts the original dwell window');
      await evaluate('window.setAdaptiveTestVisibility(false)');
      await advance(proposalDelay);
      assert.equal(await exists(proposalHint), false, 'a hidden tab cannot trigger hesitation');
      await evaluate('window.setAdaptiveTestVisibility(true)');
      await advance(proposalDelay - 100);
      assert.equal(await exists(proposalHint), false);

      await click('a[href="#dashboard"].nav-item');
      await advance(80);
      await waitFor("document.querySelector('main').id === 'dashboard'");
      await advance(200);
      await click('a[href^="#decision-assistant/"]');
      await advance(80);
      await waitFor("Boolean(document.querySelector('#assistant-proposal'))");
      assert.equal(await exists(proposalHint), false);
      await focus('#assistant-proposal');
      await advance(proposalDelay + 50);
      assert.match(await content(proposalHint), /Try example fills in a fictional proposal/);
      assert.equal(await evaluate('document.activeElement.id'), 'assistant-proposal');
      assert.match(await evaluate("document.activeElement.getAttribute('aria-describedby')"), /adaptive-proposal-notice/);
      assert.equal(await highContrast(), false);
      await screenshot('04-proposal-hesitation', proposalHint);
      await send('Input.insertText', { text: 'Fictional inspection draft.' });
      assert.equal(await exists(proposalHint), false);
      await evaluate("document.querySelector('#assistant-proposal').select()");
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      assert.equal(await evaluate("document.querySelector('#assistant-proposal').value"), '');
    });

    await t.test('empty proposal submissions trigger contrast separately and disabling guidance clears it', async () => {
      for (let attempt = 1; attempt <= contrastErrorThreshold; attempt++) {
        if (attempt === 1) {
          await evaluate("(() => { const form = document.querySelector('form.assistant-proposal'); form.requestSubmit(); form.requestSubmit(); })()");
          assert.equal(await exists('[data-kind=proposal-required]'), false, 'one same-tick rejection is counted');
        } else await click('.assistant-analyze');
        assert.equal(await highContrast(), attempt === contrastErrorThreshold);
        if (attempt === 2) assert.match(await content('[data-kind=proposal-required]'), /Describe the action/);
        if (attempt < contrastErrorThreshold) await click('.assistant-proposal .assistant-secondary');
      }
      assert.match(await content('.adaptive-contrast-notice [role=status]'), /5 proposal validation errors within 60 seconds/);
      await resize(320, 920);
      await advance(120);
      assert.equal(await evaluate('document.documentElement.scrollWidth'), 320);
      const headerOverlap = await evaluate(`(() => {
        const controls = [...document.querySelectorAll('.sidebar .workbench-brand, .sidebar .nav-item, .workspace-actions button')];
        const bounds = controls.map(control => control.getBoundingClientRect());
        return bounds.some((a, index) => bounds.slice(index + 1).some(b =>
          a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top));
      })()`);
      assert.equal(headerOverlap, false, 'The brand, links and workspace controls have separate touch areas');
      await screenshot('05-mobile-automatic-contrast', '.adaptive-contrast-notice');
      await click('.adaptive-tool-trigger');
      await click('.adaptive-preferences > div:nth-child(2) input');
      assert.equal(await highContrast(), false);
      assert.equal(await exists('[data-kind=proposal-required]'), false);
      assert.match(await content('.adaptive-log-entries'), /Hesitation.*Possible hesitation.*maintenance proposal.*20 seconds/s);
      await click('.adaptive-tool-close');
      await focus('#assistant-proposal');
      await advance(proposalDelay + 50);
      assert.equal(await exists(proposalHint), false);
    });

    assert.deepEqual(apiCalls, []);
    assert.deepEqual(exceptions, []);
  } finally {
    socket?.close();
    chromium.kill();
    await browserExit;
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
