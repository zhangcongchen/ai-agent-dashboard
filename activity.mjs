
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const HOOK_EVENTS = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'Stop', 'Interrupt'];

export function summarizeActivity(statuses) {
  const counts = { running: 0, waiting: 0 };
  let unknown = false;
  for (const status of statuses) {
    if (status === 'running') counts.running++;
    else if (status === 'waiting') counts.waiting++;
    else if (status !== 'idle') unknown = true;
  }
  return { state: counts.waiting ? 'red' : unknown ? 'unknown' : counts.running ? 'yellow' : 'green', counts };
}

export function hooksAreTrusted(result, scriptPath) {
  const entries = result?.data;
  if (!Array.isArray(entries) || !entries.length || entries.some(entry => entry.errors?.length)) return false;
  const ours = entries.flatMap(entry => entry.hooks ?? []).filter(hook => hook.handlerType === 'command' && hook.command?.includes(scriptPath));
  return HOOK_EVENTS.every(event => ours.some(hook => hook.eventName?.toLowerCase() === event.toLowerCase() && hook.enabled && ['trusted', 'managed'].includes(hook.trustStatus)));
}

export function startActivityMonitor(file) {
  let snapshot = { state: 'unknown', reason: 'setup', counts: { running: 0, waiting: 0 }, checkedAt: null };
  let ready = false;
  let stopped = false;
  let timer;

  async function poll() {
    try {
      if (!ready) {
        snapshot = { state: 'unknown', reason: 'setup', counts: { running: 0, waiting: 0 }, checkedAt: null };
      } else {
        const data = JSON.parse(await readFile(file, 'utf8'));
        if (data.version !== 1 || !data.tasks || typeof data.tasks !== 'object') throw new Error('Invalid task state');
        const tasks = Object.entries(data.tasks).map(([key,t])=>({...t,key}));
        const owners = new Map();
        const ids = [...new Set(tasks.map(t=>t.ownerPid).filter(n=>Number.isInteger(n)&&n>1))];
        if(ids.length){
          const {stdout}=await run('/bin/ps',['-p',ids.join(','),'-o','pid=,lstart='],{timeout:4000});
          for(const row of stdout.split('\n')){
            const m=row.trim().match(/^(\d+)\s+(.+)$/);
            if(m)owners.set(+m[1],m[2].trim())
          }
        }
        const current=tasks.filter(t=>t.ownerStartedAt&&owners.get(t.ownerPid)===t.ownerStartedAt);
        // A crashed or restarted Codex cannot keep its old tasks running.
        // A fresh owner still needs at least one real hook event before green.
        snapshot = current.length
          ? { ...summarizeActivity(current.map(task => task.state)), list:current.map(({state})=>({state})), reason: null, checkedAt: new Date().toISOString() }
          : { state: 'unknown', reason: 'offline', counts: { running: 0, waiting: 0 }, checkedAt: null };
      }
    } catch {
      snapshot = { state: 'unknown', reason: 'awaitingEvents', counts: { running: 0, waiting: 0 }, checkedAt: null };
    }
    if (!stopped) timer = setTimeout(poll, 2000).unref();
  }
  void poll();
  return {
    configure(value) { ready = value; },
    snapshot() {
      if (snapshot.checkedAt && Date.now() - Date.parse(snapshot.checkedAt) > 15_000) {
        return { state: 'unknown', reason: 'offline', counts: { running: 0, waiting: 0 }, checkedAt: snapshot.checkedAt };
      }
      return snapshot;
    },
    stop() { stopped = true; clearTimeout(timer); }
  };
}
