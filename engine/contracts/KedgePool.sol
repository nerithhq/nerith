// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./IERC20.sol";
import "./MarketClock.sol";
import "./KedgeOracle.sol";

/// @title KedgePool
/// Constant-product pool for one stock token against USDG whose fee knows the clock and the anchor.
///
///   fee = base
///       + lambda x gap      when the trade moves the pool toward the anchor
///       + z x sigma x sqrt(hours since the anchor was observed)   while the market is closed
///   capped at maxFee. With no anchor, or one older than maxAge, the stale fee replaces the band.
///
/// gap = |pool price - anchor| / pool price. A trader who closes a gap the anchor already shows
/// pays for most of it; a trader who moves the pool away from the anchor pays only the base.
/// A share of every fee funds the oracle's reporter rewards, so the LPs pay for the price they use.
contract KedgePool {
    IERC20 public immutable stock;
    IERC20 public immutable usdg;
    MarketClock public immutable clock;
    KedgeOracle public immutable oracle;

    uint16 public immutable baseBps;      // e.g. 30 = 0.30%
    uint16 public immutable lambdaBps;    // share of the gap charged, e.g. 7500 = 75%
    uint16 public immutable zBps;         // band width in sigmas, e.g. 10000 = 1.0
    uint16 public immutable staleBps;     // added when the anchor is missing or too old
    uint16 public immutable maxFeeBps;    // hard cap
    uint16 public immutable reporterBps;  // share of each fee sent to the oracle reward pool
    uint64 public immutable maxAge;       // seconds before an anchor counts as stale

    uint256 public reserveStock;
    uint256 public reserveUsdg;
    uint256 public totalShares;
    mapping(address => uint256) public sharesOf;

    event Liquidity(address indexed who, int256 stockDelta, int256 usdgDelta, int256 shares);
    event Swap(address indexed who, bool stockIn, uint256 amountIn, uint256 amountOut, uint256 feeBps, uint256 poolPrice, uint256 anchor, bool marketOpen);

    struct Params { uint16 baseBps; uint16 lambdaBps; uint16 zBps; uint16 staleBps; uint16 maxFeeBps; uint16 reporterBps; uint64 maxAge; }

    constructor(IERC20 _stock, IERC20 _usdg, MarketClock _clock, KedgeOracle _oracle, Params memory p) {
        require(address(_oracle.stock()) == address(_stock) && address(_oracle.usdg()) == address(_usdg), "oracle pair");
        require(p.maxFeeBps <= 5000 && p.baseBps <= p.maxFeeBps, "fees");
        stock = _stock; usdg = _usdg; clock = _clock; oracle = _oracle;
        baseBps = p.baseBps; lambdaBps = p.lambdaBps; zBps = p.zBps; staleBps = p.staleBps;
        maxFeeBps = p.maxFeeBps; reporterBps = p.reporterBps; maxAge = p.maxAge;
        _usdg.approve(address(_oracle), type(uint256).max);
    }

    // ---------- views ----------

    /// USDG units (6 decimals) per 1e18 stock units, same scale as the oracle.
    function poolPrice() public view returns (uint256) { return reserveStock == 0 ? 0 : reserveUsdg * 1e18 / reserveStock; }

    struct Quote { uint256 feeBps; uint256 gapBps; uint256 bandBps; bool toward; bool open; bool stale; uint256 anchor; uint256 anchorAge; }

    /// The fee a trade in this direction pays right now, with its parts.
    function feeNow(bool stockIn) public view returns (Quote memory q) {
        uint256 P = poolPrice();
        (uint128 A, uint64 t) = oracle.latest();
        q.anchor = A;
        q.open = clock.isOpen(block.timestamp);
        q.anchorAge = A == 0 ? type(uint256).max : block.timestamp - t;
        q.stale = A == 0 || q.anchorAge > maxAge;
        uint256 fee = baseBps;
        if (A > 0 && P > 0) {
            q.gapBps = (P > A ? P - A : A - P) * 10_000 / P;
            // selling stock pushes the price down: that closes the gap when the anchor is below the pool
            q.toward = stockIn ? A < P : A > P;
            if (q.toward) fee += q.gapBps * lambdaBps / 10_000;
        }
        if (q.stale) {
            fee += staleBps;
        } else if (!q.open) {
            // sigma is hourly (1e18 = 100%); widen by sqrt(hours since the anchor was observed)
            uint256 sqrtH = _sqrt(q.anchorAge * 1e18 / 3600); // 1e9 scale
            q.bandBps = oracle.sigma() * sqrtH / 1e9 * zBps / 1e18;
            fee += q.bandBps;
        }
        q.feeBps = fee > maxFeeBps ? maxFeeBps : fee;
    }

    function quote(bool stockIn, uint256 amountIn) public view returns (uint256 out, uint256 feeBps) {
        feeBps = feeNow(stockIn).feeBps;
        (uint256 rIn, uint256 rOut) = stockIn ? (reserveStock, reserveUsdg) : (reserveUsdg, reserveStock);
        uint256 net = amountIn * (10_000 - feeBps) / 10_000;
        out = rOut * net / (rIn + net);
    }

    // ---------- liquidity ----------

    function addLiquidity(uint256 stockAmt, uint256 usdgAmt) external returns (uint256 shares) {
        if (totalShares == 0) {
            shares = _sqrt(stockAmt * usdgAmt);
            require(shares > 1000, "too small");
        } else {
            uint256 a = stockAmt * totalShares / reserveStock;
            uint256 b = usdgAmt * totalShares / reserveUsdg;
            shares = a < b ? a : b;
            stockAmt = shares * reserveStock / totalShares + 1;
            usdgAmt = shares * reserveUsdg / totalShares + 1;
        }
        require(stock.transferFrom(msg.sender, address(this), stockAmt), "stock");
        require(usdg.transferFrom(msg.sender, address(this), usdgAmt), "usdg");
        reserveStock += stockAmt; reserveUsdg += usdgAmt;
        totalShares += shares; sharesOf[msg.sender] += shares;
        emit Liquidity(msg.sender, int256(stockAmt), int256(usdgAmt), int256(shares));
    }

    function removeLiquidity(uint256 shares) external returns (uint256 s, uint256 u) {
        require(shares > 0 && sharesOf[msg.sender] >= shares, "shares");
        s = shares * reserveStock / totalShares;
        u = shares * reserveUsdg / totalShares;
        sharesOf[msg.sender] -= shares; totalShares -= shares;
        reserveStock -= s; reserveUsdg -= u;
        require(stock.transfer(msg.sender, s), "stock");
        require(usdg.transfer(msg.sender, u), "usdg");
        emit Liquidity(msg.sender, -int256(s), -int256(u), -int256(shares));
    }

    // ---------- swap ----------

    function swap(bool stockIn, uint256 amountIn, uint256 minOut) external returns (uint256 out) {
        require(amountIn > 0, "amount");
        Quote memory q = feeNow(stockIn);
        uint256 P = poolPrice();
        uint256 net = amountIn * (10_000 - q.feeBps) / 10_000;
        uint256 feeIn = amountIn - net;
        if (stockIn) {
            out = reserveUsdg * net / (reserveStock + net);
            // reporter share of the fee, valued in USDG at the pool price and taken from the USDG side
            uint256 share = feeIn * P / 1e18 * reporterBps / 10_000;
            require(out + share < reserveUsdg, "liquidity");
            require(stock.transferFrom(msg.sender, address(this), amountIn), "stock");
            reserveStock += amountIn;
            reserveUsdg -= out + share;
            require(out >= minOut, "slippage");
            require(usdg.transfer(msg.sender, out), "usdg");
            if (share > 0) oracle.fund(share);
        } else {
            out = reserveStock * net / (reserveUsdg + net);
            uint256 share = feeIn * reporterBps / 10_000;
            require(out < reserveStock, "liquidity");
            require(usdg.transferFrom(msg.sender, address(this), amountIn), "usdg");
            reserveUsdg += amountIn - share;
            reserveStock -= out;
            require(out >= minOut, "slippage");
            require(stock.transfer(msg.sender, out), "stock");
            if (share > 0) oracle.fund(share);
        }
        emit Swap(msg.sender, stockIn, amountIn, out, q.feeBps, P, q.anchor, q.open);
    }

    function _sqrt(uint256 x) internal pure returns (uint256 y) {
        if (x == 0) return 0;
        y = x; uint256 z = (x + 1) / 2;
        while (z < y) { y = z; z = (x / z + z) / 2; }
    }
}
