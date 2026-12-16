"""Resource alert settings use the administrator session and survive encrypted restore."""
import json
import os
from pathlib import Path
import secrets
import tempfile
import unittest
from urllib.error import HTTPError
from urllib.request import Request

from test_notebook import Controller


@unittest.skipUnless(os.getenv("YJ_TEST_CONTROLLER_BINARY"), "requires a built controller")
class ResourceSettings(unittest.TestCase):
    def test_access_bounds_and_persistence(self):
        path = "/api/admin/resource-alerts"
        binary = os.environ["YJ_TEST_CONTROLLER_BINARY"]
        with tempfile.TemporaryDirectory() as state:
            c = Controller(Path(state))

            def put(rules, node="", csrf=None):
                req = Request(c.origin + path, method="PUT", headers={
                    "Content-Type": "application/json", "Origin": c.origin,
                    "X-CSRF-Token": csrf or c.csrf,
                }, data=json.dumps(dict(nodeId=node, rules=rules)).encode())
                with c.http.open(req, timeout=10) as response:
                    return json.load(response)

            with c.run(binary):
                with self.assertRaises(HTTPError) as error:
                    c.api(path)
                self.assertEqual(error.exception.code, 401)
                c.login()
                original = c.api(path)["defaults"]
                for kwargs, code in [
                    (dict(rules=original, csrf="invalid"), 403),
                    (dict(rules=dict(original, duration=14)), 400),
                    (dict(rules=dict(original, cpu=101)), 400),
                    (dict(rules=dict(original, processCpu=10001)), 400),
                    (dict(rules=original, node="missing"), 404),
                    (dict(rules=None), 400),
                ]:
                    with self.assertRaises(HTTPError) as error:
                        put(**kwargs)
                    self.assertEqual(error.exception.code, code)
                self.assertEqual(c.api(path)["defaults"], original)
                saved = dict(original, duration=15, memory=71, processCpu=250, swap=0)
                self.assertEqual(put(saved)["defaults"], saved)
                password = secrets.token_hex(18)
                archive = c.backup(password)
                put(original)
                c.restore(archive, password, c.credentials)
                self.assertEqual(c.api(path)["defaults"], saved)
            with c.run(binary):
                c.login()
                self.assertEqual(c.api(path)["defaults"], saved)
