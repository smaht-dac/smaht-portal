"""Mock-only tests for the on-demand ``/donor-manifest/`` endpoint.

No Postgres/OpenSearch needed::

    NO_SERVER_FIXTURES=true pytest -vv src/encoded/tests/test_donor_manifest_unit.py

ES is replaced by ``FakeES`` and canned ProtectedDonor/Donor ``_source`` documents,
so permission filtering, integrity checks, failure metadata, selection validation,
formatting parity with the CLI and determinism are all exercised without a cluster.
"""

import copy
import csv
import io
import json
import random
import subprocess
import sys
from pathlib import Path

import pytest
from pyramid.security import Authenticated, Everyone
from snovault.elasticsearch import ELASTIC_SEARCH
from webob.multidict import MultiDict

from encoded import donor_manifest as dm
from encoded.item_utils import donor_manifest_format as fmt


# --------------------------------------------------------------------------- #
# Fakes and factories
# --------------------------------------------------------------------------- #

DBGAP = 'group.dbgap'
CONSORTIUM = 'role.consortium_member_rw'
ADMIN = 'group.admin'


class FakeRequest:
    def __init__(self, principals=(Everyone, Authenticated), method='GET',
                 params=None, json_body=None, content_type='', post=None, es=None):
        self.effective_principals = list(principals)
        self.method = method
        self.params = MultiDict(params or [])
        self.POST = MultiDict(post or [])
        self.content_type = content_type
        self._json_body = json_body
        self.registry = {ELASTIC_SEARCH: es}

    @property
    def json_body(self):
        if self._json_body is None:
            raise ValueError('no body')
        return self._json_body


class FakeES:
    """Serves canned documents like ES would: filters nothing (the permission
    filter is ES's job) but pages with ``search_after`` and returns the response
    metadata the endpoint must police."""

    def __init__(self, docs=None, probe=True, fail_on_call=None, timed_out_on_call=None,
                 failed_shards_on_call=None, raise_on_call=None):
        self.docs = sorted(docs or [], key=lambda d: d['embedded']['uuid'])
        self.probe = probe
        self.calls = []
        self.fail_on_call = fail_on_call
        self.timed_out_on_call = timed_out_on_call
        self.failed_shards_on_call = failed_shards_on_call
        self.raise_on_call = raise_on_call

    def search(self, index=None, body=None, timeout=None, **kwargs):
        n = len(self.calls)
        self.calls.append({'index': index, 'body': copy.deepcopy(body), 'timeout': timeout, **kwargs})
        if self.raise_on_call == n:
            raise ConnectionError('boom')
        result = {'timed_out': self.timed_out_on_call == n,
                  '_shards': {'total': 1, 'successful': 1, 'failed': 0}}
        if self.failed_shards_on_call == n:
            result['_shards'] = {'total': 2, 'successful': 1, 'failed': 1}
        if body.get('_source') is False:  # capability probe
            result['hits'] = {'hits': [{'_id': 'x'}] if self.probe else []}
            return result
        after = body.get('search_after')
        docs = [d for d in self.docs if after is None or d['embedded']['uuid'] > after[0]]
        page = docs[:body['size']]
        result['hits'] = {'hits': [
            {'_source': d, 'sort': [d['embedded']['uuid']]} for d in page
        ]}
        return result

    def doc_calls(self):
        return [c for c in self.calls if c['body'].get('_source') is not False]


@pytest.fixture(autouse=True)
def _patch_index(monkeypatch):
    monkeypatch.setattr(dm, 'get_es_index', lambda request, types: f'idx-{types[0]}')


def principals_for(*extra):
    return [Everyone, Authenticated, *extra]


def child(uuid, status='protected', view=(DBGAP,), **props):
    obj = {'uuid': uuid, '@id': f'/x/{uuid}/', 'status': status,
           'principals_allowed': {'view': list(view), 'edit': ['group.admin']}}
    obj.update(props)
    return obj


def donor_obj(uuid='d-1', **overrides):
    obj = child(uuid, status='open', view=(Everyone,), accession='SMADONOR0001',
                external_id='ST001', age=50, sex='Female', hardy_scale=2)
    obj.update(overrides)
    return obj


def pd_doc(uuid='p-1', external_id='ST001', accession='SMAPDONOR001', status='protected',
           donor=None, view=(DBGAP,), root_view=None, **embedded):
    emb = {'uuid': uuid, '@id': f'/protected-donors/{accession}/', 'status': status,
           'accession': accession, 'external_id': external_id, 'age': 50,
           'sex': 'Female', 'hardy_scale': 2}
    emb['donor'] = [donor if donor is not None else donor_obj()]
    emb.update(embedded)
    return {'embedded': emb,
            'principals_allowed': {'view': list(root_view or view)}}


def open_doc(uuid='d-1', external_id='ST001', accession='SMADONOR0001', status='open',
             view=(Everyone,), **props):
    emb = {'uuid': uuid, '@id': f'/donors/{accession}/', 'status': status,
           'accession': accession, 'external_id': external_id, 'age': 50,
           'sex': 'Female', 'hardy_scale': 2}
    emb.update(props)
    return {'embedded': emb, 'principals_allowed': {'view': list(view)}}


def run(request, es):
    request.registry[ELASTIC_SEARCH] = es
    return dm.donor_manifest(None, request)


def get_request(ids='ST001', principals=None, **kw):
    return FakeRequest(principals=principals or principals_for(DBGAP, CONSORTIUM),
                       params=[('donors', ids)], **kw)


def parse(response):
    assert response.status_code == 200, response.text
    text = response.body.decode('utf-8')
    assert '\r' not in text
    assert text.endswith('\n')
    return list(csv.reader(io.StringIO(text), delimiter='\t')), text


# --------------------------------------------------------------------------- #
# Authentication / method
# --------------------------------------------------------------------------- #

def test_anonymous_gets_401_without_touching_es():
    es = FakeES([pd_doc()])
    response = run(FakeRequest(principals=[Everyone], params=[('donors', 'ST001')]), es)
    assert response.status_code == 401
    assert 'Basic' in response.headers['WWW-Authenticate']
    assert es.calls == []


def test_head_does_not_query_es():
    es = FakeES([pd_doc()])
    response = run(get_request(method='HEAD'), es)
    assert response.status_code == 405
    assert es.calls == []


def test_private_headers_and_counts():
    es = FakeES([pd_doc()])
    response = run(get_request('ST001,ST002,ST001'), es)
    assert response.status_code == 200
    assert response.headers['Cache-Control'] == 'private, no-store'
    assert 'Cookie' in response.headers['Vary']
    assert response.headers['X-Content-Type-Options'] == 'nosniff'
    assert response.headers['X-Manifest-Requested'] == '2'  # distinct identifiers
    assert response.headers['X-Manifest-Rows'] == '1'
    assert 'X-Manifest-Tier' not in response.headers
    assert response.headers['Content-Disposition'].startswith(
        'attachment;filename=smaht_donor_manifest_protected_')
    assert response.content_type == 'text/tsv'


# --------------------------------------------------------------------------- #
# Shapes
# --------------------------------------------------------------------------- #

def test_protected_shape_header_matches_canonical_and_leads_with_donor_accession():
    rows, _ = parse(run(get_request(), FakeES([pd_doc()])))
    header = rows[0]
    assert header[0] == 'Donor.accession'
    assert header[1] == 'ProtectedDonor.accession'
    assert header == dm.manifest_header(True)
    assert 'MedicalHistory.height_m' in header and 'Exposure.duration_y' in header
    assert not any(c.startswith('Donor.') and c != 'Donor.accession' for c in header)
    assert len(rows) == 2 and len(rows[1]) == len(header)
    cell = dict(zip(header, rows[1]))
    assert cell['Donor.accession'] == 'SMADONOR0001'
    assert cell['ProtectedDonor.accession'] == 'SMAPDONOR001'
    assert cell['Demographic.military_association'] == 'NA'


def test_open_shape_when_no_protected_capability():
    es = FakeES([open_doc()], probe=False)
    rows, _ = parse(run(get_request(principals=principals_for()), es))
    assert rows[0] == ['Donor.accession', 'Donor.external_id', 'Donor.age',
                       'Donor.donor_groups', 'Donor.hardy_scale', 'Donor.sex']
    assert rows[1] == ['SMADONOR0001', 'ST001', '50', 'NA', '2', 'Female']
    # no protected column or protected-index query for this user beyond the probe
    for call in es.doc_calls():
        assert call['index'] == 'idx-Donor'
        includes = call['body']['_source']['includes']
        assert not any('demographic' in i or 'medical_history' in i for i in includes)


def test_shape_probe_is_permission_filtered_and_independent_of_selection():
    es = FakeES([pd_doc()])
    request = get_request('ANYTHING')
    run(request, es)
    probe = es.calls[0]
    assert probe['index'] == 'idx-ProtectedDonor'
    filters = probe['body']['query']['bool']['filter']
    assert {'terms': {'principals_allowed.view': request.effective_principals}} in filters
    assert {'terms': {'embedded.status.raw': list(dm.PROTECTED_STATUSES)}} in filters
    assert 'ANYTHING' not in json.dumps(probe['body'])


def test_header_only_200_uses_probe_shape():
    protected = run(get_request('NOPE'), FakeES([]))
    rows, text = parse(protected)
    assert len(rows) == 1 and rows[0] == dm.manifest_header(True)
    assert protected.headers['X-Manifest-Rows'] == '0'
    opened = run(get_request('NOPE', principals=principals_for()), FakeES([], probe=False))
    rows, text = parse(opened)
    assert text == '\t'.join(dm.manifest_header(False)) + '\n'


def test_status_allowlists_are_per_type_and_exact():
    assert set(dm.DONOR_STATUSES) == {'open', 'open-early', 'open-network'}
    assert set(dm.PROTECTED_STATUSES) == {
        'protected', 'protected-early', 'protected-network', 'in review'}
    assert set(dm.LINKED_STATUSES) == {
        'open', 'open-early', 'open-network',
        'protected', 'protected-early', 'protected-network', 'in review'}
    es = FakeES([open_doc()], probe=False)
    run(get_request(principals=principals_for()), es)
    filters = es.doc_calls()[0]['body']['query']['bool']['filter']
    assert {'terms': {'embedded.status.raw': list(dm.DONOR_STATUSES)}} in filters
    assert {'terms': {'embedded.@type.raw': ['Donor']}} in filters


@pytest.mark.parametrize('status', ['released', 'public', 'obsolete', 'deleted', 'draft', 'restricted'])
def test_root_with_disallowed_status_is_never_emitted(status):
    es = FakeES([pd_doc(status=status)])
    rows, _ = parse(run(get_request(), es))
    assert len(rows) == 1  # header only
    es = FakeES([open_doc(status=status)], probe=False)
    rows, _ = parse(run(get_request(principals=principals_for()), es))
    assert len(rows) == 1


@pytest.mark.parametrize('status', ['protected', 'protected-early', 'protected-network', 'in review'])
def test_all_protected_statuses_emit_rows(status):
    rows, _ = parse(run(get_request(), FakeES([pd_doc(status=status)])))
    assert len(rows) == 2


@pytest.mark.parametrize('status', ['open', 'open-early', 'open-network'])
def test_all_open_statuses_emit_rows(status):
    rows, _ = parse(run(get_request(principals=principals_for()),
                        FakeES([open_doc(status=status)], probe=False)))
    assert len(rows) == 2


@pytest.mark.parametrize('status', ['in review', 'protected', 'protected-early', 'protected-network'])
def test_donor_in_review_or_protected_status_is_never_an_open_shape_row(status):
    es = FakeES([open_doc(status=status, view=(Everyone, CONSORTIUM, DBGAP))], probe=False)
    rows, text = parse(run(get_request(principals=principals_for(CONSORTIUM, DBGAP)), es))
    assert rows == [dm.manifest_header(False)]
    assert 'SMADONOR0001' not in text
    filters = es.doc_calls()[0]['body']['query']['bool']['filter']
    assert {'terms': {'embedded.status.raw': ['open', 'open-early', 'open-network']}} in filters


@pytest.mark.parametrize('status', ['open', 'open-early', 'open-network', 'protected', 'in review'])
def test_protected_shape_includes_permitted_open_and_protected_status_children(status):
    doc = pd_doc(demographic=[child('c1', status=status, view=(Everyone, DBGAP),
                                    military_association='Yes')])
    rows, _ = parse(run(get_request(), FakeES([doc])))
    cell = dict(zip(rows[0], rows[1]))
    assert cell['Demographic.military_association'] == 'Yes'


def test_root_not_visible_to_principals_is_rechecked_and_dropped():
    doc = pd_doc(view=('group.someone-else',))
    rows, _ = parse(run(get_request(), FakeES([doc])))
    assert len(rows) == 1
    doc = open_doc(view=('group.someone-else',))
    rows, _ = parse(run(get_request(principals=principals_for()), FakeES([doc], probe=False)))
    assert len(rows) == 1


def test_read_only_admin_and_admin_principals_follow_principals_allowed():
    for principal in ('group.read-only-admin', ADMIN):
        doc = pd_doc(view=(principal, DBGAP))
        rows, _ = parse(run(get_request(principals=principals_for(principal)), FakeES([doc])))
        assert len(rows) == 2


# --------------------------------------------------------------------------- #
# Nested filtering (fails closed)
# --------------------------------------------------------------------------- #

PRINCIPALS = frozenset([Everyone, Authenticated, DBGAP])


def _filter(embedded, principals=PRINCIPALS):
    return dm.filter_nested_for_user(embedded, principals)


def test_hidden_child_is_removed_and_leaves_no_placeholder():
    emb = {'demographic': [child('c1', view=('group.admin',), military_association='SECRET')],
           'family_history': [child('f1', disease='A'), child('f2', view=('group.admin',), disease='B')]}
    out = _filter(emb)
    assert out['demographic'] == []
    assert [f['uuid'] for f in out['family_history']] == ['f1']
    assert 'SECRET' not in json.dumps(out)
    assert 'error' not in json.dumps(out)


def test_child_without_principals_allowed_is_hidden_negative_control_for_snovault():
    from snovault.util import filter_embedded
    leaky = {'family_history': [{'uuid': 'f1', '@id': '/f/1/', 'status': 'protected', 'disease': 'LEAK'}]}
    assert 'LEAK' in json.dumps(filter_embedded(copy.deepcopy(leaky), PRINCIPALS))  # fails open
    assert 'LEAK' not in json.dumps(_filter(leaky))                                # fails closed


@pytest.mark.parametrize('principals_allowed', [
    None, {}, {'view': []}, {'view': None}, {'view': 'group.dbgap'}, {'edit': [DBGAP]}, 'group.dbgap',
])
def test_malformed_principals_allowed_is_hidden(principals_allowed):
    item = {'uuid': 'f1', '@id': '/f/1/', 'status': 'protected', 'disease': 'LEAK'}
    if principals_allowed is not None:
        item['principals_allowed'] = principals_allowed
    assert _filter({'family_history': [item]})['family_history'] == []


@pytest.mark.parametrize('status', ['obsolete', 'deleted', 'draft', 'released', 'public', None])
def test_disallowed_child_status_is_dropped_even_if_viewable(status):
    item = child('f1', status=status, disease='STALE')
    item.pop('status') if status is None else None
    out = _filter({'family_history': [item]})
    assert out['family_history'] == []


def test_hidden_parent_removes_visible_grandchild_subtree():
    mh_hidden = child('m1', view=('group.admin',), diagnoses=[child('g1', disease='LEAK')])
    mh_ok = child('m2', diagnoses=[child('g2', disease='fine'), child('g3', status='obsolete')])
    out = _filter({'medical_history': [mh_hidden, mh_ok]})
    assert [m['uuid'] for m in out['medical_history']] == ['m2']
    assert [g['uuid'] for g in out['medical_history'][0]['diagnoses']] == ['g2']
    assert 'LEAK' not in json.dumps(out)


def test_non_dict_entries_and_error_placeholders_are_dropped():
    out = _filter({'demographic': [{'error': 'no view permissions'}, '/demographics/x/', None]})
    assert out['demographic'] == []


def test_unknown_linked_looking_objects_are_dropped_and_scalars_kept():
    emb = {'age': 5, 'donor_groups': ['a'], 'surprise': {'@id': '/z/', 'secret': 1},
           'surprises': [{'uuid': 'u'}], 'status': 'protected'}
    out = _filter(emb)
    assert out == {'age': 5, 'donor_groups': ['a'], 'status': 'protected'}


def test_filter_does_not_mutate_input():
    emb = {'demographic': [child('c1', view=('group.admin',))],
           'medical_history': [child('m1', diagnoses=[child('g1', view=('group.admin',))])]}
    before = copy.deepcopy(emb)
    _filter(emb)
    assert emb == before


def test_donor_status_uses_donor_allowlist_but_children_use_linked_allowlist():
    emb = {'donor': [donor_obj(status='in review')],
           'demographic': [child('c', status='open', view=(Everyone,))]}
    out = _filter(emb)
    assert out['donor'] == [] and [c['uuid'] for c in out['demographic']] == ['c']


def test_source_includes_cover_every_relation_prefix():
    includes = set(dm.build_source_includes(True))
    paths = list(dm._relation_paths(dm.RELATION_TREE))
    assert ('medical_history', 'diagnoses') in paths and ('donor',) in paths
    for path in paths:
        prefix = 'embedded.' + '.'.join(path)
        for meta in ('uuid', '@id', 'status', 'principals_allowed'):
            assert f'{prefix}.{meta}' in includes, (prefix, meta)
    assert 'principals_allowed' in includes
    for item_type, path in dm.CHILD_RELATION_PATHS.items():
        assert path in paths


def test_end_to_end_hidden_children_never_reach_the_tsv():
    doc = pd_doc(
        demographic=[child('c1', military_association='Yes-visible')],
        death_circumstances=[child('dc', view=('group.admin',), place_of_death='HIDDEN-PLACE')],
        medical_history=[
            child('m1', tobacco_use='No', diagnoses=[
                child('g1', disease='Visible-dx'),
                child('g2', view=('group.admin',), disease='HIDDEN-DX'),
                child('g3', status='obsolete', disease='OBSOLETE-DX'),
                {'uuid': 'g4', '@id': '/d/4/', 'status': 'protected', 'disease': 'NO-PA-DX'},
            ]),
            child('m2', status='in review', view=('group.admin',), tobacco_use='HIDDEN-MH',
                  diagnoses=[child('g5', disease='HIDDEN-GRANDCHILD')]),
        ],
    )
    rows, text = parse(run(get_request(), FakeES([doc])))
    for needle in ('HIDDEN', 'OBSOLETE', 'NO-PA', 'error'):
        assert needle not in text
    cell = dict(zip(rows[0], rows[1]))
    assert cell['Demographic.military_association'] == 'Yes-visible'
    assert cell['DeathCircumstances.place_of_death'] == 'NA'
    assert cell['Diagnosis.disease'] == 'Visible-dx'
    assert cell['MedicalHistory.tobacco_use'] == 'No'


# --------------------------------------------------------------------------- #
# Integrity (raw pre-filter source)
# --------------------------------------------------------------------------- #

def _fatal(doc, es=None):
    response = run(get_request(), es or FakeES([doc]))
    assert response.status_code == 500
    body = response.text
    assert body.startswith(dm.ManifestIntegrityError.public_message)
    # no identifiers/values leak
    for needle in ('SMAPDONOR001', 'SMADONOR0001', 'ST001', 'p-1', 'd-1', 'age', 'sex'):
        assert needle not in body.replace('Unable', '')
    return response


def test_zero_linked_donors_is_fatal():
    doc = pd_doc()
    doc['embedded']['donor'] = []
    _fatal(doc)
    doc['embedded'].pop('donor')
    _fatal(doc)


def test_multiple_linked_donors_is_fatal():
    doc = pd_doc()
    doc['embedded']['donor'] = [donor_obj('d-1'), donor_obj('d-2', accession='SMADONOR0002')]
    _fatal(doc)


@pytest.mark.parametrize('field,value', [
    ('age', 51), ('sex', 'Male'), ('hardy_scale', 3), ('external_id', 'ST999'),
])
def test_each_paired_field_mismatch_is_fatal(field, value):
    _fatal(pd_doc(donor=donor_obj(**{field: value})))


def test_hardy_scale_absent_on_both_is_equal_and_absent_vs_zero_is_mismatch():
    both_absent = pd_doc(donor=donor_obj())
    both_absent['embedded'].pop('hardy_scale')
    both_absent['embedded']['donor'][0].pop('hardy_scale')
    rows, _ = parse(run(get_request(), FakeES([both_absent])))
    assert dict(zip(rows[0], rows[1]))['ProtectedDonor.hardy_scale'] == 'NA'

    one_absent = pd_doc(donor=donor_obj(hardy_scale=0))
    one_absent['embedded'].pop('hardy_scale')
    _fatal(one_absent)

    zero_both = pd_doc(hardy_scale=0, donor=donor_obj(hardy_scale=0))
    rows, _ = parse(run(get_request(), FakeES([zero_both])))
    assert dict(zip(rows[0], rows[1]))['ProtectedDonor.hardy_scale'] == '0'


def test_hidden_paired_donor_is_not_an_oracle():
    """A Donor the user cannot see (or whose status is outside the allowlist) yields
    exactly the same output as a visible one; integrity never depends on visibility."""
    visible = pd_doc(donor=donor_obj())
    hidden = pd_doc(donor=donor_obj(view=('group.admin',), status='released'))
    a = run(get_request(), FakeES([visible]))
    b = run(get_request(), FakeES([hidden]))
    assert a.status_code == b.status_code == 200
    assert a.body == b.body
    # ...and a mismatch is fatal regardless of the Donor's visibility
    _fatal(pd_doc(donor=donor_obj(view=('group.admin',), status='released', age=99)))


def test_integrity_failure_is_logged_with_ids_and_field_names_only(caplog, monkeypatch):
    logged = []
    monkeypatch.setattr(dm.log, 'error', lambda event, **kw: logged.append((event, kw)))
    _fatal(pd_doc(donor=donor_obj(age=99, sex='Male')))
    event, kw = logged[0]
    assert event == 'donor_manifest_failed'
    assert kw['fields'] == ['age', 'sex']
    assert kw['protected_donor'] == 'p-1' and kw['donor'] == 'd-1'
    logged_values = json.dumps({k: v for k, v in kw.items() if k != 'correlation_id'}, default=str)
    assert '99' not in logged_values and 'Male' not in logged_values and 'Female' not in logged_values


def test_one_bad_row_fails_the_whole_response_with_no_partial_body():
    good = pd_doc('p-1')
    bad = pd_doc('p-2', external_id='ST002', accession='SMAPDONOR002', donor=donor_obj('d-2', age=1))
    bad['embedded']['external_id'] = 'ST002'
    response = run(get_request('ST001,ST002'), FakeES([good, bad]))
    assert response.status_code == 500
    assert 'SMAPDONOR001' not in response.text


# --------------------------------------------------------------------------- #
# Selection validation
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize('kwargs', [
    dict(),                                      # no selection at all
    dict(params=[('donors', '')]),
    dict(params=[('donors', ',')]),
    dict(params=[('donors', '   ')]),
    dict(params=[('donors', '[]')]),
    dict(params=[('donors', 'ST001;rm -rf')]),
    dict(params=[('donors', 'a b$')]),
    dict(params=[('donors', '_')]),
    dict(params=[('donors', 'ST.001')]),
    dict(params=[('donors', '[1, 2]')]),
    dict(params=[('donors', '[bad json')]),
    dict(params=[('other', 'ST001')]),
])
def test_empty_or_invalid_get_selection_is_400_and_never_queries(kwargs):
    es = FakeES([pd_doc()])
    kwargs.setdefault('params', [])
    response = run(FakeRequest(**kwargs), es)
    assert response.status_code == 400
    assert es.calls == []
    assert 'ST001' not in response.text


@pytest.mark.parametrize('body', [{}, {'donors': []}, {'donors': ''}, {'donors': None},
                                  {'donors': [1]}, {'donors': {'a': 1}}, [], 'x'])
def test_invalid_json_post_selection_is_400(body):
    es = FakeES([pd_doc()])
    response = run(FakeRequest(method='POST', content_type='application/json', json_body=body), es)
    assert response.status_code == 400 and es.calls == []


def test_unsupported_media_type_and_bad_json_are_400():
    es = FakeES([pd_doc()])
    assert run(FakeRequest(method='POST', content_type='text/plain'), es).status_code == 400
    assert run(FakeRequest(method='POST', content_type='application/json'), es).status_code == 400
    assert es.calls == []


def test_post_json_and_form_forms_and_accessions_alias():
    for request in (
        FakeRequest(method='POST', content_type='application/json',
                    json_body={'donors': ['ST001']}, principals=principals_for(DBGAP)),
        FakeRequest(method='POST', content_type='application/json',
                    json_body={'accessions': ['ST001']}, principals=principals_for(DBGAP)),
        FakeRequest(method='POST', content_type='application/x-www-form-urlencoded',
                    post=[('accessions', json.dumps(['ST001']))], principals=principals_for(DBGAP)),
        FakeRequest(method='POST', content_type='application/x-www-form-urlencoded',
                    post=[('donors', 'ST001')], principals=principals_for(DBGAP)),
    ):
        rows, _ = parse(run(request, FakeES([pd_doc()])))
        assert len(rows) == 2


def test_identifiers_are_normalized_deduped_and_sent_as_a_narrowing_clause():
    es = FakeES([pd_doc()])
    uuid = '1F2B3C4D-0000-4000-8000-ABCDEF012345'
    request = FakeRequest(principals=principals_for(DBGAP),
                          params=[('donors', f'ST001, SMADONOR0001'), ('donors', 'ST001'),
                                  ('accessions', uuid)])
    response = run(request, es)
    assert response.headers['X-Manifest-Requested'] == '3'
    clause = es.doc_calls()[0]['body']['query']['bool']['filter'][-1]['bool']
    assert clause['minimum_should_match'] == 1
    sent = {tuple(c['terms'].values())[0].__class__ for c in clause['should']}
    assert sent == {list}
    all_ids = clause['should'][0]['terms']
    assert list(all_ids.values())[0] == ['ST001', 'SMADONOR0001', uuid.lower()]
    fields = [list(c['terms'])[0] for c in clause['should']]
    assert 'embedded.donor.accession.raw' in fields and 'embedded.accession.raw' not in fields


@pytest.mark.parametrize('external_id', ['-ST001', '_ST001', '--', 'ST_001-', '__'])
def test_external_ids_allowed_by_the_schema_pattern_are_accepted(external_id):
    es = FakeES([open_doc(external_id=external_id)], probe=False)
    rows, _ = parse(run(get_request(external_id, principals=principals_for()), es))
    assert len(rows) == 2 and rows[1][1] in (external_id, "'" + external_id)
    clause = es.doc_calls()[0]['body']['query']['bool']['filter'][-1]['bool']['should']
    assert clause[0]['terms']['embedded.accession.raw'] == [external_id]


def test_open_shape_selection_clause_targets_donor_fields():
    clause = dm.selection_clause(False, ['x'])['bool']['should']
    assert [list(c['terms'])[0] for c in clause] == [
        'embedded.accession.raw', 'embedded.uuid.raw', 'embedded.external_id.raw']


def test_too_many_identifiers_is_413():
    ids = ','.join(f'ST{n:04d}' for n in range(dm.MAX_SELECTED + 1))
    es = FakeES([pd_doc()])
    response = run(get_request(ids), es)
    assert response.status_code == 413 and es.calls == []


def test_hidden_nonexistent_and_disallowed_selections_are_indistinguishable():
    es_hidden = FakeES([])  # ES already dropped everything the user cannot see
    a = run(get_request('SMADONOR0001'), es_hidden)
    b = run(get_request('SMADONOR9999'), FakeES([]))
    assert a.body == b.body
    assert a.headers['X-Manifest-Requested'] == b.headers['X-Manifest-Requested'] == '1'
    assert a.headers['X-Manifest-Rows'] == b.headers['X-Manifest-Rows'] == '0'


# --------------------------------------------------------------------------- #
# ES failures, caps, pagination
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize('kw', [
    dict(raise_on_call=0), dict(raise_on_call=1),
    dict(timed_out_on_call=0), dict(timed_out_on_call=1),
    dict(failed_shards_on_call=0), dict(failed_shards_on_call=1),
])
def test_es_failures_are_503_with_no_partial_body(kw):
    es = FakeES([pd_doc()], **kw)
    response = run(get_request(), es)
    assert response.status_code == 503
    assert response.text.startswith(dm.ManifestSearchError.public_message)
    assert 'SMAPDONOR001' not in response.text and 'boom' not in response.text
    assert response.headers['Cache-Control'] == 'private, no-store'
    assert 'X-Manifest-Rows' not in response.headers


def test_mid_pagination_failure_is_503_not_truncated_200(monkeypatch):
    monkeypatch.setattr(dm, 'ES_BATCH_SIZE', 2)
    docs = [pd_doc(f'p-{n}', f'ST{n:03d}', f'SMAPD{n:07d}', donor=donor_obj(f'd-{n}', external_id=f'ST{n:03d}'))
            for n in range(5)]
    es = FakeES(docs, raise_on_call=3)  # probe, page1, page2, page3 fails
    response = run(get_request(','.join(f'ST{n:03d}' for n in range(5))), es)
    assert response.status_code == 503
    assert b'SMAPD' not in response.body


def test_pagination_collects_every_page_and_uses_search_after(monkeypatch):
    monkeypatch.setattr(dm, 'ES_BATCH_SIZE', 2)
    docs = [pd_doc(f'p-{n}', f'ST{n:03d}', f'SMAPD{n:07d}', donor=donor_obj(f'd-{n}', external_id=f'ST{n:03d}'))
            for n in range(5)]
    es = FakeES(docs)
    rows, _ = parse(run(get_request('ST001'), es))
    assert len(rows) == 6
    calls = es.doc_calls()
    assert len(calls) == 3 and 'search_after' not in calls[0]['body']
    assert calls[1]['body']['search_after'] == ['p-1']
    assert all(c['body']['sort'] == [{'embedded.uuid.raw': {'order': 'asc'}}] for c in calls)
    assert all(c['allow_partial_search_results'] is False for c in es.calls)
    assert all(c['timeout'] == dm.ES_TIMEOUT for c in es.calls)


def test_row_cap_gives_413_without_materializing_beyond_cap(monkeypatch):
    monkeypatch.setattr(dm, 'MAX_ROWS', 3)
    monkeypatch.setattr(dm, 'ES_BATCH_SIZE', 2)
    docs = [pd_doc(f'p-{n}', f'ST{n:03d}', f'SMAPD{n:07d}', donor=donor_obj(f'd-{n}', external_id=f'ST{n:03d}'))
            for n in range(10)]
    es = FakeES(docs)
    response = run(get_request('ST001'), es)
    assert response.status_code == 413
    assert len(es.doc_calls()) == 2  # stopped at cap+1 (4th doc is on page 2)
    exactly = FakeES(docs[:3])
    assert run(get_request('ST001'), exactly).status_code == 200


def test_unexpected_exception_is_generic_500(monkeypatch):
    def explode(*a, **k):
        raise RuntimeError('secret internals')
    monkeypatch.setattr(dm, 'build_manifest', explode)
    response = run(get_request(), FakeES([]))
    assert response.status_code == 500 and 'secret' not in response.text


def test_time_budget_exceeded_is_503(monkeypatch):
    monkeypatch.setattr(dm, 'MAX_ES_SECONDS', -1)
    assert run(get_request(), FakeES([pd_doc()])).status_code == 503


# --------------------------------------------------------------------------- #
# Determinism and multi-MedicalHistory behaviour
# --------------------------------------------------------------------------- #

def _donors(n):
    out = []
    for i in range(n):
        out.append(pd_doc(
            f'p-{i}', external_id=f'ST{i % 3:03d}', accession=f'SMAPD{i:07d}',
            donor=donor_obj(f'd-{i}', external_id=f'ST{i % 3:03d}'),
            family_history=[child(f'f-{i}-b', disease='B', relatives=['x']),
                            child(f'f-{i}-a', disease='A', relatives=['y', 'z'])],
        ))
    return out


def test_output_is_deterministic_and_sorted_by_external_id_accession_uuid(monkeypatch):
    docs = _donors(7)
    texts = set()
    for seed in range(5):
        shuffled = copy.deepcopy(docs)
        random.Random(seed).shuffle(shuffled)
        for d in shuffled:  # also shuffle the child order inside the documents
            d['embedded']['family_history'].reverse()
        monkeypatch.setattr(dm, 'ES_BATCH_SIZE', 3)
        response = run(get_request('ST001'), FakeES(shuffled))
        assert response.status_code == 200
        texts.add(response.body)
    assert len(texts) == 1
    rows = list(csv.reader(io.StringIO(texts.pop().decode()), delimiter='\t'))
    header = rows[0]
    keys = [(r[header.index('ProtectedDonor.external_id')], r[header.index('ProtectedDonor.accession')])
            for r in rows[1:]]
    assert keys == sorted(keys)
    # children ordered by uuid: 'f-i-a' < 'f-i-b' -> A then B, positionally aligned
    cell = dict(zip(header, rows[1]))
    assert cell['FamilyHistory.disease'] == 'A|B'
    assert cell['FamilyHistory.relatives'] == 'y;z|x'


def test_multiple_medical_histories_are_ordered_by_uuid_with_children_concatenated():
    doc = pd_doc(medical_history=[
        child('m-b', tobacco_use='Yes', height=1.8, exposures=[child('e-3', substance='S3')],
              diagnoses=[child('g-3', disease='D3')]),
        child('m-a', tobacco_use='No', height=1.6,
              exposures=[child('e-2', substance='S2'), child('e-1', substance='S1')],
              diagnoses=[]),
    ])
    rows, _ = parse(run(get_request(), FakeES([doc])))
    cell = dict(zip(rows[0], rows[1]))
    # MedicalHistory columns joined in MH uuid order (m-a, m-b), '|' aligned across columns
    assert cell['MedicalHistory.tobacco_use'] == 'No|Yes'
    assert cell['MedicalHistory.height_m'] == '1.6|1.8'
    # children of all MHs concatenated in that MH order, each MH's children by uuid
    assert cell['Exposure.substance'] == 'S1|S2|S3'
    assert cell['Diagnosis.disease'] == 'D3'
    assert cell['MedicalTreatment.title'] == 'NA'


def test_single_hidden_visible_counts_render_plain_value():
    doc = pd_doc(family_history=[child('f1', disease='A'), child('f2', view=('group.admin',), disease='B')])
    rows, _ = parse(run(get_request(), FakeES([doc])))
    assert dict(zip(rows[0], rows[1]))['FamilyHistory.disease'] == 'A'


# --------------------------------------------------------------------------- #
# Output contract + formula neutralization
# --------------------------------------------------------------------------- #

def test_age_89_plus_units_na_and_zero_and_false_rendering():
    doc = pd_doc(age=89, donor=donor_obj(age=89),
                 tissue_collection=[child('t1', ischemic_time=0, organ_transplant=False,
                                          recovery_interval=-1, collection_site=None)])
    rows, _ = parse(run(get_request(), FakeES([doc])))
    cell = dict(zip(rows[0], rows[1]))
    assert cell['ProtectedDonor.age'] == '89+'
    assert cell['TissueCollection.ischemic_time_h'] == '0'
    assert cell['TissueCollection.recovery_interval_min'] == '-1'  # numbers never prefixed
    assert cell['TissueCollection.organ_transplant'] == 'False'
    assert cell['TissueCollection.collection_site'] == 'NA'


def test_formula_neutralization_is_string_only_and_applied_before_joining():
    payload = '=HYPERLINK("https://example.invalid","open")'
    doc = pd_doc(
        diagnoses_placeholder=None,
        medical_history=[child('m1', diagnoses=[
            child('g1', comments='ok'), child('g2', comments=payload)])],
        family_history=[child('f1', disease='@cmd', relatives=['+1', '-2', 'plain']),
                        child('f2', disease='fine', relatives=['a'])],
        tissue_collection=[child('t1', ischemic_time=-1, refrigeration_prior_to_procurement_time=0)],
    )
    rows, text = parse(run(get_request(), FakeES([doc])))
    cell = dict(zip(rows[0], rows[1]))
    # second element of a joined cell is neutralized too (not just the first char of the cell)
    assert cell['Diagnosis.comments'] == f"ok|'{payload}"
    assert cell['FamilyHistory.disease'] == "'@cmd|fine"
    assert cell['FamilyHistory.relatives'] == "'+1;'-2;plain|a"
    assert cell['TissueCollection.ischemic_time_h'] == '-1'
    assert cell['TissueCollection.refrigeration_prior_to_procurement_time_h'] == '0'
    # single free-text value starting with '='
    single = pd_doc(medical_history=[child('m1', diagnoses=[child('g2', comments=payload)])])
    rows, _ = parse(run(get_request(), FakeES([single])))
    assert dict(zip(rows[0], rows[1]))['Diagnosis.comments'] == "'" + payload


def test_pipe_and_semicolon_in_text_are_not_escaped_and_newlines_collapse():
    doc = pd_doc(family_history=[child('f1', disease='a|b;c\nd\r\ne', relatives=['x;y'])])
    rows, text = parse(run(get_request(), FakeES([doc])))
    cell = dict(zip(rows[0], rows[1]))
    assert cell['FamilyHistory.disease'] == 'a|b;c d e'
    assert '_pipe_' not in text


def test_tsv_quoting_and_lf_only():
    doc = pd_doc(family_history=[child('f1', disease='has\ttab and "quote"')])
    response = run(get_request(), FakeES([doc]))
    text = response.body.decode()
    assert '"has\ttab and ""quote"""' in text
    assert '\r' not in text and text.endswith('\n')


# --------------------------------------------------------------------------- #
# Differential tests against the CLI formatter (the oracle)
# --------------------------------------------------------------------------- #

def _cli_tsv(protected, donor_items, mh_children=None):
    """Run synthetic items through the real CLI formatting path + DataFrame.to_csv."""
    import pandas as pd
    from encoded.commands import create_bulk_donor_manifest as cli

    kept = dm.kept_properties(protected)
    frame = pd.DataFrame(columns=cli.modify_properties(kept))
    if protected:
        frame['Donor.accession'] = ''
    for idx, items in enumerate(donor_items):
        # the CLI formats every item type for every donor (no items -> NA)
        item_types = cli.PROTECTED_ITEM_TYPES if protected else cli.PUBLIC_ITEM_TYPES
        for item_type in item_types:
            frame = cli.format_value_from_properties(
                frame, idx, item_type, kept, items.get(item_type, []))
        if protected:
            frame.at[idx, 'Donor.accession'] = items['_donor_accession']
    cols = ['Donor.accession'] + [c for c in frame.columns if c != 'Donor.accession']
    return frame[cols].to_csv(sep='\t', index=False)


def _tree_for(items):
    """Express CLI-style ``{item_type: [item, ...]}`` as an ES-embedded ProtectedDonor doc."""
    own = items['ProtectedDonor'][0]
    mhs = [dict(child(f'm{i}', **mh), diagnoses=[], exposures=[], medical_treatments=[])
           for i, mh in enumerate(items.get('MedicalHistory', []))]
    doc = pd_doc('p-1', external_id=own['external_id'], accession=own['accession'],
                 donor=donor_obj(accession=items['_donor_accession'], external_id=own['external_id'],
                                 age=own.get('age'), sex=own.get('sex'), hardy_scale=own.get('hardy_scale')),
                 age=own.get('age'), sex=own.get('sex'), hardy_scale=own.get('hardy_scale'),
                 donor_groups=own.get('donor_groups'))
    for key, item_type in (('demographic', 'Demographic'), ('death_circumstances', 'DeathCircumstances'),
                           ('tissue_collection', 'TissueCollection'), ('family_history', 'FamilyHistory')):
        doc['embedded'][key] = [child(f'{key}-{i}', **it) for i, it in enumerate(items.get(item_type, []))]
    # only one MH in the differential fixtures that carry grandchildren: attach them to it
    for src, dest in (('Diagnosis', 'diagnoses'), ('Exposure', 'exposures'),
                      ('MedicalTreatment', 'medical_treatments')):
        for i, it in enumerate(items.get(src, [])):
            mhs[0][dest].append(child(f'{dest}-{i}', **it))
    doc['embedded']['medical_history'] = mhs
    for k in [k for k, v in doc['embedded'].items() if v is None]:
        del doc['embedded'][k]
    return doc


def _own_donor(**kw):
    base = {'accession': 'SMAPDONOR001', 'external_id': 'ST001', 'age': 50, 'sex': 'Female',
            'hardy_scale': 2, 'donor_groups': ['First 25 Donors [P25]', 'Second']}
    base.update(kw)
    return base


DIFFERENTIAL_FIXTURES = {
    'single_children': {
        'ProtectedDonor': [_own_donor()],
        'Demographic': [{'military_association': 'Yes', 'international_military_base': 'No'}],
        'DeathCircumstances': [{'ventilator_time': 3.5, 'death_pronounced_interval': 0,
                                'place_of_death': 'Home\nwith newline', 'blood_transfusion': False}],
        'TissueCollection': [{'ischemic_time': 12, 'recovery_interval': 45,
                              'organs_transplanted': ['Heart', 'Lung']}],
        'FamilyHistory': [{'disease': 'Diabetes', 'relatives': ['Father', 'Sister']}],
        'MedicalHistory': [{'height': 1.7, 'weight': 70, 'tobacco_use': 'No', 'allergens': ['Pollen', 'Cats']}],
        'Exposure': [{'duration': 3, 'cessation_duration': 0, 'quantity': 1.5, 'comments': 'a;b|c "q"\tx'}],
        'Diagnosis': [{'disease': 'Asthma', 'age_at_diagnosis': 4}],
        'MedicalTreatment': [{'title': 'T', 'counts': 2}],
        '_donor_accession': 'SMADONOR0001',
    },
    'multiple_children_and_age_cap': {
        'ProtectedDonor': [_own_donor(age=89)],
        'FamilyHistory': [{'disease': 'Diabetes', 'relatives': ['Father']},
                          {'disease': 'Breast Cancer', 'relatives': ['Mother', 'Sister']}],
        'MedicalHistory': [{'tobacco_use': 'Yes'}],
        'Exposure': [{'duration': 3, 'substance': 'Tobacco'}, {'substance': 'Alcohol', 'quantity': 0}],
        'Diagnosis': [{'comments': 'first\ncomment'}, {'comments': 'second comment'}],
        '_donor_accession': 'SMADONOR0001',
    },
    'no_children_at_all': {
        'ProtectedDonor': [_own_donor(donor_groups=None, hardy_scale=None)],
        '_donor_accession': 'SMADONOR0001',
    },
}


@pytest.mark.parametrize('name', sorted(DIFFERENTIAL_FIXTURES))
def test_protected_endpoint_output_is_byte_identical_to_cli(name):
    items = DIFFERENTIAL_FIXTURES[name]
    expected = _cli_tsv(True, [items])
    doc = _tree_for(items)
    response = run(get_request(), FakeES([doc]))
    assert response.status_code == 200, response.text
    assert response.body.decode('utf-8') == expected


def test_open_endpoint_output_is_byte_identical_to_cli():
    items = {'Donor': [{'accession': 'SMADONOR0001', 'external_id': 'ST001', 'age': 89,
                        'sex': 'Male', 'hardy_scale': 0, 'donor_groups': ['G1', 'G2']}]}
    expected = _cli_tsv(False, [items])
    doc = open_doc(**{k: v for k, v in items['Donor'][0].items() if k not in ('accession', 'external_id')})
    doc['embedded'].update(items['Donor'][0])
    response = run(get_request(principals=principals_for()), FakeES([doc], probe=False))
    assert response.body.decode('utf-8') == expected


def test_shared_formatter_matches_cli_format_value_from_properties_cell_by_cell():
    import pandas as pd
    from encoded.commands import create_bulk_donor_manifest as cli

    kept = ['Exposure.duration', 'Exposure.comments', 'Exposure.quantity', 'Exposure.route']
    for results in ([], [{'duration': 5}], [{'duration': 5, 'comments': 'a\nb'}, {'quantity': 0, 'route': ['x', 'y']}]):
        frame = pd.DataFrame(columns=cli.modify_properties(kept), index=[0])
        frame = cli.format_value_from_properties(frame, 0, 'Exposure', kept, results)
        cells = fmt.format_item_columns('Exposure', kept, results)
        for column, cell in cells.items():
            assert frame.at[0, column] == cell


def test_columns_are_derived_from_the_schemas_and_covered_by_the_embed_list():
    """Drift guard: every manifest column the endpoint can emit is embedded (or a direct property)."""
    from encoded.types.protected_donor import ProtectedDonor

    embedded = set(ProtectedDonor.embedded_list)
    kept = dm.kept_properties(True)
    own = {'ProtectedDonor.accession', *[c for c in kept if c.startswith('ProtectedDonor.')]}
    for column in kept:
        item_type, prop = column.split('.', 1)
        if column in own:
            continue  # the document's own properties are always embedded
        path = '.'.join(dm.CHILD_RELATION_PATHS[item_type])
        assert f'{path}.{prop}' in embedded, column
    for field in dm.DONOR_EMBED_FIELDS:
        assert f'donor.{field}' in embedded
    # and the include list requests exactly those fields
    includes = set(dm.build_source_includes(True))
    for column in kept:
        item_type, prop = column.split('.', 1)
        path = ('embedded.' + '.'.join(dm.CHILD_RELATION_PATHS[item_type])) if item_type in dm.CHILD_RELATION_PATHS else 'embedded'
        assert f'{path}.{prop}' in includes, column


def test_open_header_matches_published_open_column_set():
    assert dm.manifest_header(False) == [
        'Donor.accession', 'Donor.external_id', 'Donor.age', 'Donor.donor_groups',
        'Donor.hardy_scale', 'Donor.sex']
    assert fmt.get_kept_properties(dm._manifest_schemas(), public=True) == dm.kept_properties(False)


# --------------------------------------------------------------------------- #
# Formatter unit tests (pure)
# --------------------------------------------------------------------------- #

def test_neutralize_formula_injection_is_string_only():
    n = fmt.neutralize_formula_injection
    assert n('=HYPERLINK("https://example.invalid","open")') == '\'=HYPERLINK("https://example.invalid","open")'
    assert [n(v) for v in ('+1', '-1', '@x')] == ["'+1", "'-1", "'@x"]
    assert [n(v) for v in (0, -1, 1.5, False, None, 'NA', '', 'a=b')] == [0, -1, 1.5, False, None, 'NA', '', 'a=b']


def test_render_property_value_guard_applies_to_elements_before_joining():
    guard = fmt.neutralize_formula_injection
    assert fmt.render_property_value('X.y', ['=a', 'b', '-c'], guard) == "'=a;b;'-c"
    assert fmt.render_property_value('X.y', [], guard) == 'NA'
    assert fmt.render_property_value('X.y', [1, 2]) == '1;2'  # non-string lists no longer raise
    assert fmt.render_property_value('X.y', 0, guard) == 0
    assert fmt.render_property_value('Donor.age', 89) == '89+'


# --------------------------------------------------------------------------- #
# Module wiring
# --------------------------------------------------------------------------- #

def test_web_modules_do_not_import_pandas_or_the_cli():
    """The request path must not load the CLI module (which imports pandas)."""
    src = str(Path(__file__).parents[2])
    code = (
        f'import sys; sys.path.insert(0, {src!r});'
        'import encoded.donor_manifest;'
        'assert "encoded.commands.create_bulk_donor_manifest" not in sys.modules'
    )
    result = subprocess.run([sys.executable, '-I', '-c', code], capture_output=True, text=True,
                            env={'PATH': '', 'NO_SERVER_FIXTURES': 'true'})
    assert result.returncode == 0, result.stderr[-800:]


def test_includeme_registers_the_route_and_its_view():
    from pyramid import testing
    from pyramid.interfaces import IRouteRequest, IView, IViewClassifier
    from zope.interface import Interface

    config = testing.setUp()
    try:
        dm.includeme(config)
        config.commit()
        route = config.get_routes_mapper().get_route('donor_manifest')
        assert route.pattern == '/donor-manifest/'
        assert route.match('/donor-manifest/') == {}
        request_iface = config.registry.getUtility(IRouteRequest, name='donor_manifest')
        view = config.registry.adapters.lookup(
            (IViewClassifier, request_iface, Interface), IView, name='')
        assert view is not None
    finally:
        testing.tearDown()


# --------------------------------------------------------------------------- #
# Anomalous Donor carrying a protected* status
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize('status', ['protected', 'protected-early', 'protected-network'])
def test_anomalous_protected_status_donor_is_never_an_open_shape_row(status):
    """A Donor mis-set to a protected* status is viewable by everyone under the base ACL.
    Even if it reaches the endpoint (ES returns it, principals match), an ordinary
    open-shape user must not receive it."""
    es = FakeES([open_doc(status=status, view=(Everyone,))], probe=False)
    request = get_request('ST001', principals=principals_for())
    response = run(request, es)
    rows, text = parse(response)
    assert rows == [dm.manifest_header(False)]
    assert response.headers['X-Manifest-Rows'] == '0'
    for call in es.doc_calls():  # and the query itself never asks for it
        filters = call['body']['query']['bool']['filter']
        assert {'terms': {'embedded.status.raw': list(dm.DONOR_STATUSES)}} in filters
    assert not set(dm.DONOR_STATUSES) & {'protected', 'protected-early', 'protected-network'}


def test_anomalous_protected_status_donor_does_not_validate_or_expose_protected_metadata():
    """Protected metadata stays rooted in a permission-visible ProtectedDonor and its
    linked children: a protected-status Donor is not a protected-data source, and the
    nested filter drops it from the visible tree (only its raw accession is read for
    the already-validated pairing)."""
    doc = pd_doc(donor=donor_obj(status='protected', view=(Everyone,), demographic=[
        child('x', military_association='DONOR-SIDE-PROTECTED')]))
    filtered = dm.filter_nested_for_user(doc['embedded'], frozenset(principals_for(DBGAP)))
    assert filtered['donor'] == []
    rows, text = parse(run(get_request(), FakeES([doc])))
    assert 'DONOR-SIDE-PROTECTED' not in text
    assert len(rows) == 2  # the row is the permission-visible ProtectedDonor
    # a ProtectedDonor the user cannot view yields nothing, whatever its Donor looks like
    hidden = pd_doc(view=('group.admin',), donor=donor_obj(status='protected', view=(Everyone,)))
    rows, _ = parse(run(get_request(), FakeES([hidden])))
    assert len(rows) == 1
