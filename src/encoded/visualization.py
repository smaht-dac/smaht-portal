# import uuid
#
# from botocore.exceptions import ClientError
from collections import Counter
from copy import deepcopy
from datetime import datetime
from dateutil.relativedelta import relativedelta
# from dcicutils.misc_utils import print_error_message
from pyramid.httpexceptions import HTTPBadRequest
from pyramid.view import view_config
# from snovault import CONNECTION
from snovault.util import debug_log
from snovault.search.search import (
    search as perform_search_request,
    make_search_subreq
)
from urllib.parse import urlencode
import json
#
# from .types.base import SMAHTItem
# from snovault.types.base import get_item_or_none
# from encoded_core.types.workflow import (
#     trace_workflows,
#     DEFAULT_TRACING_OPTIONS,
#     WorkflowRunTracingException,
#     item_model_to_object
# )
# from snovault.util import make_s3_client
#
#
TERM_NAME_FOR_NO_VALUE = "No value"

# Common definition for aggregating all files **counts**.
# This works four our ElasticSearch mapping though has some non-ideal-ities.
# For example, we use "cardinality" instead of "value_count" agg (which would (more correctly) count duplicate files, etc.)
SUM_FILES_AGGREGATION_DEFINITION = {
    "total_files": {
        "cardinality": {
            "field": "embedded.accession.raw",
            "precision_threshold": 10000
        }
    }
}

FIELDS_TO_DELETE = ['@context', '@id', '@type', '@graph', 'title', 'filters', 'facets', 'sort', 'clear_filters', 'actions', 'columns']

# Coverage sum aggregation for data_matrix_aggregations. The Painless script
# source is request-invariant, so define it once at module scope rather than
# rebuilding the dict on every request. (Elasticsearch itself caches compiled
# scripts keyed by their source string, so identical sources reuse the same
# compiled script across requests.) The definition is deep-copied per request
# before being mutated/nested.
SUM_DATA_GENERATION_SUMMARY_AGGREGATION_DEFINITION = {
    "total_coverage": {
        "sum": {
            "script": {
                "source": """
                    if (doc['embedded.data_generation_summary.average_coverage.raw'].size() == 0) {
                        return 0;
                    } else {
                        return Double.parseDouble(doc['embedded.data_generation_summary.average_coverage.raw'].value);
                    }
                """
            }
        }
    }
}


# Buckets per page of a data_matrix_aggregations composite aggregation. Two of them share a request,
# which has to stay below Elasticsearch's default limit of 65,535 buckets.
COMPOSITE_PAGE_SIZE = 20000


def sort_like_nested_terms(records, fields):
    """
    Orders flat records the way nested Elasticsearch terms aggregations would: at each
    field in turn by descending file count, then by value.
    """
    paths = [tuple(record[field] for field in fields) for record in records]
    depths = range(1, len(fields) + 1)
    counts = Counter()
    for path, record in zip(paths, records):
        for depth in depths:
            counts[path[:depth]] += record['counts']['files']
    sort_keys = [[(-counts[path[:depth]], path[depth - 1]) for depth in depths] for path in paths]
    return [records[i] for i in sorted(range(len(records)), key=sort_keys.__getitem__)]


def includeme(config):
    config.add_route('date_histogram_aggregations', '/date_histogram_aggregations/')
    config.add_route('bar_plot_chart', '/bar_plot_aggregations/')
    config.add_route('data_matrix_aggregations', '/data_matrix_aggregations/')
    config.add_route('tissue_sample_aggregations', '/tissue_sample_aggregations/')
    config.scan(__name__)


@view_config(route_name='date_histogram_aggregations', request_method=['GET', 'POST'])
@debug_log
def date_histogram_aggregations(context, request):
    '''PREDEFINED aggregations which run against type=File'''

    # Defaults - may be overriden in URI params
    date_histogram_fields = [
        "file_status_tracking.status_tracking.uploading",
        "file_status_tracking.status_tracking.uploaded",
        "file_status_tracking.release_dates.initial_release",
    ]
    group_by_fields = [
        "data_generation_summary.submission_centers",
        "data_generation_summary.sequencing_center",
        "data_generation_summary.data_type",
        "data_generation_summary.data_category",
        "file_format.display_title",
        "data_generation_summary.assays",
        "data_generation_summary.sequencing_platforms",
        "dataset",
        "software.display_title",
    ]
    date_histogram_intervals = ["weekly"]

    # Mapping of 'date_histogram_interval' options we accept to ElasticSearch interval vocab term.
    interval_to_es_interval = {
        'hourly': 'hour',
        'daily': 'day',
        'weekly': 'week',
        'monthly': 'month',
        'yearly': 'year'
    }

    date_from, date_to = None, None
    try:
        json_body = request.json_body
        search_param_lists = json_body.get('search_query_params', {})
    except Exception:
        search_param_lists = request.GET.dict_of_lists()
        if 'group_by' in search_param_lists:
            group_by_fields = search_param_lists['group_by']
            del search_param_lists['group_by']  # We don't wanna use it as search filter.
            if len(group_by_fields) == 1 and group_by_fields[0] in ['None', 'null']:
                group_by_fields = None
        if 'date_histogram' in search_param_lists:
            date_histogram_fields = search_param_lists['date_histogram']
            del search_param_lists['date_histogram']  # We don't wanna use it as search filter.
        if 'date_histogram_interval' in search_param_lists:
            date_histogram_intervals = search_param_lists['date_histogram_interval']
            for interval in date_histogram_intervals:
                if interval not in interval_to_es_interval.keys():
                    raise IndexError('"{}" is not one of daily, weekly, monthly, or yearly.'.format(interval))
            del search_param_lists['date_histogram_interval']  # We don't wanna use it as search filter.
        if 'date_range' in search_param_lists and len(search_param_lists['date_range']) > 0:
            date_range = search_param_lists['date_range'][0]
            date_from, date_to = convert_date_range(date_range)
            for dh_field in date_histogram_fields:
                if date_from is not None:
                    search_param_lists['{}.from'.format(dh_field)] = date_from.strftime("%Y-%m-%d")
                if date_to is not None:
                    search_param_lists['{}.to'.format(dh_field)] = date_to.strftime("%Y-%m-%d")
            del search_param_lists['date_range']
        if not search_param_lists:
            search_param_lists = {}

    if 'type' in search_param_lists and ('SubmittedFile' in search_param_lists['type'] or 'File' in search_param_lists['type']):
        common_sub_agg = deepcopy(SUM_FILES_AGGREGATION_DEFINITION)

        # Add on file_size_volume
        for key_name in ['total_files']:
            common_sub_agg[key_name + "_volume"] = {
                "sum": {
                    "field": common_sub_agg[key_name]["cardinality"]["field"].replace('.accession.raw', '.file_size')
                }
            }

        if group_by_fields is not None:
            group_by_agg_dict = {
                group_by_field: {
                    "terms": {
                        "field": "embedded." + group_by_field + ".raw",
                        "missing": TERM_NAME_FOR_NO_VALUE,
                        "size": 30
                    },
                    "aggs": common_sub_agg
                }
                for group_by_field in group_by_fields if group_by_field is not None
            }
            histogram_sub_aggs = dict(common_sub_agg, **group_by_agg_dict)
        else:
            histogram_sub_aggs = common_sub_agg

    else:
        if group_by_fields is not None:
            # Do simple date_histogram group_by sub agg, unless is set to 'None'
            histogram_sub_aggs = {
                group_by_field: {
                    "terms": {
                        "field": "embedded." + group_by_field + ".raw",
                        "missing": TERM_NAME_FOR_NO_VALUE,
                        "size": 30
                    }
                }
                for group_by_field in group_by_fields if group_by_field is not None
            }
        else:
            histogram_sub_aggs = None

    # Create an agg item for each interval in `date_histogram_intervals` x each date field in `date_histogram_fields`
    # TODO: Figure out if we want to align these up instead of do each combination.
    outer_date_histogram_agg = {}
    for interval in date_histogram_intervals:
        for dh_field in date_histogram_fields:
            date_histogram = {
                "field": "embedded." + dh_field,
                "interval": interval_to_es_interval[interval],
                "format": "yyyy-MM-dd"
            }
            outer_date_histogram_agg[interval + '_interval_' + dh_field] = {
                "date_histogram": date_histogram
            }
            if histogram_sub_aggs:
                outer_date_histogram_agg[interval + '_interval_' + dh_field]['aggs'] = histogram_sub_aggs

    search_param_lists['limit'] = search_param_lists['from'] = [0]
    # We discard the default File facets from this response (see FIELDS_TO_DELETE), so skip
    # computing them entirely. The custom date-histogram aggregations still run because
    # snovault gates them on size==0 (which limit=0 gives us), not on facets being present.
    search_param_lists['skip_default_facets'] = ['true']
    subreq = make_search_subreq(request, '{}?{}'.format('/search/', urlencode(search_param_lists, True)))
    search_result = perform_search_request(None, subreq, custom_aggregations=outer_date_histogram_agg)

    # remove unnecessary fields from result
    for field_to_delete in FIELDS_TO_DELETE:
        if search_result.get(field_to_delete) is None:
            continue
        del search_result[field_to_delete]

    search_result['from_date'] = date_from.strftime("%Y-%m-%d") if date_from is not None else None
    search_result['to_date'] = date_to.strftime("%Y-%m-%d") if date_to is not None else None
    search_result['interval'] = date_histogram_intervals

    return search_result


DATE_RANGE_PRESETS = {
    'all': lambda today: (datetime(2023, 1, 1), today),
    'thismonth': lambda today: (today.replace(day=1), today),
    'previousmonth': lambda today: (today.replace(day=1) - relativedelta(months=1), today.replace(day=1) - relativedelta(days=1)),
    'last3months': lambda today: (today.replace(day=1) - relativedelta(months=2), today),
    'last6months': lambda today: (today.replace(day=1) - relativedelta(months=5), today),
    'last12months': lambda today: (today.replace(day=1) - relativedelta(months=11), today),
    'thisyear': lambda today: (datetime(today.year, 1, 1), datetime(today.year, 12, 31)),
    'previousyear': lambda today: (datetime(today.year - 1, 1, 1), datetime(today.year - 1, 12, 31)),
}


def convert_date_range(date_range_str):
    data_range_split = date_range_str.split('|')
    preset = data_range_split[0]

    if preset not in DATE_RANGE_PRESETS and preset != 'custom':
        raise IndexError(f'"{preset}" is not one of {", ".join(DATE_RANGE_PRESETS.keys())} or custom.')

    today = datetime.today()
    date_from, date_to = None, None

    if preset in DATE_RANGE_PRESETS:
        date_from, date_to = DATE_RANGE_PRESETS[preset](today)
    elif preset == 'custom':
        if len(data_range_split) > 1 and data_range_split[1] and len(data_range_split[1]) == 10:
            date_from = datetime.strptime(data_range_split[1], '%Y-%m-%d')
        if len(data_range_split) > 2 and data_range_split[2] and len(data_range_split[2]) == 10:
            date_to = datetime.strptime(data_range_split[2], '%Y-%m-%d')

    return [date_from, date_to]


@view_config(route_name='bar_plot_chart', request_method=['GET', 'POST'])
@debug_log
def bar_plot_chart(context, request):

    MAX_BUCKET_COUNT = 30  # Max amount of bars or bar sections to return, excluding 'other'.
    TISSUE_FIELD = "sample_summary.tissues"
    TISSUE_CATEGORY_FIELD = "sample_summary.category"
    TISSUE_CATEGORY_AGG_NAME = "AGG_tissue_category"
    DEFAULT_BROWSE_PARAM_LISTS = {
        'type': ['File'],
        'sample_summary.studies': ['Production'],
        'status': ['released']
    }
    SUM_AGGREGATION_DEFINITION = {
        "total_donors": {
            "cardinality": {
                "field": "embedded.donors.display_title.raw",
                "precision_threshold": 10000
            }
        },
        "total_tissues": {
            "cardinality": {
                "field": "embedded.sample_summary.tissues.raw",
                "precision_threshold": 10000
            }
        },
        "total_assays": {
            "cardinality": {
                "field": "embedded.assays.display_title.raw",
                "precision_threshold": 10000
            }
        },
        "total_file_size": {
            "sum": {
                "field": "embedded.file_size"
            }
        },
        "all_donors_ids": {
            "terms": {
                "field": "embedded.donors.display_title.raw",
                "size": 10000,
                "order": { "_key": "asc" }
            }
        }
    }
    # Per-bucket aggregations only ever read `total_donors` and `all_donors_ids`
    # (see format_bucket_result); `total_tissues`/`total_assays`/`total_file_size`
    # are consumed only at the top-level total. Computing the full definition at
    # every bucket at every nesting depth wastes ES work, so nest this slim subset.
    PER_BUCKET_AGGREGATION_DEFINITION = {
        "total_donors": SUM_AGGREGATION_DEFINITION["total_donors"],
        "all_donors_ids": SUM_AGGREGATION_DEFINITION["all_donors_ids"],
    }

    isFileTypeSearch = False
    try:
        json_body = request.json_body
        search_param_lists = json_body.get('search_query_params', deepcopy(DEFAULT_BROWSE_PARAM_LISTS))
        fields_to_aggregate_for = json_body.get('fields_to_aggregate_for', request.params.getall('field'))
        include_meta_tissue_categories = json_body.get('include_meta_tissue_categories', False)

        if 'type' in search_param_lists and (
            (isinstance(search_param_lists['type'], list) and 'File' in search_param_lists['type'] and len(search_param_lists['type']) == 1) or
                (isinstance(search_param_lists['type'], str) and search_param_lists['type'] == 'File')):
            isFileTypeSearch = True
    except json.decoder.JSONDecodeError:
        search_param_lists = request.GET.dict_of_lists()
        fields_to_aggregate_for = request.params.getall('field')
        include_meta_tissue_categories = False

    if len(fields_to_aggregate_for) == 0:
        raise HTTPBadRequest(detail="No fields supplied to aggregate for.")

    primary_agg = {
        "field_0": {
            "terms": {
                "field": "embedded." + fields_to_aggregate_for[0] + '.raw',
                "missing": TERM_NAME_FOR_NO_VALUE,
                "size": MAX_BUCKET_COUNT
            },
            "aggs": deepcopy(PER_BUCKET_AGGREGATION_DEFINITION)
        }
    }

    primary_agg.update(deepcopy(SUM_AGGREGATION_DEFINITION))

    # Provide tissue -> category mapping metadata in this response (same request).
    if include_meta_tissue_categories and fields_to_aggregate_for[0] == TISSUE_FIELD:
        primary_agg["field_0"]["aggs"][TISSUE_CATEGORY_AGG_NAME] = {
            "terms": {
                "field": "embedded." + TISSUE_CATEGORY_FIELD + ".raw",
                "missing": TERM_NAME_FOR_NO_VALUE,
                "size": MAX_BUCKET_COUNT
            }
        }

    # Nest in additional fields, if any
    curr_field_aggs = primary_agg['field_0']['aggs']
    for field_index, field in enumerate(fields_to_aggregate_for):
        if field_index == 0:
            continue
        curr_field_aggs["field_" + str(field_index)] = {
            "terms": {
                "field": "embedded." + field + '.raw',
                "missing": TERM_NAME_FOR_NO_VALUE,
                "size": MAX_BUCKET_COUNT
            },
            "aggs": deepcopy(PER_BUCKET_AGGREGATION_DEFINITION)
        }
        curr_field_aggs = curr_field_aggs['field_' + str(field_index)]['aggs']

    search_param_lists['limit'] = search_param_lists['from'] = [0]
    # We discard the default File facets from this response (see FIELDS_TO_DELETE), so skip
    # computing them entirely. The custom bar-plot aggregations still run because snovault
    # gates them on size==0 (which limit=0 gives us), not on facets being present.
    search_param_lists['skip_default_facets'] = ['true']
    subreq = make_search_subreq(request, '{}?{}'.format('/search/', urlencode(search_param_lists, True)))
    search_result = perform_search_request(None, subreq, custom_aggregations=primary_agg)

    for field_to_delete in FIELDS_TO_DELETE:
        if search_result.get(field_to_delete) is None:
            continue
        del search_result[field_to_delete]

    ret_result = {  # We will fill up the "terms" here from our search_result buckets and then return this dictionary.
        "field": fields_to_aggregate_for[0],
        "terms": {},
        "total": {
            "doc_count": search_result['total'],
            "files": search_result['total'] if isFileTypeSearch else 0,
            "donors": search_result['aggregations']['total_donors']['value'],
            "assays": search_result['aggregations']['total_assays']['value'],
            "tissues": search_result['aggregations']['total_tissues']['value'],
            "file_size": search_result['aggregations']['total_file_size']['value'],
            "all_donors_ids": [b["key"] for b in search_result["aggregations"]["all_donors_ids"]["buckets"]]
        },
        "other_doc_count": search_result['aggregations']['field_0'].get('sum_other_doc_count', 0),
        "time_generated": str(datetime.utcnow()),
        "meta": {}
    }

    def format_bucket_result(bucket_result, returned_buckets, curr_field_depth=0):

        # Each bucket carries its own nested `all_donors_ids` sub-aggregation, so
        # the list is extracted once per bucket here (it is not shared across
        # recursion levels and cannot be cached/reused between buckets).
        doc_count = int(bucket_result['doc_count'])
        curr_bucket_totals = {
            'doc_count': doc_count,
            "files": doc_count if isFileTypeSearch else 0,
            'donors': int(bucket_result['total_donors']['value']),
            'all_donors_ids': [b['key'] for b in bucket_result['all_donors_ids']['buckets']]
        }

        next_field_name = None
        if len(fields_to_aggregate_for) > curr_field_depth + 1:  # More fields agg results to add
            next_field_name = fields_to_aggregate_for[curr_field_depth + 1]
            returned_buckets[bucket_result['key']] = {
                "term": bucket_result['key'],
                "field": next_field_name,
                "total": curr_bucket_totals,
                "terms": {},
                "other_doc_count": bucket_result['field_' + str(curr_field_depth + 1)].get('sum_other_doc_count', 0),
            }
            for bucket in bucket_result['field_' + str(curr_field_depth + 1)]['buckets']:
                format_bucket_result(bucket, returned_buckets[bucket_result['key']]['terms'], curr_field_depth + 1)

        else:
            # Terminal field aggregation -- return just totals, nothing else.
            returned_buckets[bucket_result['key']] = curr_bucket_totals

    # Single pass over the top-level buckets: format each bucket and, when
    # requested, extract tissue -> category mappings in the same traversal
    # instead of iterating the bucket list a second time.
    collect_tissue_categories = (
        include_meta_tissue_categories and fields_to_aggregate_for[0] == TISSUE_FIELD
    )
    tissue_category_by_term = {}
    tissue_category_counts_by_term = {}

    for bucket in search_result['aggregations']['field_0']['buckets']:
        format_bucket_result(bucket, ret_result['terms'], 0)

        if not collect_tissue_categories:
            continue
        category_buckets = bucket.get(TISSUE_CATEGORY_AGG_NAME, {}).get('buckets', [])
        if len(category_buckets) == 0:
            continue
        counts_by_category = {}
        best_category = None
        best_count = -1
        for category_bucket in category_buckets:
            category = category_bucket.get('key')
            count = int(category_bucket.get('doc_count', 0))
            if category is None:
                continue
            counts_by_category[category] = count
            if count > best_count:
                best_count = count
                best_category = category
        if len(counts_by_category) > 0:
            tissue_category_counts_by_term[bucket['key']] = counts_by_category
        if best_category is not None:
            tissue_category_by_term[bucket['key']] = best_category

    if collect_tissue_categories:
        ret_result["meta"]["tissue_category_by_term"] = tissue_category_by_term
        ret_result["meta"]["tissue_category_counts_by_term"] = tissue_category_counts_by_term

    return ret_result


@view_config(route_name='data_matrix_aggregations', request_method=['POST'])
@debug_log
def data_matrix_aggregations(context, request):

    # Max terms returned per aggregation bucket, applied at every nesting level. Must stay
    # above the largest possible per-bucket cardinality or the lowest doc_count buckets get
    # silently dropped; callers with higher-cardinality fields can opt in via `max_bucket_count`.
    DEFAULT_MAX_BUCKET_COUNT = 200
    # Hard ceiling regardless of what a caller requests -- each nesting level multiplies bucket
    # count, so an unbounded value could let row x column reach this squared.
    MAX_BUCKET_COUNT_CEILING = 5000
    DEFAULT_SEARCH_PARAM_LISTS = {'type': ['File']}
    DEFAULT_VALUE_DELIMITER = ' '
    # Set of field names whose array values should be concatenated into a single key during data matrix aggregation (e.g., {'data_type'}).
    # Used to determine which fields require special handling for array concatenation in Elasticsearch aggregations.
    ARRAY_FIELDS_TO_JOIN = {
        'data_type'
    }
    EXTRA_TOTAL_AGGREGATIONS = [
        { 'aggregation_field': 'donors.external_id', 'result_field': 'donors' }
    ]

    try:
        json_body = request.json_body
        search_param_lists = json_body.get('search_query_params', deepcopy(DEFAULT_SEARCH_PARAM_LISTS))
        column_agg_fields_orig = json_body.get('column_agg_fields')
        # always make column_agg_fields_orig a list
        if isinstance(column_agg_fields_orig, str):
            column_agg_fields_orig = [column_agg_fields_orig]
        row_agg_fields_orig = json_body.get('row_agg_fields')
        flatten_values = json_body.get('flatten_values', False)
        value_delimiter = json_body.get('value_delimiter', DEFAULT_VALUE_DELIMITER)
        MAX_BUCKET_COUNT = min(
            int(json_body.get('max_bucket_count', DEFAULT_MAX_BUCKET_COUNT)),
            MAX_BUCKET_COUNT_CEILING
        )
    except json.decoder.JSONDecodeError:
        raise HTTPBadRequest(detail="No fields supplied to aggregate for.")

    if column_agg_fields_orig is None or len(column_agg_fields_orig) == 0 or row_agg_fields_orig is None or len(row_agg_fields_orig) == 0:
        raise HTTPBadRequest(detail="No fields supplied to aggregate for.")

    # SUM_DATA_GENERATION_SUMMARY_AGGREGATION_DEFINITION and EXTRA_TOTAL_AGGREGATIONS
    # (donors.external_id) are File-only fields; guarded behind is_file_type_search
    # (mirrors bar_plot_chart's own isFileTypeSearch) so a non-File search doesn't
    # inherit fields that don't exist on that type.
    search_type = search_param_lists.get('type')
    is_file_type_search = (
        (isinstance(search_type, list) and 'File' in search_type and len(search_type) == 1) or
        (isinstance(search_type, str) and search_type == 'File')
    )

    def flatten(items):
        for item in items:
            if isinstance(item, str):
                yield item
            elif isinstance(item, list):
                yield from flatten(item)

    # 1. flatten if any composite keys exists: ["row1", ["row2-1", "row2-2"], "row3"] --> ["row1", "row2-1", "row2-2", "row3"]
    row_agg_fields = list(flatten(row_agg_fields_orig))
    if flatten_values:
        # Flattened records are keyed by field name, so a repeated field adds nothing to the
        # response while multiplying the number of Elasticsearch buckets.
        row_agg_fields = list(dict.fromkeys(row_agg_fields))

    # 2. get the first column_agg_fields and use it as the primary field for the aggregation
    column_agg_fields = column_agg_fields_orig[:1]

    # 3. insert the remaining column_agg_fields into the row_agg_fields
    remaining_columns = column_agg_fields_orig[1:]
    row_agg_fields = remaining_columns + row_agg_fields
    row_totals_es_agg_start_index = len(remaining_columns)

    def is_array_concat_field(field):
        return isinstance(field, str) and field in ARRAY_FIELDS_TO_JOIN

    def get_es_key(field_or_field_list):
        """
        Returns 'script' if field_or_field_list is an array concat field or a
        list with more than one item; otherwise returns 'field'.
        """
        return "script" if (is_array_concat_field(field_or_field_list) or (isinstance(field_or_field_list, list) and len(field_or_field_list) > 1)) else "field"

    def get_es_value(field_or_field_list):
        """
        Returns an Elasticsearch field value or script for the given field or
        list of fields. If multiple fields are provided, returns a script to
        concatenate their values. If the field requires array concatenation,
        returns a script to join sorted values. Otherwise, returns the raw field
        path.
        """
        if isinstance(field_or_field_list, list) and len(field_or_field_list) > 1:
            # If any part of a composite key is missing, bucket under "No value"
            # so those documents are not dropped from aggregations.
            source_parts = []
            value_parts = []
            for idx, field in enumerate(field_or_field_list):
                value_var = f"v{idx}"
                source_parts.append(f"def {value_var} = doc['embedded.{field}.raw'];")
                source_parts.append(f"if ({value_var} == null || {value_var}.size() == 0) {{ return params.missing; }}")
                value_parts.append(f"{value_var}.value")
            source_parts.append("return " + " + params.sep + ".join(value_parts) + ";")
            return {
                "source": "".join(source_parts),
                "lang": "painless",
                "params": {
                    "missing": TERM_NAME_FOR_NO_VALUE,
                    "sep": value_delimiter
                }
            }
        if is_array_concat_field(field_or_field_list):
            field = field_or_field_list
            return {
                "source": (
                    "def values = doc['embedded." + field + ".raw'];"
                    "if (values == null || values.size() == 0) { return params.missing; }"
                    "def sorted = new ArrayList(values);"
                    "Collections.sort(sorted);"
                    "return String.join(params.sep, sorted);"
                ),
                "lang": "painless",
                "params": {
                    "missing": TERM_NAME_FOR_NO_VALUE,
                    "sep": ' | '
                }
            }
        return "embedded." + (field_or_field_list[0] if isinstance(field_or_field_list, list) else field_or_field_list) + '.raw'

    def build_extra_total_aggs():
        extra_aggs = {}
        for extra_agg in EXTRA_TOTAL_AGGREGATIONS:
            aggregation_field = extra_agg.get('aggregation_field')
            result_field = extra_agg.get('result_field')
            if not aggregation_field or not result_field:
                continue
            extra_aggs[result_field] = {
                "cardinality": {
                    "field": f"embedded.{aggregation_field}.raw",
                    # Exact up to this many donors. Elasticsearch allocates memory for this precision
                    # in every bucket, and the default (3000) can trip its circuit breaker.
                    "precision_threshold": MAX_BUCKET_COUNT
                }
            }
        return extra_aggs

    extra_total_aggs = build_extra_total_aggs() if is_file_type_search else {}
    coverage_agg_def = (
        deepcopy(SUM_DATA_GENERATION_SUMMARY_AGGREGATION_DEFINITION) if is_file_type_search else {}
    )

    primary_agg = {
        "field_0": {
            "terms": {
                get_es_key(column_agg_fields): get_es_value(column_agg_fields),
                "missing": TERM_NAME_FOR_NO_VALUE,
                "size": MAX_BUCKET_COUNT
            },
            "aggs": deepcopy(coverage_agg_def)
        },
        "row_totals_0": {
            "terms": {
                get_es_key(row_agg_fields[row_totals_es_agg_start_index]): get_es_value(row_agg_fields[row_totals_es_agg_start_index]),
                "missing": TERM_NAME_FOR_NO_VALUE,
                "size": MAX_BUCKET_COUNT
            },
            "aggs": {}
        }
    }
    if extra_total_aggs:
        primary_agg["field_0"]["aggs"] = {
            **primary_agg["field_0"]["aggs"],
            **deepcopy(extra_total_aggs)
        }
        primary_agg["row_totals_0"]["aggs"] = {
            **primary_agg["row_totals_0"]["aggs"],
            **deepcopy(extra_total_aggs)
        }
        primary_agg.update(deepcopy(extra_total_aggs))

    def build_nested_aggs(primary_agg, agg_fields, base_aggregation_def, primary_field_prefix="field_0", field_prefix="field_"):
        """
        Dynamically builds nested Elasticsearch aggregations structure.

        Args:
            primary_agg (dict): Base aggregation dict with initial structure.
            row_agg_fields (list): List of fields to aggregate by.
            base_aggregation_def (dict): Template for nested aggregation (e.g., sum or metrics definition).
            primary_field_prefix (str): Key path in `primary_agg` to start from (default: "field_0").
            field_prefix (str): Prefix for dynamically generated field names (default: "field_").

        Returns:
            dict: Updated aggregation dictionary with nested fields.
        """
        curr_field_aggs = primary_agg[primary_field_prefix]['aggs']

        for field_index, field in enumerate(agg_fields):
            field_key = f"{field_prefix}{field_index + 1}"
            curr_field_aggs[field_key] = {
                "terms": {
                    get_es_key(field): get_es_value(field),
                    "missing": TERM_NAME_FOR_NO_VALUE,
                    "size": MAX_BUCKET_COUNT
                },
                "aggs": deepcopy(base_aggregation_def)
            }
            curr_field_aggs = curr_field_aggs[field_key]['aggs']

        return primary_agg

    # Nest in additional fields, if any
    base_aggregation_def = {
        **deepcopy(coverage_agg_def),
        **deepcopy(extra_total_aggs)
    }
    build_nested_aggs(primary_agg, row_agg_fields, base_aggregation_def, "field_0", "field_")
    # Column totals aggregation (use full column_agg_fields_orig for composite keys)
    primary_agg["column_totals"] = {
        "terms": {
            get_es_key(column_agg_fields_orig): get_es_value(column_agg_fields_orig),
            "missing": TERM_NAME_FOR_NO_VALUE,
            "size": MAX_BUCKET_COUNT
        },
        "aggs": deepcopy(base_aggregation_def)
    }
    # Nest row totals aggregation
    if len(row_agg_fields) > row_totals_es_agg_start_index + 1:
        build_nested_aggs(primary_agg, row_agg_fields[row_totals_es_agg_start_index + 1:], deepcopy(extra_total_aggs), "row_totals_0", "row_totals_")

    def build_flat_agg(fields, metrics, after=None):
        """
        One bucket per combination of field values. Unlike nested terms aggregations this has no
        intermediate buckets, which is what exceeds Elasticsearch's bucket limit as donors are added.
        """
        composite = {"size": COMPOSITE_PAGE_SIZE, "sources": []}
        for index, field in enumerate(fields):
            es_key = get_es_key(field)
            terms = {es_key: get_es_value(field)}
            if es_key == "field":
                terms["missing_bucket"] = True
            composite["sources"].append({str(index): {"terms": terms}})
        if after:
            composite["after"] = after
        return {"composite": composite, "aggs": deepcopy(metrics)}

    flat_aggs = {}
    if flatten_values:
        # name -> (fields, per-bucket metrics)
        flat_aggs = {
            "data": ([column_agg_fields, *row_agg_fields], base_aggregation_def),
            "row_totals": (row_agg_fields[row_totals_es_agg_start_index:], extra_total_aggs)
        }
        del primary_agg["field_0"], primary_agg["row_totals_0"]
        for name, (fields, metrics) in flat_aggs.items():
            primary_agg[name] = build_flat_agg(fields, metrics)

    search_param_lists['limit'] = search_param_lists['from'] = [0]

    def run_search(aggregations, params):
        subreq = make_search_subreq(request, '{}?{}'.format('/search/', urlencode(params, True)))
        return perform_search_request(None, subreq, custom_aggregations=aggregations)

    search_result = run_search(primary_agg, search_param_lists)
    facets = search_result.get('facets', [])
    filters = search_result.get('filters', [])

    for field_to_delete in FIELDS_TO_DELETE:
        if search_result.get(field_to_delete) is None:
            continue
        del search_result[field_to_delete]

    def collect_facet_terms(search_facets):
        facet_terms = {}
        for facet in search_facets:
            field = facet.get('field')
            if not field:
                continue
            terms = facet.get('terms', [])
            facet_terms[field] = [term.get('key') for term in terms if term.get('key') is not None]
        return facet_terms

    facet_terms = collect_facet_terms(facets)

    ret_result = {  # We will fill up the "terms" here from our search_result buckets and then return this dictionary.
        "field": column_agg_fields[0] if isinstance(column_agg_fields, list) else column_agg_fields,
        "terms": {},
        "counts": {
            "files": search_result['total']
        },
        "row_total_field": row_agg_fields[row_totals_es_agg_start_index],
        "row_total_terms": {},
        "facet_terms": facet_terms,
        "facets": facets,
        "filters": filters,
        "other_doc_count": search_result['aggregations'].get('field_0', {}).get('sum_other_doc_count', 0),
        "time_generated": str(datetime.utcnow())
    }
    for extra_agg in EXTRA_TOTAL_AGGREGATIONS:
        result_field = extra_agg.get('result_field')
        if not result_field:
            continue
        extra_total = search_result['aggregations'].get(result_field)
        if extra_total and 'value' in extra_total:
            ret_result["counts"][result_field] = int(extra_total['value'])

    # Derive the extra-total result field names once, rather than re-scanning
    # EXTRA_TOTAL_AGGREGATIONS (and re-checking each entry) for every bucket.
    extra_result_fields = [
        extra_agg['result_field']
        for extra_agg in EXTRA_TOTAL_AGGREGATIONS
        if extra_agg.get('result_field')
    ]

    def extract_bucket_counts(bucket_result):
        total_coverage = bucket_result.get('total_coverage')
        counts = {
            'files': int(bucket_result['doc_count']),
            'total_coverage': total_coverage['value'] if total_coverage else 0
        }
        for result_field in extra_result_fields:
            extra_total = bucket_result.get(result_field)
            if extra_total and 'value' in extra_total:
                counts[result_field] = int(extra_total['value'])
        return counts

    def format_bucket_result(bucket_result, returned_buckets, curr_field_depth=0, field_key="field", terms_key="terms", field_prefix="field_", agg_fields=row_agg_fields):
        """
        Formats a nested aggregation result (bucket_result) into a structured
        dictionary (returned_buckets), recursively processing aggregation fields
        and collecting totals for each bucket. Used for hierarchical data
        aggregation, such as Elasticsearch-style bucket results.
        """

        curr_bucket_counts = extract_bucket_counts(bucket_result)
        key = bucket_result['key']

        if len(agg_fields) > curr_field_depth:  # More fields agg results to add
            next_field_name = agg_fields[curr_field_depth]
            nested = bucket_result[field_prefix + str(curr_field_depth + 1)]
            entry = {
                "term": key,
                field_key: next_field_name[0] if isinstance(next_field_name, list) else next_field_name,
                "counts": curr_bucket_counts,
                terms_key: {},
                "other_doc_count": nested.get('sum_other_doc_count', 0),
            }
            returned_buckets[key] = entry
            nested_terms = entry[terms_key]
            for bucket in nested['buckets']:
                format_bucket_result(bucket, nested_terms, curr_field_depth + 1, field_key, terms_key, field_prefix, agg_fields)

        else:
            # Terminal field aggregation -- return just totals, nothing else.
            returned_buckets[key] = {
                "counts": curr_bucket_counts
            }

    for bucket in search_result['aggregations'].get('field_0', {}).get('buckets', []):
        format_bucket_result(bucket, ret_result['terms'], 0)
    for bucket in search_result['aggregations'].get('row_totals_0', {}).get('buckets', []):
        format_bucket_result(bucket, ret_result['row_total_terms'], 0, "row_total_field", "row_total_terms", "row_totals_", row_agg_fields[row_totals_es_agg_start_index + 1:])

    column_totals = []
    column_totals_buckets = search_result['aggregations'].get('column_totals', {}).get('buckets')
    if not column_totals_buckets:
        column_totals_buckets = search_result['aggregations'].get('field_0', {}).get('buckets', [])
    for bucket in column_totals_buckets:
        column_totals.append({
            (column_agg_fields_orig[0] if isinstance(column_agg_fields_orig, list) else column_agg_fields_orig): bucket['key'],
            "counts": extract_bucket_counts(bucket)
        })

    def collect_flat_records(name):
        """Reads every page of a flat aggregation into [{field: value, ..., "counts": {...}}]."""
        fields, metrics = flat_aggs[name]
        page = search_result['aggregations'][name]
        buckets = list(page['buckets'])
        follow_up_params = {
            **{key: value for key, value in search_param_lists.items() if key != 'additional_facet'},
            'skip_default_facets': ['true']
        }
        while len(page['buckets']) == COMPOSITE_PAGE_SIZE:
            next_page_agg = {name: build_flat_agg(fields, metrics, after=page['after_key'])}
            page = run_search(next_page_agg, follow_up_params)['aggregations'][name]
            buckets.extend(page['buckets'])

        field_names = [field[0] if isinstance(field, list) else field for field in fields]
        records = []
        for bucket in buckets:
            values = [bucket['key'][str(index)] for index in range(len(field_names))]
            record = {
                field: TERM_NAME_FOR_NO_VALUE if value is None else value
                for field, value in zip(field_names, values)
            }
            record["counts"] = extract_bucket_counts(bucket)
            records.append(record)
        return sort_like_nested_terms(records, list(dict.fromkeys(field_names)))

    if flatten_values:
        data = collect_flat_records("data")
        row_totals = collect_flat_records("row_totals")

        # Precompute which row fields are composite (list) keys once, rather than
        # re-testing isinstance() for every field of every item.
        composite_row_fields = [field for field in row_agg_fields_orig if isinstance(field, list)]
        column_is_composite = len(column_agg_fields_orig) > 1

        def make_composite(data_array, skip_column_agg=False):
            """
            Aggregates specified fields in each item of data_array by joining their
            values with a delimiter, optionally skipping column-based aggregation if
            skip_column_agg is True. Modifies data_array in place.
            """
            if column_is_composite and not skip_column_agg:
                for item in data_array:
                    if all(field in item for field in column_agg_fields_orig):
                        item[column_agg_fields_orig[0]] = value_delimiter.join(
                            item[field] for field in column_agg_fields_orig
                        )
            if composite_row_fields:
                for item in data_array:
                    for agg_field in composite_row_fields:
                        if all(field in item for field in agg_field):
                            item[agg_field[0]] = value_delimiter.join(
                                item[field] for field in agg_field
                            )
        
        make_composite(data)
        make_composite(row_totals, True)

        ret_result = {
            "column_agg_fields": column_agg_fields_orig,
            "row_agg_fields": row_agg_fields_orig,
            "data": data,
            "row_totals": row_totals,
            "column_totals": column_totals,
            "counts": ret_result["counts"],
            "facet_terms": ret_result["facet_terms"],
            "facets": ret_result["facets"],
            "filters": ret_result["filters"],
            "time_generated": ret_result["time_generated"],
            "flatten_values": True,
            "value_delimiter": value_delimiter,
            "search_params": search_param_lists
        }    

    else:
        ret_result["column_totals"] = column_totals

    return ret_result


# --- TissueSample counts, one per physical aliquot ---------------------------
#
# A Frozen tissue aliquot is cut into several Core TissueSamples, and a GCC
# files its own record of each core it receives (same external_id), so a
# record count overstates Frozen against Fixed (one record per aliquot). These
# scripts count samples per *aliquot* instead -- kit id + 3-digit aliquot
# number off the external_id ("SMHT001-3AL-001" for "SMHT001-3AL-001B2") --
# without a stored field for it. Plain string handling, no regex: Painless
# regexes can be disabled per cluster.
TISSUE_SAMPLE_ALIQUOT_KEY_SCRIPT = """
    def ids = doc['embedded.external_id.raw'];
    if (ids.size() == 0) { return null; }
    String s = ids.value;
    int i = s.lastIndexOf('-');
    if (i < 0) { return s; }
    String tail = s.substring(i + 1);
    if (tail.length() < 3 || !Character.isDigit(tail.charAt(0))
            || !Character.isDigit(tail.charAt(1)) || !Character.isDigit(tail.charAt(2))) {
        return s;
    }
    if (tail.length() == 3) { return s; }
    if (tail.length() == 5 && tail.charAt(3) >= (char) 'A' && tail.charAt(3) <= (char) 'F'
            && tail.charAt(4) >= (char) '1' && tail.charAt(4) <= (char) '6') {
        return s.substring(0, i + 4);
    }
    return s;
"""

# "Sample type" as Browse by Tissue charts it: the sample's own
# preservation_type, except that every sample of a Fresh tissue (Buccal
# Swab, Fibroblast, ...) is "Fresh" -- those are mostly recorded as Frozen
# themselves (see viz/BarPlot/tissue-histology-samples.js).
TISSUE_SAMPLE_TYPE_SCRIPT = """
    for (def value : doc['embedded.sample_sources.preservation_type.raw']) {
        if (value == 'Fresh') { return 'Fresh'; }
    }
    def own = doc['embedded.preservation_type.raw'];
    return own.size() == 0 ? null : own.value;
"""

# `only_with_pathology_reports`: Browse by Tissue's Cohort View chart counts
# only samples with histology images and/or pathology reports (a
# HistologyImage always links a report) -- a Fixed sample's own reports, or a
# Frozen sample's reports of the Fixed sample cut from the same tissue block
# -- plus, per request, every sample of a Fresh tissue, whose protocols have
# no Fixed counterpart to link. Snovault filters can't OR fields, so this is
# a filter aggregation around the rest.
TISSUE_SAMPLE_WITH_PATHOLOGY_FILTER = {
    "bool": {
        "should": [
            {"exists": {"field": "embedded.pathology_reports.accession.raw"}},
            {"exists": {"field": "embedded.associated_pathology_reports.pathology_reports.accession.raw"}},
            {"term": {"embedded.sample_sources.preservation_type.raw": "Fresh"}},
        ],
        "minimum_should_match": 1,
    }
}

# Pseudo field name callers pass to group by TISSUE_SAMPLE_TYPE_SCRIPT.
TISSUE_SAMPLE_TYPE_AGG_FIELD = 'sample_type'
TISSUE_SAMPLE_AGG_MAX_BUCKETS = 200
# Cardinality is exact below this (OpenSearch's maximum).
TISSUE_SAMPLE_CARDINALITY_PRECISION = 40000


def _tissue_sample_bucket_aggs():
    return {
        "samples": {
            "cardinality": {
                "script": {"source": TISSUE_SAMPLE_ALIQUOT_KEY_SCRIPT},
                "precision_threshold": TISSUE_SAMPLE_CARDINALITY_PRECISION,
            }
        },
        "donors": {
            "terms": {
                "field": "embedded.sample_sources.donor.display_title.raw",
                "size": 10000,
                "order": {"_key": "asc"},
            }
        },
        # A Fixed sample's own reports -- the chart's popovers count these and
        # their histology images.
        "pathology_reports": {
            "terms": {"field": "embedded.pathology_reports.uuid.raw", "size": 10000}
        },
    }


def _tissue_sample_terms_agg(field):
    if field == TISSUE_SAMPLE_TYPE_AGG_FIELD:
        terms = {"script": {"source": TISSUE_SAMPLE_TYPE_SCRIPT}}
    else:
        terms = {"field": "embedded." + field + ".raw", "missing": TERM_NAME_FOR_NO_VALUE}
    terms["size"] = TISSUE_SAMPLE_AGG_MAX_BUCKETS
    return {"terms": terms}


def _format_tissue_sample_bucket(bucket):
    donor_ids = [b["key"] for b in bucket["donors"]["buckets"]]
    return {
        "doc_count": int(bucket.get("doc_count", 0)),
        "samples": int(bucket["samples"]["value"]),
        "donors": len(donor_ids),
        "all_donors_ids": donor_ids,
        "pathology_report_uuids": [b["key"] for b in bucket["pathology_reports"]["buckets"]],
    }


@view_config(route_name='tissue_sample_aggregations', request_method=['POST'])
@debug_log
def tissue_sample_aggregations(context, request):
    """TissueSample counts by up to 2 fields, one sample per physical aliquot.

    Body: `search_query_params` (a TissueSample search's filters -- the type is
    always TissueSample) and `fields_to_aggregate_for` ([field] or [field,
    group field]; "sample_type" groups by TISSUE_SAMPLE_TYPE_SCRIPT), plus an
    optional `only_with_pathology_reports` (see TISSUE_SAMPLE_WITH_PATHOLOGY_FILTER).
    Runs as a normal search, so each viewer only counts what they are allowed
    to see.

    Returns {field, group_field, total, terms}: each count has `samples`
    (distinct aliquots), `donors`/`all_donors_ids` and the samples' own
    `pathology_report_uuids`; a term grouped by a 2nd field also has `terms`.
    """
    try:
        json_body = request.json_body
    except json.decoder.JSONDecodeError:
        raise HTTPBadRequest(detail="Expected a JSON body.")
    search_param_lists = deepcopy(json_body.get('search_query_params') or {})
    fields = json_body.get('fields_to_aggregate_for') or []
    if isinstance(fields, str):
        fields = [fields]
    if not 1 <= len(fields) <= 2:
        raise HTTPBadRequest(detail="fields_to_aggregate_for takes 1 or 2 fields.")

    bucket_aggs = _tissue_sample_bucket_aggs()
    field_agg = _tissue_sample_terms_agg(fields[0])
    field_agg["aggs"] = deepcopy(bucket_aggs)
    if len(fields) == 2:
        group_agg = _tissue_sample_terms_agg(fields[1])
        group_agg["aggs"] = deepcopy(bucket_aggs)
        field_agg["aggs"]["group"] = group_agg
    aggregations = {"field_0": field_agg}
    aggregations.update(deepcopy(bucket_aggs))
    only_with_pathology_reports = bool(json_body.get('only_with_pathology_reports', False))
    if only_with_pathology_reports:
        aggregations = {
            "scope": {"filter": deepcopy(TISSUE_SAMPLE_WITH_PATHOLOGY_FILTER), "aggs": aggregations}
        }

    search_param_lists['type'] = ['TissueSample']
    search_param_lists['limit'] = search_param_lists['from'] = [0]
    search_param_lists['skip_default_facets'] = ['true']
    subreq = make_search_subreq(request, '{}?{}'.format('/search/', urlencode(search_param_lists, True)))
    search_result = perform_search_request(None, subreq, custom_aggregations=aggregations)
    result_aggs = search_result.get('aggregations') or {}
    total_doc_count = search_result.get('total', 0)
    if only_with_pathology_reports:
        result_aggs = result_aggs.get('scope') or {}
        total_doc_count = result_aggs.get('doc_count', 0)

    terms = {}
    for bucket in result_aggs.get('field_0', {}).get('buckets', []):
        if len(fields) == 2:
            terms[bucket['key']] = {
                "term": bucket['key'],
                "field": fields[1],
                "total": _format_tissue_sample_bucket(bucket),
                "terms": {
                    group['key']: _format_tissue_sample_bucket(group)
                    for group in bucket['group']['buckets']
                },
            }
        else:
            terms[bucket['key']] = _format_tissue_sample_bucket(bucket)

    total = (
        _format_tissue_sample_bucket(dict(result_aggs, doc_count=total_doc_count))
        if 'samples' in result_aggs
        else {"doc_count": 0, "samples": 0, "donors": 0, "all_donors_ids": [], "pathology_report_uuids": []}
    )
    return {
        "field": fields[0],
        "group_field": fields[1] if len(fields) == 2 else None,
        "total": total,
        "terms": terms,
        "time_generated": str(datetime.utcnow()),
    }
