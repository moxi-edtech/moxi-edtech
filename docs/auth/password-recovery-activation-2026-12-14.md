# Recovery activation — P0, 2026-12-14

This candidate only consolidates the five issuers and isolates explicit fragment/error links from the browser session. It does not change hosted Auth configuration, SQL, DNS or SMTP. Do not merge/deploy until the existing hosted recovery template is inspected and the isolated test project is ready. The draft file is not proof of deployment.

## Hosted configuration gate
- Inspect only the recovery subject/content, Site URL and redirect allowlist for the exact project, without printing secrets. Save a secure snapshot for rollback.
- In the isolated project, set ONLY the recovery template from supabase/templates/klasse-auth-draft.json, replacing the production host with the verified homologation host. Verify readback and keep other templates unchanged.
- Verify MFA recovery or prove a supported recovery path before any production activation (current endpoint intentionally refuses verified MFA without AAL2). No bypass. Preserve shared K12/Formation consumers. See docs/AUTH_EMAIL_DELIVERABILITY.md.
- Production activation must be coordinated with the deployed compatible code. Keep rollback of the template independent of the application. Do not apply historical migrations.

## Acceptance matrix (not yet executed)
- Desktop Chromium/Firefox/WebKit; Android Chrome; iPhone Safari; request in one browser and redeem in another device, including mail-app webview.
- Real synthetic accounts in the isolated project: normal and temporary-password-required accounts; administrative resend and voluntary request use the same template; existing unrelated account in browser must not become recovery target.
- GET/HEAD and scanner before submission must not consume a token. Valid explicit POST consumes once; duplicate, concurrent, expired and malformed proofs rejected; origin mismatch rejected. Verify the other account's password/session is not globally revoked; browser cookies may be cleared only after successful explicit recovery to enable new login.
- Verify real email delivery and exact fragment; no tokens in logs or tracking. Confirm password change, new login and correct portal, old password rejected, old target refresh sessions revoked; document any residual JWT lifetime.
- Confirm invalid legacy links never fall back on another session; complete legacy compatibility tests before release. CI source-contract tests are not device or real email tests.
