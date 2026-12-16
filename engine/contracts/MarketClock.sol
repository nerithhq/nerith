// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title MarketClock
/// NYSE regular sessions as [open, close) unix-second pairs, appended in order.
/// Holidays are absent and half days are shorter, so the schedule is the truth, not a rule of thumb.
/// Sessions can only be appended after the last one: the past can never be rewritten.
contract MarketClock {
    enum State { OPEN, OVERNIGHT, WEEKEND }

    address public immutable owner;
    struct Session { uint64 open; uint64 close; }
    Session[] internal _s;

    event SessionsAdded(uint256 from, uint256 to);

    constructor() { owner = msg.sender; }

    function addSessions(uint64[] calldata opens, uint64[] calldata closes) external {
        require(msg.sender == owner, "owner");
        require(opens.length == closes.length, "len");
        uint256 from = _s.length;
        for (uint256 i; i < opens.length; i++) {
            require(opens[i] < closes[i], "order");
            if (_s.length > 0) require(opens[i] >= _s[_s.length - 1].close, "append only");
            _s.push(Session(opens[i], closes[i]));
        }
        emit SessionsAdded(from, _s.length);
    }

    function count() external view returns (uint256) { return _s.length; }

    function session(uint256 i) external view returns (uint64 open, uint64 close) {
        Session memory s = _s[i];
        return (s.open, s.close);
    }

    function isOpen(uint256 t) public view returns (bool) {
        (bool found, uint256 i) = _firstClosingAfter(t);
        return found && _s[i].open <= t;
    }

    /// State at t, plus the last close before t and the next open after it.
    /// OVERNIGHT: the gap between the surrounding sessions is under 24h. WEEKEND: longer (weekends, holidays).
    function state(uint256 t) external view returns (State st, uint64 lastClose, uint64 nextOpen) {
        (bool found, uint256 i) = _firstClosingAfter(t);
        require(found, "calendar exhausted");
        if (_s[i].open <= t) return (State.OPEN, i > 0 ? _s[i - 1].close : 0, _s[i].open);
        require(i > 0, "before calendar");
        lastClose = _s[i - 1].close;
        nextOpen = _s[i].open;
        st = nextOpen - lastClose < 24 hours ? State.OVERNIGHT : State.WEEKEND;
    }

    function _firstClosingAfter(uint256 t) internal view returns (bool, uint256) {
        uint256 lo; uint256 hi = _s.length;
        while (lo < hi) { uint256 m = (lo + hi) / 2; if (_s[m].close > t) hi = m; else lo = m + 1; }
        return (lo < _s.length, lo);
    }
}
