#!/usr/bin/env python3
"""Conservative diff gate: prevent new role-selected authority patterns.
Existing legacy code is NOT certified. Review full catalogue and runtime matrix
separately. A hit requires review, not automatic removal of a security guard.
"""
import argparse
import re
import subprocess
import sys

BASE = "d78a3b4d28a89a77059b0f0e230636b175364ac9"
ACTIVE = re.compile(r"\b(?:active_?role|selected_?role|switch_?role|role_?switch|moduleSwitcher)\b", re.I)
ROLE = r"(?:membershipRole|membership_role|role_code|papel|(?:\w+\.)?role)"
COMPARE = re.compile(rf"\b{ROLE}\b(?:\s*::\s*\w+)?\s*(?:===?|!==?|<>|!=|\b(?:not\s+)?in\s*\(|=\s*(?:any\s*\(|['\"]))", re.I)
REVERSE = re.compile(rf"['\"][^'\"]+['\"]\s*(?:===?|!==?|<>|!=)\s*(?:\w+\??\.)*{ROLE}\b", re.I)
INCLUDES = re.compile(rf"\.(?:includes|has)\(\s*(?:\w+\??\.)*{ROLE}\b", re.I)
LEGACY = re.compile(r"\b(?:user_has_role_in_school|has_role_in_school|isRoleAllowedForProduct|getDefaultK12PortalPathForRole)\s*\(", re.I)


def flags(line):
    return [name for name, pattern in (
        ("active-role context", ACTIVE), ("direct role comparison", COMPARE),
        ("reverse role comparison", REVERSE), ("role allowlist", INCLUDES),
        ("legacy role guard", LEGACY)) if pattern.search(line)]


def scan(diff):
    path, new_line = "", 0
    results = []
    for line in diff.splitlines():
        if line.startswith("+++ b/"):
            path = line[6:]
        elif line.startswith("+++ /dev/null"):
            path = ""
        elif line.startswith("@@"):
            new_line = int(re.search(r"\+(\d+)", line).group(1))
        elif line.startswith("+") and path:
            if not line[1:].lstrip().startswith(("//", "--", "*", "/*")):
                for reason in flags(line[1:]):
                    results.append((path, new_line, reason))
            new_line += 1
        elif line.startswith(" "):
            new_line += 1
    return results


def self_test():
    for bad in ("if (authority.membershipRole === 'diretor')",
                "WHERE m.papel::text IN ('financeiro')",
                "const activeRole = cookie.value",
                "if ('admin' === profile.role)",
                "allowed.includes(ctx.papel)",
                "user_has_role_in_school(p_school, 'admin')"):
        assert flags(bad), bad
    for good in ("await requireCapability('grades.write', resource)",
                 "const schoolId = ctx.schoolId",
                 "WHERE escola_id = p_school"):
        assert not flags(good), good
    assert scan("+++ b/apps/web/src/guard.ts\n@@ -1,0 +2 @@\n+if (ctx.papel === 'admin') {}")
    assert not scan("+++ b/apps/web/src/guard.ts\n@@ -1 +1 @@\n-if (ctx.papel === 'admin') {}\n+await requireCapability('grades.write')")
    print("PASS: role regression scanner positive/negative fixtures")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default=BASE)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return 0
    diff = subprocess.check_output(
        ["git", "diff", "--no-ext-diff", "--no-renames", "--unified=0", args.base, "--",
         "apps/web/src", "supabase/ops/candidates", "supabase/migrations",
         "supabase/migration_candidates"], text=True)
    results = scan(diff)
    for path, line, reason in results:
        print(f"{path}:{line}: {reason}")
    print(f"{len(results)} new role-authority pattern(s); baseline {args.base}")
    return int(bool(results))


if __name__ == "__main__":
    sys.exit(main())
