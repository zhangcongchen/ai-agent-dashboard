import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeActivity, hooksAreTrusted, HOOK_EVENTS } from '../activity.mjs';

test('red takes priority over yellow across multiple tasks', () => {
  assert.deepEqual(summarizeActivity(['running', 'waiting', 'waiting', 'idle']), {
    state: 'red', counts: { running: 1, waiting: 2 }
  });
});

test('green requires every observed task to be idle', () => {
  assert.equal(summarizeActivity(['idle', 'running']).state, 'yellow');
  assert.equal(summarizeActivity(['idle', 'idle']).state, 'green');
  assert.equal(summarizeActivity(['idle', null]).state, 'unknown');
  assert.equal(summarizeActivity(['future']).state, 'unknown');
});

test('all lifecycle hooks must be enabled and trusted before showing status', () => {
  const hooks = HOOK_EVENTS.map(name => ({ eventName: name[0].toLowerCase() + name.slice(1), command: '/project/status_hook.py', handlerType: 'command', enabled: true, trustStatus: 'trusted' }));
  assert.equal(hooksAreTrusted({ data: [{ hooks }] }, '/project/status_hook.py'), true);
  hooks[0].trustStatus = 'untrusted';
  assert.equal(hooksAreTrusted({ data: [{ hooks }] }, '/project/status_hook.py'), false);
  assert.equal(hooksAreTrusted({ data: [] }, '/project/status_hook.py'), false);
});
