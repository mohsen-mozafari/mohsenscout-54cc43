export function formatCount(count: string): string {
  // Keep API counts as strings so grouping never changes their precision.
  return /^\d+$/.test(count) ? count.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : count;
}
