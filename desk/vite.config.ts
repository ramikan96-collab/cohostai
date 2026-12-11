import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";

// Stays come from the KASA calendar (a private repo next to this one). Its read and merge code
// is bundled into the Worker at build time; where the repo is missing, the desk builds with a stub
// and shows "No calendar connected yet". Override the location with KASA_CALENDAR_DIR.
const kasaDir = process.env.KASA_CALENDAR_DIR ?? fileURLToPath(new URL("../../../KASA/calendar-and-pricing/app", import.meta.url));
const kasaFound = existsSync(`${kasaDir}/worker/merge.ts`) && existsSync(`${kasaDir}/worker/db.ts`);
const local = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: "virtual:kasa-bridge", replacement: kasaFound ? local("./kasa-bridge/real.ts") : local("./worker/kasa-stub.ts") },
      { find: /^kasa-calendar-source\/(.*)$/, replacement: `${kasaDir}/$1` },
    ],
  },
  plugins: [react(), tailwindcss(), cloudflare()],
});
