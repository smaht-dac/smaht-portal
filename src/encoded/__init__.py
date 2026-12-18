import netaddr

import encoded.project_defs  # noqa - VERY Important - loads application specific behavior

import logging
import json
import mimetypes
import os
import pkg_resources
import sentry_sdk
from boto3 import client as boto_client
from botocore.config import Config


from dcicutils.beanstalk_utils import source_beanstalk_env_vars
from dcicutils.log_utils import set_logging
from dcicutils.env_utils import get_mirror_env_from_context
from dcicutils.ff_utils import get_health_page
from dcicutils.ecs_utils import ECSUtils
from dcicutils.secrets_utils import assume_identity
from dcicutils.misc_utils import override_environ
from codeguru_profiler_agent import Profiler
from sentry_sdk.integrations.pyramid import PyramidIntegration
from sentry_sdk.integrations.sqlalchemy import SqlalchemyIntegration
from pyramid.config import Configurator
from .local_roles import LocalRolesAuthorizationPolicy
from pyramid.settings import asbool
from snovault.app import session, json_from_path, configure_dbsession, changelogs
from snovault.elasticsearch import APP_FACTORY
from .email_search import add_email_search_view
from snovault.elasticsearch.interfaces import INVALIDATION_SCOPE_ENABLED
from .appdefs import APP_VERSION_REGISTRY_KEY
from .schema_formats import format_checker  # noqa
from .okta import set_okta_config


# snovault.app.STATIC_MAX_AGE (8 seconds) is WAY too low for /static and /profiles - Will March 15 2022
CGAP_STATIC_MAX_AGE = 1800
# Default performance-transaction sample rate for sentry on normal (user-facing) routes.
# tune this to get more data points when analyzing performance
SENTRY_TRACE_RATE = .1
# The ES indexer polls the internal /index endpoint continuously (see snovault's
# es_index_data command, which POSTs /index in a tight loop), so /index dominates
# performance-transaction volume without adding user-facing signal. Sample it at a very
# low but nonzero rate so a little indexing visibility remains and can be tuned later.
# NOTE: this governs PERFORMANCE TRANSACTION sampling ONLY; error/exception capture is
# controlled by the separate `sample_rate` option (kept at its default 1.0) and is not
# affected here - exceptions raised while serving /index are still reported to Sentry.
SENTRY_INDEX_TRACE_RATE = .001
# WSGI PATH_INFO of the internal indexer endpoint whose transactions we down-sample.
SENTRY_INDEX_TRANSACTION_PATH = '/index'
DEFAULT_AUTH0_DOMAIN = 'hms-dbmi.auth0.com'
DEFAULT_AUTH0_ALLOWED_CONNECTIONS = 'github,google-oauth2,partners,hms-it'


# Cache S3 client for efficient open data URL resolution
OPEN_DATA_S3_CLIENT = 'OPEN_DATA_S3_CLIENT'


# Cache restricted domains/emails for quick login denials
RESTRICTED_DOMAINS = 'RESTRICTED_DOMAINS'
RESTRICTED_EMAILS = 'RESTRICTED_EMAILS'


def include_encoded(config):
    """ Implements the includeme mechanism for encoded
        For detailed explanation see: https://docs.pylonsproject.org/projects/pyramid/en/latest/api/config.html
    """
    config.include('encoded.authentication')
    config.include('encoded.notifications')
    config.include('encoded.okta')
    config.include('encoded.root')
    config.include('encoded.types')
    config.include('encoded.metadata')
    config.include('encoded.homepage')
    config.include('encoded.benchmarking')
    config.include('encoded.debugging')
    config.include('encoded.upgrade')
    config.include('encoded.submission_status')
    config.include('encoded.notification_status')
    config.include('encoded.analysis_runs')
    config.include('encoded.qc_overview')
    config.include('encoded.ingestion.ingestion_status')
    config.include('encoded.ingestion.metadata_template')
    config.include('encoded.validators')
    config.include('encoded.visualization')
    config.commit()


def include_snovault(config: Configurator) -> None:
    """ Implements the selective include mechanism from Snovault
        Decide here which modules you want to include from snovault

        Note that because of new conflicts from extended modules, you can no longer
        do config.include('snovault'), as you will get Configurator conflicts when
        bringing in duplicates of various modules ie: root.py
    """
    config.include('pyramid_tm')
    config.include('snovault.authentication')
    config.include('snovault.util')
    config.include('snovault.drs')
    config.include('snovault.stats')
    config.include('snovault.batchupgrade')
    config.include('snovault.calculated')
    config.include('snovault.config')
    config.include('snovault.connection')
    config.include('snovault.custom_embed')
    config.include('snovault.embed')
    config.include('snovault.json_renderer')
    config.include('snovault.validation')
    config.include('snovault.predicates')
    config.include('snovault.invalidation')
    config.include('snovault.upgrader')
    config.include('snovault.aggregated_items')
    config.include('snovault.storage')
    config.include('snovault.typeinfo')
    config.include('snovault.resources')
    config.include('snovault.attachment')
    config.include('snovault.schema_graph')
    config.include('snovault.jsonld_context')
    config.include('snovault.schema_views')
    config.include('snovault.crud_views')
    config.include('snovault.indexing_views')
    config.include('snovault.resource_views')
    config.include('snovault.settings')
    config.include('snovault.server_defaults')
    config.include('snovault.renderers')
    config.include('snovault.ingestion.ingestion_listener')
    config.include('encoded.ingestion.ingestion_processors') # needed by Submitr
    config.include('snovault.ingestion.ingestion_message_handler_default')
    config.include('snovault.routes')
    # configure redis server in production.ini
    if 'redis.server' in config.registry.settings:
        config.include('snovault.redis')
    config.commit()


def include_encoded_core(config):
    """ Customized includes for encoded-core """
    #config.include('encoded_core.file_views')
    config.include('encoded_core.page_views')
    config.include('encoded_core.qc_views')


def static_resources(config):
    mimetypes.init()
    mimetypes.init([pkg_resources.resource_filename('encoded', 'static/mime.types')])
    config.add_static_view('static', 'static', cache_max_age=CGAP_STATIC_MAX_AGE)
    config.add_static_view('profiles', 'schemas', cache_max_age=CGAP_STATIC_MAX_AGE)
    config.add_static_view('submmission-schemas', 'submittables', cache_max_age=CGAP_STATIC_MAX_AGE)

    # Favicon
    favicon_path = '/static/img/favicon.ico'
    if config.route_prefix:
        favicon_path = '/%s%s' % (config.route_prefix, favicon_path)
    config.add_route('favicon.ico', 'favicon.ico')

    def favicon(request):
        subreq = request.copy()
        subreq.path_info = favicon_path
        response = request.invoke_subrequest(subreq)
        return response

    config.add_view(favicon, route_name='favicon.ico')

    # Robots.txt
    robots_txt_path = None
    if config.registry.settings.get('testing') in [True, 'true', 'True']:
        robots_txt_path = '/static/dev-robots.txt'
    else:
        robots_txt_path = '/static/robots.txt'

    if config.route_prefix:
        robots_txt_path = '/%s%s' % (config.route_prefix, robots_txt_path)

    config.add_route('robots.txt-conditional', '/robots.txt')

    def robots_txt(request):
        subreq = request.copy()
        subreq.path_info = robots_txt_path
        response = request.invoke_subrequest(subreq)
        return response

    config.add_view(robots_txt, route_name='robots.txt-conditional')


# def load_workbook(app, workbook_filename, docsdir):
#     environ = {
#         'HTTP_ACCEPT': 'application/json',
#         'REMOTE_USER': 'IMPORT',
#     }
#     testapp = VirtualApp(app, environ)
#     load_all(testapp, workbook_filename, docsdir)


def app_version(config):
    if not config.registry.settings.get(APP_VERSION_REGISTRY_KEY):
        # we update version as part of deployment process `deploy_beanstalk.py`
        # but if we didn't check env then git
        version = os.environ.get("ENCODED_VERSION", "test")
        config.registry.settings[APP_VERSION_REGISTRY_KEY] = version

    # GA Config
    ga_conf_file = config.registry.settings.get('ga_config_location')
    ga_conf_existing = config.registry.settings.get('ga_config')
    if ga_conf_file and not ga_conf_existing:
        ga_conf_file = os.path.normpath(
            os.path.join(
                os.path.dirname(os.path.abspath(__file__)),  # Absolute loc. of this file
                "../../",                                    # Go back up to repo dir
                ga_conf_file
            )
        )
        if not os.path.exists(ga_conf_file):
            raise Exception(ga_conf_file + " does not exist in filesystem. Aborting.")
        with open(ga_conf_file) as json_file:
            config.registry.settings["ga_config"] = json.load(json_file)


def sentry_traces_sampler(sampling_context):
    """ Per-transaction performance sample-rate decision for sentry.

    Returns the fraction of performance transactions to record for the current
    request. The internal indexer endpoint (/index) is polled continuously by the
    ES indexer and would otherwise dominate the performance-transaction quota
    without adding user-facing signal, so it is sampled at a very low but nonzero
    rate. Every other transaction preserves an upstream sampling decision when
    present, matching the SDK behavior of the previous traces_sample_rate config;
    locally started transactions keep the normal SENTRY_TRACE_RATE.

    IMPORTANT: this affects PERFORMANCE TRANSACTIONS ONLY. Error/exception events are
    governed by the separate `sample_rate` sentry_sdk.init option (kept at its default
    of 1.0 in init_sentry) and are never suppressed by this function.

    The WSGI environ is matched robustly: any transaction whose PATH_INFO is not
    exactly the /index endpoint (including a missing or non-HTTP sampling context)
    falls through to the inherited decision or normal rate, so normal user routes
    are never accidentally suppressed.
    """
    wsgi_environ = (sampling_context or {}).get('wsgi_environ') or {}
    if wsgi_environ.get('PATH_INFO') == SENTRY_INDEX_TRANSACTION_PATH:
        return SENTRY_INDEX_TRACE_RATE
    parent_sampled = (sampling_context or {}).get('parent_sampled')
    if parent_sampled is not None:
        return parent_sampled
    return SENTRY_TRACE_RATE


def init_sentry(dsn):
    """ Helper function that initializes sentry SDK if a dsn is specified. """
    if dsn:
        sentry_sdk.init(dsn,
                        # Performance-transaction sampling is decided per-transaction so the
                        # continuously-polled /index endpoint can be down-sampled. A traces_sampler
                        # supersedes traces_sample_rate, so the flat rate is intentionally omitted.
                        traces_sampler=sentry_traces_sampler,
                        # Error/exception events use this SEPARATE rate. Keep the SDK default (1.0 =
                        # capture every error) explicit so it is clear the sampler above does not,
                        # and cannot, hide exceptions.
                        sample_rate=1.0,
                        integrations=[PyramidIntegration(), SqlalchemyIntegration()])


def init_code_guru(*, group_name, region=ECSUtils.REGION):
    """ Starts AWS CodeGuru process for profiling the app remotely. """
    Profiler(profiling_group_name=group_name, region_name=region).start()


def setup_aws_ip_ranges(config, settings):
    aws_ip_ranges = json_from_path(settings.get('aws_ip_ranges_path'), {'prefixes': []})
    config.registry['aws_ipset'] = netaddr.IPSet(
        record['ip_prefix'] for record in aws_ip_ranges['prefixes'] if record['service'] == 'AMAZON')


def set_logging_main(settings):
    # adjust log levels for some annoying loggers
    lnames = ['boto', 'urllib', 'elasticsearch', 'dcicutils']
    for name in logging.Logger.manager.loggerDict:
        if any(logname in name for logname in lnames):
            logging.getLogger(name).setLevel(logging.WARNING)
    # END PART THAT'S NOT IN FOURFRONT
    set_logging(in_prod=settings.get('production'))
    # set_logging(settings.get('elasticsearch.server'), settings.get('production'))


def set_auth0_config(settings):
    """ Sets auth0 settings """
    settings['auth0.domain'] = settings.get('auth0.domain', os.environ.get('Auth0Domain', DEFAULT_AUTH0_DOMAIN))
    settings['auth0.client'] = settings.get('auth0.client', os.environ.get('Auth0Client'))
    settings['auth0.secret'] = settings.get('auth0.secret', os.environ.get('Auth0Secret'))
    settings['auth0.allowed_connections'] = settings.get('auth0.allowed_connections',  # comma separated string
                                                         os.environ.get('Auth0AllowedConnections',
                                                                        DEFAULT_AUTH0_ALLOWED_CONNECTIONS).split(','))

    # Comma separated string, typically in GAC as ENCODED_AUTH0_ALLOWED_CONNECTIONS.
    # E.g.: google-oauth2,github,hms-it,partners
    if isinstance(settings['auth0.allowed_connections'], str):
        settings['auth0.allowed_connections'] = settings['auth0.allowed_connections'].split(",")

    settings['auth0.options'] = {
        'auth': {
            'sso': False,
            'redirect': False,
            'responseType': 'token',
            'params': {
                'scope': 'openid email',
                'prompt': 'select_account'
            }
        },
        'allowedConnections': settings['auth0.allowed_connections']
    }


def set_ga4_config(settings):
    # ga4 api secret
    if 'IDENTITY' in os.environ:
        identity = assume_identity()
        if 'ga4.secret' not in settings:
            settings['ga4.secret'] = identity.get('GA4_API_SECRET', os.environ.get('GA4Secret'))
    else:
        settings['ga4.secret'] = settings.get('ga4.secret', os.environ.get('GA4Secret'))


def set_mirror_settings(settings):
    # set mirrored Elasticsearch location (for staging and production servers)
    mirror = get_mirror_env_from_context(settings)
    if mirror is not None:
        settings['mirror.env.name'] = mirror
        settings['mirror_health'] = get_health_page(ff_env=mirror)


def setup_unified_s3_client():
    """ Creates an S3 client using credentials from the secrets manager """
    config = Config(signature_version='s3v4')
    if 'IDENTITY' in os.environ:
        identity = assume_identity()
        with override_environ(**identity):
            return boto_client(
                's3',
                aws_access_key_id=os.environ.get('S3_AWS_ACCESS_KEY_ID'),
                aws_secret_access_key=os.environ.get('S3_AWS_SECRET_ACCESS_KEY'),
                config=config
            )
    return boto_client('s3', config=config)  # this fallback will throw permission errors downstream


def generate_restricted_domain_set():
    """ Generates a restricted domain set using a file pulled at Docker build time """
    with open('restricted_domains.txt', 'r') as f:  # expected at top level in repo
        return {line.strip().lower() for line in f if line.strip()}


def generate_restricted_email_set():
    """ Generates a restricted email set using a file pulled at Docker build time """
    with open('restricted_emails.txt', 'r') as f:  # expected at top level in repo
        return {line.strip().lower() for line in f if line.strip()}


def main(global_config, **local_config):
    """
    This function returns a Pyramid WSGI application.
    """

    settings = global_config
    settings.update(local_config)
    set_logging_main(settings)

    # Set some env vars (should no longer be necessary)
    source_beanstalk_env_vars()
    # set google reCAPTCHA keys - these should now come from the GAC
    settings['g.recaptcha.key'] = os.environ.get('reCaptchaKey')
    settings['g.recaptcha.secret'] = os.environ.get('reCaptchaSecret')
    settings['snovault.jsonld.terms_prefix'] = 'encode'
    set_auth0_config(settings)
    set_okta_config(settings)
    # set google analytics keys
    set_ga4_config(settings)

    # enable invalidation scope, mirror settings
    settings[INVALIDATION_SCOPE_ENABLED] = True
    set_mirror_settings(settings)

    # Create config object for includes
    config = Configurator(settings=settings)

    # Set app factory for spawning application
    config.registry[APP_FACTORY] = main
    config.include(app_version)

    config.include('pyramid_multiauth')  # must be before calling set_authorization_policy
    # Override default authz policy set by pyramid_multiauth
    config.set_authorization_policy(LocalRolesAuthorizationPolicy())
    config.include(session)

    # must include, as tm.attempts was removed from pyramid_tm
    config.include('pyramid_retry')

    # NOTE: this MUST occur prior to including Snovault, otherwise it will not work
    config.add_settings({'mappings.use_nested': True})
    config.include(configure_dbsession)
    include_snovault(config)  # controls config includes from snovault
    include_encoded_core(config)
    include_encoded(config)

    if 'elasticsearch.server' in config.registry.settings:
        config.include('snovault.elasticsearch')
        config.include('snovault.search.search')
        add_email_search_view(config)  # app-local q=<complete email> exact match for Users
        config.include('encoded.browse')
        config.include('snovault.search.compound_search')

    # this contains fall back url, so make sure it comes just before static_resoruces
    config.include('encoded.types.page')
    config.include(static_resources)
    config.include(changelogs)

    if asbool(settings.get('testing', False)):
        config.include('.tests.testing_views')

    # Load upgrades last so that all views (including testing views) are
    # registered.
    # uncomment once relevant
    # config.include('.upgrade')

    # initialize sentry reporting
    init_sentry(settings.get('sentry_dsn', None))

    # Get AWS IP ranges (for optimized downloads)
    setup_aws_ip_ranges(config, settings)

    # Set cached boto client for s3
    config.registry[OPEN_DATA_S3_CLIENT] = setup_unified_s3_client()

    # Set restricted domain list
    config.registry[RESTRICTED_DOMAINS] = generate_restricted_domain_set()

    # Set restricted email list
    config.registry[RESTRICTED_EMAILS] = generate_restricted_email_set()

    # initialize CodeGuru profiling, if set
    # note that this is intentionally an env variable (so it is a TASK level setting)
    if 'ENCODED_PROFILING_GROUP' in os.environ:
        init_code_guru(group_name=os.environ['ENCODED_PROFILING_GROUP'])

    app = config.make_wsgi_app()
    return app
