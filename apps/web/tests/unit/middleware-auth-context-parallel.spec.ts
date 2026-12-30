import assert from "node:assert/strict";
import test from "node:test";
import { resolveDbAuthContext } from "../../../../packages/auth-middleware/src/index";

const tokenFor = (sub: string) =>
  `h.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.s`;

function mockClient(opts: {
  sessionSub?: string | null;
  userId?: string | null;
  rows?: Record<string, Array<Record<string, unknown>>>;
  events?: string[];
}) {
  const rows = opts.rows ?? {
    profiles: [{ current_escola_id: "esc-1", created_at: "2026-01-01" }],
    escola_users: [
      { escola_id: "esc-1", papel: "Diretor", tenant_type: "k12", created_at: "2026-01-01", escola: [{ tenant_type: "k12" }] },
    ],
  };
  const builder = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "order", "limit"]) {
      chain[method] = (...args: unknown[]) => {
        if (method === "eq") opts.events?.push(`eq:${table}:${String(args[1])}`);
        return chain;
      };
    }
    chain.then = (resolve: (value: unknown) => void) => {
      opts.events?.push(`read:${table}`);
      resolve({ data: rows[table] ?? [], error: null });
    };
    return chain;
  };
  return {
    auth: {
      getSession: async () => ({
        data: { session: opts.sessionSub ? { access_token: tokenFor(opts.sessionSub) } : null },
        error: null,
      }),
      getUser: async () => {
        opts.events?.push("getUser");
        return { data: { user: opts.userId ? { id: opts.userId } : null }, error: null };
      },
    },
    from: (table: string) => builder(table),
  } as never;
}

test("profile/membership reads start in parallel with getUser and resolve the same context", async () => {
  const events: string[] = [];
  const ctx = await resolveDbAuthContext({ supabase: mockClient({ sessionSub: "u1", userId: "u1", events }) });
  assert.deepEqual(ctx, {
    hasSession: true, userId: "u1", tenantId: "esc-1", role: "diretor", tenantType: "k12",
  });
  // Both reads were issued for the speculative subject, exactly once each.
  assert.deepEqual(events.filter((e) => e.startsWith("eq:")), [
    "eq:profiles:u1", "eq:escola_users:u1",
  ]);
  assert.ok(events.includes("getUser"));
});

test("speculative rows are discarded when getUser confirms a different user", async () => {
  const events: string[] = [];
  const ctx = await resolveDbAuthContext({ supabase: mockClient({ sessionSub: "forged", userId: "u2", events }) });
  assert.equal(ctx.userId, "u2");
  // Reads repeat for the verified id; the forged subject never decides.
  assert.deepEqual(events.filter((e) => e.startsWith("eq:")), [
    "eq:profiles:forged", "eq:escola_users:forged", "eq:profiles:u2", "eq:escola_users:u2",
  ]);
});

test("no verified user means no session, whatever the speculative rows said", async () => {
  const ctx = await resolveDbAuthContext({ supabase: mockClient({ sessionSub: "u1", userId: null }) });
  assert.deepEqual(ctx, {
    hasSession: false, userId: null, tenantId: null, role: null, tenantType: null,
  });
});

test("without a session subject the previous sequential path is preserved", async () => {
  const events: string[] = [];
  const ctx = await resolveDbAuthContext({ supabase: mockClient({ sessionSub: null, userId: "u3", events }) });
  assert.equal(ctx.userId, "u3");
  assert.deepEqual(events.filter((e) => e.startsWith("eq:")), [
    "eq:profiles:u3", "eq:escola_users:u3",
  ]);
});
