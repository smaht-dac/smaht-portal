"""On-demand, per-user donor manifest: ``GET|POST /donor-manifest/``.

Backend-only counterpart of the pre-built ``clinical_manifest`` ResourceFiles (which
are unchanged). The caller selects Donors (the Donors chosen in the UI) and receives
the canonical donor-manifest TSV (see ``item_utils.donor_manifest_format``) restricted
to what *that user's* effective permissions allow.

Design (see CHANGELOG / docs/source/manifest.rst):

* **Login required.** Anonymous requests get 401.
* **Two shapes, decided by ACL-evaluated capability, never by a request parameter.**
  If the user can view at least one allowlisted ``ProtectedDonor`` (a ``size: 1``
  permission-filtered probe, independent of the selection) they get the canonical
  *protected* shape: ``Donor.accession`` + ``ProtectedDonor.*`` + the eight child
  item types, one row per selected ProtectedDonor. Everybody else gets the *open*
  shape: ``Donor.accession`` + the open ``Donor.*`` columns, one row per selected
  Donor. Protected columns are never emitted to a user without that capability, and
  never through the Donor-rooted path.
* **Per-type status allowlists.** Open-shape Donor roots: ``open``, ``open-early``,
  ``open-network`` (consortium-only tiers stay gated by ``principals_allowed``).
  ProtectedDonor roots: ``protected``, ``protected-early``, ``protected-network``,
  ``in review``. Linked child items: any of those seven approved statuses.
* **Selection only.** ``donors`` (alias ``accessions``, as the existing UI posts) lists
  Donor accessions, Donor uuids or external ids. A missing, empty or malformed
  selection is a 400; there is no "all donors" mode and no user ``status``/``study``/
  column parameters. ``X-Manifest-Requested`` / ``X-Manifest-Rows`` report how many
  distinct identifiers were supplied and how many rows came back; the difference
  covers nonexistent, hidden and out-of-allowlist donors alike (no oracle).
  ## QUESTION - should this be narrowed to only allow a particular identifier?
* **Permissions follow ``principals_allowed``.** Root documents are filtered in ES with
  ``build_permission_filter`` plus a per-type status allowlist, and every nested linked
  object (child items, and the paired Donor) is re-checked in Python by
  :func:`filter_nested_for_user`, which fails *closed* (a linked object without usable
  ``principals_allowed`` or with a disallowed status is dropped, with its subtree, and
  no placeholder is left behind in repeated fields).
* **Integrity is validated on the raw, pre-filter ES source.** A ProtectedDonor must
  link exactly one Donor, and ``age``/``sex``/``hardy_scale``/``external_id`` must match
  that Donor. Violations are a generic HTTP 500 (details only in the server log), so a
  hidden paired Donor can never be distinguished from a visible one.
* **Bounded and buffered.** The whole result is built in memory (cap ``MAX_ROWS``,
  counted while streaming) before the first byte is sent, so any ES timeout, partial
  shard failure or mid-page error becomes a clean 503 rather than a truncated 200.
* **Deterministic.** Rows are sorted by ``(external_id, accession, uuid)``; child items
  by ``uuid``. With several ``MedicalHistory`` items, MedicalHistory columns are
  ``|``-joined in MedicalHistory-``uuid`` order and the Diagnosis / Exposure /
  MedicalTreatment items of all of them are concatenated in that same order.

Index prerequisite: ``ProtectedDonor.embedded_list`` gained the paired Donor's scalar
fields (``donor.accession`` etc.). Existing ES documents only have them after the
ProtectedDonor index mapping is updated and the items are reindexed, and both must be
complete before the endpoint is used. Until then protected-shape output is wrong in two
ways: a selection by Donor accession (what the existing UI posts) matches nothing and
returns a header-only HTTP 200, while a selection by external id or Donor uuid matches
and then fails the pairing check with the generic HTTP 500.
"""

import csv
import io
import json
import re
import time
import uuid as uuidlib
from datetime import datetime, timezone
from functools import lru_cache
from typing import Any, Dict, Iterable, Iterator, List, Optional, Sequence, Tuple

import structlog
from pyramid.response import Response
from pyramid.security import Authenticated
from pyramid.view import view_config
from snovault.elasticsearch import ELASTIC_SEARCH
from snovault.search.search_utils import build_permission_filter, get_es_index
from snovault.util import debug_log

from .item_utils.donor_manifest_format import (
    NA,
    format_item_columns,
    get_kept_properties,
    modify_properties,
    neutralize_formula_injection,
    render_property_value,
)

log = structlog.getLogger(__name__)


def includeme(config):
    config.add_route('donor_manifest', '/donor-manifest/')
    config.scan(__name__)


# --------------------------------------------------------------------------- #
# Limits and allowlists
# --------------------------------------------------------------------------- #

# Defensive bounds (the expected population is well below 1,000 donors).
MAX_ROWS = 2000
MAX_SELECTED = 1000
# ProtectedDonor documents embed ~100 child fields, so keep pages small.
ES_BATCH_SIZE = 100
ES_TIMEOUT = '30s'
# Total time budget for all ES work in one request (stay below proxy timeouts).
MAX_ES_SECONDS = 50

# Per-type status allowlists, each a subset of the statuses approved for the manifest.
# Open-shape rows are Donors in an open tier only (a Donor carrying ``in review`` or a
# protected status is never an open-shape row). Protected-shape rows are ProtectedDonors
# in a protected tier or ``in review``; 
# THIS NEEDS MODIFICATION AS a donor item can be in review and it's manifest shape should only be of the open shape - only ProtectedDonors need a protected shape. 
# 
# their linked child items may carry any approved
# status, so permitted open-tier clinical data is included alongside protected data.
DONOR_STATUSES = ('open', 'open-early', 'open-network')
# see note above
PROTECTED_STATUSES = ('protected', 'protected-early', 'protected-network', 'in review')
LINKED_STATUSES = DONOR_STATUSES + PROTECTED_STATUSES

SELECTION_KEYS = ('donors', 'accessions')
IDENTIFIER_PATTERN = re.compile(r'^[A-Za-z0-9_-]{2,128}$')
UUID_PATTERN = re.compile(
    r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
)

# Linked-object relations inside a ProtectedDonor's ES ``embedded`` document, as a
# tree (key -> sub-relations). ``donor`` is the paired open Donor.
RELATION_TREE: Dict[str, Dict[str, Any]] = {
    'demographic': {},
    'death_circumstances': {},
    'medical_history': {
        'diagnoses': {},
        'exposures': {},
        'medical_treatments': {},
    },
    'tissue_collection': {},
    'family_history': {},
    'donor': {},
}
# Manifest item type -> relation path inside the embedded ProtectedDonor document.
CHILD_RELATION_PATHS: Dict[str, Tuple[str, ...]] = {
    'Demographic': ('demographic',),
    'DeathCircumstances': ('death_circumstances',),
    'MedicalHistory': ('medical_history',),
    'TissueCollection': ('tissue_collection',),
    'FamilyHistory': ('family_history',),
    'MedicalTreatment': ('medical_history', 'medical_treatments'),
    'Diagnosis': ('medical_history', 'diagnoses'),
    'Exposure': ('medical_history', 'exposures'),
}
# Donor scalar fields that must agree with the ProtectedDonor's own.
PAIRED_FIELDS = ('age', 'sex', 'hardy_scale', 'external_id')
DONOR_EMBED_FIELDS = ('accession',) + PAIRED_FIELDS


# --------------------------------------------------------------------------- #
# Errors (the message is the *only* thing a client ever sees)
# --------------------------------------------------------------------------- #

class ManifestError(Exception):
    status = 500
    public_message = 'Unable to generate the donor manifest.'

    def __init__(self, detail: str = '', **context):
        super().__init__(detail or self.public_message)
        self.context = context


class ManifestParameterError(ManifestError):
    status = 400
    public_message = 'Invalid donor selection.'


class ManifestTooLargeError(ManifestError):
    status = 413
    public_message = 'Too many donors requested or matched; narrow the selection.'


class ManifestSearchError(ManifestError):
    status = 503
    public_message = 'The donor manifest is temporarily unavailable.'


class ManifestIntegrityError(ManifestError):
    status = 500
    public_message = 'Unable to generate the donor manifest.'


# --------------------------------------------------------------------------- #
# Columns
# --------------------------------------------------------------------------- #

@lru_cache(maxsize=1)
def _manifest_schemas() -> Dict[str, Any]:
    # Local imports: item type modules register with the Pyramid scan, and this
    # keeps ``encoded.donor_manifest`` importable on its own.
    from .types.death_circumstances import DeathCircumstances
    from .types.demographic import Demographic
    from .types.diagnosis import Diagnosis
    from .types.donor import Donor
    from .types.exposure import Exposure
    from .types.family_history import FamilyHistory
    from .types.medical_history import MedicalHistory
    from .types.medical_treatment import MedicalTreatment
    from .types.protected_donor import ProtectedDonor
    from .types.tissue_collection import TissueCollection

    classes = [
        Donor, ProtectedDonor, Demographic, DeathCircumstances, MedicalHistory,
        TissueCollection, FamilyHistory, MedicalTreatment, Diagnosis, Exposure,
    ]
    return {cls.__name__: cls.schema for cls in classes}


def kept_properties(protected: bool) -> List[str]:
    """Schema-derived ``<Type>.<property>`` columns for the open or protected shape."""
    return get_kept_properties(_manifest_schemas(), public=not protected)


def manifest_header(protected: bool) -> List[str]:
    """Plain header row for a shape (the protected shape leads with ``Donor.accession``)."""
    header = modify_properties(kept_properties(protected))
    if protected:
        return ['Donor.accession'] + header
    return header


def _own_properties(item_type: str, kept: Sequence[str]) -> List[str]:
    prefix = f'{item_type}.'
    return [c[len(prefix):] for c in kept if c.startswith(prefix)]


def build_source_includes(protected: bool) -> List[str]:
    """ES ``_source.includes`` for a shape: data fields plus, for every linked
    relation, the ``status``/``principals_allowed`` that the nested filter needs."""
    kept = kept_properties(protected)
    if not protected:
        includes = [f'embedded.{p}' for p in _own_properties('Donor', kept)]
        includes += ['embedded.uuid', 'embedded.@id', 'embedded.status', 'principals_allowed']
        return includes
    includes = [f'embedded.{p}' for p in _own_properties('ProtectedDonor', kept)]
    includes += ['embedded.uuid', 'embedded.@id', 'embedded.status', 'principals_allowed']
    for item_type, path in CHILD_RELATION_PATHS.items():
        prefix = 'embedded.' + '.'.join(path)
        includes += [f'{prefix}.{p}' for p in _own_properties(item_type, kept)]
    for path in _relation_paths(RELATION_TREE):
        prefix = 'embedded.' + '.'.join(path)
        includes += [
            f'{prefix}.uuid', f'{prefix}.@id', f'{prefix}.status',
            f'{prefix}.principals_allowed',
        ]
    includes += [f'embedded.donor.{p}' for p in DONOR_EMBED_FIELDS]
    # stable + de-duplicated
    return list(dict.fromkeys(includes))


def _relation_paths(tree: Dict[str, Any], prefix: Tuple[str, ...] = ()) -> Iterator[Tuple[str, ...]]:
    for key, sub in tree.items():
        yield prefix + (key,)
        yield from _relation_paths(sub, prefix + (key,))


# --------------------------------------------------------------------------- #
# Nested permission filtering (fails closed)
# --------------------------------------------------------------------------- #

def _is_visible(obj: Any, principals: frozenset, allowed_statuses: Iterable[str]) -> bool:
    """A linked object is usable only if it has usable ``principals_allowed.view``
    intersecting the user's principals *and* an allowlisted status."""
    if not isinstance(obj, dict):
        return False
    allowed = obj.get('principals_allowed')
    if not isinstance(allowed, dict):
        return False
    view = allowed.get('view')
    if not isinstance(view, list) or not view:
        return False
    if not any(isinstance(p, str) and p in principals for p in view):
        return False
    status = obj.get('status')
    return isinstance(status, str) and status in allowed_statuses


def _looks_linked(value: Any) -> bool:
    return isinstance(value, dict) and ('@id' in value or 'uuid' in value)


def filter_nested_for_user(
    node: Dict[str, Any],
    principals: Iterable[str],
    tree: Optional[Dict[str, Any]] = None,
    *,
    donor_statuses: Sequence[str] = DONOR_STATUSES,
    linked_statuses: Sequence[str] = LINKED_STATUSES,
    _top: bool = True,
) -> Dict[str, Any]:
    """Return a deep-enough copy of ``node`` with every hidden linked object removed.

    Unlike ``snovault.util.filter_embedded`` (which lets through a nested object that
    has no ``principals_allowed`` and leaves ``{'error': ...}`` placeholders), this:

    * requires ``principals_allowed.view`` on every object under a known relation,
      treating a missing/malformed one as hidden;
    * drops objects whose status is outside the per-type allowlist;
    * removes a hidden object's whole subtree and leaves no placeholder entries;
    * drops any other linked-looking object it was not told about;
    * never mutates its input.
    """
    principals = frozenset(principals)
    tree = RELATION_TREE if tree is None else tree
    result: Dict[str, Any] = {}
    for key, value in node.items():
        if key in tree:
            continue
        if _looks_linked(value):
            continue
        if isinstance(value, list) and any(_looks_linked(v) for v in value):
            continue
        result[key] = value
    for relation, subtree in tree.items():
        if relation not in node:
            continue
        statuses = donor_statuses if (_top and relation == 'donor') else linked_statuses
        raw = node[relation]
        items = raw if isinstance(raw, list) else [raw]
        kept = []
        for item in items:
            if not _is_visible(item, principals, statuses):
                continue
            kept.append(
                filter_nested_for_user(
                    item, principals, subtree,
                    donor_statuses=donor_statuses,
                    linked_statuses=linked_statuses,
                    _top=False,
                )
            )
        result[relation] = kept
    return result


def _items_at(node: Dict[str, Any], path: Tuple[str, ...]) -> List[Dict[str, Any]]:
    """Items under a (filtered) relation path, ordered by uuid at every level."""
    nodes = [node]
    for key in path:
        children: List[Dict[str, Any]] = []
        for parent in nodes:
            value = parent.get(key)
            items = value if isinstance(value, list) else []
            children.extend(sorted(items, key=lambda i: str(i.get('uuid') or '')))
        nodes = children
    return nodes


# --------------------------------------------------------------------------- #
# Integrity (raw, pre-filter source)
# --------------------------------------------------------------------------- #

def _same_value(a: Any, b: Any) -> bool:
    """Equality for paired donor fields: absent equals only absent; 0 is a real value."""
    if a is None or b is None:
        return a is None and b is None
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    return type(a) is type(b) and a == b


def validate_donor_pairing(embedded: Dict[str, Any]) -> Dict[str, Any]:
    """Validate the raw ProtectedDonor <-> Donor pairing and return the raw Donor.

    Runs on the unfiltered ES source, never on request-visible data, so the outcome
    cannot depend on (or reveal) what the requesting user may see.
    """
    donors = embedded.get('donor')
    if isinstance(donors, dict):
        donors = [donors]
    if not isinstance(donors, list) or len(donors) != 1 or not isinstance(donors[0], dict):
        raise ManifestIntegrityError(
            'linked donor count',
            protected_donor=embedded.get('uuid'),
            donors=len(donors) if isinstance(donors, list) else 0,
        )
    donor = donors[0]
    mismatched = [f for f in PAIRED_FIELDS if not _same_value(embedded.get(f), donor.get(f))]
    if mismatched:
        raise ManifestIntegrityError(
            'donor/protected donor mismatch',
            protected_donor=embedded.get('uuid'),
            donor=donor.get('uuid'),
            fields=mismatched,
        )
    return donor


# --------------------------------------------------------------------------- #
# Rows
# --------------------------------------------------------------------------- #

def _sort_key(embedded: Dict[str, Any]) -> Tuple[str, str, str]:
    return (
        str(embedded.get('external_id') or ''),
        str(embedded.get('accession') or ''),
        str(embedded.get('uuid') or ''),
    )


def _root_visible(source: Dict[str, Any], principals: frozenset, statuses: Sequence[str]) -> bool:
    embedded = source.get('embedded')
    if not isinstance(embedded, dict):
        return False
    return _is_visible(
        {'principals_allowed': source.get('principals_allowed'), 'status': embedded.get('status')},
        principals,
        statuses,
    )


def build_open_row(source: Dict[str, Any], principals: frozenset) -> Optional[Tuple[Tuple, List[Any]]]:
    """Row for the open shape from one Donor ES document (None if not visible)."""
    if not _root_visible(source, principals, DONOR_STATUSES):
        return None
    embedded = source['embedded']
    kept = kept_properties(protected=False)
    cells = format_item_columns('Donor', kept, [embedded], neutralize_formula_injection)
    header = manifest_header(protected=False)
    return _sort_key(embedded), [cells[column] for column in header]


def build_protected_row(source: Dict[str, Any], principals: frozenset) -> Optional[Tuple[Tuple, List[Any]]]:
    """Row for the protected shape from one ProtectedDonor ES document."""
    if not _root_visible(source, principals, PROTECTED_STATUSES):
        return None
    embedded = source['embedded']
    raw_donor = validate_donor_pairing(embedded)  # raw, before any filtering
    visible = filter_nested_for_user(embedded, principals)
    kept = kept_properties(protected=True)

    cells: Dict[str, Any] = {
        # The paired Donor is existence-validated above; its accession is not
        # sensitive, so it is read from the validated raw source.
        'Donor.accession': render_property_value(
            'Donor.accession', raw_donor.get('accession'), neutralize_formula_injection
        ),
    }
    cells.update(
        format_item_columns('ProtectedDonor', kept, [embedded], neutralize_formula_injection)
    )
    for item_type, path in CHILD_RELATION_PATHS.items():
        cells.update(
            format_item_columns(
                item_type, kept, _items_at(visible, path), neutralize_formula_injection
            )
        )
    header = manifest_header(protected=True)
    return _sort_key(embedded), [cells.get(column, NA) for column in header]


def render_tsv(header: Sequence[str], rows: Iterable[Sequence[Any]]) -> bytes:
    """Canonical TSV: plain header, LF line endings, CSV-style minimal quoting."""
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter='\t', lineterminator='\n')
    writer.writerow(header)
    for row in rows:
        writer.writerow(row)
    return buffer.getvalue().encode('utf-8')


# --------------------------------------------------------------------------- #
# Request parsing
# --------------------------------------------------------------------------- #

def _tokens_from_value(value: Any) -> List[str]:
    if isinstance(value, str):
        text = value.strip()
        if text.startswith('['):
            try:
                value = json.loads(text)
            except ValueError:
                raise ManifestParameterError('selection is not valid JSON')
            if not isinstance(value, list):
                raise ManifestParameterError('selection is not a list')
        else:
            return [t for t in re.split(r'[,\s]+', text) if t]
    if isinstance(value, list):
        tokens: List[str] = []
        for element in value:
            if not isinstance(element, str):
                raise ManifestParameterError('selection contains a non-string identifier')
            tokens.extend(t for t in re.split(r'[,\s]+', element.strip()) if t)
        return tokens
    raise ManifestParameterError('selection has an unsupported type')


def parse_selection(request) -> List[str]:
    """Distinct, normalized donor identifiers from the request, or ManifestError.

    Fail closed: a missing, empty or malformed selection is never widened to "all".
    """
    raw_values: List[Any] = []
    if request.method == 'POST':
        content_type = request.content_type
        if content_type == 'application/json':
            try:
                body = request.json_body
            except ValueError:
                raise ManifestParameterError('invalid JSON body')
            if not isinstance(body, dict):
                raise ManifestParameterError('JSON body is not an object')
            raw_values = [body[k] for k in SELECTION_KEYS if k in body]
        elif content_type == 'application/x-www-form-urlencoded':
            for key in SELECTION_KEYS:
                raw_values.extend(request.POST.getall(key))
        else:
            raise ManifestParameterError('unsupported media type')
    else:
        for key in SELECTION_KEYS:
            raw_values.extend(request.params.getall(key))

    tokens: List[str] = []
    for value in raw_values:
        tokens.extend(_tokens_from_value(value))
    identifiers: List[str] = []
    for token in tokens:
        if not IDENTIFIER_PATTERN.match(token):
            raise ManifestParameterError('invalid donor identifier')
        if UUID_PATTERN.match(token):
            token = token.lower()
        identifiers.append(token)
    identifiers = list(dict.fromkeys(identifiers))
    if not identifiers:
        raise ManifestParameterError('empty selection')
    if len(identifiers) > MAX_SELECTED:
        raise ManifestTooLargeError('too many identifiers')
    return identifiers


# --------------------------------------------------------------------------- #
# Elasticsearch access (fails loudly, never truncates)
# --------------------------------------------------------------------------- #

def _checked_search(es, *, index, body, deadline: float) -> Dict[str, Any]:
    if time.monotonic() > deadline:
        raise ManifestSearchError('time budget exceeded')
    try:
        result = es.search(
            index=index, body=body, timeout=ES_TIMEOUT, allow_partial_search_results=False,
        )
    except Exception as exc:  # transport, request and timeout errors alike
        raise ManifestSearchError(f'search failed: {type(exc).__name__}')
    if not isinstance(result, dict):
        raise ManifestSearchError('malformed search response')
    if result.get('timed_out'):
        raise ManifestSearchError('search timed out')
    shards = result.get('_shards') or {}
    if shards.get('failed') or shards.get('failures'):
        raise ManifestSearchError('partial shard failure')
    hits = (result.get('hits') or {}).get('hits')
    if not isinstance(hits, list):
        raise ManifestSearchError('malformed search hits')
    return result


def _filters(request, item_type: str, statuses: Sequence[str]) -> List[Dict[str, Any]]:
    return [
        build_permission_filter(request),
        {'terms': {'embedded.@type.raw': [item_type]}},
        {'terms': {'embedded.status.raw': list(statuses)}},
    ]


def has_protected_capability(request, es, deadline: float) -> bool:
    """True if the user can view at least one allowlisted ProtectedDonor.

    Evaluated by the same ACL-derived ``principals_allowed`` filter as everything else
    (so future principal/ACL changes are inherited), and independent of the selection so
    a user's column shape never depends on what they happened to pick.
    """
    index = get_es_index(request, ['ProtectedDonor'])
    body = {
        'query': {'bool': {'filter': _filters(request, 'ProtectedDonor', PROTECTED_STATUSES)}},
        'size': 1,
        '_source': False,
        'track_total_hits': False,
    }
    result = _checked_search(es, index=index, body=body, deadline=deadline)
    return bool(result['hits']['hits'])


def selection_clause(protected: bool, identifiers: Sequence[str]) -> Dict[str, Any]:
    if protected:
        fields = [
            'embedded.donor.accession.raw', 'embedded.donor.uuid.raw',
            'embedded.donor.external_id.raw', 'embedded.external_id.raw',
        ]
    else:
        fields = ['embedded.accession.raw', 'embedded.uuid.raw', 'embedded.external_id.raw']
    return {
        'bool': {
            'should': [{'terms': {field: list(identifiers)}} for field in fields],
            'minimum_should_match': 1,
        }
    }


def stream_documents(request, es, *, protected: bool, identifiers: Sequence[str],
                     deadline: float) -> Iterator[Dict[str, Any]]:
    item_type = 'ProtectedDonor' if protected else 'Donor'
    statuses = PROTECTED_STATUSES if protected else DONOR_STATUSES
    index = get_es_index(request, [item_type])
    body: Dict[str, Any] = {
        'query': {
            'bool': {
                'filter': _filters(request, item_type, statuses)
                + [selection_clause(protected, identifiers)]
            }
        },
        'sort': [{'embedded.uuid.raw': {'order': 'asc'}}],
        'size': ES_BATCH_SIZE,
        'track_total_hits': False,
        '_source': {'includes': build_source_includes(protected)},
    }
    while True:
        result = _checked_search(es, index=index, body=body, deadline=deadline)
        hits = result['hits']['hits']
        if not hits:
            return
        for hit in hits:
            source = hit.get('_source')
            if not isinstance(source, dict):
                raise ManifestSearchError('malformed hit')
            yield source
        if len(hits) < ES_BATCH_SIZE:
            return
        search_after = hits[-1].get('sort')
        if not search_after:
            raise ManifestSearchError('missing sort cursor')
        body['search_after'] = search_after


def build_manifest(request, es, identifiers: Sequence[str]) -> Tuple[bool, List[str], List[List[Any]]]:
    """Return ``(protected_shape, header, rows)``; raises ManifestError on any failure."""
    deadline = time.monotonic() + MAX_ES_SECONDS
    principals = frozenset(request.effective_principals)
    protected = has_protected_capability(request, es, deadline)
    build_row = build_protected_row if protected else build_open_row
    collected: List[Tuple[Tuple, List[Any]]] = []
    for source in stream_documents(
        request, es, protected=protected, identifiers=identifiers, deadline=deadline
    ):
        row = build_row(source, principals)
        if row is None:
            continue
        if len(collected) >= MAX_ROWS:
            raise ManifestTooLargeError('row cap exceeded')
        collected.append(row)
    collected.sort(key=lambda entry: entry[0])
    return protected, manifest_header(protected), [row for _, row in collected]


# --------------------------------------------------------------------------- #
# View
# --------------------------------------------------------------------------- #

def _private_headers() -> Dict[str, str]:
    return {
        'Cache-Control': 'private, no-store',
        'Vary': 'Authorization, Cookie',
        'X-Content-Type-Options': 'nosniff',
    }


def _error_response(status: int, message: str, extra_headers: Optional[Dict[str, str]] = None) -> Response:
    response = Response(
        body=(message + '\n').encode('utf-8'), status=status,
        content_type='text/plain', charset='utf-8',
    )
    response.headers.update(_private_headers())
    if extra_headers:
        response.headers.update(extra_headers)
    return response


@view_config(route_name='donor_manifest', request_method=['GET', 'POST', 'HEAD'])
@debug_log
def donor_manifest(context, request):
    """Generate the per-user donor manifest for the selected Donors (see module docs)."""
    if Authenticated not in request.effective_principals:
        return _error_response(
            401, 'Login required.', {'WWW-Authenticate': 'Basic realm="encoded"'}
        )
    if request.method == 'HEAD':
        return _error_response(405, 'Use GET or POST.', {'Allow': 'GET, POST'})
    correlation_id = uuidlib.uuid4().hex[:12]
    try:
        identifiers = parse_selection(request)
        es = request.registry[ELASTIC_SEARCH]
        protected, header, rows = build_manifest(request, es, identifiers)
    except ManifestError as exc:
        if exc.status >= 500:
            log.error(
                'donor_manifest_failed', correlation_id=correlation_id,
                error=str(exc), status=exc.status, **exc.context,
            )
            return _error_response(exc.status, f'{exc.public_message} (ref {correlation_id})')
        return _error_response(exc.status, exc.public_message)
    except Exception:  # never leak internals or partial output
        log.exception('donor_manifest_unexpected', correlation_id=correlation_id)
        return _error_response(
            500, f'{ManifestIntegrityError.public_message} (ref {correlation_id})'
        )

    shape = 'protected' if protected else 'open'
    filename = f'smaht_donor_manifest_{shape}_{datetime.now(timezone.utc):%Y%m%d}.tsv'
    response = Response(
        body=render_tsv(header, rows), content_type='text/tsv', charset='utf-8',
        content_disposition=f'attachment;filename={filename}',
    )
    response.headers.update(_private_headers())
    response.headers['X-Manifest-Requested'] = str(len(identifiers))
    response.headers['X-Manifest-Rows'] = str(len(rows))
    return response
