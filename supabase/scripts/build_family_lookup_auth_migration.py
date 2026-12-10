"""Generate or verify only the family lookup auth schema compatibility migration."""
from pathlib import Path
from datetime import datetime, timedelta
import hashlib, re, subprocess

root=Path("supabase")
migrations=root/"migrations"
name="family_lookup_auth_schema_compatibility"
sql=(root/"ops/candidates/family_lookup_auth_schema_compatibility.sql").read_bytes()
before=set(migrations.glob("*.sql"))
existing=[p for p in before if p.name.endswith("_"+name+".sql")]
if existing:
    assert len(existing)==1 and existing[0].read_bytes()==sql
    target=existing[0]
else:
    versions=[p.name[:14] for p in before if re.fullmatch(r"\d{14}_.+\.sql",p.name)]
    subprocess.run(["supabase","migration","new",name],check=True)
    generated,=set(migrations.glob("*.sql"))-before
    version=(datetime.strptime(max(versions)[:8],"%Y%m%d")+timedelta(days=1)).strftime("%Y%m%d")+"000000"
    target=migrations/(version+"_"+name+".sql")
    assert not target.exists()
    generated.rename(target)
    target.write_bytes(sql)
print("FORMAL_CANDIDATE",target.name,"SHA256",hashlib.sha256(sql).hexdigest())
