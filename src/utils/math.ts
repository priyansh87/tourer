export function dampFactor(k: number, dt: number): number {
  return 1 - Math.exp(-k * Math.max(0, dt));
}

export function damp(current: number, target: number, k: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-k * Math.max(0, dt)));
}
