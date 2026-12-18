"""Query-construction tests for ``encoded.email_search`` (synthetic addresses only).

These run without PostgreSQL/OpenSearch: they build the query with Snovault's real
``SearchBuilder`` machinery (``build_query``/``LuceneBuilder``) and inspect the result.
"""
from types import SimpleNamespace
from urllib.parse import parse_qsl, quote

import pytest
from pyramid.config import Configurator
from snovault.search.lucene_builder import LuceneBuilder
from snovault.search.search import SearchBuilder
from webob.multidict import MultiDict

from .. import email_search
from ..email_search import (
    EmailAwareSearchBuilder, USER_TYPE_FIELD, add_email_search_view, build_email_aware_clause, get_complete_email,
)

pytestmark = [pytest.mark.setone, pytest.mark.working]

EMAIL = "Jane.Doe+Test@Example.ORG"
LOWER = "jane.doe+test@example.org"
Q_LOWER = quote(LOWER, safe="")  # as a browser encodes it: %2B for +


def make_builder(cls, query_string, doc_types=("Item",)):
    """Builder with just the state ``build_query`` needs (no registry/ES)."""
    builder = object.__new__(cls)
    params = MultiDict(parse_qsl(query_string, keep_blank_values=True))
    builder.request = SimpleNamespace(normalized_params=params)
    builder.doc_types = list(doc_types)
    builder.prepared_terms = builder.prepare_search_term(builder.request)
    builder.source_fields = ["embedded.@id"]
    builder.query = {}
    builder.string_query = None
    return builder


@pytest.mark.parametrize("value,expected", [
    (EMAIL, LOWER),
    (f"  {LOWER}  ", LOWER),
    ("a.b@sub.example.org", "a.b@sub.example.org"),
])
def test_get_complete_email_accepts_single_address(value, expected):
    assert get_complete_email(value) == expected


@pytest.mark.parametrize("value", [
    None, "", "jane", "jane.doe", "example.org", "@example.org", "jane@", "jane@example",
    "jane@example.org other", "jane@example.org AND x", "jane@example.org*",
    '"jane@example.org"', "-jane@example.org", "jane@example.org|bob@example.org",
    "(jane@example.org)", "jane@exam ple.org", "a" * 250 + "@example.org",
])
def test_get_complete_email_rejects_everything_else(value):
    assert get_complete_email(value) is None


def test_query_is_unchanged_for_non_email_q():
    for q in ["jane", "jane.doe", "example.org", "jane@example.org AND bob"]:
        base = make_builder(SearchBuilder, f"type=User&q={q}")
        ours = make_builder(EmailAwareSearchBuilder, f"type=User&q={q}")
        base.build_query()
        ours.build_query()
        assert ours.query == base.query
        assert ours.string_query == base.string_query


def test_query_is_unchanged_without_q():
    base = make_builder(SearchBuilder, "type=User")
    ours = make_builder(EmailAwareSearchBuilder, "type=User")
    base.build_query()
    ours.build_query()
    assert ours.query == base.query
    assert ours.string_query is None


@pytest.mark.parametrize("scope", ["type=User", "type=Item", ""])
def test_email_query_rewrites_text_clause_for_user_and_default_scopes(scope):
    # %2B is how a browser encodes '+'; parse_qsl decodes it like the request would
    qs = f"{scope}&q=Jane.Doe%2BTest%40Example.ORG"
    base = make_builder(SearchBuilder, qs)
    ours = make_builder(EmailAwareSearchBuilder, qs)
    base.build_query()
    ours.build_query()
    default_clause = base.string_query["must"]
    assert default_clause["simple_query_string"]["query"] == EMAIL
    assert ours.query["query"] == {"bool": ours.string_query}
    clause = ours.string_query["must"]
    user_branch, other_branch = clause["bool"]["should"]
    # Users: exact lower-case keyword match only, no full_text/ngram clause at all
    assert user_branch["bool"]["must"] == [{"term": {USER_TYPE_FIELD: "User"}}]
    assert user_branch["bool"]["should"] == [
        {"term": {"embedded.email.lower_case_sort": LOWER}},
        {"term": {"embedded.preferred_email.lower_case_sort": LOWER}},
    ]
    assert "simple_query_string" not in str(user_branch)
    # everything else: original Snovault clause, and Users excluded from it (no collisions)
    assert other_branch["bool"]["must"] == [default_clause]
    assert other_branch["bool"]["must_not"] == [{"term": {USER_TYPE_FIELD: "User"}}]
    assert clause["bool"]["minimum_should_match"] == 1


def test_explicit_non_user_type_keeps_original_clause_semantics():
    """type=File etc.: the only difference is the User branch, which cannot match Files."""
    ours = make_builder(EmailAwareSearchBuilder, f"type=File&q={Q_LOWER}", doc_types=("File",))
    ours.build_query()
    other_branch = ours.string_query["must"]["bool"]["should"][1]
    assert other_branch["bool"]["must"][0]["simple_query_string"]["query"] == LOWER
    assert other_branch["bool"]["must"][0]["simple_query_string"]["fields"] == ["full_text"]


def test_other_params_do_not_affect_rewrite():
    ours = make_builder(
        EmailAwareSearchBuilder, f"type=User&status=current&limit=5&from=10&q={Q_LOWER}")
    base = make_builder(
        SearchBuilder, f"type=User&status=current&limit=5&from=10&q={Q_LOWER}")
    ours.build_query()
    base.build_query()
    assert set(ours.query) == set(base.query)
    assert ours.query["_source"] == base.query["_source"]
    assert build_email_aware_clause(LOWER, base.string_query["must"]) == ours.string_query["must"]


def test_rewritten_clause_is_reused_by_facet_filters():
    """Snovault copies string_query['must'] into facet aggregations; it must stay usable."""
    ours = make_builder(EmailAwareSearchBuilder, f"type=User&q={Q_LOWER}")
    ours.build_query()
    filters = LuceneBuilder.generate_filters_for_terms_agg_from_search_filters(
        "embedded.groups.raw",
        {"bool": {"must": [{"terms": {"principals_allowed.view": ["group.admin"]}}],
                  "must_not": []}},
        ours.string_query,
    )
    assert ours.string_query["must"] in filters["bool"]["must"]


def test_principals_filter_still_applied_by_snovault():
    """ACL comes from LuceneBuilder.build_filters, which this module never touches."""
    ours = make_builder(EmailAwareSearchBuilder, f"type=User&q={Q_LOWER}")
    ours.build_query()
    request = SimpleNamespace(normalized_params=ours.request.normalized_params)
    query, _, _ = LuceneBuilder.build_filters(
        request, ours.query, {"filters": []}, ["group.admin", "system.Everyone"],
        ["User"], {})
    assert "principals_allowed.view" in str(query)
    assert "group.admin" in str(query)
    assert LOWER in str(query)


def _search_view_infos(config):
    return [
        i for i in config.introspector.get_category("views")
        if i["introspectable"].get("route_name") == "search"
    ]


def test_search_route_view_precedence_through_real_pyramid_config():
    """Real snovault registration + our top-level add_view: no conflict, no early commit,
    ours is the view served, with snovault's route, method and permission retained."""
    config = Configurator(settings={})
    config.include("snovault.search.search")  # real route + real view, as in main()
    add_email_search_view(config)
    config.commit()  # raises ConfigurationConflictError if precedence did not resolve
    infos = _search_view_infos(config)
    assert len(infos) == 1
    info = infos[0]
    view = info["introspectable"]
    assert view["callable"] is email_search.search  # not snovault's
    assert view["request_methods"] == "GET"
    assert [r.title for r in info["related"] if r.category_name == "permissions"] == ["search"]
    route = config.introspector.get("routes", "search")
    assert route["pattern"] == "/search{slash:/?}"


def test_search_view_dispatches_to_email_aware_builder(monkeypatch):
    seen = {}

    def fake_search(self):
        seen["cls"] = type(self).__name__
        return {"ok": True}

    monkeypatch.setattr(EmailAwareSearchBuilder, "__init__", lambda self, *a, **kw: None)
    monkeypatch.setattr(EmailAwareSearchBuilder, "_search", fake_search)
    assert email_search.search(None, None) == {"ok": True}
    assert seen["cls"] == "EmailAwareSearchBuilder"
