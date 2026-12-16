// Demo: a dishonest reporter posts the anchor 3% low. The keeper should challenge it within the window
// by buying the stock leg at the bad price, so the bad reporter ends up selling below market.
const { ethers } = require("hardhat");
const dep = require("../../data/deploy-local.json");
async function main() {
  const bad = (await ethers.getSigners())[4];
  const stock = await ethers.getContractAt("MockToken", dep.stock), usdg = await ethers.getContractAt("MockToken", dep.usdg);
  const oracle = await ethers.getContractAt("KedgeOracle", dep.oracle);
  await (await stock.mint(bad, ethers.parseUnits("100", 18))).wait();
  await (await usdg.mint(bad, 1_000_000n * 10n ** 6n)).wait();
  await (await stock.connect(bad).approve(oracle, ethers.MaxUint256)).wait();
  await (await usdg.connect(bad).approve(oracle, ethers.MaxUint256)).wait();
  for (;;) {
    const [open] = await oracle.live();
    const [a0] = await oracle.latest();
    if (!open && a0 > 0n) break;
    if (!open) { await new Promise((res) => setTimeout(res, 5000)); continue; }
    const [, id] = await oracle.live(); const r = await oracle.rounds(id);
    const b = await ethers.provider.getBlock("latest");
    if (b.timestamp >= Number(r.start) + 120) { await (await oracle.settle()).wait(); continue; }
    await new Promise((res) => setTimeout(res, 5000));
  }
  const [anchor] = await oracle.latest();
  const lie = anchor * 97n / 100n;
  const s0 = await stock.balanceOf(bad), u0 = await usdg.balanceOf(bad);
  await (await oracle.connect(bad).report(lie, ethers.parseUnits("1", 18))).wait();
  console.log(`bad report at ${Number(lie) / 1e6} (anchor ${Number(anchor) / 1e6}), waiting for a challenge…`);
  for (let i = 0; i < 24; i++) {
    await new Promise((res) => setTimeout(res, 5000));
    const n = await oracle.roundCount(); const last = await oracle.rounds(n - 1n);
    if (last.challenges > 0n) {
      const ds = Number(ethers.formatUnits((await stock.balanceOf(bad)) - s0, 18)), du = Number((await usdg.balanceOf(bad)) - u0) / 1e6;
      console.log(`challenged: new round #${n - 1n} at ${Number(last.price) / 1e6} by ${last.reporter}`);
      console.log(`bad reporter net: ${ds} stock, ${du.toFixed(2)} USDG (sold 1 TSLA at the bad price)`);
      return;
    }
  }
  console.log("no challenge seen");
}
main().catch((e) => { console.error(e); process.exit(1); });
