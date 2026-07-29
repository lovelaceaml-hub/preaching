export function generatedGroupNames(count: number, startAt = 1): string[] {
  return Array.from({ length: Math.max(0, count) }, (_, index) => `Group ${startAt + index}`);
}

export function generatedUnitNames(count: number, startAt = 0): string[] {
  return Array.from({ length: Math.max(0, count) }, (_, index) => {
    let value = startAt + index;
    let suffix = "";
    do {
      suffix = String.fromCharCode(65 + (value % 26)) + suffix;
      value = Math.floor(value / 26) - 1;
    } while (value >= 0);
    return `Unit ${suffix}`;
  });
}
