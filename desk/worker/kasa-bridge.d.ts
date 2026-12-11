// Resolved by vite.config.ts: kasa-bridge/real.ts when the KASA calendar repo is on this
// machine, otherwise worker/kasa-stub.ts. worker/kasa.ts checks every field it gets back.
declare module "virtual:kasa-bridge" {
  export const available: boolean;
  export function readStays(db: D1Database, today: string): Promise<{ stays: unknown[] }>;
}
