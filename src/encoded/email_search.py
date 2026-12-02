"""Exact, case-insensitive full-address lookup for ``q=`` on the existing ``/search/`` route.

Snovault's ``q=`` runs a ``simple_query_string`` over ``full_text``, which indexes only the
first ``MAX_NGRAM`` (10) characters of each whitespace token. A complete email address is a
single token, so it is matched by its first 10 characters only: different Users that share
a prefix collide, and ``+`` is parsed as an operator.

This module adds an app-local ``SearchBuilder`` subclass (no Snovault change, no mapping
change, no reindex). When ``q`` is exactly one complete email address, the text clause is
rewritten so that:

* ``User`` documents match only on an exact, case-insensitive account email (or the
  already-indexed ``preferred_email``, to keep that lookup working) using the existing
  ``lower_case_sort`` keyword subfields;
* every other document type keeps the original Snovault clause unchanged.

Types, principals (ACL), filters, facets, sorting and pagination are untouched: only the
``must`` text clause (which Snovault reuses for facets via ``string_query``) is replaced.
"""
import re
from typing import Optional

from snovault.search.search import SearchBuilder
from snovault.util import debug_log

# One complete address, no whitespace or query syntax other than the characters legal in an
# address (a leading '-' is excluded: it is a negation in simple_query_string). Deliberately strict: anything else falls through to default Snovault behavior.
COMPLETE_EMAIL_RE = re.compile(
    r"^[A-Za-z0-9._%+][A-Za-z0-9._%+\-]*@"
    r"[A-Za-z0-9](?:[A-Za-z0-9\-]*[A-Za-z0-9])?"
    r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9\-]*[A-Za-z0-9])?)+$"
)
USER_TYPE_FIELD = "embedded.@type.raw"
USER_TYPE = "User"
USER_EMAIL_FIELDS = (
    "embedded.email.lower_case_sort",
    "embedded.preferred_email.lower_case_sort",
)


def get_complete_email(q) -> Optional[str]:
    """Return the lower-cased address if ``q`` is exactly one complete email, else None."""
    if not isinstance(q, str):
        return None
    candidate = q.strip()
    if len(candidate) > 254 or not COMPLETE_EMAIL_RE.match(candidate):
        return None
    return candidate.lower()


def build_email_aware_clause(email: str, default_clause: dict) -> dict:
    """Wrap ``default_clause`` (Snovault's text clause) so that Users match exactly."""
    is_user = {"term": {USER_TYPE_FIELD: USER_TYPE}}
    return {
        "bool": {
            "should": [
                {"bool": {
                    "must": [is_user],
                    "should": [{"term": {field: email}} for field in USER_EMAIL_FIELDS],
                    "minimum_should_match": 1,
                }},
                {"bool": {"must": [default_clause], "must_not": [is_user]}},
            ],
            "minimum_should_match": 1,
        }
    }


class EmailAwareSearchBuilder(SearchBuilder):
    """SearchBuilder that makes ``q=<complete email>`` an exact match for Users."""

    def build_query(self):
        super().build_query()
        email = get_complete_email(self.prepared_terms.get("q"))
        if email is None or not self.string_query or "must" not in self.string_query:
            return
        self.string_query["must"] = build_email_aware_clause(email, self.string_query["must"])
        self.query["query"] = {"bool": self.string_query}


@debug_log
def search(context, request, search_type=None, return_generator=False,
           forced_type="Search", custom_aggregations=None):
    """Same contract as ``snovault.search.search.search`` using the email-aware builder."""
    builder = EmailAwareSearchBuilder(
        context, request, search_type, return_generator, forced_type, custom_aggregations
    )
    return builder._search()


def add_email_search_view(config):
    """Register ``search`` for the existing ``search`` route with Snovault's predicates.

    Call this directly on the application's top-level ``Configurator`` (not from a nested
    ``config.include``): Pyramid resolves same-discriminator views by include path, and the
    top-level configurator's action wins over the one from ``snovault.search.search``
    without any early ``config.commit()``. The route, request method and ``search``
    permission are exactly those Snovault registers.
    """
    config.add_view(search, route_name="search", request_method="GET", permission="search")
