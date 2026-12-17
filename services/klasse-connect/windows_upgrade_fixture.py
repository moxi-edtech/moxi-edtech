"""Synthetic CI fixture: no gateway connection or real credentials."""
import os
import sys
from windows_store import data_dir, load, save
from sms import Ledger

CONFIG={"token":"a"*64,"fingerprint":"b"*64,"usb_ids":["1234:5678"],"paired":True}
JOBS=[("00000000-0000-4000-8000-000000000001","accepted"),
      ("00000000-0000-4000-8000-000000000002","uncertain"),
      ("00000000-0000-4000-8000-000000000003","not_sent")]

def main():
    if os.environ.get("GITHUB_ACTIONS")!="true" or os.environ.get("RUNNER_OS")!="Windows":
        return 2
    root=data_dir()
    mode=sys.argv[1:]
    if mode==["seed"]:
        if (root/"config.dpapi").exists() or (root/"attempts.db").exists():
            return 2
        save(CONFIG,root)
        ledger=Ledger(root/"attempts.db")
        for job,state in JOBS:
            assert ledger.reserve(job,"c"*64) is None
            if state!="uncertain":
                ledger.finish(job,state,42 if state=="accepted" else None)
    elif mode==["verify"]:
        assert load(root)==CONFIG
        ledger=Ledger(root/"attempts.db")
        for job,state in JOBS:
            result=ledger.reserve(job,"c"*64)
            assert result["state"]==state and result["replayed"]
            assert result["reference"]==(42 if state=="accepted" else None)
    else:
        return 2
    return 0

if __name__=="__main__":
    raise SystemExit(main())
