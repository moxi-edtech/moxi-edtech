import assert from "node:assert/strict";
import test from "node:test";
import { authenticateSetupRequest, resolveSetupAccess } from "../../src/lib/api/setupAccess";

const ESCOLA_ID = "11111111-1111-4111-8111-111111111111";

function authClient(result: { data?: { user: { id: string } | null }; error?: { message: string; status?: number } | null }) {
  const calls = { getUser: 0 };
  return {
    calls,
    client: {
      auth: {
        async getUser() {
          calls.getUser += 1;
          return { data: { user: result.data?.user ?? null }, error: result.error ?? null };
        },
      },
    },
  };
}

function accessClient({ allowed }: { allowed: boolean }) {
  const chain = (data: unknown[]) => {
    const query: any = {
      data,
      error: null,
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data: data[0] ?? null, error: null }),
    };
    return query;
  };

  return {
    rpc: async (name: string) => {
      if (name === "has_access_to_escola_fast") return { data: allowed, error: null };
      return { data: null, error: null };
    },
    from: (table: string) => {
      if (table === "profiles") {
        return chain(allowed ? [{ role: "admin_escola", escola_id: ESCOLA_ID, current_escola_id: ESCOLA_ID }] : []);
      }
      if (table === "escola_users") return chain(allowed ? [{ papel: "admin_escola", role: null }] : []);
      return chain([]);
    },
  };
}

test("setup authentication uses exactly one GoTrue call and returns the user", async () => {
  const { client, calls } = authClient({ data: { user: { id: "user-1" } } });
  const result = await authenticateSetupRequest(client as any);
  assert.equal(calls.getUser, 1);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.user.id, "user-1");
});

test("setup authentication maps missing or failed sessions to 401", async () => {
  const missing = await authenticateSetupRequest(authClient({ data: { user: null } }).client as any);
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.response.status, 401);

  const expired = await authenticateSetupRequest(
    authClient({ data: { user: null }, error: { message: "expired", status: 401 } }).client as any,
  );
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.response.status, 401);

  const thrown = await authenticateSetupRequest({
    auth: {
      getUser: async () => {
        throw new Error("network");
      },
    },
  } as any);
  assert.equal(thrown.ok, false);
  if (!thrown.ok) assert.equal(thrown.response.status, 401);
});

test("setup access resolves the school for an allowed admin", async () => {
  const result = await resolveSetupAccess({
    supabase: accessClient({ allowed: true }),
    user: { id: "user-allowed" } as any,
    requestedEscolaId: ESCOLA_ID,
    route: "test",
  });
  const body = result.ok ? null : await result.response.clone().json();
  assert.equal(result.ok, true, JSON.stringify(body));
  if (result.ok) assert.equal(result.escolaId, ESCOLA_ID);
});

test("setup access maps a denied tenant to 403", async () => {  const result = await resolveSetupAccess({
    supabase: accessClient({ allowed: false }),
    user: { id: "user-denied" } as any,
    requestedEscolaId: ESCOLA_ID,
    route: "test",
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.response.status, 403);
});
