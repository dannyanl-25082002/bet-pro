import assert from "node:assert/strict";
import test from "node:test";
import { recordHttpRequest, renderPrometheusMetrics } from "./http-metrics";

test("exports bounded route labels, counters and latency buckets in Prometheus format", () => {
  recordHttpRequest("GET", "/metrics-test", 200, 125);
  const output = renderPrometheusMetrics();
  assert.match(output, /# TYPE betpro_http_requests_total counter/);
  assert.match(output, /betpro_http_requests_total\{method="GET",route="\\/metrics-test",status_class="2xx"\} 1/);
  assert.match(output, /betpro_http_request_duration_seconds_bucket\{[^}]+le="0.3"\} 1/);
  assert.match(output, /betpro_http_request_duration_seconds_bucket\{[^}]+le="\\+Inf"\} 1/);
});

test("normalizes unbounded route labels and invalid methods", () => {
  recordHttpRequest("GET /secret/123", "/secret/123?token=private", 500, 0);
  const output = renderPrometheusMetrics();
  assert.match(output, /method="OTHER",route="unmatched",status_class="5xx"/);
  assert.doesNotMatch(output, /private|secret\/123/);
});
