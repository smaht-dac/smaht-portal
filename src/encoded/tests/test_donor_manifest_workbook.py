"""ES-backed (workbook) tests for ``/donor-manifest/``.

These run the real endpoint against real OpenSearch documents built from the workbook
inserts, so they additionally exercise the parts the mocked/Postgres-only tests cannot:
the query bodies as OpenSearch executes them (``.raw`` keyword fields, ``search_after``
sorting, per-type status filters, selection clauses), the ``_source`` includes, and the
new ``ProtectedDonor`` ``donor.*`` embeds being present in the real index.
"""

import csv
import io

import pytest

from .datafixtures import remote_user_testapp

WORKBOOK_USERS = {
    # uuid -> user properties (groups/consortia drive the real ACL evaluation)
    '0b3b5d0a-0000-4000-8000-0000000d0001': {'email': 'dm_wb_unaffiliated@example.org'},
    '0b3b5d0a-0000-4000-8000-0000000d0002': {'email': 'dm_wb_dbgap@example.org', 'groups': ['dbgap']},
}
UNAFFILIATED, DBGAP = WORKBOOK_USERS


@pytest.fixture
def wb_users(workbook, es_testapp):
    for uuid, props in WORKBOOK_USERS.items():
        item = {'uuid': uuid, 'first_name': 'DM', 'last_name': 'Workbook', 'status': 'current', **props}
        es_testapp.post_json('/user', item, expect_errors=True)  # idempotent across tests
    es_testapp.post_json('/index', {})
    return {
        'unaffiliated': remote_user_testapp(es_testapp.app, UNAFFILIATED),
        'dbgap': remote_user_testapp(es_testapp.app, DBGAP),
    }


def _manifest(app, identifiers, status=200):
    response = app.post_json('/donor-manifest/', {'donors': identifiers}, status=status)
    if status != 200:
        return response, None, None
    rows = list(csv.reader(io.StringIO(response.body.decode()), delimiter='\t'))
    return response, rows[0], [dict(zip(rows[0], r)) for r in rows[1:]]


@pytest.mark.workbook
def test_login_required(workbook, anon_es_testapp):
    anon_es_testapp.post_json('/donor-manifest/', {'donors': ['ST001']}, status=401)
    anon_es_testapp.get('/donor-manifest/?donors=ST001', status=401)


@pytest.mark.workbook
def test_admin_gets_protected_shape_sorted_by_external_id(workbook, es_testapp):
    es_testapp.post_json('/index', {})
    response, header, records = _manifest(es_testapp, ['ST001', 'SMHT001', 'ALT1', 'NOT-A-DONOR'])
    assert header[0] == 'Donor.accession' and header[1] == 'ProtectedDonor.accession'
    assert [r['ProtectedDonor.external_id'] for r in records] == ['SMHT001', 'ST001']  # fixed order
    assert response.headers['X-Manifest-Requested'] == '4'
    assert response.headers['X-Manifest-Rows'] == '2'
    assert response.headers['Cache-Control'] == 'private, no-store'
    assert all(r['Donor.accession'] not in ('', 'NA') for r in records)
    assert '\r' not in response.body.decode()
    female = records[0]
    assert female['ProtectedDonor.sex'] == 'Female' and female['ProtectedDonor.age'] == '65'
    assert 'Ovarian Cancer' in response.body.decode()  # in-review children visible to admin


@pytest.mark.workbook
def test_unaffiliated_user_gets_open_shape_without_protected_data(workbook, wb_users):
    response, header, records = _manifest(wb_users['unaffiliated'], ['SMHT001', 'ST001', 'ALT1'])
    assert header == ['Donor.accession', 'Donor.external_id', 'Donor.age', 'Donor.donor_groups',
                      'Donor.hardy_scale', 'Donor.sex']
    assert [r['Donor.external_id'] for r in records] == ['SMHT001', 'ST001']
    assert response.headers['X-Manifest-Requested'] == '3'
    assert response.headers['X-Manifest-Rows'] == '2'  # ALT1 is not open: no oracle, just a lower count
    assert records[0]['Donor.donor_groups'] == 'P25'
    text = response.body.decode()
    assert 'ProtectedDonor' not in text and 'Ovarian' not in text


@pytest.mark.workbook
def test_dbgap_user_sees_protected_donors_but_not_in_review_children(workbook, wb_users, es_testapp):
    response, header, records = _manifest(wb_users['dbgap'], ['SMHT001', 'ST001'])
    assert header[1] == 'ProtectedDonor.accession'
    assert [r['ProtectedDonor.external_id'] for r in records] == ['SMHT001', 'ST001']
    # the workbook children are `in review` (center-members only): hidden, not blank-with-marker
    assert 'Ovarian Cancer' not in response.body.decode()
    assert records[0]['Diagnosis.disease'] == 'NA'
    # root membership agrees with /search for the same user
    found = wb_users['dbgap'].get('/search/?type=ProtectedDonor&limit=all').json['@graph']
    assert {r['ProtectedDonor.accession'] for r in records} <= {i['accession'] for i in found}


@pytest.mark.workbook
def test_invalid_selection_and_methods(workbook, es_testapp):
    es_testapp.post_json('/donor-manifest/', {'donors': []}, status=400)
    es_testapp.get('/donor-manifest/', status=400)
    es_testapp.get('/donor-manifest/?donors=ST001%3Bbad', status=400)
