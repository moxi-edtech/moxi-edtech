#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

commits_file="$tmpdir/commits.txt"
matches_file="$tmpdir/matches.txt"

touch "$commits_file" "$matches_file"

mode="${1:-push}"

if [[ "$mode" == "--all" ]]; then
  git rev-list --all >"$commits_file"
else
  while read -r local_ref local_sha remote_ref remote_sha; do
    if [[ -z "${local_ref:-}" ]]; then
      continue
    fi

    if [[ "$local_sha" =~ ^0+$ ]]; then
      continue
    fi

    if [[ "$remote_sha" =~ ^0+$ ]]; then
      # New branch: scan commits not already present on origin; scanning all
      # shared history is redundant and makes every first push unbounded.
      git rev-list "$local_sha" --not --remotes=origin >>"$commits_file"
    elif git merge-base --is-ancestor "$remote_sha" "$local_sha" 2>/dev/null; then
      git rev-list "${remote_sha}..${local_sha}" >>"$commits_file"
    else
      # If local history was rewritten and the advertised remote tip is not an ancestor,
      # scan the whole local tip being pushed instead of failing on an invalid range.
      git rev-list "$local_sha" >>"$commits_file"
    fi
  done
fi

sort -u "$commits_file" -o "$commits_file"

if [[ ! -s "$commits_file" ]]; then
  exit 0
fi

SECRET_REGEX='(postgresql://[^[:space:]'"'"'"<>]+:[^[:space:]'"'"'"<>@]+@|sb_secret_[A-Za-z0-9_-]{8,}|sb_publishable_[A-Za-z0-9_-]{8,}|service_role[^[:space:]'"'"'"<>]{8,}|-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|ghp_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|sk_(live|test)_[0-9A-Za-z]{16,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,})'

# `service_role` tambem e o nome de uma role do Postgres, e aparece em dumps de ACLs
# (`role|PRIVILEGIOS`, `role=ROLE/...`), que o SECRET_REGEX le como se fosse uma chave.
# Esta alternativa cobre apenas essas duas formas de dump: uma chave a serio vem em
# base64/JWT e nunca traz `|` nem `=` a seguir ao nome. Ver agents/exceptions/EXC-SECRET-001.md
ALLOWLIST_REGEX='(<PASSWORD>|<project-ref>|<region>|postgresql://postgres\.<project-ref>:<PASSWORD>@aws-1-<region>\.pooler\.supabase\.com:6543/postgres(\?sslmode=require)?|postgresql://postgres\.<project-ref>:<PASSWORD>@aws-1-<region>\.pooler\.supabase\.com:5432/postgres(\?sslmode=require)?|sb-project-ref-auth-token|SUPABASE_SERVICE_ROLE_KEY|NEXT_PUBLIC_SUPABASE_ANON_KEY|SUPABASE_ANON_KEY|WAHA_API_KEY|OPENAI_API_KEY|GEMINI_API_KEY|SUPABASE_PROJECT_REF|PROJECT_REF|service_role(\|[A-Z,]+|=[A-Za-z/,]+))'

# Same matching/allowlist rules; scan each changed blob exactly once per commit.
# -m includes all parent diffs for merge commits, covering manual resolutions.
while read -r commit; do
  while IFS= read -r path; do
    # O scanner nao se varre a si proprio: a linha que define o SECRET_REGEX contem os
    # padroes a letra e dispararia sobre si mesma em todos os commits.
    [[ "$path" == "scripts/check-no-secrets.sh" ]] && continue
    if ! git cat-file -e "${commit}:${path}" 2>/dev/null; then
      continue
    fi

    # EXC-SECRET-BALCAO-LOCAL: only the complete PGURL line of the two
    # disposable PostgreSQL services in this exact workflow. Extra text,
    # other credentials, hosts, ports, databases or paths remain blocked.
    fixture_allowlist='^$'
    if [[ "$path" == ".github/workflows/balcao-academic-operations.yml" ]]; then
      fixture_allowlist='^[0-9]+:[[:space:]]*PGURL: postgresql://postgres:postgres@127\.0\.0\.1:5432/balcao_(academic|actions)_test[[:space:]]*$'
    elif [[ "$path" == ".github/workflows/command-center-contextual.yml" ]]; then
      # Already-committed CI-only local Postgres fixture. Do not permit
      # any other host, database, password, key or non-fixture file.
      fixture_allowlist='^[0-9]+:[[:space:]]*PGURL: postgresql://postgres:postgres@127\.0\.0\.1:5432/postgres[[:space:]]*$'
    elif [[ "$path" == ".github/workflows/curriculum-assessment-install-ssot.yml" ]]; then
      # Same already-committed CI-only fixture in this workflow. Only the
      # literal PGURL placeholder line; nothing else in the file is exempt.
      fixture_allowlist='^[0-9]+:[[:space:]]*PGURL: postgresql://postgres:postgres@127\.0\.0\.1:5432/postgres[[:space:]]*$'
    fi
    if git show "${commit}:${path}" | LC_ALL=C grep -nE "$SECRET_REGEX" | LC_ALL=C grep -Ev "$ALLOWLIST_REGEX" | LC_ALL=C grep -Ev "$fixture_allowlist" >"$tmpdir/current.txt"; then
      while read -r line; do
        printf '%s:%s:%s\n' "$commit" "$path" "$line" >>"$matches_file"
      done <"$tmpdir/current.txt"
    fi
  done < <(git diff-tree --root -m --no-commit-id --name-only -r "$commit" | sort -u)
done <"$commits_file"

if [[ -s "$matches_file" ]]; then
  echo "[BLOCKED] push rejeitado: possível segredo detectado nos commits enviados." >&2
  echo >&2
  sed -n '1,20p' "$matches_file" >&2
  echo >&2
  echo "Revise os ficheiros acima, remova o segredo do commit e tente de novo." >&2
  echo "Se for placeholder/documentação legítima, ajuste o allowlist em scripts/check-no-secrets.sh com critério estrito." >&2
  exit 1
fi

exit 0
