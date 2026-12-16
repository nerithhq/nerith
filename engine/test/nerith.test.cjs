const { expect } = require("chai");
const { ethers, network } = require("hardhat");

const E18 = 10n ** 18n;
const U = (n) => BigInt(Math.round(n * 1e6));          // USDG, 6 decimals
const S = (n) => ethers.parseUnits(String(n), 18);      // stock, 18 decimals
const PX = (usd) => U(usd);                              // price: USDG per 1e18 stock

async function setTime(t) { await network.provider.send("evm_setNextBlockTimestamp", [t]); await network.provider.send("evm_mine"); }
async function now() { return (await ethers.provider.getBlock("latest")).timestamp; }

// a week of sessions: Mon-Fri 14:30-21:00 UTC, starting at a Monday 00:00 UTC
function week(monday) {
  const o = [], c = [];
  for (let d = 0; d < 5; d++) { o.push(monday + d * 86400 + 14.5 * 3600); c.push(monday + d * 86400 + 21 * 3600); }
  return [o, c];
}

describe("Nerith", function () {
  let owner, rep, ch, trader, lp, stock, usdg, clock, oracle, pool, MON;
  const WINDOW = 900;

  beforeEach(async () => {
    [owner, rep, ch, trader, lp] = await ethers.getSigners();
    const T = await ethers.getContractFactory("MockToken");
    stock = await T.deploy("Tesla", "TSLA"); usdg = await T.deploy("Global Dollar", "USDG");
    clock = await (await ethers.getContractFactory("MarketClock")).deploy();
    MON = Math.ceil(((await now()) + 7 * 86400) / (7 * 86400)) * 7 * 86400 + 4 * 86400; // a Monday 00:00 UTC
    const [o1, c1] = week(MON), [o2, c2] = week(MON + 7 * 86400);
    await clock.addSessions([...o1, ...o2], [...c1, ...c2]);
    oracle = await (await ethers.getContractFactory("KedgeOracle")).deploy(stock, usdg, WINDOW, S(1), 15000, 10, U(2));
    pool = await (await ethers.getContractFactory("KedgePool")).deploy(stock, usdg, clock, oracle, {
      baseBps: 30, lambdaBps: 7500, zBps: 10000, staleBps: 300, maxFeeBps: 5000, reporterBps: 1000, maxAge: 3 * 3600,
    });
    for (const w of [rep, ch, trader, lp]) {
      await stock.mint(w, S(10_000)); await usdg.mint(w, U(10_000_000));
      await stock.connect(w).approve(oracle, ethers.MaxUint256); await usdg.connect(w).approve(oracle, ethers.MaxUint256);
      await stock.connect(w).approve(pool, ethers.MaxUint256); await usdg.connect(w).approve(pool, ethers.MaxUint256);
    }
  });

  describe("MarketClock", () => {
    it("knows open, overnight and weekend", async () => {
      expect(await clock.isOpen(MON + 15 * 3600)).to.equal(true);
      let s = await clock.state(MON + 23 * 3600);
      expect(s.st).to.equal(1n); // OVERNIGHT
      s = await clock.state(MON + 5 * 86400 + 3600); // Saturday
      expect(s.st).to.equal(2n); // WEEKEND
      expect(s.lastClose).to.equal(BigInt(MON + 4 * 86400 + 21 * 3600));
      expect(s.nextOpen).to.equal(BigInt(MON + 7 * 86400 + 14.5 * 3600));
    });
    it("is append only", async () => {
      await expect(clock.addSessions([MON + 3600], [MON + 7200])).to.be.revertedWith("append only");
      await expect(clock.connect(rep).addSessions([MON + 30 * 86400], [MON + 30 * 86400 + 3600])).to.be.revertedWith("owner");
    });
  });

  describe("KedgeOracle", () => {
    it("settles an untouched report into the anchor and pays the reporter", async () => {
      await usdg.connect(lp).approve(oracle, U(100)); await oracle.connect(lp).fund(U(100));
      const t0 = MON + 5 * 86400;
      await setTime(t0);
      await oracle.connect(rep).report(PX(400), S(2));
      const before = await usdg.balanceOf(rep);
      await expect(oracle.settle()).to.be.revertedWith("window open");
      await setTime(t0 + WINDOW + 1);
      await oracle.settle();
      const [p, at] = await oracle.latest();
      expect(p).to.equal(PX(400)); expect(at).to.equal(BigInt(t0 + 1)); // report lands in the block after setTime
      expect((await usdg.balanceOf(rep)) - before).to.equal(U(800) + U(2)); // bundle back + reward
    });

    it("a wrong report loses to the challenger, who must post a bigger bundle", async () => {
      await setTime(MON + 5 * 86400);
      await oracle.connect(rep).report(PX(400), S(2)); // true price is ~420
      const repS0 = await stock.balanceOf(rep), repU0 = await usdg.balanceOf(rep);
      await expect(oracle.connect(ch).challenge(PX(390), true)).to.be.revertedWith("price must move against the trade");
      await oracle.connect(ch).challenge(PX(420), true);
      // displaced reporter sold 2 TSLA at 400 (2 USDG legs + 0.1% fee), lost the stock leg
      expect((await usdg.balanceOf(rep)) - repU0).to.equal(U(1600) + U(0.8));
      expect(await stock.balanceOf(rep)).to.equal(repS0);
      const [open, id] = await oracle.live();
      expect(open).to.equal(true);
      const r = await oracle.rounds(id);
      expect(r.reporter).to.equal(ch.address); expect(r.amount).to.equal(S(3)); expect(r.challenges).to.equal(1);
    });

    it("rejects challenges after the window and reports while one is live", async () => {
      const t0 = MON + 5 * 86400;
      await setTime(t0);
      await oracle.connect(rep).report(PX(400), S(1));
      await expect(oracle.connect(ch).report(PX(410), S(1))).to.be.revertedWith("round live");
      await setTime(t0 + WINDOW);
      await expect(oracle.connect(ch).challenge(PX(420), true)).to.be.revertedWith("window closed");
    });

    it("tracks hourly volatility between anchors", async () => {
      let t = MON + 5 * 86400;
      for (const px of [400, 404, 398, 405]) {
        await setTime(t); await oracle.connect(rep).report(PX(px), S(1));
        await setTime(t + WINDOW); await oracle.settle();
        t += 3600;
      }
      const sig = Number(await oracle.sigma()) / 1e18;
      expect(sig).to.be.greaterThan(0.005).and.lessThan(0.03);
    });
  });

  describe("KedgePool", () => {
    async function anchorAt(t, px) { await setTime(t); await oracle.connect(rep).report(PX(px), S(1)); await setTime(t + WINDOW); await oracle.settle(); }
    beforeEach(async () => { await pool.connect(lp).addLiquidity(S(1000), U(400_000)); }); // pool at $400

    it("charges the base fee in session when pool and anchor agree", async () => {
      await anchorAt(MON + 15 * 3600, 400);
      const q = await pool.feeNow(true);
      expect(q.open).to.equal(true); expect(q.feeBps).to.equal(30n);
    });

    it("charges most of the gap to a trade that closes it, base to one that widens it", async () => {
      await anchorAt(MON + 15 * 3600, 380); // anchor 5% below the pool
      const sell = await pool.feeNow(true), buy = await pool.feeNow(false);
      expect(sell.toward).to.equal(true); expect(sell.gapBps).to.equal(500n);
      expect(sell.feeBps).to.equal(30n + 375n);
      expect(buy.feeBps).to.equal(30n);
    });

    it("widens the fee while the market is closed, by sigma x sqrt(hours)", async () => {
      let t = MON + 4 * 86400 + 21 * 3600 + 600; // Friday after the close
      for (const px of [400, 406, 397, 403]) { await anchorAt(t, px); t += 3600; }
      await setTime(t + 2 * 3600 - 3600 + WINDOW); // anchor observed ~2h ago
      const q = await pool.feeNow(false);
      expect(q.open).to.equal(false);
      expect(q.bandBps).to.be.greaterThan(0n);
      const pre = await pool.feeNow(false);
      expect(pre.feeBps).to.be.greaterThan(30n);
    });

    it("falls back to the stale fee when no anchor is fresh", async () => {
      await anchorAt(MON + 15 * 3600, 400);
      await setTime(MON + 15 * 3600 + 4 * 3600);
      const q = await pool.feeNow(true);
      expect(q.stale).to.equal(true); expect(q.feeBps).to.equal(330n);
    });

    it("swaps at the quoted fee, keeps the fee for LPs and funds reporters", async () => {
      await anchorAt(MON + 15 * 3600, 380);
      const [out, fee] = await pool.quote(true, S(10));
      const u0 = await usdg.balanceOf(trader), pool0 = await oracle.rewardPool();
      await pool.connect(trader).swap(true, S(10), out);
      expect((await usdg.balanceOf(trader)) - u0).to.equal(out);
      expect(fee).to.equal(405n);
      expect((await oracle.rewardPool()) - pool0).to.be.greaterThan(0n);
      await expect(pool.connect(trader).swap(true, S(10), out * 2n)).to.be.revertedWith("slippage");
    });

    it("lets LPs withdraw pro rata", async () => {
      const sh = await pool.sharesOf(lp);
      await pool.connect(lp).removeLiquidity(sh);
      expect(await pool.totalShares()).to.equal(0n);
    });
  });
});
