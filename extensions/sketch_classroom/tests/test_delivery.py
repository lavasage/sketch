"""Exercise the real runner without starting a Blender window."""
import importlib.util
from pathlib import Path
import sys
import time
import types
import unittest
from unittest.mock import Mock, patch


class Failure(Exception):
    def __init__(self, status):
        self.status = status
        self.code = "offline"


def load_runner():
    package = types.ModuleType("test_classroom")
    package.__path__ = []
    for name in "api classroom_view creation detect frame goal_ghost guide_hud guides_overlay roles window_control".split():
        setattr(package, name, Mock())
    package.api.ApiError = Failure
    package.roles.document.return_value = {}
    spec = importlib.util.spec_from_file_location(
        "test_classroom.runner", Path(__file__).resolve().parents[1] / "runner.py")
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, {"bpy": Mock(), "test_classroom": package}):
        spec.loader.exec_module(module)
    return module


class Delivery(unittest.TestCase):
    def setUp(self):
        self.mod = load_runner()
        self.worker = self.mod.Runner()
        self.mod.run_command = Mock(return_value=self.mod.Outcome(True, {}))
        self.command = dict(type="open_exercise", commandId="one", leaseId="lease",
                            leaseExpiresAt=self.mod._iso(time.time() + 60))

    def drain(self):
        self.worker._drain_outbox("local", "test", "instance", self.worker._generation)

    def test_stale_or_invalid_never_touches_scene(self):
        for deadline in (self.mod._iso(time.time() - 1), "invalid", None):
            self.worker.queue.put(("poll", {"command": dict(self.command, leaseExpiresAt=deadline)}, 0))
            self.assertEqual(self.worker.pump(), 0)
        self.mod.run_command.assert_not_called()

    def test_only_receipt_retried(self):
        send = self.mod.api.send_receipt
        send.side_effect = [Failure(0), Failure(503), None]
        self.worker._handle_command(self.command)
        for expected in (1, 2, 3, 3):
            self.drain()
            self.assertEqual(send.call_count, expected)
        self.mod.run_command.assert_called_once()
        self.assertEqual(send.call_args_list[0], send.call_args_list[-1])

    def test_bounded_and_permanent_errors(self):
        for status, expected in ((409, 1), (0, 4)):
            send = self.mod.api.send_receipt
            send.reset_mock()
            send.side_effect = Failure(status)
            self.worker._handle_command(self.command)
            for _ in range(7):
                self.drain()
            self.assertEqual(send.call_count, expected)
            self.assertTrue(self.worker.outbox.empty())

    def test_changed_connection_drops_queued_receipt(self):
        self.worker._handle_command(self.command)
        self.worker.configure("other", "other", "other")
        self.drain()
        self.mod.api.send_receipt.assert_not_called()

    def test_receipt_expires_during_retry(self):
        self.worker._handle_command(self.command)
        self.mod.api.send_receipt.side_effect = Failure(0)
        self.drain()
        with patch.object(self.mod, "_lease_active", return_value=False):
            self.drain()
        self.mod.api.send_receipt.assert_called_once()
        self.assertTrue(self.worker.outbox.empty())

    def test_native_action_wakes_once_and_drops_after_switch(self):
        self.worker.online = True
        self.worker.practice = {"revision": "one", "menu": [{}]}
        self.assertTrue(self.worker.practice_request({"id": "a", "kind": "check"}))
        self.assertTrue(self.worker._wake.is_set())
        self.assertFalse(self.worker.practice_request({"id": "b", "kind": "check"}))
        self.assertEqual(self.worker._practice_poll()["action"]["revision"], "one")
        self.worker.queue.put(("poll", {"superseded": True}, 0))
        self.worker.pump()
        self.assertFalse(self.worker.practice)
        self.assertIsNone(self.worker.practice_action)
        self.assertFalse(self.worker.practice_request({"id": "c"}))

    def test_native_retry_keeps_request_id_until_ack(self):
        self.worker.online = True
        self.worker.practice = {"revision": "a", "menu": [{}]}
        self.worker.practice_request({"id": "retry", "kind": "open"})
        self.worker.queue.put(("error", Failure(0), 0))
        self.worker.pump()
        self.assertFalse(self.worker.online)
        self.assertEqual(self.worker._practice_poll()["action"]["id"], "retry")
        self.worker.queue.put(("poll", {"practice": {"request": "retry", "busy": True}}, 0))
        self.worker.pump()
        self.assertIsNone(self.worker.practice_action)
        self.assertFalse(self.worker.practice_request({"id": "c"}))
