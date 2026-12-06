# P0 — Commercial and academic provisioning reconciliation

Candidate only; do not deploy before homologation.

- Use published MED calendar in `calendarios_oficiais_anos`; preserve an existing active year and never reopen archived years.
- Remove obsolete direct class, fee and turma writers from onboarding. Declarations are retained, not interpreted as actual offerings.
- Both routes share the scoped canonical curricular installer for the legacy single preset; new multi-course intake and custom declarations remain explicitly pending, rather than installing a full preset by guessing.
- Commercial plan, negotiated monthly price, waived activation and zero trial remain derived from the request snapshot; actual payment confirmation remains separate.
- Follow-up: bind each reviewed course/grade/subject selection to the canonical installer, preserving option groups and individual turma generation. Add a durable operation record for Auth+DB recovery, with no stored passwords.
- Tests required: real HTTP/GoTrue, isolated transaction rollback, published MED source, subscription conflict, commercial retry, reviewed declarations and existing customizations.
