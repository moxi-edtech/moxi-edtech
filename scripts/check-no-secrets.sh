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
# Only trust main if the actual push destination advertises its exact tip.
# Never exclude unverified local tracking refs for an existing-branch push.
verified_main=""
if [[ "$mode" == "--push-remote" && -n "${2:-}" ]]; then
  if advertised="$(git ls-remote --exit-code -- "$2" refs/heads/main 2>/dev/null)"; then
    read -r candidate ref <<<"$advertised"
    if [[ "$ref" == "refs/heads/main" && "$candidate" =~ ^[0-9a-f]{40}$ ]] &&
      git cat-file -e "${candidate}^{commit}" 2>/dev/null; then
      verified_main="$candidate"
    fi
  fi
fi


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
      if [[ -n "$verified_main" ]] && git merge-base --is-ancestor "$verified_main" "$local_sha"; then
        git rev-list "$local_sha" "^$remote_sha" "^$verified_main" >>"$commits_file"
      else
        git rev-list "${remote_sha}..${local_sha}" >>"$commits_file"
      fi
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

# Retain all existing secret patterns and allowances. For a merge with a
# parent equal to verified remote main, scan its entire diff
# against that parent (including branch content and manual resolutions).
# For every other commit, retain the original all-parent scan.
changed_paths() {
  local commit="$1" parent parents
  parents="$(git show -s --format=%P "$commit")"
  if [[ "$mode" == "--push-remote" && -n "$verified_main" && "$parents" == *" "* ]]; then
    for parent in $parents; do
      if [[ "$parent" == "$verified_main" ]]; then
        git diff --name-only "$parent" "$commit"
        return
      fi
    done
  fi
  git diff-tree --root -m --no-commit-id --name-only -r "$commit" | sort -u
}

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
    elif [[ "$path" == "scripts/check-no-secrets.test.mjs" ]]; then
      # Exact two synthetic SQL strings used by the positive/negative scanner tests.
      fixture_allowlist="^[0-9]+:const (curricularAcl = 'REVOKE ALL ON TABLE internal\.pedagogical_curricular_execution_context|installAcl = 'REVOKE ALL ON klasse_private\.pedagogical_course_install_context) FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;';$"
    elif [[ "$path" == "supabase/ops/candidates/pedagogical_course_install_polo_scope.sql" || "$path" == "supabase/ops/candidates/pedagogical_course_install_polo_scope_hosted.sql" ]]; then
      fixture_allowlist='^[0-9]+:REVOKE ALL ON klasse_private\.pedagogical_course_install_context FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;$'
    elif [[ "$path" == "agents/outputs/PENDING_APPROVAL_70670000-0000-4000-8000-000000000001.md" ]]; then
      fixture_allowlist='^[0-9]+:\+REVOKE ALL ON klasse_private\.pedagogical_course_install_context FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;$'
    elif [[ "$path" == "supabase/ops/candidates/pedagogical_curricular_execution_reconciliation.sql" || "$path" == "supabase/ops/tests/teacher_assignment_autonomy_catalog_fixture.sql" ]]; then
      # Exact reviewed ACL revocation, not a credential. No other line or path exempt.
      fixture_allowlist='^[0-9]+:REVOKE ALL ON TABLE internal\.pedagogical_curricular_execution_context FROM PUBLIC,anon,authenticated,service_role,klasse_curriculum_writer;$'
    elif [[ "$path" == ".github/workflows/financeiro-reaplicar-preco.yml" ]]; then
      fixture_allowlist='^[0-9]+:[[:space:]]*PGURL: postgresql://postgres:postgres@127\.0\.0\.1:5432/financeiro_repreco_test[[:space:]]*$'
    elif [[ "$path" == "apps/web/tests/unit/council-minutes.spec.ts" ]]; then
      fixture_allowlist='^[0-9]+:[[:space:]]*assert\.doesNotMatch\(route,/\\\.from\\\(\|service_role\|console\\\.log/\);[[:space:]]*$'
    elif [[ "$path" == "apps/web/tests/unit/setup-teacher-proposals.spec.ts" ]]; then
      fixture_allowlist='^[0-9]+:[[:space:]]*assert\.doesNotMatch\(preview,/service_role\|\\\.insert\\\(\|\\\.update\\\(/\);[[:space:]]*$'
    fi
    # Independent structured credential check. No line-based allowlist can
    # suppress an actual credential, and output never contains its value.
    git show "${commit}:${path}" >"$tmpdir/blob"
    python3 - "$tmpdir/blob" <<'PY_CHECK' >"$tmpdir/structured.txt"
import base64, json, re, sys
content = open(sys.argv[1], "rb").read().decode("utf-8", errors="ignore")
for number, line in enumerate(content.splitlines(), 1):
    if re.search(r"sb_secret_[A-Za-z0-9_-]{20,}", line):
        print(f"{number}: opaque backend credential")
    for token in re.finditer(r"(?<![A-Za-z0-9_-])([A-Za-z0-9_-]{12,})\.([A-Za-z0-9_-]{12,})\.[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])", line):
        try:
            part = token.group(2)
            claims = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        except (ValueError, UnicodeError):
            continue
        if isinstance(claims, dict) and claims.get("role") == "service_role" and claims.get("iss") == "supabase":
            print(f"{number}: legacy privileged API credential")
PY_CHECK
    while IFS= read -r finding; do
      printf '%s:%s:%s\n' "$commit" "$path" "$finding" >>"$matches_file"
    done <"$tmpdir/structured.txt"
    if git show "${commit}:${path}" | LC_ALL=C grep -nE "$SECRET_REGEX" | LC_ALL=C grep -Ev "$ALLOWLIST_REGEX" | LC_ALL=C grep -Ev "$fixture_allowlist" >"$tmpdir/current.txt"; then
      while read -r line; do
        printf '%s:%s:%s: possible credential\n' "$commit" "$path" "${line%%:*}" >>"$matches_file"
      done <"$tmpdir/current.txt"
    fi
  done < <(changed_paths "$commit")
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
