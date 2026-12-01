"""Permission-matrix tests for ``/donor-manifest/`` against *real* portal items.

These use the Postgres-backed ``testapp`` stack only (no OpenSearch), so they run in
the normal (non-workbook) suite and in ``make test-unit``:

* real users, donors, protected donors and children are created through the API, so
  the real ACLs decide ``principals_allowed``;
* the ES document for each item is the real indexer document (``/<uuid>/@@index-data``);
* each user's *real* ``effective_principals`` come from the app's groupfinder;
* ``DocStoreES`` evaluates the endpoint's real query body (permission, type, status and
  selection filters) against those documents, standing in for OpenSearch.

The core assertions are differential: a row (and every child value) must appear in the
manifest **iff** the same user gets HTTP 200 for the underlying item, the item's status
is on the manifest allowlist, and its parent chain is visible.
"""

import copy
import csv
import io
import re

import pytest
from pyramid.security import Authenticated

from encoded import donor_manifest as dm
from .datafixtures import remote_user_testapp
from .test_donor_manifest_unit import FakeRequest

# --------------------------------------------------------------------------- #
# A tiny stand-in for ES that evaluates the endpoint's real filter clauses
# --------------------------------------------------------------------------- #

def _values_at(node, path):
    """All values at a dotted path, flattening lists (like ES object-array semantics)."""
    nodes = [node]
    for part in path.split('.'):
        nxt = []
        for n in nodes:
            if isinstance(n, list):
                nxt.extend(x.get(part) for x in n if isinstance(x, dict))
            elif isinstance(n, dict):
                nxt.append(n.get(part))
        nodes = nxt
    out = []
    for n in nodes:
        out.extend(n if isinstance(n, list) else [n])
    return [v for v in out if v is not None]


def _matches(doc, clause):
    if 'terms' in clause:
        (field, wanted), = clause['terms'].items()
        field = field.rsplit('.raw', 1)[0] if field.endswith('.raw') else field
        if field == 'embedded.@type':
            have = _values_at(doc, field)
        else:
            have = _values_at(doc, field)
        return bool(set(map(str, have)) & set(map(str, wanted)))
    if 'bool' in clause:
        bool_clause = clause['bool']
        if 'filter' in bool_clause and not all(_matches(doc, c) for c in bool_clause['filter']):
            return False
        if 'should' in bool_clause and not any(_matches(doc, c) for c in bool_clause['should']):
            return False
        return True
    raise AssertionError(f'unsupported clause {clause}')


class DocStoreES:
    def __init__(self, docs):
        self.docs = sorted(docs, key=lambda d: d['uuid'])
        self.calls = []

    def search(self, index=None, body=None, timeout=None, **kwargs):
        self.calls.append(body)
        hits = [d for d in self.docs if _matches(d, body['query'])]
        if body.get('_source') is False:
            return {'timed_out': False, '_shards': {'failed': 0}, 'hits': {'hits': [{'_id': 'x'}] if hits else []}}
        after = body.get('search_after')
        hits = [d for d in hits if after is None or d['uuid'] > after[0]]
        page = hits[:body['size']]
        return {'timed_out': False, '_shards': {'failed': 0}, 'hits': {'hits': [
            {'_source': copy.deepcopy(d), 'sort': [d['uuid']]} for d in page]}}


# --------------------------------------------------------------------------- #
# Real data
# --------------------------------------------------------------------------- #

PAIRS = [  # key, Donor status, ProtectedDonor status
    ('open', 'open', 'protected'),
    ('early', 'open-early', 'protected-early'),
    ('network', 'open-network', 'protected-network'),
    ('review', 'in review', 'in review'),
    ('obsolete', 'obsolete', 'obsolete'),
]
CENTER_CODE = 'TEST'


def _post(testapp, collection, item):
    return testapp.post_json(f'/{collection}', item, status=201).json['@graph'][0]


@pytest.fixture
def matrix(testapp, test_submission_center, test_second_submission_center, test_consortium):
    center = test_submission_center['uuid']
    consortium = test_consortium['uuid']

    def user(name, **props):
        item = {'first_name': name, 'last_name': 'Matrix', 'status': 'current',
                'email': f'dm_{name}@example.org', **props}
        return _post(testapp, 'user', item)['uuid']

    users = {
        'unaffiliated': user('unaffiliated'),
        'consortium': user('consortium', consortia=[consortium]),
        'center_member': user('center', consortia=[consortium], submission_centers=[center],
                              submits_for=[center]),
        'other_center_member': user('othercenter', consortia=[consortium],
                                    submission_centers=[test_second_submission_center['uuid']],
                                    submits_for=[test_second_submission_center['uuid']]),
        'dbgap': user('dbgap', groups=['dbgap']),
        'public_dbgap': user('publicdbgap', groups=['public-dbgap']),
        'consortium_dbgap': user('consortiumdbgap', consortia=[consortium], groups=['dbgap']),
        'admin': user('admin', groups=['admin']),
        'read_only_admin': user('readonlyadmin', groups=['read-only-admin']),
    }

    items = {}  # name -> {'type': url collection, 'item': json, 'marker': str|None, 'parent': name|None}

    def add(name, collection, item, marker=None, parent=None):
        created = _post(testapp, collection, {'submission_centers': [center], **item})
        items[name] = {'collection': collection, 'item': created, 'marker': marker, 'parent': parent}
        return created

    for idx, (key, donor_status, pd_status) in enumerate(PAIRS):
        sid = key.upper()
        ext = f'DMX{idx}'
        pd = add(f'pd_{key}', 'ProtectedDonor', {
            'submitted_id': f'{CENTER_CODE}_PROTECTED-DONOR_{sid}', 'external_id': ext,
            'age': 40 + idx, 'sex': 'Female', 'hardy_scale': idx, 'tpc_submitted': 'False',
            'status': pd_status})
        add(f'donor_{key}', 'Donor', {
            'submitted_id': f'{CENTER_CODE}_DONOR_{sid}', 'external_id': ext, 'age': 40 + idx,
            'sex': 'Female', 'hardy_scale': idx, 'tpc_submitted': 'False',
            'protected_donor': pd['uuid'], 'status': donor_status})
        pd_ref = f'{CENTER_CODE}_PROTECTED-DONOR_{sid}'
        add(f'fh_ok_{key}', 'FamilyHistory', {
            'submitted_id': f'{CENTER_CODE}_FAMILY-HISTORY_{sid}-OK', 'donor': pd_ref,
            'disease': f'MARK-FH-OK-{sid}', 'relatives': ['Mother'], 'status': pd_status},
            marker=f'MARK-FH-OK-{sid}', parent=f'pd_{key}')
        mh_ref = f'{CENTER_CODE}_MEDICAL-HISTORY_{sid}-A'
        add(f'mh_{key}', 'MedicalHistory', {
            'submitted_id': mh_ref, 'donor': pd_ref, 'tobacco_use': 'No', 'status': pd_status},
            parent=f'pd_{key}')
        add(f'dx_ok_{key}', 'Diagnosis', {
            'submitted_id': f'{CENTER_CODE}_DIAGNOSIS_{sid}-OK', 'medical_history': mh_ref,
            'disease': f'MARK-DX-OK-{sid}', 'status': pd_status},
            marker=f'MARK-DX-OK-{sid}', parent=f'mh_{key}')

    # Children whose status differs from their parent's, on the open/protected pair.
    pd_ref = f'{CENTER_CODE}_PROTECTED-DONOR_OPEN'
    mh_ref = f'{CENTER_CODE}_MEDICAL-HISTORY_OPEN-A'
    for name, status in (('dx_review', 'in review'), ('dx_obsolete', 'obsolete'),
                         ('dx_network', 'protected-network'), ('dx_early', 'protected-early')):
        add(f'{name}_open', 'Diagnosis', {
            'submitted_id': f'{CENTER_CODE}_DIAGNOSIS_OPEN-{name.upper()}',
            'medical_history': mh_ref, 'disease': f'MARK-{name.upper()}', 'status': status},
            marker=f'MARK-{name.upper()}', parent='mh_open')
    add('fh_obsolete_open', 'FamilyHistory', {
        'submitted_id': f'{CENTER_CODE}_FAMILY-HISTORY_OPEN-OBS', 'donor': pd_ref,
        'disease': 'MARK-FH-OBSOLETE', 'relatives': ['Father'], 'status': 'obsolete'},
        marker='MARK-FH-OBSOLETE', parent='pd_open')
    add('fh_network_open', 'FamilyHistory', {
        'submitted_id': f'{CENTER_CODE}_FAMILY-HISTORY_OPEN-NET', 'donor': pd_ref,
        'disease': 'MARK-FH-NETWORK', 'relatives': ['Aunt'], 'status': 'protected-network'},
        marker='MARK-FH-NETWORK', parent='pd_open')
    # A hidden (in review) MedicalHistory with a protected Diagnosis hanging off it.
    mh2_ref = f'{CENTER_CODE}_MEDICAL-HISTORY_OPEN-B'
    add('mh_review_open', 'MedicalHistory', {
        'submitted_id': mh2_ref, 'donor': pd_ref, 'tobacco_use': 'Yes', 'status': 'in review'},
        parent='pd_open')
    add('dx_under_review_mh_open', 'Diagnosis', {
        'submitted_id': f'{CENTER_CODE}_DIAGNOSIS_OPEN-UNDERREVIEW', 'medical_history': mh2_ref,
        'disease': 'MARK-DX-UNDER-REVIEW-MH', 'status': 'protected'},
        marker='MARK-DX-UNDER-REVIEW-MH', parent='mh_review_open')

    docs = {name: testapp.get(f"/{meta['item']['uuid']}/@@index-data").json
            for name, meta in items.items()}
    return {'users': users, 'items': items, 'docs': docs, 'testapp': testapp}


def _principals(matrix, user_uuid):
    """The user's real effective principals, as computed by the app's groupfinder."""
    user_app = remote_user_testapp(matrix['testapp'].app, user_uuid)
    return user_app.get('/debug_user_principals').json


def _call(matrix, principals, identifiers, docs=None):
    docs = [d for n, d in matrix['docs'].items() if n.startswith(('pd_', 'donor_'))] if docs is None else docs
    es = DocStoreES(docs)
    request = FakeRequest(principals=principals, params=[('donors', ','.join(identifiers))], es=es)
    # patched index lookup comes from the autouse fixture in the unit module? not here:
    return dm.donor_manifest(None, request), es


@pytest.fixture(autouse=True)
def _patch_index(monkeypatch):
    monkeypatch.setattr(dm, 'get_es_index', lambda request, types: f'idx-{types[0]}')


def _table(response):
    assert response.status_code == 200, response.text
    rows = list(csv.reader(io.StringIO(response.body.decode()), delimiter='\t'))
    return rows[0], [dict(zip(rows[0], r)) for r in rows[1:]], response.body.decode()


ALL_IDS = [f'DMX{i}' for i in range(len(PAIRS))]


def _can_get(user_app, meta):
    collection_path = {
        'ProtectedDonor': 'protected-donors', 'Donor': 'donors', 'MedicalHistory': 'medical-histories',
        'Diagnosis': 'diagnoses', 'FamilyHistory': 'family-histories',
    }[meta['collection']]
    return user_app.get(f"/{collection_path}/{meta['item']['uuid']}/", expect_errors=True).status_code == 200


def _allowed(meta):
    status = meta['item']['status']
    if meta['collection'] == 'Donor':
        return status in dm.DONOR_STATUSES
    if meta['collection'] == 'ProtectedDonor':
        return status in dm.PROTECTED_STATUSES
    return status in dm.LINKED_STATUSES


def test_real_index_documents_carry_what_the_endpoint_relies_on(matrix):
    doc = matrix['docs']['pd_open']
    embedded = doc['embedded']
    assert set(doc['principals_allowed']['view']) & {'group.dbgap', 'group.admin'}
    donor, = embedded['donor']
    for field in dm.DONOR_EMBED_FIELDS:
        assert field in donor, field
    assert donor['external_id'] == embedded['external_id']
    for path in dm._relation_paths(dm.RELATION_TREE):
        nodes = [embedded]
        for key in path:
            nodes = [i for n in nodes for i in (n.get(key) or [])]
        if path in {('donor',), ('medical_history',), ('family_history',), ('medical_history', 'diagnoses')}:
            assert nodes, path  # these relations have items in the fixture data
        for node in nodes:
            assert isinstance(node['principals_allowed']['view'], list) and node['principals_allowed']['view']
            assert node['status']
            assert node['uuid'] and node['@id']
    # the principals_allowed of the *root* is what ES filters on
    assert doc['principals_allowed'] == embedded['principals_allowed']


USER_CLASSES = ['unaffiliated', 'consortium', 'center_member', 'other_center_member', 'dbgap',
                'public_dbgap', 'consortium_dbgap', 'admin', 'read_only_admin']


@pytest.mark.parametrize('user_class', USER_CLASSES)
def test_manifest_rows_and_child_values_match_item_get_for_every_user_class(
        matrix, user_class):
    user_uuid = matrix['users'][user_class]
    user_app = remote_user_testapp(matrix['testapp'].app, user_uuid)
    principals = _principals(matrix, user_uuid)
    assert Authenticated in principals
    items = matrix['items']

    response, es = _call(matrix, principals, ALL_IDS)
    header, records, text = _table(response)

    pd_names = [n for n in items if n.startswith('pd_')]
    visible_pds = {n for n in pd_names if _can_get(user_app, items[n]) and _allowed(items[n])}
    protected_shape = bool(visible_pds)  # capability = can view >=1 allowlisted ProtectedDonor
    assert (header == dm.manifest_header(True)) == protected_shape
    assert (header == dm.manifest_header(False)) == (not protected_shape)

    if protected_shape:
        got = {r['ProtectedDonor.accession'] for r in records}
        want = {items[n]['item']['accession'] for n in visible_pds}
        assert got == want, user_class
        # every child value appears iff the user may GET it, it is allowlisted, and its parent chain shows

        def shown(name):
            meta = items[name]
            ok = _can_get(user_app, meta) and _allowed(meta)
            parent = meta['parent']
            return ok and (parent is None or shown(parent))
        for name, meta in items.items():
            if meta['marker']:
                assert (meta['marker'] in text) == shown(name), (user_class, name)
        assert not any(k in text for k in ('error', 'no view permissions'))
    else:
        got = {r['Donor.accession'] for r in records}
        donor_names = [n for n in items if n.startswith('donor_')]
        want = {items[n]['item']['accession'] for n in donor_names
                if _can_get(user_app, items[n]) and _allowed(items[n])}
        assert got == want, user_class
        assert 'MARK-' not in text and 'ProtectedDonor' not in text
    assert response.headers['X-Manifest-Rows'] == str(len(records))


def test_spot_checks_of_the_acl_driven_shape_per_user_class(matrix):
    shapes = {}
    for user_class, user_uuid in matrix['users'].items():
        response, _ = _call(matrix, _principals(matrix, user_uuid), ALL_IDS)
        header, records, _ = _table(response)
        shapes[user_class] = ('protected' if header[1] == 'ProtectedDonor.accession' else 'open', len(records))
    assert shapes['unaffiliated'][0] == 'open'
    assert shapes['consortium'][0] == 'open'
    assert shapes['other_center_member'][0] == 'open'
    for user_class in ('dbgap', 'public_dbgap', 'consortium_dbgap', 'admin', 'read_only_admin'):
        assert shapes[user_class][0] == 'protected', user_class
    # a center member can view its own `in review` protected donor, so (by ACL) gets the protected shape
    assert shapes['center_member'][0] == 'protected'
    # public-dbgap sees only the `protected` donor; dbgap sees protected + early + network
    assert shapes['public_dbgap'][1] == 1
    assert shapes['dbgap'][1] == 3
    assert shapes['admin'][1] == 4  # protected, early, network, in review (not obsolete)


def test_hidden_children_are_absent_and_leave_na(matrix):
    response, _ = _call(matrix, _principals(matrix, matrix['users']['public_dbgap']), ['DMX0'])
    header, records, text = _table(response)
    record, = records
    assert record['Diagnosis.disease'] == 'MARK-DX-OK-OPEN'     # only the visible, allowlisted one
    assert record['FamilyHistory.disease'] == 'MARK-FH-OK-OPEN'
    assert record['MedicalHistory.tobacco_use'] == 'No'
    assert set(re.findall(r'MARK-[A-Z_-]+', text)) == {'MARK-DX-OK-OPEN', 'MARK-FH-OK-OPEN'}


def test_non_consortium_dbgap_user_gets_rows_when_the_paired_donor_is_hidden(matrix):
    """`protected-early` donors are visible to group.dbgap alone, but their paired
    `open-early` Donor needs consortium membership: that must not 5xx nor leak."""
    principals = _principals(matrix, matrix['users']['dbgap'])
    donor = matrix['items']['donor_early']['item']
    pd = matrix['items']['pd_early']['item']
    response, _ = _call(matrix, principals, [donor['accession']])
    header, records, text = _table(response)
    assert [r['ProtectedDonor.accession'] for r in records] == [pd['accession']]
    assert records[0]['Donor.accession'] == donor['accession']  # existence is validated; accession isn't sensitive
    # identical to the response for a user that CAN see the Donor
    other = _call(matrix, _principals(matrix, matrix['users']['consortium_dbgap']), [donor['accession']])[0]
    assert other.body == response.body


def test_selection_resolves_donor_accession_uuid_and_external_id_but_not_protected_donor_ids(
        matrix):
    principals = _principals(matrix, matrix['users']['admin'])
    donor = matrix['items']['donor_open']['item']
    pd = matrix['items']['pd_open']['item']
    for identifier in (donor['accession'], donor['uuid'], 'DMX0'):
        response, _ = _call(matrix, principals, [identifier])
        assert len(_table(response)[1]) == 1, identifier
    for identifier in (pd['accession'], pd['uuid']):
        response, _ = _call(matrix, principals, [identifier])
        assert len(_table(response)[1]) == 0, identifier
        assert response.headers['X-Manifest-Requested'] == '1'
        assert response.headers['X-Manifest-Rows'] == '0'


def test_unselected_visible_donors_are_never_returned(matrix):
    principals = _principals(matrix, matrix['users']['admin'])
    response, _ = _call(matrix, principals, ['DMX0'])
    assert len(_table(response)[1]) == 1
    assert 'DMX1' not in response.body.decode()


def test_integrity_mismatch_in_real_documents_is_fatal_and_generic(matrix):
    docs = {n: copy.deepcopy(d) for n, d in matrix['docs'].items() if n.startswith(('pd_', 'donor_'))}
    docs['pd_open']['embedded']['age'] = 12345  # PD says 12345, linked Donor says 40
    principals = _principals(matrix, matrix['users']['admin'])
    response, _ = _call(matrix, principals, ['DMX0'], docs=list(docs.values()))
    assert response.status_code == 500
    assert '12345' not in response.text and 'DMX0' not in response.text
    # an unselected donor's mismatch does not affect other selections
    response, _ = _call(matrix, principals, ['DMX1'], docs=list(docs.values()))
    assert response.status_code == 200


def test_protected_documents_without_the_new_donor_embeds_never_produce_rows(matrix):
    """A not-yet-reindexed ProtectedDonor document (no donor scalar embeds) yields no rows."""
    docs = {n: copy.deepcopy(d) for n, d in matrix['docs'].items() if n.startswith(('pd_', 'donor_'))}
    for field in dm.DONOR_EMBED_FIELDS:
        docs['pd_open']['embedded']['donor'][0].pop(field, None)
    principals = _principals(matrix, matrix['users']['admin'])
    donor = matrix['items']['donor_open']['item']
    for identifier in ('DMX0', donor['uuid']):
        response, _ = _call(matrix, principals, [identifier], docs=list(docs.values()))
        assert response.status_code == 500, identifier
    response, _ = _call(matrix, principals, [donor['accession']], docs=list(docs.values()))
    header, records, _ = _table(response)
    assert records == [] and 'ProtectedDonor.accession' in header
    assert response.headers['X-Manifest-Requested'] == '1'
    assert response.headers['X-Manifest-Rows'] == '0'


def test_route_is_registered_and_requires_login(anontestapp, testapp):
    anontestapp.get('/donor-manifest/?donors=DMX0', status=401)
    anontestapp.post_json('/donor-manifest/', {'donors': ['DMX0']}, status=401)
    # logged in, but invalid selections are rejected before any ES access
    testapp.get('/donor-manifest/', status=400)
    testapp.get('/donor-manifest/?donors=', status=400)
    testapp.post_json('/donor-manifest/', {'donors': []}, status=400)
    response = testapp.get('/donor-manifest/?donors=DMX0%3Bdrop', status=400)
    assert response.headers['Cache-Control'] == 'private, no-store'
    assert testapp.head('/donor-manifest/?donors=DMX0', status=405).headers['Allow'] == 'GET, POST'


