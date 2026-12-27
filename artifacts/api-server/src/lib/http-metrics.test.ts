import assert from "node:assert/strict";
import test from "node:test";
import { recordHttpRequest, renderPrometheusMetrics } from "./http-metrics";

test("exports bounded route labels, counters and latency buckets in Prometheus format", () => {
  recordHttpRequest("GET", "/metrics-test", 200, 125);
  const output = renderPrometheusMetrics();
  assert.ok(output.includes("# TYPE betpro_http_requests_total counter"));
  assert.ok(output.includes('betpro_http_requests_total{method="GET",route="/metrics-test",status_class="2xx"} 1'));
  assert.ok(output.includes('betpro_http_request_duration_seconds_bucket{method="GET",route="/metrics-test",status_class="2xx",le="0.3"} 1'));
  assert.ok(output.includes('betpro_http_request_duration_seconds_bucket{method="GET",route="/metrics-test",status_class="2xx",le="+Inf"} 1'));
});

test("normalizes numeric and UUID path segments to prevent metric cardinality growth", () => {
  recordHttpRequest("GET", "/users/12345", 200, 10);
  recordHttpRequest("GET", "/bets/550e8400-e29b-41d4-a716-446655440000", 200, 10);
  const output = renderPrometheusMetrics();

  assert.ok(output.includes('method="GET",route="unmatched",status_class="2xx"'));
  assert.ok(!output.includes('/users/12345'));
  assert.ok(!output.includes('550e8400-e29b-41d4-a716-446655440000'));
});

test("normalizes unbounded route labels and invalid methods", () => {
  recordHttpRequest("GET /secret/123", "/secret/123?token=private", 500, 0);
  const output = renderPrometheusMetrics();
  assert.ok(output.includes('method="OTHER",route="unmatched",status_class="5xx"'));
  assert.ok(!output.includes("private"));
  assert.ok(!output.includes("secret/123"));
});
