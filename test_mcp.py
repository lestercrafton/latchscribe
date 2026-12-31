"""Protocol tests and one disposable end-to-end check when the policy is built."""
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

import mcp_stdio as mcp


ROOT = Path(__file__).resolve().parent
INIT = {"protocolVersion": mcp.VERSIONS[0], "capabilities": {},
        "clientInfo": {"name": "wire-test", "version": "1.0"}}
DRAFT = {"key": "proposal-1", "subject": "Notes", "body": "First line\nSecond line."}


def rpc(method, params=None, rid=42):
    return {"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}}


def notify(method, params=None):
    request = rpc(method, params)
    del request["id"]
    return request


def call(name, **args):
    return rpc("tools/call", {"name": name, "arguments": args})


def start(role="writer", store=None):
    session = mcp.Session(store or Mock(), role)
    session.receive(rpc("initialize", INIT))
    session.receive(notify("notifications/initialized"))
    return session


class ProtocolTests(unittest.TestCase):
    def test_handshake_and_negotiation(self):
        for version in (*mcp.VERSIONS, "unsupported"):
            s = mcp.Session(Mock(), "writer")
            self.assertIn("error", s.receive(rpc("tools/list")))
            r = s.receive(rpc("initialize", dict(INIT, protocolVersion=version)))["result"]
            self.assertEqual(r["protocolVersion"], version if version in mcp.VERSIONS else mcp.VERSIONS[0])
            self.assertIn("tools", r["capabilities"])
            self.assertIn("error", s.receive(call("draft_create", **DRAFT)))
            self.assertIsNone(s.receive(notify("notifications/initialized")))
            self.assertIn("error", s.receive(rpc("initialize", INIT)))
            self.assertEqual(s.receive(rpc("ping", rid="id1")), mcp.result("id1", {}))
            s.store.invoke.assert_not_called()

    def test_role_limits_discovery_and_direct_calls(self):
        for role, names in (("writer", {"draft_create", "draft_read", "draft_delete"}),
                            ("reviewer", {"draft_read", "audit_read"}), ("researcher", set())):
            s = start(role)
            tools = s.receive(rpc("tools/list"))["result"]["tools"]
            self.assertEqual({t["name"] for t in tools}, names)
            for tool in tools:
                schema = tool["inputSchema"]
                self.assertFalse(schema["additionalProperties"])
                self.assertEqual(set(schema["required"]), set(schema["properties"]))
            for name in {"mail_send", "draft_approve", "draft_create", "draft_read",
                         "draft_delete", "audit_read"} - names:
                self.assertEqual(s.receive(call(name))["error"]["code"], -32602)
            s.store.invoke.assert_not_called()

    def test_invalid_args_and_authority_fields_never_reach_the_store(self):
        s = start()
        invalid = [{"agent": "reviewer"}, {"approved": True}, {"db": "/tmp/other"},
                   {"limit": 9000}, {"action": "mail.send"}, {"to": "person@example.org"},
                   {"key": "_x"}, {"key": "x" * 65}, {"key": "key\n"}, {"subject": "a\rb"},
                   {"subject": "x" * 161}, {"body": "x" * 20001}, {"body": "\x00"},
                   {"body": " "}, {"body": False}, {"body": "\ud800"}]
        for patch in invalid:
            with self.subTest(patch=list(patch)):
                response = s.receive(call("draft_create", **{**DRAFT, **patch}))
                self.assertTrue(response["result"]["isError"])
        req = call("draft_create", **DRAFT)
        self.assertIn("error", s.receive({**req, "approved": True}))
        req["params"]["agent"] = "writer"
        self.assertIn("error", s.receive(req))
        self.assertTrue(s.receive(call("draft_read", target="d-30"))["result"]["isError"])
        self.assertTrue(s.receive(call("draft_delete", key="k", target="d-001",
                                       approved=True))["result"]["isError"])
        self.assertIsNone(s.receive(notify("tools/call", call("draft_create", **DRAFT)["params"])))
        s.store.invoke.assert_not_called()

    def test_unicode_length_boundaries_use_multi_byte_characters(self):
        s = start()
        s.store.invoke.return_value = {"decision": "allow"}
        multi = "😀"
        # Subject: exactly 160 multi-byte characters is accepted.
        ok_subject = multi * 160
        self.assertFalse(
            s.receive(call("draft_create", key=DRAFT["key"], subject=ok_subject,
                           body=DRAFT["body"]))["result"]["isError"])
        s.store.invoke.assert_called_once_with(
            "writer", "draft.create", DRAFT["key"], target="",
            subject=ok_subject, body=DRAFT["body"])
        # Subject: one character over the limit is rejected before the store is called.
        s.store.invoke.reset_mock()
        bad_subject = multi * 161
        r = s.receive(call("draft_create", key=DRAFT["key"], subject=bad_subject,
                           body=DRAFT["body"]))
        self.assertTrue(r["result"]["isError"])
        s.store.invoke.assert_not_called()
        # Body: exactly 20,000 multi-byte characters is accepted.
        s.store.invoke.return_value = {"decision": "allow"}
        ok_body = multi * 20000
        self.assertFalse(
            s.receive(call("draft_create", key=DRAFT["key"], subject=DRAFT["subject"],
                           body=ok_body))["result"]["isError"])
        s.store.invoke.assert_called_once_with(
            "writer", "draft.create", DRAFT["key"], target="",
            subject=DRAFT["subject"], body=ok_body)
        # Body: one character over the limit is rejected before the store is called.
        s.store.invoke.reset_mock()
        bad_body = multi * 20001
        r = s.receive(call("draft_create", key=DRAFT["key"], subject=DRAFT["subject"],
                           body=bad_body))
        self.assertTrue(r["result"]["isError"])
        s.store.invoke.assert_not_called()
        # Malformed surrogate input is rejected before the store is called.
        s.store.invoke.reset_mock()
        r = s.receive(call("draft_create", key=DRAFT["key"], subject=DRAFT["subject"],
                           body="a\ud800b"))
        self.assertTrue(r["result"]["isError"])
        s.store.invoke.assert_not_called()

    def test_mutations_forward_stable_keys_and_handle_pending(self):
        s = start()
        s.store.invoke.side_effect = [{"decision": v} for v in ("allow", "deduplicate", "pending", "deny")]
        for _ in range(2):
            self.assertFalse(s.receive(call("draft_create", **DRAFT))["result"]["isError"])
            s.store.invoke.assert_called_with("writer", "draft.create", DRAFT["key"], target="",
                                              subject=DRAFT["subject"], body=DRAFT["body"])
        for _ in range(2):
            r = s.receive(call("draft_delete", key="delete-1", target="d-001"))
            self.assertTrue(r["result"]["isError"])
            s.store.invoke.assert_called_with("writer", "draft.delete", "delete-1", target="d-001",
                                              subject="", body="")

    def test_reads_get_fresh_keys_and_errors_hide_details(self):
        s = start("reviewer")
        s.store.invoke.side_effect = [{"decision": "allow"}, {"decision": "allow"},
                                      ValueError("secret content"), RuntimeError("secret path")]
        for _ in range(2):
            self.assertFalse(s.receive(call("audit_read"))["result"]["isError"])
        first, second = s.store.invoke.call_args_list
        self.assertEqual(first.args[:2], ("reviewer", "audit.read"))
        self.assertNotEqual(first.args[2], second.args[2])
        for _ in range(2):
            out = s.receive(call("draft_read", target="d-009"))["result"]
            self.assertTrue(out["isError"])
            self.assertNotIn("secret", str(out))

    def test_line_framing_and_recovery(self):
        store = Mock()
        store.invoke.return_value = {"decision": "allow", "target": "d-001"}
        valid = [rpc("initialize", INIT), notify("notifications/initialized"),
                 call("draft_create", **DRAFT), rpc("ping")]
        buf = b'bad\n{"a":1,"a":2}\n[NaN]\n' + b"!" * (mcp.MAX_LINE + 11) + b"\n"
        source = io.BytesIO(buf + b"".join(json.dumps(v).encode() + b"\n" for v in valid))
        output = io.BytesIO()
        mcp.serve(mcp.Session(store, "writer"), source, output)
        replies = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(len(replies), 7)
        self.assertEqual([e["error"]["code"] for e in replies[:4]], [-32700] * 3 + [-32600])
        self.assertEqual(json.loads(replies[5]["result"]["content"][0]["text"]), store.invoke.return_value)
        self.assertEqual(replies[-1]["result"], {})
        store.invoke.assert_called_once()

    def test_rate_limit_fails_closed(self):
        s = start()
        s.store.invoke.return_value = {"decision": "allow"}
        for _ in range(mcp.CALLS_PER_MINUTE):
            s.receive(call("draft_create", **DRAFT))
        self.assertTrue(s.receive(call("draft_create", **DRAFT))["result"]["isError"])
        self.assertEqual(s.store.invoke.call_count, mcp.CALLS_PER_MINUTE)


@unittest.skipUnless((ROOT / "policy" / "policy").is_file() and (ROOT / "latch.py").is_file(),
                     "Build the policy for the subprocess check")
class BridgeIntegration(unittest.TestCase):
    def test_real_process_retries_across_restarts(self):
        def run(db, *requests, role=None):
            cmd = [sys.executable, "-I", "-B", str(ROOT / "mcp_stdio.py"), "--db", str(db)]
            if role:
                cmd.extend(["--agent", role])
            messages = [rpc("initialize", INIT, rid=1), notify("notifications/initialized")]
            messages.extend({**r, "id": i} for i, r in enumerate(requests, start=2))
            wire = "".join(json.dumps(m) + "\n" for m in messages)
            proc = subprocess.run(cmd, input=wire, encoding="utf-8", cwd=db.parent,
                                  capture_output=True, timeout=20)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            responses = [json.loads(line) for line in proc.stdout.splitlines()]
            self.assertEqual(len(responses), len(requests) + 1)
            return responses[1:]

        def decision(reply):
            return json.loads(reply["result"]["content"][0]["text"])["decision"]

        with tempfile.TemporaryDirectory() as folder:
            db = Path(folder) / "local.db"
            self.assertEqual(run(db, rpc("tools/list"))[0]["result"]["tools"], [])
            create = call("draft_create", **DRAFT)
            self.assertEqual(decision(run(db, create, role="writer")[0]), "allow")
            retry, delete, send = run(db, create, call("draft_delete", key="remove-1", target="d-001"),
                                      call("mail_send"), role="writer")
            self.assertEqual(decision(retry), "deduplicate")
            self.assertEqual(decision(delete), "pending")
            self.assertEqual(send["error"]["code"], -32602)
            read, audit = run(db, call("draft_read", target="d-001"), call("audit_read"), role="reviewer")
            self.assertEqual(decision(read), "allow")
            self.assertEqual(decision(audit), "allow")
            self.assertIn(DRAFT["subject"], read["result"]["content"][0]["text"])


if __name__ == "__main__":
    unittest.main()
