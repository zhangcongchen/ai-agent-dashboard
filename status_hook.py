#!/usr/bin/python3
"""Observe Codex lifecycle events without affecting its permission decisions."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

DATA_DIR = Path(__file__).resolve().parent / 'data'


def digest(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def owner_process():
    pid = os.getppid()
    for _ in range(12):
        result = subprocess.run(['/bin/ps', '-p', str(pid), '-o', 'ppid=,comm='], capture_output=True, text=True, timeout=0.3)
        fields = result.stdout.strip().split(None, 1)
        if len(fields) != 2:
            break
        if Path(fields[1]).name == 'codex':
            started = subprocess.run(['/bin/ps', '-p', str(pid), '-o', 'lstart='], capture_output=True, text=True, timeout=0.3)
            return {'ownerPid': pid, 'ownerStartedAt': started.stdout.strip()}
        pid = int(fields[0])
        if pid < 2:
            break
    return {'ownerPid': None, 'ownerStartedAt': None}


def update_tasks(tasks, payload, owner, now):
    session = payload.get('session_id')
    event = payload.get('hook_event_name')
    if isinstance(event, str) and event:
        event = event[0].upper() + event[1:]
    if not isinstance(session, str) or not session:
        return
    key = digest(session)
    turn = digest(str(payload.get('turn_id') or ''))
    previous = tasks.get(key)
    if previous and event in ['Stop', 'Interrupt'] and previous['turn'] != turn:
        return  # An old turn finishing must never clear a newer turn.
    if event == 'SessionStart':
        if previous and previous['ownerPid'] == owner['ownerPid']:
            return  # Resuming or compaction does not finish an active turn.
        record = {'turn': turn, 'state': 'idle', 'pending': []}
    elif not previous or previous['turn'] != turn or event == 'UserPromptSubmit':
        record = {'turn': turn, 'state': 'running', 'pending': []}
    else:
        record = dict(previous)
    if event in ['Stop', 'Interrupt', 'SessionEnd']:
        record.update(state='idle', pending=[])
    elif event != 'SessionStart':
        # Hash tool identity so commands, arguments, prompts and replies are
        # never persisted. Parallel approvals remain independent.
        tool = str(payload.get('tool_name') or '')
        identity = digest(tool + json.dumps(payload.get('tool_input'), sort_keys=True, ensure_ascii=False))
        pending = set(record.get('pending', []))
        if event == 'PermissionRequest' or (event == 'PreToolUse' and any(name in tool for name in ['request_user_input', 'elicitation'])):
            pending.add(identity)
        elif event == 'PostToolUse':
            pending.discard(identity)
        record.update(state='waiting' if pending else 'running', pending=sorted(pending))
    record.update(owner, updatedAt=now)
    tasks[key] = record


def record_event(payload, directory=DATA_DIR, owner=None):
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(str(directory), 0o700)
    lock_path = directory / 'activity.lock'
    with open(lock_path, 'a') as lock:
        os.chmod(str(lock_path), 0o600)
        fcntl.flock(lock, fcntl.LOCK_EX)
        target = directory / 'activity.json'
        try:
            document = json.loads(target.read_text())
        except FileNotFoundError:
            document = {'version': 1, 'tasks': {}}
        now = time.time()
        tasks = document['tasks']
        update_tasks(tasks, payload, owner or owner_process(), now)
        document['tasks'] = {key: row for key, row in tasks.items() if row['state'] != 'idle' or now - row['updatedAt'] < 7 * 86400}
        fd, tmp = tempfile.mkstemp(prefix='.activity-', dir=str(directory))
        try:
            with os.fdopen(fd, 'w') as output:
                json.dump(document, output)
            os.replace(tmp, str(target))
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)


if __name__ == '__main__':
    try:
        # A failed monitor must never block a task or return an approval decision.
        record_event(json.load(sys.stdin))
    except Exception:
        pass
    print('{}')
