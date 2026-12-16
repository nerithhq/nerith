// Verifies the mainnet deployment on Sourcify (shown by the Robinhood Chain explorer).
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ENGINE = join(dirname(fileURLToPath(import.meta.url)), "..");
const dep = JSON.parse(readFileSync(join(ENGINE, "..", "data", "deploy-mainnet.json"), "utf8"));
const biDir = join(ENGINE, "artifacts", "build-info");
const bi = readdirSync(biDir).map((f) => JSON.parse(readFileSync(join(biDir, f), "utf8"))).find((b) => b.input.sources["contracts/KedgePool.sol"]);
const targets = [["clock", "contracts/MarketClock.sol:MarketClock"], ["oracle", "contracts/KedgeOracle.sol:KedgeOracle"], ["pool", "contracts/KedgePool.sol:KedgePool"]];

for (const [k, id] of targets) {
  const r = await fetch(`https://sourcify.dev/server/v2/verify/4663/${dep[k]}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ stdJsonInput: bi.input, compilerVersion: bi.solcLongVersion, contractIdentifier: id }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.verificationId) { console.log(k, "submit:", r.status, JSON.stringify(j).slice(0, 160)); continue; }
  for (let i = 0; i < 30; i++) {
    await new Promise((res) => setTimeout(res, 4000));
    const s = await (await fetch(`https://sourcify.dev/server/v2/verify/${j.verificationId}`)).json();
    if (s.isJobCompleted) { console.log(k, dep[k], s.contract?.match || s.error?.message || "done"); break; }
  }
}
