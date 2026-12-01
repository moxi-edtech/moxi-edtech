import sys
from windows_app import run_background

if __name__ == '__main__':
    if sys.argv[1:] == ["--tray-self-test"]:
        from windows_tray import self_test
        raise SystemExit(self_test())
    if sys.argv[1:]:
        raise SystemExit(2)
    raise SystemExit(run_background())
