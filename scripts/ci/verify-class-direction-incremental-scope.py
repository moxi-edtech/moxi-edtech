"""Check the candidate hash and immutable migration history for the consolidated academic branch."""
import hashlib, os, subprocess
from pathlib import Path
candidate = Path('supabase/migration_candidates/class_direction_atomic_v1.sql')
assert hashlib.sha256(candidate.read_bytes()).hexdigest() == '2e246d95965af9038b97b3ab971afae47aed0cfbd9dc7106b39aa21ddb651502'
assert not subprocess.check_output(['git','diff','--name-only',os.environ['BASE_SHA']+'...'+os.environ['HEAD_SHA'],'--','supabase/migrations']).strip(), 'Historical migration tree changed'
print('PASS: immutable historical migrations and exact class direction candidate')
