export function l2NormalizeToFloat32(values: number[]): Float32Array {
  const v = new Float32Array(values.length);
  for (let i = 0; i < values.length; i += 1) v[i] = values[i] ?? 0;

  let norm = 0;
  for (let i = 0; i < v.length; i += 1) {
    const val = v[i]!;
    norm += val * val;
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return v;
  for (let i = 0; i < v.length; i += 1) v[i] = v[i]! / norm;
  return v;
}

export function dot(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += a[i]! * b[i]!;
  return sum;
}

