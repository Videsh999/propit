import { checkPublicDemo } from "../src/lib/production-check";

process.env.PROPIT_MODE = "demo";
async function main() {
  const failures = await checkPublicDemo();
  if (failures.length) {
    console.error("Public demo blocked:");
    failures.forEach(failure => console.error(`- ${failure}`));
    process.exitCode = 1;
  } else console.log("Public demo infrastructure verified. Sample inventory only; accounts, enquiries and paid AI are disabled.");
}
void main().catch(() => { console.error("Public demo infrastructure could not be verified."); process.exitCode = 1; });
