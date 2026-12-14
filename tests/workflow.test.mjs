import assert from 'node:assert/strict';
import test from 'node:test';
import { alertNavigationLink, resolveAlertRoute } from '../src/detailRoutes.ts';
import { fleet } from '../src/fleet.ts';
import { handlingActions } from '../src/handlingWorkflow.ts';

test('Alert Details routes preserve the selected aircraft and its active alert context', () => {
  const [critical, medium, low] = fleet;
  assert.deepEqual(resolveAlertRoute(alertNavigationLink(critical)), { alert: critical, engine: undefined });
  assert.deepEqual(resolveAlertRoute(alertNavigationLink(medium)), { alert: medium, engine: undefined });
  assert.equal(alertNavigationLink(low), '#alert-details/engine/ENG-003');
  assert.deepEqual(resolveAlertRoute(alertNavigationLink(low)), { alert: undefined, engine: low });
  assert.deepEqual(resolveAlertRoute('#alert-details/ALT-999'), { alert: undefined, engine: undefined });
});

test('review actions allow correction and reopening without skipping the review step', () => {
  const transitions = status => handlingActions(status).map(action => [action.action, action.target]);
  assert.deepEqual(transitions(0), [['Start review', 1]]);
  assert.deepEqual(transitions(1), [['Close investigation', 2], ['Reset to not started', 0]]);
  assert.deepEqual(transitions(2), [['Reopen review', 1], ['Reset to not started', 0]]);
});
