import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('hook', Path(__file__).resolve().parents[1] / 'status_hook.py')
hook = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hook)


class LifecycleTest(unittest.TestCase):
    def setUp(self):
        self.tasks = {}
        self.owner = {'ownerPid': 42, 'ownerStartedAt': 'start'}

    def event(self, name, turn='turn1', tool='Bash', args=None):
        event = {'hook_event_name': name, 'session_id': 'session1', 'turn_id': turn, 'tool_name': tool, 'tool_input': args}
        hook.update_tasks(self.tasks, event, self.owner, 1)
        return self.tasks[hook.digest('session1')]

    def test_permission_resolves_without_finishing_the_task(self):
        self.assertEqual(self.event('UserPromptSubmit')['state'], 'running')
        self.assertEqual(self.event('PermissionRequest')['state'], 'waiting')
        self.assertEqual(self.event('PostToolUse')['state'], 'running')
        self.assertEqual(self.event('Stop')['state'], 'idle')

    def test_parallel_requests_do_not_clear_each_other(self):
        self.event('PermissionRequest', args={'command': 'one'})
        self.event('PermissionRequest', args={'command': 'two'})
        self.assertEqual(self.event('PostToolUse', args={'command': 'one'})['state'], 'waiting')
        self.assertEqual(self.event('PostToolUse', args={'command': 'two'})['state'], 'running')

    def test_old_completion_does_not_clear_new_task(self):
        self.event('UserPromptSubmit')
        self.event('UserPromptSubmit', turn='turn2')
        self.assertEqual(self.event('Stop')['state'], 'running')
        self.assertEqual(self.event('Interrupt', turn='turn2')['state'], 'idle')

    def test_questions_and_resume(self):
        self.assertEqual(self.event('PreToolUse', tool='request_user_input')['state'], 'waiting')
        self.assertEqual(self.event('SessionStart')['state'], 'waiting')
        self.assertEqual(self.event('PostToolUse', tool='request_user_input')['state'], 'running')

    def test_other_tasks_survive_one_task_finishing(self):
        self.event('UserPromptSubmit')
        hook.update_tasks(self.tasks, {'hook_event_name': 'userPromptSubmit', 'session_id': 'session2', 'turn_id': 'other'}, self.owner, 1)
        self.event('Stop')
        self.assertEqual(self.tasks[hook.digest('session1')]['state'], 'idle')
        self.assertEqual(self.tasks[hook.digest('session2')]['state'], 'running')

    def test_only_hashed_identifiers_are_saved(self):
        with tempfile.TemporaryDirectory() as tmp:
            hook.record_event({'session_id': 'secret-session', 'turn_id': 'turn', 'hook_event_name': 'PermissionRequest', 'tool_name': 'Bash', 'tool_input': {'command': 'private command'}, 'prompt': 'private prompt'}, Path(tmp), self.owner)
            saved = (Path(tmp) / 'activity.json').read_text()
            for private in ['secret-session', 'private command', 'private prompt']:
                self.assertNotIn(private, saved)
            self.assertEqual(list(json.loads(saved)['tasks'].values())[0]['state'], 'waiting')


if __name__ == '__main__':
    unittest.main()
