// Used when the KASA calendar's code is not on this machine (and in tests): no calendar.
export const available = false;

export async function readStays(): Promise<{ stays: unknown[] }> {
  return { stays: [] };
}
