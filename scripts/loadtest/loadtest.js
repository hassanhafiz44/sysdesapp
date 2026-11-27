// k6 load test for the scaled stack (nginx -> web1-3 -> redis / mysql master+slaves).
// Run via scripts/loadtest.sh [smoke|default|stress]; don't run this file directly.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://127.0.0.1:8080';
const PROFILE = __ENV.PROFILE || 'default';
const SEED = 50;

const profiles = {
  smoke:   [{ duration: '5s', target: 5 },  { duration: '15s', target: 10 }, { duration: '5s', target: 0 }],
  default: [{ duration: '15s', target: 10 }, { duration: '30s', target: 30 }, { duration: '30s', target: 30 }, { duration: '10s', target: 0 }],
  stress:  [{ duration: '30s', target: 50 }, { duration: '60s', target: 100 }, { duration: '30s', target: 150 }, { duration: '20s', target: 0 }],
};
if (!profiles[PROFILE]) throw new Error(`unknown PROFILE ${PROFILE}`);

export const options = {
  scenarios: { mixed: { executor: 'ramping-vus', startVUs: 0, stages: profiles[PROFILE], gracefulRampDown: '10s' } },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
    'http_req_duration{kind:read}': ['p(95)<400'],
    'http_req_duration{kind:write}': ['p(95)<800'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'max'],
};

// Where item reads were served from (the app reports it in the JSON body).
const src = {
  cache: new Counter('src_cache'),
  'mysql-slave1': new Counter('src_slave1'),
  'mysql-slave2': new Counter('src_slave2'),
  'mysql-master': new Counter('src_master'),
};
const JSON_HDR = { headers: { 'Content-Type': 'application/json' } };

export function setup() {
  const ids = [];
  for (let i = 0; i < SEED; i++) {
    const r = http.post(`${BASE}/api/items`, JSON.stringify({ name: `loadtest-seed-${i}` }), JSON_HDR);
    if (r.status === 201) ids.push(r.json('id'));
  }
  if (ids.length < SEED) throw new Error(`could only seed ${ids.length}/${SEED} items; is the stack up?`);
  sleep(1.5); // let async replication catch up so slave reads find the seed rows
  return { ids };
}

export default function (data) {
  const ids = data.ids;
  const r = Math.random();
  if (r < 0.70) {
    // 80% of item reads go to a hot set of 10 ids (cache-friendly), the rest spread over all seeds
    const id = Math.random() < 0.8 ? ids[Math.floor(Math.random() * 10)] : ids[Math.floor(Math.random() * ids.length)];
    const res = http.get(`${BASE}/api/items/${id}`, { tags: { kind: 'read', name: 'GET /api/items/[id]' } });
    check(res, { 'item 200': (x) => x.status === 200 });
    if (res.status === 200) { const s = res.json('source'); if (src[s]) src[s].add(1); }
  } else if (r < 0.85) {
    check(http.get(`${BASE}/api/items`, { tags: { kind: 'read', name: 'GET /api/items' } }), { 'list 200': (x) => x.status === 200 });
  } else if (r < 0.93) {
    check(http.get(`${BASE}/api/whoami`, { tags: { kind: 'read', name: 'GET /api/whoami' } }), { 'whoami 200': (x) => x.status === 200 });
  } else {
    const res = http.post(`${BASE}/api/items`, JSON.stringify({ name: `loadtest-${__VU}-${__ITER}` }), { ...JSON_HDR, tags: { kind: 'write', name: 'POST /api/items' } });
    check(res, { 'write 201': (x) => x.status === 201 });
  }
  sleep(Math.random() * 0.2); // think time
}

const ms = (v) => (v === undefined ? '-' : `${v.toFixed(0)}ms`);
export function handleSummary(data) {
  const m = data.metrics, v = (name, k) => m[name] && m[name].values[k];
  const trend = (name) => m[name] ? `med ${ms(v(name, 'med'))}  p90 ${ms(v(name, 'p(90)'))}  p95 ${ms(v(name, 'p(95)'))}  max ${ms(v(name, 'max'))}` : 'n/a';
  const cnt = (name) => (m[name] ? m[name].values.count : 0);
  const reads = cnt('src_cache') + cnt('src_slave1') + cnt('src_slave2') + cnt('src_master');
  const pct = (n) => (reads ? ` (${((100 * n) / reads).toFixed(0)}%)` : '');
  const th = [];
  for (const [name, met] of Object.entries(m)) for (const [t, r] of Object.entries(met.thresholds || {})) {
    const ok = typeof r === 'object' ? r.ok : r === false ? false : true; // k6 versions differ in shape
    th.push(`  ${ok ? 'PASS' : 'FAIL'}  ${name} ${t}`);
  }
  const out = [
    '', `==== load test summary (profile: ${PROFILE}) ====`,
    `requests:        ${cnt('http_reqs')}  (${v('http_reqs', 'rate').toFixed(1)}/s)`,
    `failed:          ${(100 * v('http_req_failed', 'rate')).toFixed(2)}%`,
    `latency all:     ${trend('http_req_duration')}`,
    `latency reads:   ${trend('http_req_duration{kind:read}')}`,
    `latency writes:  ${trend('http_req_duration{kind:write}')}`,
    `item reads served by: cache ${cnt('src_cache')}${pct(cnt('src_cache'))}, slave1 ${cnt('src_slave1')}${pct(cnt('src_slave1'))}, slave2 ${cnt('src_slave2')}${pct(cnt('src_slave2'))}, master ${cnt('src_master')}${pct(cnt('src_master'))}`,
    'thresholds:', ...th, '',
  ].join('\n');
  return { stdout: out };
}
