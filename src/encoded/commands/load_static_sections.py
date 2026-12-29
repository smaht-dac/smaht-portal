"""Load static sections from the master inserts without undoing edits made on the portal.

A section written on the portal stores its text in ``body``, while its insert
still names the ``file`` the text originally came from. Sending that insert
would fail (a section cannot have both), and the loader stops at the first
failure, so every section after it would be left out as well.

The rule: when the stored section has a ``body`` and its insert does not, the
section is managed in the portal and its insert is skipped. All other sections
are created or updated from the inserts.
"""

import argparse
import logging
import os
from typing import Any, Dict, List, Optional, Tuple

import structlog
from pyramid.paster import get_app
from snovault import configure_dbsession
from snovault.commands.load_data_by_type import load_data_should_proceed
from snovault.loadxl import create_testapp, get_json_file_content, load_all
from snovault.project_app import app_project


logger = structlog.getLogger(__name__)

ITEM_TYPE = 'static_section'


def get_stored_section(testapp, insert: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Stored properties of the section an insert describes, None if there is no such section."""
    path = f"/{insert['uuid']}" if insert.get('uuid') else f"/static-sections/{insert['identifier']}"
    response = testapp.get(f'{path}/?frame=raw&datastore=database', status=[200, 301, 307, 404]).maybe_follow()
    return response.json if response.status_code == 200 else None


def is_managed_in_portal(stored: Optional[Dict[str, Any]], insert: Dict[str, Any]) -> bool:
    return bool(stored) and 'body' in stored and 'body' not in insert


def split_inserts(testapp, inserts: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Returns (inserts to load, inserts to skip)."""
    to_load, to_skip = [], []
    for insert in inserts:
        managed = is_managed_in_portal(get_stored_section(testapp, insert), insert)
        (to_skip if managed else to_load).append(insert)
    return to_load, to_skip


def load_static_sections(testapp, inserts: List[Dict[str, Any]]) -> Optional[Exception]:
    """Returns the loading error, None if successful."""
    to_load, to_skip = split_inserts(testapp, inserts)
    for insert in to_skip:
        logger.warning(f"SKIP (managed in portal): {insert['identifier']}")
    if not to_load:
        return None
    error = load_all(testapp, {ITEM_TYPE: to_load}, docsdir=[], overwrite=True, itype=ITEM_TYPE, from_json=True)
    if error:
        logger.error('load_static_sections: not all sections were loaded', error=str(error))
    return error


def main() -> None:
    logging.basicConfig()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('config_uri', help='path to configfile')
    parser.add_argument('--app-name', help='Pyramid app name in configfile')
    parser.add_argument('--prod', action='store_true',
                        help='must be set to confirm this action is intended to happen on a production server')
    parser.add_argument('--indir', default='master-inserts', help='directory under tests/data to load from')
    args = parser.parse_args()

    app = get_app(args.config_uri, args.app_name)
    configure_dbsession(app)
    if not load_data_should_proceed(app.registry.settings.get('env.name', ''), args.prod):
        return
    path = app_project().project_filename(os.path.join('tests/data', args.indir, f'{ITEM_TYPE}.json'))
    load_static_sections(create_testapp(app), get_json_file_content(path))


if __name__ == '__main__':
    main()
