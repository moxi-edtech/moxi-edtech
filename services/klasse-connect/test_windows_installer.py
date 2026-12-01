import tempfile
import os
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import windows_installer as installer

class InstallerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        for name in installer.REQUIRED:
            p = self.root / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.touch()

    def test_native_windows_modules_ignore_inherited_pwsh_environment(self):
        inherited = {
            "SystemRoot": r"D:\Windows",
            "PSModulePath": r"C:\Program Files\PowerShell\7\Modules",
            "PSModuleAnalysisCachePath": r"C:\pwsh7\cache",
            "PATH": r"C:\Program Files\PowerShell\7",
            "LOCALAPPDATA": r"C:\Users\fixture\AppData\Local",
        }
        with patch.dict(os.environ, inherited, clear=True), patch.object(installer.sys,"platform","win32"):
            child = installer.child_environment()
            self.assertEqual(child["PSModulePath"],r"D:\Windows\System32\WindowsPowerShell\v1.0\Modules")
            self.assertEqual(child["PATH"],r"D:\Windows\System32;D:\Windows;D:\Windows\System32\Wbem;D:\Windows\System32\WindowsPowerShell\v1.0")
            self.assertNotIn("PSModuleAnalysisCachePath",child)
            self.assertEqual(child["LOCALAPPDATA"],inherited["LOCALAPPDATA"])
            self.assertEqual(os.environ["PSModulePath"],inherited["PSModulePath"])

    def test_native_signature_module_import_is_explicit_and_fail_closed(self):
        run=Mock(return_value=SimpleNamespace(returncode=1))
        with self.assertRaises(OSError):
            installer.install(self.root,Path("setup.exe"),run=run)
        command=run.call_args.args[0][-1]
        self.assertIn(r'Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1" -ErrorAction Stop',command)
        self.assertIn(r"Microsoft.PowerShell.Security\Get-AuthenticodeSignature",command)
        run.assert_called_once()

    def test_ci_diagnostic_captures_signature_failure_before_install(self):
        log=self.root/"smoke.log"
        run=Mock(return_value=SimpleNamespace(returncode=1,stdout=b"signature rejected",stderr=b"fixture error"))
        with self.assertRaises(OSError):
            installer.install(self.root,Path("setup.exe"),run=run,diagnostic=log)
        content=log.read_text(encoding="utf-8")
        self.assertIn("stage=signature_verification",content)
        self.assertIn("signature_exit=1",content)
        self.assertIn("fixture error",content)
        self.assertNotIn("stage=install_script",content)
        run.assert_called_once()

    def test_ci_diagnostic_captures_script_exit_without_overwriting_signature(self):
        log=self.root/"smoke.log"
        run=Mock(side_effect=[SimpleNamespace(returncode=10),SimpleNamespace(returncode=1)])
        with self.assertRaises(OSError):
            installer.install(self.root,Path("setup.exe"),run=run,diagnostic=log)
        content=log.read_text(encoding="utf-8")
        self.assertIn("signature_exit=10",content)
        self.assertIn("stage=install_script",content)
        self.assertIn("install_exit=1",content)

    def test_missing_payload_never_runs(self):
        (self.root / installer.REQUIRED[1]).unlink()
        run = Mock()
        with self.assertRaises(OSError):
            installer.install(self.root, Path("setup.exe"), run=run)
        run.assert_not_called()

    def test_invalid_signature_never_installs(self):
        run = Mock(return_value=SimpleNamespace(returncode=1))
        with self.assertRaises(OSError):
            installer.install(self.root, Path("setup.exe"), run=run)
        self.assertEqual(run.call_count, 1)

    def test_valid_signature_invokes_script_without_bypass(self):
        run = Mock(return_value=SimpleNamespace(returncode=0))
        installer.install(self.root, Path("setup.exe"), run=run)
        self.assertEqual(run.call_count, 2)
        args, kwargs = run.call_args
        self.assertEqual(args[0][-2:], ["-File", str(self.root / "Install.ps1")])
        self.assertFalse(kwargs["shell"])
        self.assertNotIn("-ExecutionPolicy", args[0])
        self.assertNotIn("-AllowUnsignedPilot", args[0])

    def test_unsigned_pilot_installs_without_extra_confirmation(self):
        run = Mock(side_effect=[SimpleNamespace(returncode=10), SimpleNamespace(returncode=0)])
        installer.install(self.root, Path("setup.exe"), run=run)
        self.assertEqual(run.call_count, 2)
        args, kwargs = run.call_args
        self.assertEqual(args[0][-3:], ["-File", str(self.root / "Install.ps1"), "-AllowUnsignedPilot"])
        self.assertFalse(kwargs["shell"])
        self.assertNotIn("-ExecutionPolicy", args[0])

    def test_active_legacy_agent_is_distinct_from_install_failure(self):
        run = Mock(side_effect=[SimpleNamespace(returncode=10), SimpleNamespace(returncode=20)])
        with self.assertRaises(installer.UpgradeBusy):
            installer.install(self.root, Path("setup.exe"), run=run)

    def test_unsigned_script_failure_is_not_success(self):
        run = Mock(side_effect=[SimpleNamespace(returncode=10), SimpleNamespace(returncode=1)])
        with self.assertRaises(OSError):
            installer.install(self.root, Path("setup.exe"), run=run)

    def test_script_failure_is_not_success(self):
        run = Mock(side_effect=[SimpleNamespace(returncode=0), SimpleNamespace(returncode=1)])
        with self.assertRaises(OSError):
            installer.install(self.root, Path("setup.exe"), run=run)

    def test_production_diagnostic_never_copies_raw_child_output(self):
        log = self.root / "production.log"
        installer.diagnostic_output(log, b"token=private-test-value\nC:\\Users\\fixture\\secret\nKLASSE_INSTALL_ERROR stage=register_task category=PermissionDenied line=42 hresult=-1\n", sanitized=True)
        self.assertEqual(log.read_text(encoding="utf-8"), "KLASSE_INSTALL_ERROR stage=register_task category=PermissionDenied line=42 hresult=-1\n")

    def test_diagnostic_failure_does_not_block_installation(self):
        run = Mock(side_effect=[SimpleNamespace(returncode=10), SimpleNamespace(returncode=0)])
        installer.install(self.root, Path("setup.exe"), run=run, diagnostic=self.root/"missing"/"log.txt", sanitized=True)
        self.assertEqual(run.call_count, 2)
