// Local demo: mock TSLA/USDG, the real NYSE calendar, oracle, and a $1M pool at the last TSLA close.
// Window is 120s here so a demo round settles quickly; mainnet uses 900s.
const { ethers } = require("hardhat");
const fs = require("node:fs");
const path = require("node:path");

async function main() {
  const [deployer, reporter, challenger, trader] = await ethers.getSigners();
  const T = await ethers.getContractFactory("MockToken");
  const stock = await T.deploy("Tesla (mock)", "TSLA"); const usdg = await T.deploy("Global Dollar (mock)", "USDG");
  const clock = await (await ethers.getContractFactory("MarketClock")).deploy();
  const sessions = require("../../data/sessions.json");
  for (let i = 0; i < sessions.length; i += 100) {
    const b = sessions.slice(i, i + 100);
    await (await clock.addSessions(b.map((s) => s.open), b.map((s) => s.close))).wait();
  }
  const oracle = await (await ethers.getContractFactory("KedgeOracle")).deploy(stock, usdg, 120, ethers.parseUnits("1", 18), 15000, 10, 2_000_000n);
  const pool = await (await ethers.getContractFactory("KedgePool")).deploy(stock, usdg, clock, oracle, {
    baseBps: 30, lambdaBps: 7500, zBps: 10000, staleBps: 300, maxFeeBps: 5000, reporterBps: 1000, maxAge: 3 * 3600,
  });
  const px = Number(process.env.NERITH_START_PRICE || 400);
  for (const w of [deployer, reporter, challenger, trader]) {
    await (await stock.mint(w, ethers.parseUnits("5000", 18))).wait();
    await (await usdg.mint(w, 5_000_000n * 10n ** 6n)).wait();
    for (const c of [oracle, pool]) {
      await (await stock.connect(w).approve(c, ethers.MaxUint256)).wait();
      await (await usdg.connect(w).approve(c, ethers.MaxUint256)).wait();
    }
  }
  const sAmt = 500_000 / px;
  await (await pool.addLiquidity(ethers.parseUnits(sAmt.toFixed(6), 18), 500_000n * 10n ** 6n)).wait();
  await (await oracle.fund(1000n * 10n ** 6n)).wait();
  const out = { network: "localhost", chainId: 31337, stock: await stock.getAddress(), usdg: await usdg.getAddress(), clock: await clock.getAddress(), oracle: await oracle.getAddress(), pool: await pool.getAddress(), startPrice: px, window: 120, deployedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(__dirname, "../../data/deploy-local.json"), JSON.stringify(out, null, 2));
  console.log(out);
}
main().catch((e) => { console.error(e); process.exit(1); });
