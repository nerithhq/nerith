// Seeds the Nerith TSLA pool from the user's own wallet, then optionally makes one small swap.
// The key comes from SEED_KEY, set by seed.sh (typed hidden in the terminal). It is never written or logged.
// Every transaction is shown first and needs "yes".
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { ethers } from "ethers";

// SEED_NET=local runs it against the local hardhat demo (for testing only)
const local = process.env.SEED_NET === "local";
const dep = JSON.parse(readFileSync(new URL(`../../data/deploy-${local ? "local" : "mainnet"}.json`, import.meta.url), "utf8"));
const p = local ? new ethers.JsonRpcProvider("http://127.0.0.1:8546") : new ethers.JsonRpcProvider("https://rpc.mainnet.chain.robinhood.com", 4663, { staticNetwork: true });
const key = (process.env.SEED_KEY || "").trim();
if (!key) { console.error("No key given."); process.exit(1); }
let w;
try { w = new ethers.Wallet(key.startsWith("0x") ? key : "0x" + key, p); } catch { console.error("That is not a valid private key."); process.exit(1); }

const erc = ["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)"];
const tsla = new ethers.Contract(dep.stock, erc, w), usdg = new ethers.Contract(dep.usdg, erc, w);
const pool = new ethers.Contract(dep.pool, [
  "function reserveStock() view returns (uint256)", "function reserveUsdg() view returns (uint256)",
  "function quote(bool,uint256) view returns (uint256,uint256)",
  "function addLiquidity(uint256,uint256) returns (uint256)", "function swap(bool,uint256,uint256) returns (uint256)",
], w);
const oracle = new ethers.Contract(dep.oracle, ["function latest() view returns (uint128,uint64)"], p);

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q) => (await rl.question(q)).trim();
const yes = async (q) => (await ask(q + " Type yes to continue: ")).toLowerCase() === "yes";
const f6 = (v) => ethers.formatUnits(v, 6), f18 = (v) => ethers.formatUnits(v, 18);
async function approve(tok, amt, name) {
  if ((await tok.allowance(w.address, dep.pool)) >= amt) return;
  const tx = await tok.approve(dep.pool, amt); await tx.wait(); console.log(`  approved ${name}  ${tx.hash}`);
}

const [eth, bt, bu, rs, ru, [A]] = await Promise.all([p.getBalance(w), tsla.balanceOf(w), usdg.balanceOf(w), pool.reserveStock(), pool.reserveUsdg(), oracle.latest()]);
const price = rs > 0n ? (ru * 10n ** 18n) / rs : A; // USDG units per 1 TSLA
console.log(`\nYour wallet  ${w.address}`);
console.log(`  ETH ${ethers.formatEther(eth)}   TSLA ${f18(bt)}   USDG ${f6(bu)}`);
console.log(`Pool ${dep.pool}`);
console.log(`  holds TSLA ${f18(rs)}  USDG ${f6(ru)}   ${rs > 0n ? "pool price" : "on-chain anchor"} $${f6(price)}`);
if (eth < ethers.parseEther("0.00005")) { console.log("  ! not enough ETH for gas"); process.exit(1); }

// ---- 1. liquidity: equal value of both sides at the anchor (or at the pool's own ratio once it has liquidity)
const maxU = bt * price / 10n ** 18n < bu ? bt * price / 10n ** 18n : bu;
console.log(`\nStep 1  Add liquidity. Most you can add now: ${f6(maxU)} USDG plus the same value in TSLA.`);
const inU = await ask("USDG to add (Enter = skip): ");
if (inU) {
  const u = ethers.parseUnits(inU, 6);
  const s = (u * 10n ** 18n) / price;
  if (u > bu || s > bt) { console.log("  ! more than your wallet holds"); process.exit(1); }
  console.log(`  will deposit ${f18(s)} TSLA + ${f6(u)} USDG (about $${f6(u * 2n)}) into the pool.`);
  console.log("  You can take it back any time with removeLiquidity; the pool's fee earnings stay with it.");
  if (await yes("  Deposit?")) {
    await approve(tsla, s, "TSLA"); await approve(usdg, u, "USDG");
    const tx = await pool.addLiquidity(s, u); await tx.wait(); console.log(`  added  ${tx.hash}`);
  } else console.log("  skipped.");
}

// ---- 2. one small swap, so the fee runs on-chain
const [rs2, ru2] = await Promise.all([pool.reserveStock(), pool.reserveUsdg()]);
if (rs2 === 0n) { console.log("\nPool is still empty; no swap possible."); rl.close(); process.exit(0); }
const bu2 = await usdg.balanceOf(w);
console.log(`\nStep 2  Optional: swap a little USDG for TSLA in the pool (you hold ${f6(bu2)} USDG). This is a real trade from your wallet.`);
const inS = await ask("USDG to swap (Enter = skip, e.g. 0.25): ");
if (inS) {
  const a = ethers.parseUnits(inS, 6);
  if (a > bu2) { console.log("  ! more than your wallet holds"); process.exit(1); }
  const [out, fee] = await pool.quote(false, a);
  const min = out * 98n / 100n;
  console.log(`  ${f6(a)} USDG -> about ${f18(out)} TSLA, fee ${(Number(fee) / 100).toFixed(2)}% (stops if you would get less than ${f18(min)}).`);
  if (await yes("  Swap?")) {
    await approve(usdg, a, "USDG");
    const tx = await pool.swap(false, a, min); await tx.wait(); console.log(`  swapped  ${tx.hash}`);
  } else console.log("  skipped.");
}
rl.close();
console.log("\nDone. The desk at https://nerith.xyz/app/ shows the pool now.");
