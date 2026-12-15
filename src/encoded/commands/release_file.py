import argparse
import pprint
from collections import Counter
from dataclasses import dataclass
from functools import cached_property, partial
from typing import Callable, Dict, List, Any, Set

from dcicutils import ff_utils  # noqa
from dcicutils.creds_utils import SMaHTKeyManager  # noqa

from encoded.commands import create_annotated_filenames as caf
from encoded.commands.utils import get_auth_key
from encoded.item_utils import (
    analyte as analyte_utils,
    cell_culture_mixture as cell_culture_mixture_utils,
    cell_line as cell_line_utils,
    donor as donor_utils,
    file as file_utils,
    file_set as file_set_utils,
    item as item_utils,
    library as library_utils,
    medical_history as medical_history_utils,
    meta_workflow_run as meta_workflow_run_utils,
    output_file as output_file_utils,
    protected_donor as protected_donor_utils,
    quality_metric as quality_metric_utils,
    sample as sample_utils,
    sample_source as sample_source_utils,
    submitted_file as submitted_file_utils,
    tissue as tissue_utils,
    supplementary_file as supp_file_utils,
    external_output_file as eof_utils
)
from encoded.item_utils.constants import (
    file as file_constants,
    item as item_constants,
)
from encoded.item_utils.utils import RequestHandler
from encoded.server_defaults import ACCESSION_PREFIX

pp = pprint.PrettyPrinter(indent=2)

##################################################################
##################################################################
##
##  The file release will do the following updates to the metadata
##  - Set file status to `open`,`open-early`,`open-network`,
##    `protected`,`protected-early`,`protected-network`, depending on
##    the access status of the dataset (protected vs. open) and the release mode
##    (`public` vs. `early-access` vs. `network`).
##  - Associated final output files will get the same status as the main file
##  - Associate the file with the fileset that the corresponding
##    submitted files are in
##  - Adds `dataset` and `access_status` to the file
##  - Set the associated QualityMetrics item and the metrics.zip
##    file to the same status as the main file
##  - All other associated metadata is set to `open-early` or `open` depending
##    on whether the release is an early-access release or not. This currently
##    includes FileSet, Sequencing, Library, LibraryPreparation, Assay,
##    Analyte, AnalytePreparation, PreparationKit, Treatment, Sample,
##    SampleSource, CellCulture, CellLine, Tissue, TissueSample, Donor
##  - All other protected associated metadata is set to `protected-early`
##    or `protected` depending on whether the release is an early-access release or not.
##    This currently includes ProtectedDonor, Demographic, DeathCircumstances
##    FamilyHistory, TissueCollection, MedicalHistory, Diagnosis, Exposure,
##    MedicalTreatment
##  - With `--archive`, and when the file to release is a final output BAM or CRAM,
##    the source files of its FileSet(s) are archived, i.e. they get
##    `s3_lifecycle_category` set to `long_term_archive`. This includes the submitted
##    UnalignedReads, the submitted CRAMs and the FASTQs that were generated from
##    those CRAMs. Files that already have an `s3_lifecycle_category` are not touched.
##
##################################################################
##################################################################


@dataclass(frozen=True)
class AnnotatedFilenameInfo:
    filename: str
    patch_dict: Dict[str, Any]


# dataset is required but comes in through input args for now
REQUIRED_FILE_PROPS = [file_constants.SEQUENCING_CENTER, "release_tracker_description", "release_tracker_title"]
# This lists the MWFs that need to have run in addition to the regular Alignment and QC run
SAMPLE_IDENTITY_CHECK = "sample_identity_check"
REQUIRED_ADDITIONAL_QC_RUNS = [SAMPLE_IDENTITY_CHECK]
EXCLUDED_ASSAYS_FROM_SAMPLE_IDENTITY_CHECK = ["bulk_mas_iso_seq"]

MODE_EARLY_ACCESS = "early-access"
MODE_PUBLIC = "public"
MODE_NETWORK = "network"

# Studies
BENCHMARKING = "Benchmarking"
PRODUCTION = "Production"

# Metaworkflows that requrie special handling
MWF_RNA_SEQ = "RNA-seq_bulk_short_reads_GRCh38"
MWF_KINNEX = "RNA-seq_kinnex_long_reads_GRCh38"

# Release types
EXTERNAL_OUTPUT_FILE_RELEASE = "ExternalOutputFileRelease"
ANALYSIS_RUN_FILE_RELEASE = "AnalysisRunFileRelease"
FILESET_FILE_RELEASE = "FilesetFileRelease"

# The S3 lifecycle category that files are archived with
LONG_TERM_ARCHIVE = file_constants.S3_LIFECYCLE_CATEGORY_LONG_TERM_ARCHIVE


class FileRelease:

    TISSUE = "tissue"

    def __init__(
        self,
        auth_key: dict,
        file_identifier: str,
        mode: str = MODE_EARLY_ACCESS,
        verbose: bool = True,
        archive_files: bool = False,
    ):
        self.key = auth_key
        self.request_handler = self.get_request_handler()
        self.request_handler_embedded = self.get_request_handler_embedded()
        self.file = self.get_metadata_embedded(file_identifier)
        self.file_accession = item_utils.get_accession(self.file)
        self.output_meta_workflow_run = self.get_output_meta_workflow_run()
        self.release_type = self.get_release_type()
        self.patch_infos = []
        self.patch_infos_minimal = []
        self.patch_dicts = []
        self.warnings = []
        self.verbose = verbose
        self.mode = mode
        self.archive_files = archive_files
        self.target_file_status = None

    @cached_property
    def file_sets(self) -> List[dict]:
        return self.get_file_sets_from_file()

    @cached_property
    def donor_specific_assembly(self) -> List[dict]:
        return self.get_items([supp_file_utils.get_donor_specific_assembly(self.file)])

    @cached_property
    def analysis_run(self) -> dict:
        return self.get_analysis_run_from_file()

    @cached_property
    def software(self) -> List[dict]:
        return self.get_items(file_utils.get_software(self.file))

    @cached_property
    def external_quality_metrics(self) -> List[dict]:
        return self.get_items(file_utils.get_external_quality_metrics(self.file))

    @cached_property
    def quality_metrics(self) -> List[dict]:
        quality_metrics = self.get_items(file_utils.get_quality_metrics(self.file))
        if (
            not quality_metrics
            and self.release_type == FILESET_FILE_RELEASE
            and not submitted_file_utils.is_submitted_file(self.file)
        ):
            self.add_warning(
                f"File {self.file_accession} does not have an associated QualityMetrics"
                " item."
            )
        return quality_metrics

    @cached_property
    def quality_metrics_zips(self) -> List[dict]:
        return self.get_quality_metrics_zip_files()

    @cached_property
    def libraries(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.file_sets, file_set_utils.get_libraries)
        )

    @cached_property
    def library_preparations(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.libraries, library_utils.get_library_preparation)
        )

    @cached_property
    def assays(self) -> List[dict]:
        return self.get_items(self.get_links(self.libraries, library_utils.get_assay))

    @cached_property
    def sequencings(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.file_sets, file_set_utils.get_sequencing)
        )

    @cached_property
    def analytes(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.libraries, library_utils.get_analytes)
        )

    @cached_property
    def analyte_preparations(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.analytes, analyte_utils.get_analyte_preparation)
        )

    @cached_property
    def preparation_kits(self) -> List[dict]:
        return list(
            self.get_items(
                self.get_links(self.analyte_preparations, item_utils.get_preparation_kits)
            ) +
            self.get_items(
                self.get_links(self.library_preparations, item_utils.get_preparation_kits)
            ) +
            self.get_items(
                self.get_links(self.sequencings, item_utils.get_preparation_kits)
            )
        )

    @cached_property
    def treatments(self) -> List[dict]:
        return list(
            self.get_items(
                self.get_links(self.analyte_preparations, item_utils.get_treatments)
            ) +
            self.get_items(
                self.get_links(self.library_preparations, item_utils.get_treatments)
            )
        )

    @cached_property
    def samples(self) -> List[dict]:
        return self.get_items(self.get_links(self.analytes, analyte_utils.get_samples))

    @cached_property
    def sample_sources(self) -> List[dict]:
        if eof_utils.is_external_output_file(self.file):
            return self.get_items(eof_utils.get_tissues(self.file))
        return self.get_items(
            self.get_links(self.samples, sample_utils.get_sample_sources)
        )

    @cached_property
    def cell_cultures_from_mixtures(self) -> List[dict]:
        mixtures = [
            sample_source
            for sample_source in self.sample_sources
            if cell_culture_mixture_utils.is_cell_culture_mixture(sample_source)
        ]
        cell_cultures = [
            culture
            for mixture in mixtures
            for culture in cell_culture_mixture_utils.get_cell_cultures(mixture)
        ]
        if cell_cultures:
            return self.get_items(cell_cultures)
        return []

    @cached_property
    def cell_lines(self) -> List[dict]:
        return self.get_items(
            self.get_links(
                self.sample_sources,
                partial(sample_source_utils.get_cell_lines, self.request_handler),
            )
        )

    @cached_property
    def donors(self) -> List[dict]:
        if self.release_type == ANALYSIS_RUN_FILE_RELEASE:
            donor_uuids = [
                donor["uuid"]
                for donor in self.analysis_run.get("donors", [])
            ]
            return self.get_items(donor_uuids)
        else:
            tissues = [
                sample_source
                for sample_source in self.sample_sources
                if tissue_utils.is_tissue(sample_source)
            ]
            return self.get_items(
                self.get_links(tissues, tissue_utils.get_donor)
                + self.get_links(self.cell_lines, cell_line_utils.get_donor)
            )

    @cached_property
    def protected_donors(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.donors, donor_utils.get_protected_donor)
        )

    @cached_property
    def study(self) -> str:
        studies = [d.get("study") for d in self.donors if d.get("study")]
        studies = list(set(studies))
        if len(studies) > 1:
            self.print_error_and_exit(
                f"Multiple studies found for file {self.file_accession}"
            )
        return studies[0] if studies else None

    @cached_property
    def tissues(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.donors, donor_utils.get_tissues)
        )

    @cached_property
    def tissue_samples(self) -> List[dict]:
        if not self.tissues:
            return []
        search_filter = "/search/?type=TissueSample&submission_centers.display_title=NDRI+TPC"
        for tissue in self.tissues:
            search_filter += f"&sample_sources.uuid={item_utils.get_uuid(tissue)}"
        return ff_utils.search_metadata(search_filter, key=self.key)

    @cached_property
    def files_to_archive(self) -> List[dict]:
        return self.get_files_to_archive()

    def get_files_to_archive(self) -> List[dict]:
        """Get the submitted files of the FileSet(s) that will be archived.

        These are the submitted unaligned reads FASTQs, the submitted CRAMs and the
        FASTQs that have been generated from those CRAMs (Broad). We only archive them
        when a final output BAM or CRAM is released, i.e. file that have been produced by us.
        """
        is_final_bam_or_cram = output_file_utils.is_final_output_bam(
            self.file
        ) or output_file_utils.is_final_output_cram(self.file)
        if not self.archive_files or not is_final_bam_or_cram or not self.file_sets:
            return []

        # Repeated file_sets.uuid parameters are OR'ed together. 
        # Currently this is just one FileSet.
        file_set_filter = "".join(
            f"&file_sets.uuid={item_utils.get_uuid(file_set)}"
            for file_set in self.file_sets
        )
        # Files that have already been released must not be archived
        uploaded = f"&{item_constants.STATUS}={item_constants.STATUS_UPLOADED}"
        search_filters = [
            # Submitted unaligned reads (FASTQ/unaligned BAM)
            f"/search/?type=UnalignedReads{uploaded}",
            # Submitted CRAMs from the Broad
            (
                f"/search/?type=SubmittedFile"
                f"&submission_centers.display_title=BROAD+GCC"
                f"&file_format.display_title={file_constants.FILE_FORMAT_CRAM}"
                f"{uploaded}"
            ),
            # FASTQs from the CRAM/BAM to FASTQ conversion. The output status
            # distinguishes them from the FASTQs that pipelines produce as
            # intermediates (which are not archived but deleted).
            (
                f"/search/?type=OutputFile"
                f"&file_format.display_title={file_constants.FILE_FORMAT_FASTQ_GZ}"
                f"&output_status={file_constants.OUTPUT_STATUS_FINAL_OUTPUT}"
                f"{uploaded}"
            ),
        ]

        files = []
        seen_uuids = set()
        for search_filter in search_filters:
            for file in ff_utils.search_metadata(
                f"{search_filter}{file_set_filter}", key=self.key
            ):
                uuid = item_utils.get_uuid(file)
                if uuid not in seen_uuids:
                    seen_uuids.add(uuid)
                    files.append(file)
        return files

    # Items that are associated with the Protected Donor
    @cached_property
    def demographics(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.protected_donors, protected_donor_utils.get_demographic)
        )

    @cached_property
    def death_circumstances(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.protected_donors, protected_donor_utils.get_death_circumstances)
        )

    @cached_property
    def family_histories(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.protected_donors, protected_donor_utils.get_family_history)
        )

    @cached_property
    def tissue_collections(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.protected_donors, protected_donor_utils.get_tissue_collection)
        )

    @cached_property
    def medical_histories(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.protected_donors, protected_donor_utils.get_medical_history)
        )

    @cached_property
    def diagnoses(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.medical_histories, medical_history_utils.get_diagnoses)
        )

    @cached_property
    def exposures(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.medical_histories, medical_history_utils.get_exposures)
        )

    @cached_property
    def medical_treatments(self) -> List[dict]:
        return self.get_items(
            self.get_links(self.medical_histories, medical_history_utils.get_medical_treatments)
        )

    def get_request_handler(self) -> RequestHandler:
        return RequestHandler(auth_key=self.key, frame="object", datastore="database")

    def get_request_handler_embedded(self) -> RequestHandler:
        return RequestHandler(auth_key=self.key, frame="embedded", datastore="database")

    def get_metadata(self, identifier: str) -> dict:
        return self.request_handler.get_item(identifier)

    def get_metadata_embedded(self, identifier: str) -> dict:
        return self.request_handler_embedded.get_item(identifier)

    def get_items(self, identifiers: List[str]) -> List[dict]:
        """Get metadata for a list of identifiers."""
        return self.request_handler.get_items(identifiers)

    def get_links(self, items: List[Dict[str, Any]], getter: Callable) -> List[str]:
        """Get links from a list of items using a getter function.

        Handle link as a string or a list of strings.
        """
        result = []
        for item in items:
            links = getter(item)
            if isinstance(links, str):
                result.append(links)
            elif isinstance(links, list):
                result.extend(links)
        return result

    def get_output_meta_workflow_run(self) -> dict:
        """Get the MetaWorkflowRun that generated the file to release

        Returns:
            dict: MetaWorkflowRun
        """
        if item_utils.get_type(self.file) != "OutputFile":
            return None
        search_filter = (
            f"/search/?type=MetaWorkflowRun&workflow_runs.output.file.uuid="
            f"{item_utils.get_uuid(self.file)}"
        )
        mwfrs = ff_utils.search_metadata(search_filter, key=self.key)
        if len(mwfrs) != 1:    
            self.print_error_and_exit(
                (
                    f"Expected exactly one associated MetaWorkflowRun, got"
                    f" {len(mwfrs)}: {search_filter} for file {self.file_accession}"
                )
            )
        return mwfrs[0]

    def get_all_output_files_from_mwfr(self, additional_filter) -> List[dict]:
        """Get all the output files from the MetaWorkflowRun that generated the file to release

        Returns:
            List[dict]: List of output files
        """
        if not self.output_meta_workflow_run:
            return []

        search_filter = (
            f"/search/?type=File&meta_workflow_run_outputs.uuid="
            f"{item_utils.get_uuid(self.output_meta_workflow_run)}"
        )
        if additional_filter:
            search_filter += f"&{additional_filter}"
        return ff_utils.search_metadata(search_filter, key=self.key)

    def get_release_type(self) -> str:
        if "ExternalOutputFile" in self.file.get("@type", []):
            return EXTERNAL_OUTPUT_FILE_RELEASE
        elif self.output_meta_workflow_run and self.output_meta_workflow_run.get(
            "analysis_runs"
        ):
            return ANALYSIS_RUN_FILE_RELEASE
        else:
            return FILESET_FILE_RELEASE

    def get_all_files_from_dsa(self, additional_filter) -> List[dict]:
        """Get all the supplementary files from a DSA.
        
        Returns:
            List[dict]: List of output files
        """
        search_filter = (
            f"/search/?type=SupplementaryFile&donor_specific_assembly.uuid="
            f"{item_utils.get_uuid(self.file['donor_specific_assembly'])}"
        )
        if additional_filter:
            search_filter += f"&{additional_filter}"
        return ff_utils.search_metadata(search_filter, key=self.key)

    def get_file_sets_from_file(self) -> List[dict]:
        if self.release_type == ANALYSIS_RUN_FILE_RELEASE:
            return []

        if file_sets := file_utils.get_file_sets(self.file):
            return [self.get_metadata(file_set) for file_set in file_sets]

        mwfr = self.output_meta_workflow_run
        if not mwfr:
            return []
        file_sets = meta_workflow_run_utils.get_file_sets(mwfr)
        # Might need to be more general in the future
        if len(file_sets) != 1:
            self.print_error_and_exit(
                f"Expected exactly one associated FileSet, got {len(file_sets)} from"
                f" MetaWorkflowRun {item_utils.get_accession(mwfr)} for file {self.file_accession}"
            )

        return [self.get_metadata(file_sets[0])]

    def get_analysis_run_from_file(self) -> List[dict]:
        if self.release_type != ANALYSIS_RUN_FILE_RELEASE:
            return []

        mwfr = self.output_meta_workflow_run
        if not mwfr:
            return []
        analysis_runs = meta_workflow_run_utils.get_analysis_runs(mwfr)
        # Might need to be more general in the future
        if len(analysis_runs) != 1:
            self.print_error_and_exit(
                f"Expected exactly one associated AnalysisRun, got {len(analysis_runs)} from"
                f" MetaWorkflowRun {item_utils.get_accession(mwfr)} for file {self.file_accession}"
            )

        return self.get_metadata_embedded(analysis_runs[0])

    def get_quality_metrics_zip_files(self) -> List[dict]:
        zip_files = []
        for quality_metric in self.quality_metrics:
            zip_accession = quality_metric_utils.get_zip_file_accession(quality_metric)
            if zip_accession.startswith(ACCESSION_PREFIX):
                zip_file = self.get_metadata(zip_accession)
                zip_files.append(zip_file)
            else:
                self.add_warning(
                    f"Could not find a metrics zip file for QualityMetric"
                    f" {item_utils.get_accession(quality_metric)}"
                )
        return zip_files

    def prepare_upstream_items(self) -> None:

        # Target status of associated open accessmetadata (except QualityMetrics)
        self.target_status_for_open_access_metadata = (
            self.get_target_status_for_open_access_metadata()
        )

        open_access_items = [
            (self.software, "Software"),
            (self.donor_specific_assembly, "DonorSpecificAssembly"),
            (self.file_sets, "FileSet"),
            (self.sequencings, "Sequencing"),
            (self.libraries, "Library"),
            (self.library_preparations, "LibraryPreparation"),
            (self.assays, "Assay"),
            (self.analytes, "Analyte"),
            (self.analyte_preparations, "AnalytePreparation"),
            (self.preparation_kits, "PreparationKit"),
            (self.treatments, "Treatment"),
            (self.samples, "Sample"),
            (self.sample_sources, "SampleSource"),
            (self.cell_cultures_from_mixtures, "CellCulture"),
            (self.cell_lines, "CellLine"),
            (self.tissues, "Tissue"),
            (self.tissue_samples, "TissueSample"),
            (self.donors, "Donor"),
        ]
        for items, item_desc in open_access_items:
            self.add_release_items_to_patchdict(
                items, item_desc, self.target_status_for_open_access_metadata
            )

        # ProtectedDonor and associated protected items
        self.target_status_for_protected_access_metadata = (
            self.get_target_status_for_protected_access_metadata()
        )
        protected_access_items = [
            (self.protected_donors, "ProtectedDonor"),
            (self.demographics, "Demographic"),
            (self.death_circumstances, "DeathCircumstances"),
            (self.family_histories, "FamilyHistory"),
            (self.tissue_collections, "TissueCollection"),
            (self.medical_histories, "MedicalHistory"),
            (self.diagnoses, "Diagnosis"),
            (self.exposures, "Exposure"),
            (self.medical_treatments, "MedicalTreatment")
        ]
        for items, item_desc in protected_access_items:
            self.validate_protected_metadata_statuses(items)
            self.add_release_items_to_patchdict(
                items, item_desc, self.target_status_for_protected_access_metadata
            )

    def prepare(
        self, dataset: str, obsolete_file_identifier: str = None, **kwargs: Any
    ) -> None:

        # Different kinds of files need different preparation steps.
        # We distinguish between files that will be associated with a fileset,
        # derived files that are produced by us via analysis runs and ExternalOutput files
        # that are submitted by users and not associated with any fileset.

        self.validate_file()
        access_status = self.get_access_status(self.file, dataset, self.study)
        self.target_file_status = self.get_target_file_status(access_status)

        # The main file needs to be the first patchdict. See execute_initial()
        self.add_release_file_patchdict(self.file, dataset, patch_status=False)

        # From here the patches will be executed in the second round of patching
        self.add_release_item_to_patchdict(
            self.file, "File", self.target_file_status
        )  # Here the status of the file be set to released.
        for file in self.get_associated_files():
            # Associated files will get the same status as the main file
            # Currently only relevant for RNA-Seq data
            self.add_release_file_patchdict(file, dataset)

        # Quality metrics, metrics zip, and external quality metrics will get the same status as the file
        self.add_release_items_to_patchdict(
            self.quality_metrics, "QualityMetric", self.target_file_status
        )
        self.add_release_items_to_patchdict(
            self.quality_metrics_zips,
            "Compressed QC metrics file",
            self.target_file_status,
        )
        self.add_release_items_to_patchdict(
            self.external_quality_metrics, "ExternalQualityMetric", self.target_file_status
        )

        if self.release_type != ANALYSIS_RUN_FILE_RELEASE:
            # We don't patch upstream items for analysis run files. The
            # assumption is that all input file to an analysis run have
            # already been released (incluing their upstream items)
            self.prepare_upstream_items()

        if obsolete_file_identifier:
            obsolete_file = self.get_metadata(obsolete_file_identifier)
            self.add_obsolete_file_patchdict(obsolete_file)

        # This must be the last patchdict to be added. It relies on all files
        # that are being released to have a patchdict already.
        self.add_archive_files_to_patchdict()

        if self.verbose:
            print("\nThe following metadata patches will be carried out in the next step:")
            for info in self.patch_infos:
                print(info)
        else:
            for info in self.patch_infos_minimal:
                print(info)

        if len(self.warnings) > 0:
            warning_message = "Please note the following warnings:"
            print(f"\n{warning_text(warning_message)}")
            for warning in self.warnings:
                print(warning)

    def execute_initial(self) -> None:
        if self.verbose:
            print("Validating file patch dictionary...")
        initial_file_patch_dict = self.patch_dicts[0]
        try:
            self.validate_patch(initial_file_patch_dict)
        except Exception as e:
            print(str(e))
            self.print_error_and_exit(f"Validation failed for file {self.file_accession}.")

        if self.verbose:
            print("Validation done. Patching file metadata...")
        try:
            self.patch_metadata(initial_file_patch_dict)
        except Exception as e:
            print(str(e))
            self.print_error_and_exit(f"Patching failed for file {self.file_accession}.")

        to_print = f"Initial patching of File {self.file_accession} completed."
        print(ok_green_text(to_print))

    def execute(self) -> None:
        if self.verbose:
            print("Validating all patch dictionaries...")
        self.file = self.get_metadata(item_utils.get_uuid(self.file))
        self.validate_file_after_patch()
        try:
            for patch_dict in self.patch_dicts[1:]:
                self.validate_patch(patch_dict)
        except Exception as e:
            print(str(e))
            self.print_error_and_exit(f"Validation failed for file {self.file_accession}.")

        if self.verbose:
            print("Validation done. Patching...")
        try:
            for patch_dict in self.patch_dicts[1:]:
                self.patch_metadata(patch_dict)
        except Exception as e:
            print(str(e))
            self.print_error_and_exit(f"Patching failed for file {self.file_accession}.")

        to_print = f"Release of File {self.file_accession} completed."
        print(ok_green_text(to_print))

    def validate_patch(self, patch_body: Dict[str, Any]) -> None:
        uuid = item_utils.get_uuid(patch_body)
        ff_utils.patch_metadata(
            patch_body, obj_id=uuid, add_on="?check_only=true", key=self.key
        )

    def patch_metadata(self, patch_body: Dict[str, Any]) -> None:
        uuid = item_utils.get_uuid(patch_body)
        ff_utils.patch_metadata(patch_body, obj_id=uuid, key=self.key)

    def get_patch_body(self, patch_dict: Dict[str, Any]) -> Dict[str, Any]:
        return {
            key: value
            for key, value in patch_dict.items()
            if key != item_constants.UUID
        }

    def show_patch_dicts(self) -> None:
        pp.pprint(self.patch_dicts)

    def add_archive_files_to_patchdict(self) -> None:
        """Sets the S3 lifecycle category of the submitted files of the FileSet(s)
        to `long_term_archive` and adds the corresponding patch dicts
        """
        files = self.get_files_to_archive_filtered()
        if not files:
            return

        archive_summary = get_archive_summary(files)
        self.patch_infos.append(f"\n{archive_summary}")
        self.patch_infos_minimal.append(f" - {archive_summary}")

        for file in files:
            identifier_to_report = self.get_identifier_to_report(file)
            accession = item_utils.get_accession(file)
            if accession and accession != identifier_to_report:
                identifier_to_report = f"{identifier_to_report}, {accession}"
            self.patch_infos.append(
                f"\n{item_utils.get_type(file)} ({identifier_to_report}):"
            )
            self.add_okay_message(
                file_constants.S3_LIFECYCLE_CATEGORY, LONG_TERM_ARCHIVE
            )
            self.patch_dicts.append(
                {
                    item_constants.UUID: item_utils.get_uuid(file),
                    file_constants.S3_LIFECYCLE_CATEGORY: LONG_TERM_ARCHIVE,
                }
            )

    def get_files_to_archive_filtered(self) -> List[dict]:
        """Get the files to archive that actually need to be patched."""
        files_being_released = {
            item_utils.get_uuid(patch_dict) for patch_dict in self.patch_dicts
        }
        files = []
        for file in self.files_to_archive:
            # Safety net: never archive a file that is being released
            if item_utils.get_uuid(file) in files_being_released:
                continue

            # An existing S3 lifecycle category is never overwritten
            lifecycle_category = file.get(file_constants.S3_LIFECYCLE_CATEGORY)
            if lifecycle_category == LONG_TERM_ARCHIVE:
                continue  # Already archived, nothing to report
            if lifecycle_category:
                self.add_warning(
                    f"File {item_utils.get_accession(file)} already has S3 lifecycle"
                    f" category `{lifecycle_category}`. It will NOT be archived."
                )
                continue
            files.append(file)
        return files

    def add_release_items_to_patchdict(
        self,
        items: list,
        item_desc: str,
        item_status: str,
    ) -> None:
        """Sets the status to released in all items in the list and
        adds the corresponding patch dict

        Args:
            items (list): List of portal item
            item_desc (str): Just used for generating more usefuls patch infos
            item_status (str): Status to set the items to, defaults to "public"
        """
        for item in items:
            self.add_release_item_to_patchdict(item, item_desc, item_status)

    def add_release_item_to_patchdict(
        self,
        item: dict,
        item_desc: str,
        item_status: str,
    ) -> None:
        """Sets the status of the item to `item_status` and
        adds the corresponding patch dict

        Args:
            item (dict): Portal item
            item_desc (str): Just used for generating more usefuls patch infos
            item_status (str): Status to set the item to
        """
        identifier_to_report = self.get_identifier_to_report(item)
        self.patch_infos.append(f"\n{item_desc} ({identifier_to_report}):")

        current_item_status = item_utils.get_status(item)
        # Open/Protected are terminal statuses. Don't patch if already open/protected
        if current_item_status in [
            item_status,
        ]:
            self.add_okay_message(
                item_constants.STATUS, current_item_status, "Not patching - same status."
            )
            return

        # Open/Protected are terminal statuses. Don't patch if already open/protected
        if current_item_status in [
            item_constants.STATUS_OPEN,
            item_constants.STATUS_PROTECTED,
            #item_constants.STATUS_PROTECTED_NETWORK,
            #item_constants.STATUS_OPEN_NETWORK,
        ]:
            self.add_okay_message(
                item_constants.STATUS, current_item_status, "Not patching - terminal status."
            )
            return

        # In case of a network release, don't alter temporary statuses
        if current_item_status in [
            item_constants.STATUS_OPEN_EARLY,
            item_constants.STATUS_PROTECTED_EARLY,
        ] and self.mode == MODE_NETWORK:
            self.add_okay_message(
                item_constants.STATUS, current_item_status, "Not switching early access statuses in a network release."
            )
            return

        patch_body = {
            item_constants.UUID: item_utils.get_uuid(item),
            item_constants.STATUS: item_status,
        }
        self.add_okay_message(item_constants.STATUS, item_status)
        self.patch_dicts.append(patch_body)

    def get_identifier_to_report(self, item: Dict[str, Any]) -> str:
        if submitted_id := item_utils.get_submitted_id(item):
            return submitted_id
        if identifier := item_utils.get_identifier(item):
            return identifier
        return item_utils.get_accession(item)

    def get_target_file_status(self, access_status: str) -> str:
        # The target file status depends on the release mode and the access status of the dataset
        is_open = access_status == file_constants.ACCESS_STATUS_OPEN
        is_protected = access_status == file_constants.ACCESS_STATUS_PROTECTED

        if is_open and self.mode == MODE_NETWORK:
            file_status = item_constants.STATUS_OPEN_NETWORK
        elif is_protected and self.mode == MODE_NETWORK:
            file_status = item_constants.STATUS_PROTECTED_NETWORK
        elif is_open and self.mode == MODE_EARLY_ACCESS:
            file_status = item_constants.STATUS_OPEN_EARLY
        elif is_protected and self.mode == MODE_EARLY_ACCESS:
            file_status = item_constants.STATUS_PROTECTED_EARLY
        elif is_open and self.mode == MODE_PUBLIC:
            file_status = item_constants.STATUS_OPEN
        elif is_protected and self.mode == MODE_PUBLIC:
            file_status = item_constants.STATUS_PROTECTED
        else:
            raise Exception(f"Could not determine target file status for access_status {access_status} and mode {self.mode}")

        return file_status

    def get_target_status_for_open_access_metadata(self) -> str:
        # The target status of open access metadata currently only depends on the release mode

        if self.mode == MODE_NETWORK:
            status = item_constants.STATUS_OPEN_NETWORK
        elif self.mode == MODE_EARLY_ACCESS:
            status = item_constants.STATUS_OPEN_EARLY
        elif self.mode == MODE_PUBLIC:
            status = item_constants.STATUS_OPEN
        else:
            raise Exception(f"Could not determine target metadata status (open access) for mode {self.mode}")

        return status

    def get_target_status_for_protected_access_metadata(self) -> str:
        # The target status of protected access metadata currently only depends on the release mode

        if self.mode == MODE_NETWORK:
            status = item_constants.STATUS_PROTECTED_NETWORK
        elif self.mode == MODE_EARLY_ACCESS:
            status = item_constants.STATUS_PROTECTED_EARLY
        elif self.mode == MODE_PUBLIC:
            status = item_constants.STATUS_PROTECTED
        else:
            raise Exception(f"Could not determine target metadata status (protected access) for mode {self.mode}")

        return status

    def get_associated_files(self) -> List[dict]:
        """Get other associated files from MWFR or DSA that need to be released. This function
        needs to be adjust for specific Metaworkflows as the files to release can vary.
        """
        associated_files = []
        # For RNA-Seq data, collect all of the Final Output files from the MWFR (without the file to release)
        if self.output_meta_workflow_run:
            if self.output_meta_workflow_run["meta_workflow"]["name"] in [
                MWF_RNA_SEQ,
                MWF_KINNEX,
            ]:
                additional_filter = (
                    f"output_status=Final Output&accession!={self.file_accession}"
                )
                final_output_files = self.get_all_output_files_from_mwfr(additional_filter)
                for f in final_output_files:
                    associated_files.append(f)

        # For DSA, collect all the files that are linked to the same DSA item (without the file to release)
        if "donor_specific_assembly" in self.file:
            additional_filter = (
                f"&accession!={self.file_accession}"
            )
            dsa_files = self.get_all_files_from_dsa(additional_filter)
            for f in dsa_files:
                associated_files.append(f)

        return associated_files

    def add_release_file_patchdict(
        self, file: dict, dataset: str, patch_status: bool = True
    ) -> None:

        file_set_accessions = [
            item_utils.get_accession(file_set) for file_set in self.file_sets
        ]
        file_accession = item_utils.get_accession(file)
        file_data_category = file_utils.get_data_category(file)
        file_data_type = file_utils.get_data_type(file)
        annotated_filename_info = self.get_annotated_filename_info(file)
        access_status = self.get_access_status(file, dataset, self.study)
        target_file_status = self.get_target_file_status(access_status)

        # Add file to file set
        patch_body = {
            item_constants.UUID: item_utils.get_uuid(file),
            file_constants.ACCESS_STATUS: access_status,
            file_constants.ANNOTATED_FILENAME: annotated_filename_info.filename,
        }
        self.patch_infos.extend(
            [
                f"\nFile ({file_accession}):",
                self.get_okay_message(file_constants.ACCESS_STATUS, access_status),
                self.get_okay_message(
                    file_constants.ANNOTATED_FILENAME, annotated_filename_info.filename
                ),
            ]
        )

        # Setting the dataset property brings these files to the Benchmarking/Production tables
        # We want to exclude pure QC files from this.
        if not ("Quality Control" in file_data_category and "Statistics" in file_data_type):
            patch_body[file_constants.DATASET] = dataset
            self.patch_infos.extend(
                [
                    self.get_okay_message(file_constants.DATASET, dataset),
                ]
            )

        self.patch_infos_minimal.extend(
            [
                f"File {warning_text(file_accession)} will be released as {warning_text(annotated_filename_info.filename)} with status {warning_text(target_file_status)}.",   
            ]
        )
        if submitted_file_utils.is_submitted_file(self.file):
            # For submitted files, patch sequencing center
            sequencing_center = item_utils.get_submission_centers(file)[0]
            patch_body[file_constants.SEQUENCING_CENTER] = item_utils.get_uuid(sequencing_center)
            self.patch_infos.extend(
                [
                    self.get_okay_message(
                        file_constants.SEQUENCING_CENTER, item_utils.get_display_title(sequencing_center)
                    ),
                ]
            )

        if patch_status:
            patch_body[item_constants.STATUS] = target_file_status
            self.patch_infos.extend(
                [
                    self.get_okay_message(
                        item_constants.STATUS, target_file_status
                    ),
                ]
            )

        if file_set_accessions:
            patch_body[file_constants.FILE_SETS] = file_set_accessions
            self.patch_infos.extend(
                [
                    self.get_okay_message(
                        file_constants.FILE_SETS, ",".join(file_set_accessions)
                    ),
                ]
            )

        if self.release_type == ANALYSIS_RUN_FILE_RELEASE:
            release_tracker_title = self.get_release_tracker_title_af()
            patch_body[file_constants.OVERRIDE_RELEASE_TRACKER_TITLE] = release_tracker_title
            release_tracker_description = self.get_release_tracker_description_af(file)
            patch_body[file_constants.OVERRIDE_RELEASE_TRACKER_DESCRIPTION] = release_tracker_description
            analysis_runs = [self.analysis_run['uuid']]
            patch_body[file_constants.ANALYSIS_RUNS] = analysis_runs
            self.patch_infos.extend(
                [
                    self.get_okay_message(
                        file_constants.OVERRIDE_RELEASE_TRACKER_TITLE, release_tracker_title
                    ),
                    self.get_okay_message(
                        file_constants.OVERRIDE_RELEASE_TRACKER_DESCRIPTION, release_tracker_description
                    ),
                    self.get_okay_message(
                        file_constants.ANALYSIS_RUNS, ",".join(analysis_runs)
                    ),
                ]
            )
        # Take the extra files from the annotated filename object if available.
        # They will have the correct filenames
        if annotated_filename_info.patch_dict:
            extra_files = annotated_filename_info.patch_dict.get(
                file_constants.EXTRA_FILES
            )
            if extra_files:
                patch_body[file_constants.EXTRA_FILES] = extra_files

        self.patch_dicts.append(patch_body)

    def get_release_tracker_title_af(self) -> str:
        # Get a release tracker title for an analysis file
        tissues = self.analysis_run.get("tissues")
        donors = self.analysis_run.get("donors")
        if len(tissues) == 1:
            return tissues[0]["display_title"]
        elif len(donors) == 1:
            return donors[0]["display_title"]
        else:
            self.print_error_and_exit(
                f"Could not determine Release Tracker title for analysis file"
            )

    def get_release_tracker_description_af(self, file) -> str:
        # Get a release tracker description for an analysis file
        software_codes = {s["code"] for s in file.get("software", [])}
        if "SmahtSNV" in software_codes:
            return "Filtered somatic SNV vcf"
        elif software_codes & {"rufus", "longcalld", "strelka2", "sentieon_tnhaplotyper2"}:
            return "Unfiltered somatic SNV"
        else:
            self.print_error_and_exit(
                f"Could not determine Release Tracker description"
            )

    def get_annotated_filename_info(self, file) -> AnnotatedFilenameInfo:
        annotated_filename = file_utils.get_annotated_filename(file)
        if annotated_filename:
            return AnnotatedFilenameInfo(annotated_filename, {})

        annotated_filename = caf.get_annotated_filename(
            file,
            self.request_handler,
            file_sets=self.file_sets,
            analysis_run=self.analysis_run,
            output_meta_workflow_run=self.output_meta_workflow_run,
        )
        if caf.has_errors(annotated_filename):
            errors = "; ".join(annotated_filename.errors)
            self.print_error_and_exit(
                f"Could not get annotated filename for {item_utils.get_accession(file)}: {errors}"
            )
        patch_body = caf.get_patch_body(annotated_filename, self.key)
        return AnnotatedFilenameInfo(str(annotated_filename), patch_body)

    def get_access_status(self, file: dict, dataset: str, study: str) -> str:
        """
        Currently applied mapping from dataset to access_status.
        MAPPING IS NOT IMPLEMENTED FOR EPIGENETIC DATA YET

        COLO829:
            CRAM, BAM, FASTQ = Open
            Files with somatic variants = Open
            Files with germline variants = Open
            Files with expression or epigenetic data = Open
            Genome annotation files = Open
        HapMap and “HG***”
            CRAM, BAM, FASTQ = Open
            Files with somatic variants = Open
            Files with germline variants = Open
            Files with expression or epigenetic data = Open
            Genome annotation files = Open
        iPSC / Fibroblast (i.e. LB-LA)
            CRAM, BAM, FASTQ = Protected
            Files with somatic variants = Protected
            Files with germline variants = Protected
            Files with expression or epigenetic data = Protected
            Genome annotation files = Protected????
        Tissues (Benchmarking)
            CRAM, BAM, FASTQ = Protected
            Files with somatic variants = Protected
            Files with germline variants = Protected
            Files with expression or epigenetic data = Protected
            Genome annotation files = Protected????
        Tissues (Production)
            CRAM, BAM, FASTQ = Protected
            Files with somatic variants = Open
            Files with germline variants = Protected
            Files with expression or epigenetic data = Open????
            Genome annotation files = Protected?????

        Args:
            file (dict): File item from portal
            dataset (str): dataset
        """

        # function internal dataset categories:
        COLO829_HAPMAP = "colo829_hapmap"
        IPSC = "ipsc"
        BENCHMARKING_TISSUE = "benchmarking_tissue"
        PRODUCTION_TISSUE = "production_tissue"

        access_status_mapping = {
            COLO829_HAPMAP: {
                file_constants.DATA_CATEGORY_SEQUENCING_READS: (
                    file_constants.ACCESS_STATUS_OPEN
                ),
                file_constants.DATA_CATEGORY_CONSENSUS_READS: (
                    file_constants.ACCESS_STATUS_OPEN
                ),
                file_constants.DATA_CATEGORY_GERMLINE_VARIANT_CALLS: (
                    file_constants.ACCESS_STATUS_OPEN
                ),
                file_constants.DATA_CATEGORY_SOMATIC_VARIANT_CALLS: (
                    file_constants.ACCESS_STATUS_OPEN
                ),
                file_constants.DATA_CATEGORY_GENOME_ASSEMBLY: (
                    file_constants.ACCESS_STATUS_OPEN
                ),
                file_constants.DATA_CATEGORY_GENOME_CONVERSION: (
                    file_constants.ACCESS_STATUS_OPEN
                ),
                file_constants.DATA_CATEGORY_GENOME_ANNOTATION: (
                    file_constants.ACCESS_STATUS_OPEN
                ),
                file_constants.DATA_CATEGORY_RNA_QUANTIFICATION: (
                    file_constants.ACCESS_STATUS_OPEN
                ),
                file_constants.DATA_CATEGORY_SEQUENCING_SUPPLEMENT: (
                    file_constants.ACCESS_STATUS_OPEN
                 ),
            },
            IPSC: {
                file_constants.DATA_CATEGORY_SEQUENCING_READS: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_GERMLINE_VARIANT_CALLS: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_SOMATIC_VARIANT_CALLS: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_GENOME_ASSEMBLY: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_GENOME_ANNOTATION: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_GENOME_CONVERSION: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_RNA_QUANTIFICATION: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_SEQUENCING_SUPPLEMENT: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
            },
            BENCHMARKING_TISSUE: {
                file_constants.DATA_CATEGORY_SEQUENCING_READS: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_CONSENSUS_READS: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_GERMLINE_VARIANT_CALLS: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_SOMATIC_VARIANT_CALLS: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_GENOME_ASSEMBLY: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_GENOME_CONVERSION: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_GENOME_ANNOTATION: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_RNA_QUANTIFICATION: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
            },
            PRODUCTION_TISSUE: {
                file_constants.DATA_CATEGORY_SEQUENCING_READS: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_CONSENSUS_READS: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_GERMLINE_VARIANT_CALLS: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_SOMATIC_VARIANT_CALLS: (
                    file_constants.ACCESS_STATUS_OPEN
                ),
                file_constants.DATA_CATEGORY_GENOME_ASSEMBLY: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_GENOME_CONVERSION: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_GENOME_ANNOTATION: (
                    file_constants.ACCESS_STATUS_PROTECTED
                ),
                file_constants.DATA_CATEGORY_RNA_QUANTIFICATION: (
                    file_constants.ACCESS_STATUS_OPEN
                ),
            },
        }
        if dataset in [
            "colo829bl",
            "colo829t",
            "colo829blt_50to1",
            "colo829blt_in_silico",
            "colo829_snv_indel_challenge_data",
            "colo829_vai",
            "hapmap_snv_indel_challenge_data",
            "mei_detection_challenge_data",
            "hapmap",
            "hg002",
            "hg00438",
            "hg005",
            "hg02257",
            "hg02486",
            "hg02622",
            # Cord blood (non-TPC) data: released fully open
            "cord_blood_2404416003",
            "cord_blood_2111403008",
        ]:
            dataset_category = COLO829_HAPMAP
        elif dataset in [
            "lb_fibroblast",
            "lb_ipsc_1",
            "lb_ipsc_2",
            "lb_ipsc_4",
            "lb_ipsc_52",
            "lb_ipsc_60",
            "ipsc_snv_indel_challenge_data",
        ]:
            dataset_category = IPSC
        elif dataset == self.TISSUE and study == BENCHMARKING:
            dataset_category = BENCHMARKING_TISSUE
        elif dataset == self.TISSUE and study == PRODUCTION:
            dataset_category = PRODUCTION_TISSUE
        else:
            self.print_error_and_exit(
                f"Cannot get access_status from dataset {dataset}. Unknown dataset."
            )

        access_status = self.get_access_status_from_data_categories(
            file, access_status_mapping.get(dataset_category, {})
        )
        return access_status

    def get_access_status_from_data_categories(
        self, file, data_category_to_access_status: Dict[str, str]
    ) -> str:
        file_accession = item_utils.get_accession(file)
        access_statuses = set()
        data_categories = file_utils.get_data_category(file)
        if not data_categories:
            self.print_error_and_exit(
                f"File {file_accession} does not have any data category."
            )
        for data_category in data_categories:
            access_status = data_category_to_access_status.get(data_category)
            if access_status:
                access_statuses.add(access_status)

        # The assigned data categories must map to exactly one access status. We do allow
        # data categories that are not in the mapping if there are others that are mapped.
        if len(access_statuses) == 0:
            self.print_error_and_exit(
                f"Cannot get access_status for file {file_accession} with data_categories: {data_categories}."
            )    
        elif len(access_statuses) > 1:
            self.print_error_and_exit(
                f"Cannot get access_status for file {file_accession} with data_categories: {data_categories}."
                f" Multiple access_statuses found: {access_statuses}."
            )
        return access_statuses.pop()

    def validate_file(self) -> None:
        if self.release_type == ANALYSIS_RUN_FILE_RELEASE:
            self.validate_existing_analysis_run()
            if self.has_similar_file_been_published():
                self.add_warning(
                    f"A similar analysis file appears to have already been published for"
                    f" MetaWorkflowRun {item_utils.get_accession(self.output_meta_workflow_run)}."
                )
        else:
            self.validate_required_qc_runs()
            self.validate_existing_file_sets()

        self.validate_file_output_status()
        self.validate_file_status()

    def validate_file_after_patch(self) -> None:
        self.validate_required_file_props()

    def validate_required_file_props(self) -> None:
        for prop in REQUIRED_FILE_PROPS:
            if prop not in self.file:
                self.print_error_and_exit(
                    f"File {self.file_accession} does not have the required property"
                    f" `{prop}`."
                )

    def validate_required_qc_runs(self) -> None:
        """Check if the file has been input to other MWFRs. It must have been input to all required QC runs if it's a BAM/CRAM."""

        is_final_bam_or_cram = output_file_utils.is_final_output_bam(
            self.file
        ) or output_file_utils.is_final_output_cram(self.file)

        if is_final_bam_or_cram:
            additional_runs = []
            mwfr_inputs = self.file.get("meta_workflow_run_inputs", [])
            for mwfr_input in mwfr_inputs:
                additional_runs.append(mwfr_input["meta_workflow"]["name"])

            for mwf_name in REQUIRED_ADDITIONAL_QC_RUNS:
                if mwf_name == SAMPLE_IDENTITY_CHECK:
                    assay_identifiers = [a['identifier'] for a in self.assays]
                    if not set(assay_identifiers).isdisjoint(EXCLUDED_ASSAYS_FROM_SAMPLE_IDENTITY_CHECK):
                        self.add_warning(
                            f"The sample identity check has not been run on {self.file_accession}."
                            " This is intentional for this assay."
                        )
                        continue
                if mwf_name not in additional_runs:
                    self.print_error_and_exit(
                        f"File {self.file_accession} is missing the required additional QC run {mwf_name}."
                    )

    def validate_existing_file_sets(self) -> None:
        existing_file_sets = file_utils.get_file_sets(self.file)
        if output_file_utils.is_output_file(self.file) and existing_file_sets:
            self.add_warning(
                f"File {self.file_accession} already has an associated file set."
                " It will NOT be overwritten."
            )
        if submitted_file_utils.is_submitted_file(self.file) and not existing_file_sets:
            if not eof_utils.is_external_output_file(self.file):
                self.print_error_and_exit(
                f"Submitted file {self.file_accession} has no associated file set."
                )

    def validate_existing_analysis_run(self) -> None:
        if not self.analysis_run:
            self.print_error_and_exit(
                f"The MWFR of file {self.file_accession} has no associated analysis run."
            )

    def validate_file_output_status(self) -> None:
        if output_file_utils.is_output_file(
            self.file
        ) and not output_file_utils.is_final_output(self.file):
            self.add_warning(f"File {self.file_accession} is not a final output file.")

    def validate_file_status(self) -> None:
        if not file_utils.is_uploaded(self.file):
            self.add_warning(
                f"File {self.file_accession} has status"
                f" `{item_utils.get_status(self.file)}`."
                f" Expected `{item_constants.STATUS_UPLOADED}`."
            )

    def validate_protected_metadata_statuses(self, items) -> None:
        for item in items:
            if item and item_utils.get_status(item) not in [
                item_constants.STATUS_PROTECTED_EARLY,
                item_constants.STATUS_PROTECTED,
            ]:
                self.add_warning(
                    f"Item {item_utils.get_accession(item)} has status"
                    f" `{item_utils.get_status(item)}`. Expected"
                    f" `{item_constants.STATUS_PROTECTED}` or `{item_constants.STATUS_PROTECTED_EARLY}`."
                )

    def add_obsolete_file_patchdict(self, obsolete_file: dict) -> None:
        if not self.has_item_been_published(obsolete_file):
            self.add_warning(
                f"File {item_utils.get_accession(obsolete_file)} has status"
                f" `{item_utils.get_status(obsolete_file)}`. Expected a `released` status"
            )
            return

        obsolete_file_file_sets = self.get_file_sets_from_file(obsolete_file)
        if not self.has_same_file_sets(obsolete_file_file_sets):
            self.print_error_and_exit(
                "The obsolete file has different FileSet(s) than the new file."
            )

        self.patch_infos.extend(
            [
                (
                    f"\nPreviously released file"
                    f" {file_utils.get_annotated_filename(obsolete_file)}"
                    f" ({item_utils.get_accession(obsolete_file)}):"
                ),
                self.get_okay_message(
                    item_constants.STATUS, item_constants.STATUS_OBSOLETE
                ),
            ]
        )
        patch_body = {
            item_constants.UUID: item_utils.get_uuid(obsolete_file),
            item_constants.STATUS: item_constants.STATUS_OBSOLETE,
        }
        self.patch_dicts.append(patch_body)

    def has_same_file_sets(self, obsolete_file_file_sets: List[Dict[str, Any]]) -> bool:
        if len(obsolete_file_file_sets) != len(self.file_sets):
            return False
        for file_set in self.file_sets:
            if item_utils.get_accession(file_set) not in [
                item_utils.get_accession(obsolete_file_file_set)
                for obsolete_file_file_set in obsolete_file_file_sets
            ]:
                return False
        return True

    def has_item_been_published(self, item: dict) -> bool:
        """Check if the item has been published (inside or outside the network)."""

        if item and item_utils.get_status(item) in [
            item_constants.STATUS_OPEN,
            item_constants.STATUS_OPEN_EARLY,
            item_constants.STATUS_OPEN_NETWORK,
            item_constants.STATUS_PROTECTED,
            item_constants.STATUS_PROTECTED_EARLY,
            item_constants.STATUS_PROTECTED_NETWORK,
        ]:
            return True
        return False


    def has_similar_file_been_published(self) -> bool:
        """Return whether an equivalent analysis output appears to already be published.

        This check is only relevant for AnalysisRunFileRelease files.

        Similarity criteria:
        1. Candidate MetaWorkflowRuns are from the same MetaWorkflow.
        2. Candidate MetaWorkflowRuns are linked to AnalysisRuns with the same donor
           and tissue context as the current AnalysisRun.
        3. Candidate MetaWorkflowRuns have the exact same set of input file UUIDs.
        4. At least one candidate final output file (same file format) is already
           in a published status.

        Notes:
        - If the current AnalysisRun has multiple donors or tissues, the check is
          skipped and a warning is recorded.
        - The current MetaWorkflowRun itself is excluded from comparison.

        Returns:
            bool: True if a similar published file is found, otherwise False.
        """
        if self.release_type != ANALYSIS_RUN_FILE_RELEASE:
            return False

        mwfr = self.output_meta_workflow_run
        if not mwfr:
            return False

        current_file_format = self.file.get('file_format', {}).get('uuid', '')
        current_mwfr_uuid = item_utils.get_uuid(mwfr)
        mwf_uuid = mwfr["meta_workflow"]["uuid"]
        current_analysis_run_uuid = self.analysis_run.get("uuid")

        # Get Tissues and Donors from analysis run
        donor_uuids = [item_utils.get_uuid(d) for d in self.analysis_run.get("donors", [])]
        tissue_uuids = [item_utils.get_uuid(t) for t in self.analysis_run.get("tissues", [])]

        if len(donor_uuids) > 1 or len(tissue_uuids) > 1:
            self.add_warning(
                f"The analysis run of file {self.file_accession} is linked to multiple donors and/or tissues. "
                f"The check for similar, already released files will not be performed."
            )
            return False

        # Search for Analysis Runs with same donors/tissues (excluding current)
        ar_search = f"/search/?type=AnalysisRun&uuid!={current_analysis_run_uuid}"
        if donor_uuids:
            ar_search += "&donors.uuid=" + "&donors.uuid=".join(donor_uuids)
        if tissue_uuids:
            ar_search += "&tissues.uuid=" + "&tissues.uuid=".join(tissue_uuids)

        similar_ar_uuids = [
            item_utils.get_uuid(ar)
            for ar in ff_utils.search_metadata(ar_search, key=self.key)
        ]
        if not similar_ar_uuids:
            return False

        # Get all MWFRs of the same type linked to those Analysis Runs
        ar_uuid_filter = "&analysis_runs.uuid=".join(similar_ar_uuids)
        mwfr_search = (
            f"/search/?type=MetaWorkflowRun"
            f"&meta_workflow.uuid={mwf_uuid}"
            f"&analysis_runs.uuid={ar_uuid_filter}"
        )
        similar_mwfrs = ff_utils.search_metadata(mwfr_search, key=self.key)
        if not similar_mwfrs:
            return False

        def _extract_input_file_uuids(mwfr: dict) -> Set[str]:
            """Extract all input file UUIDs from a MetaWorkflowRun."""
            return {
                file_uuid
                for input_item in mwfr.get("input", [])
                for input_file in input_item.get("files", [])
                if (file_uuid := input_file.get("file", {}).get("uuid"))
            }
        
        
        current_input_uuids = _extract_input_file_uuids(mwfr)

        for similar_mwfr in similar_mwfrs:
            if item_utils.get_uuid(similar_mwfr) == current_mwfr_uuid: # Should not happen, as we exclude the current analysis run in the search
                continue

            input_files_similar_mwfr = _extract_input_file_uuids(similar_mwfr)

            if current_input_uuids == input_files_similar_mwfr:
                # Check if any of the output files of the similar MWFR have been published
                search_filter = (
                    f"/search/?type=OutputFile"
                    f"&meta_workflow_run_outputs.uuid={item_utils.get_uuid(similar_mwfr)}"
                    f"&output_status=Final Output"
                    f"&file_format.uuid={current_file_format}"
                )
                similar_files = ff_utils.search_metadata(search_filter, key=self.key)
            
                for f in similar_files:
                    if self.has_item_been_published(f):
                        return True

        return False

    def print_error_and_exit(self, msg: str) -> None:
        error_message = f"ERROR: {msg} Exiting."
        print(f"{fail_text(error_message)}")
        exit()

    def add_warning(self, msg: str) -> None:
        warning_message = "WARNING"
        self.warnings.append(f"{warning_text(warning_message)} {msg}")

    def add_okay_message(
        self, property_name: str, property_value: str, add_on: str = ""
    ) -> None:
        okay_message = self.get_okay_message(property_name, property_value, add_on)
        self.patch_infos.append(okay_message)

    def get_okay_message(
        self, property_name: str, property_value: str, add_on: str = ""
    ) -> str:
        okay_message = (
            f"  - {ok_blue_text(property_name)} is set to"
            f" {ok_blue_text(property_value)}."
        )
        return f"{okay_message} {add_on}" if add_on else okay_message


class bcolors:
    HEADER = "\033[95m"
    OKBLUE = "\033[94m"
    OKCYAN = "\033[96m"
    OKGREEN = "\033[92m"
    WARNING = "\033[93m"
    FAIL = "\033[91m"
    ENDC = "\033[0m"
    BOLD = "\033[1m"
    UNDERLINE = "\033[4m"


def ok_blue_text(text: str) -> str:
    return f"{bcolors.OKBLUE}{text}{bcolors.ENDC}"


def ok_green_text(text: str) -> str:
    return f"{bcolors.OKGREEN}{text}{bcolors.ENDC}"


def bold_text(text: str) -> str:
    return f"{bcolors.BOLD}{text}{bcolors.ENDC}"


def warning_text(text: str) -> str:
    return f"{bcolors.WARNING}{text}{bcolors.ENDC}"


def fail_text(text: str) -> str:
    return f"{bcolors.FAIL}{text}{bcolors.ENDC}"


def get_archive_summary(files: List[Dict[str, Any]]) -> str:
    """Summarize the files to archive by item type and file format."""
    counts = Counter(
        (item_utils.get_type(file), file_utils.get_file_format_display_title(file))
        for file in files
    )
    counted = ", ".join(
        f"{count} {item_type} ({file_format})"
        for (item_type, file_format), count in sorted(
            counts.items(), key=lambda item: (-item[1], item[0])
        )
    )
    return f"Archiving {warning_text(str(len(files)))} files: {counted}"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--file", "-f", action='append', help="Identifier of the file to release", required=True
    )
    parser.add_argument("--dataset", "-d", help="Associated dataset. When releasing multiple files, this will be used for all files", required=True)
    parser.add_argument(
        "--release-mode", 
        "-r",
        help="Release mode", 
        choices=[MODE_EARLY_ACCESS, MODE_PUBLIC, MODE_NETWORK], 
        required=True
    )
    parser.add_argument("--env", "-e", help="Environment from keys file", required=True)
    parser.add_argument(
        "--replace",
        help="Identifier of the file to replace (set to obsolete)",
        required=False,
    )
    parser.add_argument(
        "--dry-run",
        help="Dry run, show patches but do not execute",
        action="store_true",
    )
    parser.add_argument(
        "--archive",
        help=(
            "Archive the source files (unaligned reads and CRAMs) of the associated"
            " file set(s). Only applies when a final output BAM or CRAM is released"
        ),
        action="store_true",
    )

    args = parser.parse_args()

    if not args.file or len(args.file) < 1:
        error = fail_text("Please specify at least one file to release.")
        parser.error(error)

    mode = 'single' if len(args.file) == 1 else 'bulk'

    if mode == 'bulk' and args.replace:
        error = fail_text("In 'bulk' mode, you cannot replace a file. Please release files individually.")
        parser.error(error)

    auth_key = get_auth_key(args.env)
    server = auth_key.get("server")

    files_to_release = args.file
    verbose = mode == 'single' # Print more information in single mode
    release_mode = args.release_mode

    file_releases: List[FileRelease] = []
    for file_identifier in files_to_release:
        file_release = FileRelease(
            auth_key=auth_key,
            file_identifier=file_identifier,
            mode=release_mode,
            verbose=verbose,
            archive_files=args.archive,
        )
        
        file_release.prepare(
            dataset=args.dataset, obsolete_file_identifier=args.replace
        )
        file_releases.append(file_release)

    if args.dry_run:
        for file_release in file_releases: 
            print(f"\nPatch dicts for file {warning_text(file_release.file_accession)}:\n")
            file_release.show_patch_dicts()
        exit()

    while True:
        resp = input(
            f"\nThe release will be carried out in two steps."
            f"\nDo you want to proceed with patching the main file(s) above (initial patch)?"
            f" Data will be patched on {warning_text(server)}."
            f"\nYou have the following options: "
            f"\ny - Proceed with release"
            f"\np - Show patch dictionaries (only the first dictionary will be patched)"
            f"\nn - Abort "
            f"\n(y,p,n): "
        )

        if resp in ["y", "yes"]:
            for file_release in file_releases: 
                file_release.execute_initial()

            resp = input(
                f"\nDo you want to proceed with the release and execute all patches above? "
                f" Data will be patched on {warning_text(server)}."
                f"\nYou have the following options: "
                f"\ny - Proceed with release"
                f"\np - Show patch dictionaries "
                f"\nn - Abort "
                f"\n(y,p,n): "
            )

            if resp in ["y", "yes"]:
                for file_release in file_releases: 
                    file_release.execute()
                break
            elif resp in ["p"]:
                for file_release in file_releases: 
                    print(f"\nPatch dicts for file {warning_text(file_release.file_accession)}:")
                    file_release.show_patch_dicts()
                continue
            else:
                print(f"{warning_text('Aborted by user.')}")
                exit()

        elif resp in ["p"]:
            for file_release in file_releases:
                print(f"\nPatch dicts for file {warning_text(file_release.file_accession)}:")
                file_release.show_patch_dicts()
            continue
        else:
            print(f"{warning_text('Aborted by user.')}")
            exit()


if __name__ == "__main__":
    main()
