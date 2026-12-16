"""Check the candidate hash and immutable migration history for the consolidated academic branch."""
import hashlib, os, subprocess
from pathlib import Path
candidate = Path('supabase/migration_candidates/class_direction_atomic_v1.sql')
assert hashlib.sha256(candidate.read_bytes()).hexdigest() == '0a9fe3c1c83d2b1b05c0d8d8d7ddbc681703c85b57ca906607b4fe9c260f45fe'
assert not subprocess.check_output(['git','diff','--name-only',os.environ['BASE_SHA']+'...'+os.environ['HEAD_SHA'],'--','supabase/migrations']).strip(), 'Historical migration tree changed'
print('PASS: immutable historical migrations and exact class direction candidate')
