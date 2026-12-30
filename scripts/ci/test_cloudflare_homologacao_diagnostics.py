"""Tests for the staging upload error summary; never expose CLI output."""
import types
import unittest

from cloudflare_homologacao import upload_failure_summary


class SafeUploadDiagnostics(unittest.TestCase):
    def test_classified_limit_and_codes(self):
        result = upload_failure_summary("web", types.SimpleNamespace(
            returncode=1, stdout="HTTP status: 413 Request too large [code: 10021] token=super-secret"))
        for value in ("app=web", "exit=1", "413", "10021", "bundle-size"):
            self.assertIn(value, result)
        self.assertNotIn("super-secret", result)

    def test_api_response(self):
        result = upload_failure_summary("auth", types.SimpleNamespace(
            returncode=1, stdout="API request failed status 403 code: 10000 private=opaque-value"))
        for value in ("app=auth", "403", "10000", "api-request"):
            self.assertIn(value, result)
        self.assertNotIn("opaque-value", result)

    def test_network_error(self):
        result = upload_failure_summary("web", types.SimpleNamespace(
            returncode=1, stdout="Error: fetch failed ECONNRESET"))
        self.assertIn("network", result)

    def test_unknown_output(self):
        result = upload_failure_summary("web", types.SimpleNamespace(
            returncode=1, stdout="garbage p=very-secret"))
        self.assertIn("unclassified", result)
        self.assertNotIn("very-secret", result)


if __name__ == "__main__":
    unittest.main()
