const later = async (): Promise<void> => {};

export function canary(): void {
  later();
}
