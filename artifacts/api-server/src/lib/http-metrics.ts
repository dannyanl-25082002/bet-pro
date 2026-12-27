const LATENCY_BUCKETS_SECONDS = [0.05, 0.1, 0.3, 1, 3, 10] as const;

type RequestMetric = {
  method: string;
  route: string;
  statusClass: string;
  count: number;
  durationSum: number;
  buckets: number[];
};

const requests = new Map<string, RequestMetric>();

function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

/** Registra solo rutas de Express (no URLs con IDs ni query strings) para evitar cardinalidad ilimitada. */
export function recordHttpRequest(method: string, route: string, statusCode: number, durationMs: number): void {
  const safeMethod = /^[A-Z]{1,12}$/.test(method) ? method : "OTHER";
  const routeSegments = route.split("/");
  const hasDynamicValue = routeSegments.some((segment) =>
    /^\\d+$/.test(segment) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(segment)
  );
  const safeRoute =
    route.startsWith("/") &&
    route.length <= 160 &&
    !/[?#]/.test(route) &&
    !hasDynamicValue
      ? route
      : "unmatched";
  const statusClass = `${Math.floor(statusCode / 100)}xx`;
  const key = JSON.stringify([safeMethod, safeRoute, statusClass]);
  let metric = requests.get(key);
  if (!metric) {
    metric = {
      method: safeMethod,
      route: safeRoute,
      statusClass,
      count: 0,
      durationSum: 0,
      buckets: LATENCY_BUCKETS_SECONDS.map(() => 0),
    };
    requests.set(key, metric);
  }
  const durationSeconds = Math.max(0, durationMs) / 1000;
  metric.count += 1;
  metric.durationSum += durationSeconds;
  LATENCY_BUCKETS_SECONDS.forEach((bound, index) => {
    if (durationSeconds <= bound) metric!.buckets[index] += 1;
  });
}

export function renderPrometheusMetrics(): string {
  const lines = [
    "# HELP betpro_http_requests_total Total HTTP requests by method, route and status class.",
    "# TYPE betpro_http_requests_total counter",
    "# HELP betpro_http_request_duration_seconds HTTP request duration in seconds.",
    "# TYPE betpro_http_request_duration_seconds histogram",
  ];
  for (const metric of requests.values()) {
    const labels = `method="${escapeLabel(metric.method)}",route="${escapeLabel(metric.route)}",status_class="${escapeLabel(metric.statusClass)}"`;
    lines.push(`betpro_http_requests_total{${labels}} ${metric.count}`);
    lines.push(`betpro_http_request_duration_seconds_count{${labels}} ${metric.count}`);
    lines.push(`betpro_http_request_duration_seconds_sum{${labels}} ${metric.durationSum.toFixed(6)}`);
    LATENCY_BUCKETS_SECONDS.forEach((bound, index) => {
      lines.push(`betpro_http_request_duration_seconds_bucket{${labels},le="${bound}"} ${metric.buckets[index]}`);
    });
    lines.push(`betpro_http_request_duration_seconds_bucket{${labels},le="+Inf"} ${metric.count}`);
  }
  return `${lines.join("\n")}\n`;
}
