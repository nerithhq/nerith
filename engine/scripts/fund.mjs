// Tops up the Nerith deployer from the user's own wallet on Robinhood Chain mainnet.
// The funder key comes from the FUNDER_KEY env var set by mainnet.sh (typed hidden in the terminal).
// It is used for these transfers only: never written to disk, never logged.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { ethers } from "ethers";

const TSLA = "0x322F0929c4625eD5bAd873c95208D54E1c003b2d";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const TARGET = { eth: "0.005", tsla: "0.01", usdg: "4.5" }; // small budget: one report bundle + ~5 weeks of keeper gas // what the deployer should hold after funding

const p = new ethers.JsonRpcProvider("https://rpc.mainnet.chain.robinhood.com", 4663, { staticNetwork: true });
const deployer = new ethers.Wallet(readFileSync(homedir() + "/.kedge-mainnet/deployer.key", "utf8").trim()).address;
const key = (process.env.FUNDER_KEY || "").trim();
if (!key) { console.error("No funder key given."); process.exit(1); }
let funder;
try { funder = new ethers.Wallet(key.startsWith("0x") ? key : "0x" + key, p); } catch { console.error("That is not a valid private key."); process.exit(1); }
const erc = ["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)", "function decimals() view returns (uint8)"];
const tsla = new ethers.Contract(TSLA, erc, funder), usdg = new ethers.Contract(USDG, erc, funder);

const [fe, ft, fu, de, dt, du] = await Promise.all([p.getBalance(funder), tsla.balanceOf(funder), usdg.balanceOf(funder), p.getBalance(deployer), tsla.balanceOf(deployer), usdg.balanceOf(deployer)]);
const need = {
  eth: ethers.parseEther(TARGET.eth) - de,
  tsla: ethers.parseUnits(TARGET.tsla, 18) - dt,
  usdg: ethers.parseUnits(TARGET.usdg, 6) - du,
};
const show = (v, d) => (v > 0n ? ethers.formatUnits(v, d) : "0");
console.log(`\nYour wallet   ${funder.address}`);
console.log(`  ETH ${ethers.formatEther(fe)}   TSLA ${ethers.formatUnits(ft, 18)}   USDG ${ethers.formatUnits(fu, 6)}`);
console.log(`Nerith deployer ${deployer}`);
console.log(`  ETH ${ethers.formatEther(de)}   TSLA ${ethers.formatUnits(dt, 18)}   USDG ${ethers.formatUnits(du, 6)}`);
console.log(`\nWill send to the deployer:  ${show(need.eth, 18)} ETH,  ${show(need.tsla, 18)} TSLA,  ${show(need.usdg, 6)} USDG`);

const problems = [];
if (need.eth > 0n && fe < need.eth + ethers.parseEther("0.0002")) problems.push("not enough ETH (keep a little extra for gas)");
if (need.tsla > 0n && ft < need.tsla) problems.push("not enough TSLA: the keeper can still deploy, but cannot report until the deployer holds 0.01 TSLA");
if (need.usdg > 0n && fu < need.usdg) problems.push("not enough USDG: same, reporting needs USDG");
problems.forEach((x) => console.log("  ! " + x));
if (problems.some((x) => x.startsWith("not enough ETH"))) process.exit(1);

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ok = (await rl.question("\nSend these transfers? Type yes to continue: ")).trim().toLowerCase() === "yes";
rl.close();
if (!ok) { console.log("Nothing sent."); process.exit(1); }

if (need.eth > 0n) { const tx = await funder.sendTransaction({ to: deployer, value: need.eth }); await tx.wait(); console.log("ETH sent  ", tx.hash); }
if (need.tsla > 0n && ft >= need.tsla) { const tx = await tsla.transfer(deployer, need.tsla); await tx.wait(); console.log("TSLA sent ", tx.hash); }
if (need.usdg > 0n && fu >= need.usdg) { const tx = await usdg.transfer(deployer, need.usdg); await tx.wait(); console.log("USDG sent ", tx.hash); }
console.log("Funding done.\n");
