// Canary : le lint type-aware mord encore dans ts-effect, où les règles Promise sont coupées.
export function canary(): void {
  throw "boom";
}
