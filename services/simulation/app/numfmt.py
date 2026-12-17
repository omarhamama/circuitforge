"""Canonical SPICE number formatting.

Must produce exactly what the TypeScript renderer produces
(``packages/schematic-engine``), which is JavaScript's ``String(x)`` in the
middle range and ``x.toExponential()`` outside it. Both sides use the shortest
round-trip decimal digits of the IEEE-754 double, so they agree.

Rules (see tests/fixtures/simulation/number_format.json):

* ``0`` and ``-0`` -> ``"0"``
* integral values with ``|x| < 1e15`` -> integer string (``"4700"``)
* non-integral values with ``1e-4 <= |x| < 1e15`` -> ``repr(x)`` (``"0.005"``)
* everything else -> exponent form ``d[.ddd]e(+|-)N`` with no zero padding
  (``"1e-5"``, ``"4.7e-6"``, ``"1e+15"``, ``"1.5e+20"``)

Exponent form never uses SPICE scale suffixes, so the ``M`` (milli) vs
``MEG`` ambiguity cannot arise.
"""

from __future__ import annotations

import math
from decimal import Decimal

_FIXED_MIN = 1e-4
_FIXED_MAX = 1e15


def format_number(value: float | int) -> str:
    """Format a finite number canonically for a SPICE netlist."""
    if isinstance(value, bool):
        raise TypeError("booleans are not numbers")
    x = float(value)
    if not math.isfinite(x):
        raise ValueError(f"cannot format non-finite number {x!r}")
    if x == 0.0:
        return "0"
    ax = abs(x)
    if ax < _FIXED_MAX and x.is_integer():
        return str(int(x))
    if _FIXED_MIN <= ax < _FIXED_MAX:
        return repr(x)
    return _exponent_form(x)


def _exponent_form(x: float) -> str:
    # repr() yields the shortest digit string that round-trips (same digits as
    # JavaScript's Number#toString / toExponential()).
    sign, digits, exponent = Decimal(repr(x)).as_tuple()
    assert isinstance(exponent, int)
    digit_list = list(digits)
    # Drop trailing zeros (e.g. repr(1e15) == "1000000000000000.0").
    while len(digit_list) > 1 and digit_list[-1] == 0:
        digit_list.pop()
        exponent += 1
    decimal_exponent = exponent + len(digit_list) - 1
    mantissa = str(digit_list[0])
    if len(digit_list) > 1:
        mantissa += "." + "".join(str(d) for d in digit_list[1:])
    exp_sign = "+" if decimal_exponent >= 0 else "-"
    return f"{'-' if sign else ''}{mantissa}e{exp_sign}{abs(decimal_exponent)}"
