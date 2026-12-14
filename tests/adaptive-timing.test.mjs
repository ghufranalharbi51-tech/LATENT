import assert from 'node:assert/strict';
import test from 'node:test';
import { contrastErrorPage, contrastSource, createDwellTimer, recentContrastErrors } from '../src/adaptive/interactionTiming.ts';
import { contrastErrorThreshold, contrastErrorWindowMs, dwellRules } from '../src/adaptive/rules.ts';

test('dwell uses the task threshold and fires only once per uninterrupted wait', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const rule of Object.values(dwellRules)) {
    const callback = t.mock.fn();
    const timer = createDwellTimer(rule.delayMs);
    timer.start(callback);
    t.mock.timers.tick(rule.delayMs - 1);
    assert.equal(callback.mock.callCount(), 0);
    t.mock.timers.tick(1);
    assert.equal(callback.mock.callCount(), 1);
    t.mock.timers.tick(rule.delayMs);
    assert.equal(callback.mock.callCount(), 1);
  }
});

test('restarting dwell discards elapsed time and cancelling discards the pending signal', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const delay = dwellRules['evaluator-email-hesitation'].delayMs;
  const callback = t.mock.fn();
  const timer = createDwellTimer(delay);
  timer.start(callback);
  t.mock.timers.tick(delay - 1);
  timer.start(callback);
  t.mock.timers.tick(delay - 1);
  assert.equal(callback.mock.callCount(), 0);
  timer.cancel();
  t.mock.timers.tick(delay);
  assert.equal(callback.mock.callCount(), 0);
});

test('contrast requires five recent form errors from the same task', () => {
  assert.equal(contrastErrorPage('login-invalid'), 'login');
  assert.equal(contrastErrorPage('login-required'), 'login');
  assert.equal(contrastErrorPage('proposal-required'), 'decision-assistant');
  assert.equal(contrastErrorPage('proposal-invalid'), 'decision-assistant');
  for (const signal of ['proposal-hesitation', 'review-rating', 'sensor-evidence', 'notifications-toggle']) {
    assert.equal(contrastErrorPage(signal), undefined);
  }
  const prior = [0, 1, 2, 3];
  assert.equal(recentContrastErrors(prior, contrastErrorWindowMs).length, contrastErrorThreshold);
  assert.equal(recentContrastErrors(prior, contrastErrorWindowMs + 1).length, contrastErrorThreshold - 1);
  assert.deepEqual(recentContrastErrors(prior, contrastErrorWindowMs + 4), [contrastErrorWindowMs + 4]);
});

test('manual contrast choices override both task escalation and the operating system', () => {
  assert.equal(contrastSource('system', false, false), 'standard');
  assert.equal(contrastSource('system', false, true), 'errors');
  assert.equal(contrastSource('system', true, true), 'system');
  assert.equal(contrastSource('on', false, false), 'manual-on');
  assert.equal(contrastSource('off', true, true), 'manual-off');
});
