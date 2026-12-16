// Robinhood Chain mainnet: MarketClock (NYSE sessions from 30 days ago), KedgeOracle and KedgePool for TSLA/USDG.
// Window 15 min. Smallest first bundle 0.01 TSLA plus its value in USDG; each challenge posts 1.5x.
// Reporter reward 0.05 USDG per settled round, paid only from what the pool's fees put in.
// npx hardhat run scripts/deploy-mainnet.cjs --network rhmain
const { ethers, network } = require("hardhat");
const fs = require("node:fs");
const path = require("node:path");

const TSLA = "0x322F0929c4625eD5bAd873c95208D54E1c003b2d";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";

async function main() {
  if (network.config.chainId !== 4663) throw new Error("run with --network rhmain");
  const outFile = path.join(__dirname, "../../data/deploy-mainnet.json");
  if (fs.existsSync(outFile)) { console.log("already deployed:", require(outFile)); return; }
  const [d] = await ethers.getSigners();
  console.log("deployer", d.address, "balance", ethers.formatEther(await ethers.provider.getBalance(d)), "ETH");
  const sessions = require("../../data/sessions.json").filter((s) => s.close > Date.now() / 1000 - 30 * 86400);
  const clock = await (await ethers.getContractFactory("MarketClock")).deploy();
  await clock.waitForDeployment();
  console.log("clock", await clock.getAddress());
  for (let i = 0; i < sessions.length; i += 100) {
    const b = sessions.slice(i, i + 100);
    await (await clock.addSessions(b.map((s) => s.open), b.map((s) => s.close))).wait();
    console.log("sessions", i + b.length, "/", sessions.length);
  }
  const oracle = await (await ethers.getContractFactory("KedgeOracle")).deploy(TSLA, USDG, 900, ethers.parseUnits("0.01", 18), 15000, 10, 50_000n);
  await oracle.waitForDeployment();
  console.log("oracle", await oracle.getAddress());
  const pool = await (await ethers.getContractFactory("KedgePool")).deploy(TSLA, USDG, clock, oracle, {
    baseBps: 30, lambdaBps: 7500, zBps: 10000, staleBps: 300, maxFeeBps: 5000, reporterBps: 1000, maxAge: 3 * 3600,
  });
  await pool.waitForDeployment();
  console.log("pool", await pool.getAddress());
  // the deployer is also the keeper: let the oracle pull its report bundles
  const erc = ["function approve(address,uint256) returns (bool)"];
  await (await new ethers.Contract(TSLA, erc, d).approve(oracle, ethers.MaxUint256)).wait();
  await (await new ethers.Contract(USDG, erc, d).approve(oracle, ethers.MaxUint256)).wait();
  console.log("keeper approvals set");
  const out = { network: "mainnet", chainId: 4663, stock: TSLA, usdg: USDG, clock: await clock.getAddress(), oracle: await oracle.getAddress(), pool: await pool.getAddress(), window: 900, minAmount: "0.01", deployer: d.address, deployedAt: new Date().toISOString() };
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
  console.log(out);
}
main().catch((e) => { console.error(e); process.exit(1); });
