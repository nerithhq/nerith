// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./IERC20.sol";

/// @title KedgeOracle
/// Report-and-challenge price for one stock token against USDG, in the style of openOracle.
///
/// A reporter locks a two-sided bundle: `amount` of the stock plus `amount x price` USDG.
/// Anyone who thinks the price is wrong can trade against the bundle at the reported price
/// during the window, and must post a larger bundle at their own price. The displaced reporter
/// ends up having traded at their own price, so a wrong report loses money and a right one
/// earns the swap fee. When a window passes untouched, the price becomes the anchor.
///
/// Prices are USDG units (6 decimals) per 1e18 stock units.
contract KedgeOracle {
    IERC20 public immutable stock;
    IERC20 public immutable usdg;
    uint64 public immutable window;        // seconds a report stays open to challenge
    uint128 public immutable minAmount;    // smallest stock leg of a first report
    uint16 public immutable escalationBps; // each challenge posts amount x escalationBps / 1e4
    uint16 public immutable swapFeeBps;    // paid by a challenger to the reporter it displaces
    uint128 public immutable reward;       // USDG paid to the reporter of each settled round

    struct Round { address reporter; uint128 amount; uint128 price; uint64 start; uint32 challenges; bool settled; }
    Round[] public rounds;

    uint128 public anchorPrice;   // last settled price
    uint64 public anchorTime;     // when that price was observed (the start of its final report)
    uint256 public variance;      // EWMA of squared hourly returns between anchors, 1e18 scale
    uint256 public rewardPool;    // USDG set aside for reporter rewards (funded by pool fees)

    event Reported(uint256 indexed id, address indexed reporter, uint128 price, uint128 amount);
    event Challenged(uint256 indexed id, address indexed challenger, address indexed displaced, uint128 oldPrice, uint128 newPrice, bool boughtStock, uint128 amount);
    event Settled(uint256 indexed id, address indexed reporter, uint128 price, uint64 observedAt, uint256 reward);
    event Funded(address indexed from, uint256 amount);

    constructor(IERC20 _stock, IERC20 _usdg, uint64 _window, uint128 _minAmount, uint16 _escalationBps, uint16 _swapFeeBps, uint128 _reward) {
        require(_escalationBps > 10_000, "escalation must grow the bundle");
        stock = _stock; usdg = _usdg; window = _window; minAmount = _minAmount;
        escalationBps = _escalationBps; swapFeeBps = _swapFeeBps; reward = _reward;
    }

    // ---------- views ----------

    function roundCount() external view returns (uint256) { return rounds.length; }

    /// The round open to challenge, if any.
    function live() public view returns (bool open, uint256 id) {
        if (rounds.length == 0) return (false, 0);
        id = rounds.length - 1;
        open = !rounds[id].settled;
    }

    function latest() external view returns (uint128 price, uint64 observedAt) { return (anchorPrice, anchorTime); }

    /// Hourly volatility of the anchor, 1e18 = 100%.
    function sigma() public view returns (uint256) { return _sqrt(variance * 1e18); }

    function usdgFor(uint128 amount, uint128 price) public pure returns (uint256) { return uint256(amount) * price / 1e18; }

    // ---------- actions ----------

    function report(uint128 price, uint128 amount) external returns (uint256 id) {
        (bool open,) = live();
        require(!open, "round live");
        require(price > 0, "price");
        require(amount >= minAmount, "bundle too small");
        _pull(stock, amount);
        _pull(usdg, usdgFor(amount, price));
        id = rounds.length;
        rounds.push(Round(msg.sender, amount, price, uint64(block.timestamp), 0, false));
        emit Reported(id, msg.sender, price, amount);
    }

    /// Trade against the live bundle at its price and replace it with a bigger one at `newPrice`.
    /// buyStock = true: the reported price is too low, so take the stock at that price.
    function challenge(uint128 newPrice, bool buyStock) external {
        (bool open, uint256 id) = live();
        require(open, "no live round");
        Round storage r = rounds[id];
        require(block.timestamp < r.start + window, "window closed");
        require(buyStock ? newPrice > r.price : newPrice < r.price, "price must move against the trade");
        address displaced = r.reporter;
        uint128 a = r.amount;
        uint256 leg = usdgFor(a, r.price);
        uint256 fee = leg * swapFeeBps / 10_000;

        if (buyStock) {
            // challenger pays the USDG leg, displaced reporter gets both USDG legs, challenger gets the stock
            require(usdg.transferFrom(msg.sender, displaced, leg + fee), "usdg");
            require(usdg.transfer(displaced, leg), "usdg");
            require(stock.transfer(msg.sender, a), "stock");
        } else {
            // challenger delivers the stock leg, displaced reporter gets both stock legs, challenger gets the USDG
            require(stock.transferFrom(msg.sender, displaced, a), "stock");
            require(stock.transfer(displaced, a), "stock");
            require(usdg.transfer(msg.sender, leg), "usdg");
            if (fee > 0) require(usdg.transferFrom(msg.sender, displaced, fee), "usdg");
        }

        uint128 na = uint128(uint256(a) * escalationBps / 10_000);
        _pull(stock, na);
        _pull(usdg, usdgFor(na, newPrice));
        r.settled = true; // closed by challenge, not by time
        rounds.push(Round(msg.sender, na, newPrice, uint64(block.timestamp), r.challenges + 1, false));
        emit Challenged(id, msg.sender, displaced, r.price, newPrice, buyStock, na);
        emit Reported(id + 1, msg.sender, newPrice, na);
    }

    /// After an untouched window the price becomes the anchor and the reporter gets the bundle back plus a reward.
    function settle() external {
        (bool open, uint256 id) = live();
        require(open, "no live round");
        Round storage r = rounds[id];
        require(block.timestamp >= r.start + window, "window open");
        r.settled = true;

        if (anchorPrice > 0 && r.start > anchorTime) {
            uint256 dt = uint256(r.start - anchorTime);
            if (dt < 900) dt = 900;
            int256 diff = int256(uint256(r.price)) - int256(uint256(anchorPrice));
            uint256 ret = uint256(diff < 0 ? -diff : diff) * 1e18 / anchorPrice; // |return|, 1e18
            uint256 hourly = ret * ret / 1e18 * 3600 / dt;                       // squared return per hour
            variance = variance == 0 ? hourly : (hourly * 2 + variance * 8) / 10; // EWMA alpha 0.2
        }
        anchorPrice = r.price;
        anchorTime = r.start;

        uint256 pay = reward < rewardPool ? reward : rewardPool;
        rewardPool -= pay;
        require(stock.transfer(r.reporter, r.amount), "stock");
        require(usdg.transfer(r.reporter, usdgFor(r.amount, r.price) + pay), "usdg");
        emit Settled(id, r.reporter, r.price, r.start, pay);
    }

    function fund(uint256 amount) external {
        _pull(usdg, amount);
        rewardPool += amount;
        emit Funded(msg.sender, amount);
    }

    function _pull(IERC20 t, uint256 v) internal { if (v > 0) require(t.transferFrom(msg.sender, address(this), v), "pull"); }

    function _sqrt(uint256 x) internal pure returns (uint256 y) {
        if (x == 0) return 0;
        y = x; uint256 z = (x + 1) / 2;
        while (z < y) { y = z; z = (x / z + z) / 2; }
    }
}
