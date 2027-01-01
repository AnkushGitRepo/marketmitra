"""Tier 1: the exchange's own public data.

NSE's website refuses this service (HTTP 403, or a redirect then 403), so its quote, shareholding and filing
fetches were removed rather than worked around (ADR 0126). `bsedata` (which sent a hardcoded browser User-Agent)
and the unreachable BSE quote path were removed too (#1079): nothing populates `bse_code` (ADR 0024).

The module keeps its name, `get_bse_quote`, and the `tier1_nse_bse` source tier value because stored rows and API
responses carry them.
"""

from __future__ import annotations


async def get_bse_quote(bse_code: str) -> dict:
    """Removed along with `bsedata` (#1079). Always returns {} so callers fall through to other tiers."""
    del bse_code
    return {}
