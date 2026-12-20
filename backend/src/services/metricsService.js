export function createMetricsCollector() {
  const startedAt = Date.now();
  const maxSamples = 500;
  const latencies = [];
  let totalRequests = 0;
  let status2xx = 0;
  let status4xx = 0;
  let status5xx = 0;

  function percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
    return sorted[idx];
  }

  return {
    record(statusCode, durationMs) {
      totalRequests += 1;
      if (statusCode >= 500) status5xx += 1;
      else if (statusCode >= 400) status4xx += 1;
      else if (statusCode >= 200 && statusCode < 400) status2xx += 1;
      latencies.push(durationMs);
      if (latencies.length > maxSamples) latencies.shift();
    },

    snapshot() {
      const sorted = [...latencies].sort((a, b) => a - b);
      const sum = sorted.reduce((a, b) => a + b, 0);
      const mem = process.memoryUsage();
      return {
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        totalRequests,
        status2xx,
        status4xx,
        status5xx,
        errorRatePercent: totalRequests > 0 ? Math.round((status5xx / totalRequests) * 10000) / 100 : 0,
        latencyMs: {
          sampleCount: sorted.length,
          avg: sorted.length ? Math.round((sum / sorted.length) * 100) / 100 : 0,
          p50: percentile(sorted, 50),
          p95: percentile(sorted, 95),
          p99: percentile(sorted, 99),
        },
        memoryMb: {
          rss: Math.round((mem.rss / (1024 * 1024)) * 100) / 100,
          heapUsed: Math.round((mem.heapUsed / (1024 * 1024)) * 100) / 100,
        },
      };
    },
  };
}
