// Nerith keeper: reports the anchor once an hour, challenges a wrong report, settles finished rounds.
// Target price = Hyperliquid HIP-3 perps mid x basis at the last regular close (src/live.mjs).
//   node engine/scripts/reporter.mjs local        (hardhat node, signer #1)
//   node engine/scripts/reporter.mjs mainnet   (key from ~/.kedge-mainnet/deployer.key)
import { readFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";
import { live } from "../../src/live.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const net = process.argv[2] || "local";
const dep = JSON.parse(readFileSync(join(ROOT, "data", `deploy-${net}.json`), "utf8"));
const SYM = process.env.NERITH_SYM || "TSLA";
// mainnet on a small budget: anchors every 2h, and only while the exchange is shut (that is when they matter)
const EVERY = +(process.env.NERITH_EVERY || (net === "mainnet" ? 7200 : 3600)); // seconds between anchors
const CLOSED_ONLY = process.env.NERITH_CLOSED_ONLY ? process.env.NERITH_CLOSED_ONLY === "1" : net === "mainnet";
const CHALLENGE_AT = +(process.env.NERITH_CHALLENGE_BPS || 50); // challenge reports off by more than this
const LOG = join(ROOT, "data", `keeper-${net}.log`);
const provider = new ethers.JsonRpcProvider(net === "local" ? "http://127.0.0.1:8546" : "https://rpc.mainnet.chain.robinhood.com");
const signer = net === "local" ? await provider.getSigner(1) : new ethers.Wallet(readFileSync(process.env.NERITH_KEY_FILE || homedir() + "/.kedge-mainnet/deployer.key", "utf8").trim(), provider);
const oracle = new ethers.Contract(dep.oracle, [
  "function live() view returns (bool,uint256)", "function rounds(uint256) view returns (address reporter,uint128 amount,uint128 price,uint64 start,uint32 challenges,bool settled)",
  "function latest() view returns (uint128,uint64)", "function window() view returns (uint64)", "function minAmount() view returns (uint128)",
  "function report(uint128,uint128)", "function challenge(uint128,bool)", "function settle()",
], signer);
const log = (m) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); appendFileSync(LOG, l + "\n"); };

async function tick() {
  const v = await live();
  const m = v.markets.find((x) => x.sym === SYM);
  if (!m || m.error) return log(`no price: ${m?.error}`);
  const target = BigInt(Math.round(m.anchor * 1e6));
  const now = (await provider.getBlock("latest")).timestamp;
  const [open, id] = await oracle.live();
  const win = Number(await oracle.window());
  if (open) {
    const r = await oracle.rounds(id);
    const off = Number(r.price > target ? r.price - target : target - r.price) * 1e4 / Number(target);
    if (now < Number(r.start) + win) {
      if (off > CHALLENGE_AT && r.reporter.toLowerCase() !== (await signer.getAddress()).toLowerCase()) {
        await (await oracle.challenge(target, target > r.price)).wait();
        log(`challenged round ${id} at ${Number(r.price) / 1e6} -> ${Number(target) / 1e6} (${off.toFixed(0)} bps off)`);
      }
      return;
    }
    await (await oracle.settle()).wait();
    return log(`settled round ${id} at ${Number(r.price) / 1e6}`);
  }
  const [ap, at] = await oracle.latest();
  // a settled anchor that is off the target by more than the challenge threshold gets corrected right away
  const drift = ap > 0n ? Number(ap > target ? ap - target : target - ap) * 1e4 / Number(target) : 0;
  const due = now - Number(at) >= EVERY || drift > CHALLENGE_AT;
  if (!due) return;
  if (CLOSED_ONLY && v.clock.state === "OPEN") return;
  await (await oracle.report(target, await oracle.minAmount())).wait();
  log(`reported ${SYM} ${Number(target) / 1e6} (${v.clock.state}, perps ${m.mid}, basis ${m.basis.toFixed(4)}${drift > CHALLENGE_AT ? `, correcting a ${drift.toFixed(0)} bps drift` : ""})`);
}

log(`keeper up on ${net}, oracle ${dep.oracle}, every ${EVERY}s`);
for (;;) {
  try { await tick(); } catch (e) { log("error " + (e.shortMessage || e.message)); }
  await new Promise((r) => setTimeout(r, 30_000));
}
