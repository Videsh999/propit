import { spawnSync } from "node:child_process";
import { deploymentMode } from "../src/lib/deployment-mode.mjs";
const mode = deploymentMode();
const env = { ...process.env, PROPIT_MODE: mode };
if (mode === "production" || (mode === "demo" && env.VERCEL_ENV === "production")) {
  const check = spawnSync(process.execPath, ["--import", "tsx", mode === "demo" ? "scripts/check-demo.ts" : "scripts/check-production.ts"], { stdio: "inherit", env });
  if (check.status !== 0) process.exit(check.status ?? 1);
}
const build = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { stdio: "inherit", env });
process.exit(build.status ?? 1);
