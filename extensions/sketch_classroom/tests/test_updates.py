"""Test the same update verification over the loopback HTTP fallback and disk."""

import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import io
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch
from zipfile import ZipFile

spec = importlib.util.spec_from_file_location(
    "sketch_updates", Path(__file__).resolve().parents[1] / "updates.py",
)
updates = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updates)


def zip_payload(version="0.2.55", *, addon_id="sketch_classroom", addon_type="add-on"):
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr("blender_manifest.toml", "\n".join([
            f'version = "{version}"', f'id = "{addon_id}"', f'type = "{addon_type}"',
        ]))
    return buffer.getvalue()


class UpdateTests(unittest.TestCase):
    def setUp(self):
        payload = zip_payload()
        self.documents = {}
        self.set_documents(payload)
        self.requests = []
        self.redirect = False
        fixture = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                fixture.requests.append(self.path)
                if fixture.redirect:
                    self.send_response(302)
                    self.send_header("Location", fixture.url + "/redirected")
                    self.end_headers()
                    return
                content = fixture.documents.get(self.path)
                if content is None:
                    self.send_error(404)
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(content)

            def log_message(self, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        self.url = f"http://127.0.0.1:{server.server_port}"
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)
        self.enterContext(patch.dict(os.environ, {"SKETCH_CLASSROOM_UPDATE_DIR": ""}))

    def set_documents(self, payload, version="0.2.55", digest=None):
        self.documents["/downloads/sketch_classroom-update.json"] = json.dumps({
            "version": version, "sha256": digest or hashlib.sha256(payload).hexdigest(),
        }).encode()
        self.documents["/downloads/sketch_classroom.zip"] = payload

    def test_http_update_verifies_and_skips_current_or_newer_versions(self):
        update = updates.available("0.2.54", self.url)
        self.assertEqual(update.version, "0.2.55")
        self.assertEqual(update.payload, self.documents["/downloads/sketch_classroom.zip"])
        self.requests.clear()
        self.assertIsNone(updates.available("0.2.55", self.url))
        self.assertIsNone(updates.available("0.2.100", self.url))
        self.assertEqual(self.requests, ["/downloads/sketch_classroom-update.json"] * 2)

    def test_http_invalid_declaration_digest_or_archive_identity_is_rejected(self):
        for payload, version, digest in [
            (zip_payload(), "0.2", None),
            (zip_payload(), "0.2.55", "0" * 64),
            (zip_payload("0.2.56"), "0.2.55", None),
            (zip_payload(addon_id="other"), "0.2.55", None),
            (zip_payload(addon_type="theme"), "0.2.55", None),
            (b"broken ZIP", "0.2.55", None),
        ]:
            with self.subTest(version=version, sha256=digest):
                self.set_documents(payload, version, digest)
                with self.assertRaises(ValueError):
                    updates.available("0.2.54", self.url)

    def test_http_requires_loopback_and_does_not_follow_redirects(self):
        for url in ["https://127.0.0.1:1234", "http://example.invalid:1234", self.url + "/other"]:
            with self.subTest(url=url), self.assertRaises(ValueError):
                updates.available("0.2.54", url)
        self.assertEqual(self.requests, [])
        self.redirect = True
        with self.assertRaises(ValueError):
            updates.available("0.2.54", self.url)
        self.assertEqual(self.requests, ["/downloads/sketch_classroom-update.json"])

    def test_local_directory_takes_priority_over_http(self):
        with TemporaryDirectory() as directory:
            for url, payload in self.documents.items():
                (Path(directory) / Path(url).name).write_bytes(payload)
            with patch.dict(os.environ, {"SKETCH_CLASSROOM_UPDATE_DIR": directory}):
                self.assertEqual(updates.available("0.2.54", self.url).version, "0.2.55")
        self.assertEqual(self.requests, [])
