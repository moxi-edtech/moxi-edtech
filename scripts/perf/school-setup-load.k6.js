// Sprint 0 load probe for the school setup runtime.
//
// Read-only by default. Run only against homologation with synthetic data.
//
//   BASE_URL=http://127.0.0.1:3001 \
//   ESCOLA_ID=<uuid> \
//   SESSION_COOKIE='sb-...-auth-token=...; sb-...-auth-token.0=...' \
//   k6 run scripts/perf/school-setup-load.k6.js
//
// Optional write scenario (disposable homologation only):
//   RUN_AUTO_RESOLVE=1 ... k6 run scripts/perf/school-setup-load.k6.js
//
// The session cookie belongs to a synthetic school admin. Never use production.

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:3001').replace(/\/$/, '');
const ESCOLA_ID = __ENV.ESCOLA_ID;
const SESSION_COOKIE = __ENV.SESSION_COOKIE;

const serverTotal = new Trend('setup_server_total_ms', true);
const phaseAuth = new Trend('setup_phase_auth_ms', true);
const phaseAccess = new Trend('setup_phase_access_ms', true);
const phaseLoader = new Trend('setup_phase_loader_ms', true);
const phaseStateRpc = new Trend('setup_phase_state_rpc_ms', true);
const phaseReadinessRpc = new Trend('setup_phase_readiness_rpc_ms', true);
const rpcCalls = new Trend('setup_rpc_calls', true);
const tableCalls = new Trend('setup_table_calls', true);
const autoResolveOk = new Rate('auto_resolve_ok');

const scenarios = {
  read: {
    executor: 'ramping-vus',
    exec: 'readFlow',
    startVUs: 1,
    stages: [
      { duration: '20s', target: 1 },
      { duration: '30s', target: 5 },
      { duration: '30s', target: 20 },
      { duration: '10s', target: 0 },
    ],
  },
};

if (__ENV.RUN_AUTO_RESOLVE === '1') {
  scenarios.auto_resolve = {
    executor: 'per-vu-iterations',
    exec: 'autoResolveFlow',
    vus: 2,
    iterations: 3,
    maxDuration: '2m',
  };
}

export const options = {
  scenarios,
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{endpoint:state}': ['p(95)<800'],
    'http_req_duration{endpoint:status}': ['p(95)<1200'],
    'http_req_duration{endpoint:auto_resolve}': ['p(95)<2000'],
    setup_phase_readiness_rpc_ms: ['p(95)<300'],
  },
};

export function setup() {
  if (!ESCOLA_ID) throw new Error('ESCOLA_ID is required');
  if (!SESSION_COOKIE) throw new Error('SESSION_COOKIE is required');
}

function headers() {
  return {
    Accept: 'application/json',
    Cookie: SESSION_COOKIE,
  };
}

function parseServerTiming(header) {
  const phases = {};
  String(header || '').split(',').forEach((entry) => {
    const [namePart, ...attributes] = entry.trim().split(';');
    const name = namePart.trim();
    if (!name) return;
    const duration = attributes.find((attribute) => attribute.trim().startsWith('dur='));
    if (duration) phases[name] = Number(duration.trim().split('=')[1]);
  });
  return phases;
}

function parseCounters(header) {
  const counters = {};
  String(header || '').split(';').forEach((entry) => {
    const [key, value] = entry.trim().split('=');
    if (key && value !== undefined) counters[key] = Number(value);
  });
  return counters;
}

function recordTelemetry(response) {
  const phases = parseServerTiming(response.headers['Server-Timing']);
  serverTotal.add(phases.total || response.timings.duration);
  if (phases.auth !== undefined) phaseAuth.add(phases.auth);
  if (phases.access !== undefined) phaseAccess.add(phases.access);
  if (phases.loader !== undefined) phaseLoader.add(phases.loader);
  if (phases.setup_state_rpc !== undefined) phaseStateRpc.add(phases.setup_state_rpc);
  if (phases.readiness_rpc !== undefined) phaseReadinessRpc.add(phases.readiness_rpc);
  const counters = parseCounters(response.headers['X-Setup-Telemetry']);
  if (counters.rpc !== undefined) rpcCalls.add(counters.rpc);
  if (counters.table !== undefined) tableCalls.add(counters.table);
}

export function readFlow() {
  const state = http.get(
    `${BASE_URL}/api/escola/${ESCOLA_ID}/admin/setup/state`,
    { headers: headers(), tags: { endpoint: 'state' } },
  );
  recordTelemetry(state);
  check(state, {
    'state 200': (response) => response.status === 200,
    'state ok': (response) => response.json('ok') === true,
  });

  const status = http.get(
    `${BASE_URL}/api/escola/${ESCOLA_ID}/admin/setup/status`,
    { headers: headers(), tags: { endpoint: 'status' } },
  );
  recordTelemetry(status);
  check(status, {
    'status 200': (response) => response.status === 200,
    'status ok': (response) => response.json('ok') === true,
  });

  sleep(1 + Math.random() * 2);
}

export function autoResolveFlow() {
  const response = http.post(
    `${BASE_URL}/api/escola/${ESCOLA_ID}/admin/setup/auto-resolve`,
    JSON.stringify({ action: 'horarios' }),
    {
      headers: { ...headers(), 'Content-Type': 'application/json' },
      tags: { endpoint: 'auto_resolve' },
    },
  );
  recordTelemetry(response);
  autoResolveOk.add(response.status === 200 && response.json('ok') === true);
  check(response, {
    'auto-resolve 200': (result) => result.status === 200,
    'auto-resolve ok': (result) => result.json('ok') === true,
  });
  sleep(1);
}
