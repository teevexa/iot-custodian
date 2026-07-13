// Shared numeric-metric extraction — used both at ingestion time (EWMA and
// ML scoring) and at training time (building ML feature vectors), so both
// paths agree on what counts as a "metric" from a device's raw sensor_data.
export function extractNumericMetrics(sensorData: Record<string, unknown>): Record<string, number> {
  const metrics: Record<string, number> = {}
  for (const [key, raw] of Object.entries(sensorData ?? {})) {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      metrics[key] = raw
    } else if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) {
      metrics[key] = Number(raw)
    }
  }
  return metrics
}
