"""Extract the actual existing rate-limit implementation, not a simulation."""
from pathlib import Path

source = Path("supabase/migrations/20270529123000_admissoes_public_protocol_and_vault_rate_limit.sql").read_text()
start = source.index("CREATE TABLE IF NOT EXISTS public.public_rate_limits")
end = source.index("DROP FUNCTION IF EXISTS public.admissao_public_lookup_by_protocolo", start)
print(source[start:end])
print("REVOKE ALL ON FUNCTION public.check_public_rate_limit(text,text,integer,integer,integer) FROM PUBLIC,anon,authenticated;")
print("GRANT EXECUTE ON FUNCTION public.check_public_rate_limit(text,text,integer,integer,integer) TO service_role;")
