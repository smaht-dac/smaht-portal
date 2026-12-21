============
smaht-portal
============


----------
Change Log
----------

3.2.4
=====

`PR 820: feat: data retraction page style updates <https://github.com/smaht-dac/smaht-portal/pull/820>`_

* Retracted and Renamed Files tables scroll with the page and load more rows as the user scrolls,
  like the search view, with their header row and facets staying in view
* Only the selected tab's table scrolls with the page, so the hidden one doesn't load rows while
  the user scrolls the other; both keep their filters and loaded rows when switching tabs
* Always remove react-infinite's window scroll listener on unmount, so a table that was in a hidden
  tab when the page closes isn't kept in memory
* Hide the "Open In Search View" button on both tables
* Remove the scroll shadow, the space between description paragraphs, and the space above the tabs
* Add an ``allowPostRequest`` prop to ``EmbeddedItemSearchTable`` (default ``true``); the files
  tables use GET searches, since loading more rows in page-scroll mode reads the search href


3.2.3
=====

`PR 811: WF Schema validation for RIN <https://github.com/smaht-dac/smaht-portal/pull/811>`_

* Add Library edit validator requiring ``rna_integrity_number`` on linked RNA analytes, unless the
  assay is exempt (e.g. ResolveOME RNA). Not run on POST, as loadxl posts Analytes without RIN first
* Add ``rna_integrity_number_exempt`` to Assay schema to mark exempt assays


3.2.2
=====

`PR 812: Speed up Data Matrix loading <https://github.com/smaht-dac/smaht-portal/pull/812>`_

* Data matrix aggregations return one bucket per combination of values instead of nesting every field,
  so they no longer exceed Elasticsearch's bucket limit as donors are added
* Data Matrix loads its properties panel separately, so the matrix no longer waits for all facets
* The Data Matrix page computes only the facets its properties panel shows
* Benchmarking Data / Production Data tabs use the same style as the matrix's Donor x Assay tabs,
  so the selected one stands out
* The matrix's column header stays at the top of the window with CSS ``position: sticky`` instead
  of being pinned by script on scroll, so it no longer jumps when it starts or stops sticking
* On narrow screens the column header follows the matrix's horizontal scroll through a CSS
  scroll-driven animation (script sync as fallback), so its titles no longer trail the cells
* Swiping sideways over the column header with a touchpad scrolls the matrix instead of triggering the
  browser's back/forward navigation


3.2.0
=====

`PR 814: Upgrade Cypress to 16 so all specs run on Chrome 158 <https://github.com/smaht-dac/smaht-portal/pull/814>`_

* Cypress: upgrade to 16.5.1; Cypress 14 aborted every CI runner on its second spec under Chrome 158
  ("* is not a valid URL"), so only 5 of the 17 specs ran
* Run the Cypress workflows on Node 22, which Cypress 16 requires
* Remove ``cy.end()`` and read ``Auth0Secret``, ``JWT_TOKEN`` and ``LOGIN_AS_USER`` with ``cy.env()``,
  as Cypress 16 dropped ``cy.end()`` and ``Cypress.env()``


3.1.1
=====

`PR 815: Check the Login button without clicking it in 03a/03b Cypress tests <https://github.com/smaht-dac/smaht-portal/pull/815>`_

* Cypress: for unauthenticated users, check that the Login / Register button is visible and enabled
  instead of clicking it; with Okta the click leaves the portal for the hosted sign-in page, which
  failed the remaining unauthenticated 03a/03b tests


3.1.0
=====

`PR 807: Support multiple periods and custom date ranges in Recent Releases <https://github.com/smaht-dac/smaht-portal/pull/807>`_

* Select several weeks or months with checkboxes, or apply a Custom date range; Reset returns to a
  single period, and Daily stays single-day (consecutive days go through Custom)
* Keep the selection in the URL (``dates``, ``months``, ``view=range&from&to``); homepage widget
  links still open the same period
* Show the selected period in the results heading: the month for a whole-month range, "Week of …"
  for a single week, and the year when the period falls outside the current year
* List each week once, under the month it ends in, with its combined file count; switching from
  Custom back to Weekly keeps the range's week selected
* Keep the current results while a Custom range is edited, until Apply
* Remove the unused Data Matrix view from Recent Releases
* Skip default facets in ``/recent_release_days`` to speed up the calendar
* Update SPC to 0.1.101 for the compound-search serialization fix
* Cypress: cover the checkbox selection and Custom range, and check that every month and week count
  in the list matches the file search total


3.0.0
=====

`PR 786: feat(auth): extract Okta PKCE migration <https://github.com/smaht-dac/smaht-portal/pull/786>`_

* Replace the Auth0 login with Okta login (Authorization Code with PKCE, run in the browser),
  using the new ``/okta_config`` endpoint and ``/okta/callback`` page
* Verify Okta ID tokens (RS256) against the issuer's JWKS; legacy HS256 tokens, such as admin
  impersonation, are verified as before. ``email_verified`` is not enforced yet
* Add ``okta.*`` settings, filled from the identity's ``ENCODED_OKTA_*`` values at startup, and
  allow the Okta issuer hosts in the Content Security Policy
* Enforce the NIH CADR restricted-email check on every request (``base.ini`` now names
  ``SMAHTAuth0AuthenticationPolicy``), and refuse a restricted address at ``/login`` before the
  session cookie is saved
* Let accounts the portal refuses, or whose registration is cancelled, sign out of Okta and log in
  with a different account
* Show the portal's login steps in a sign-in card that matches Okta's page
* Add ``@okta/okta-auth-js``, ``@okta/okta-react`` and ``react-router-dom`` (required by Okta React)
* Resolve frontend lint errors, and document the setup in ``docs/operations/okta_authentication.md``


2.15.32
=======

`PR 806: feat: update smaht data image on homepage <https://github.com/smaht-dac/smaht-portal/pull/806>`_

* Update image on homepage


2.15.31
=======

`PR 810: feat: update create an account doc <https://github.com/smaht-dac/smaht-portal/pull/810>`_

* Update create an account documentation
* Upload new screenshot images for okta login


2.15.30
=======

`PR 799: feat: documentation and copy updates <https://github.com/smaht-dac/smaht-portal/pull/799>`_

* Update Data Availability and Access page
* Update dbGaP Documentation page
* Correct Privacy Policy link in self registration modal
* Update Browse View Modal Text
* Fix documentation banner text overflowing its padding


2.15.29
=======

`PR 802: Group release summaries by donor and improve notification errors <https://github.com/smaht-dac/smaht-portal/pull/802>`_

* Groups the release summary's full list by donor, with tissue codes after the donor label
  (e.g. ``SMHT004 (Male, 57 yrs-old): 3AD, 3Q``) and file-format counts summed over its tissues
* Splits the overview into Core-assay, Non-core assay and Other data sections, with a count for
  each description and file format
* Removes the unused ``/get_released_files_text/`` endpoint
* Returns fixed user-facing errors from the notification status, email recipient and send endpoints,
  and logs the exception on the server instead of exposing its details


2.15.28
=======

`PR 805: Data Matrix: IngestionSubmission facets and columns <https://github.com/smaht-dac/smaht-portal/pull/805>`_

* Add facets and columns to the IngestionSubmission page


2.15.27
=======

`PR 798: Add props to ontology term for tissue info <https://github.com/smaht-dac/smaht-portal/pull/798>`_

* add internal_code and standardized_recovery_description props to ontology term for tissue browser


2.15.26
=======

`PR 800: Data Matrix: Reorder colums for Bulk WGS <https://github.com/smaht-dac/smaht-portal/pull/800>`_

* Move Fiber-seq next to WGS - PacBio in the Data Matrix's Bulk WGS column group


2.15.25
=======

`PR 803: feat: add status facet back to browse and search tables <https://github.com/smaht-dac/smaht-portal/pull/803>`_

* Add status facet to file tables


2.15.24
=======

`PR 804: feat: reorder benchmarking page tissue codes <https://github.com/smaht-dac/smaht-portal/pull/804>`_

* Reorder tissue names on benchmarking pages to include the code first
* Correct the benchmarking tissue description to list five tissue types (adding skin) instead of four


2.15.23
=======

`PR 801: Add Sequencing Center to Browse by File chart's Group By menu <https://github.com/smaht-dac/smaht-portal/pull/801>`_

* Adds a "Sequencing Center" (``sequencing_center.display_title``) option to the Browse by File bar chart's
  Group By menu; Donor and Protected Donor charts keep their default list
* Resets an already-initialized chart to its page's default fields on mount, so a Group By picked on
  Browse by File no longer carries over to Browse by Donor as a raw field name


2.15.22
=======

`PR 797: Bump nginx to 1.31.9 (CVE-2026-123633, CVE-2026-123007) <https://github.com/smaht-dac/smaht-portal/pull/797>`_

* Bumps the production nginx pin in ``deploy/docker/production/install_nginx_bookworm.sh`` from
  stable ``1.30.4`` to mainline ``1.31.9`` (njs ``1.0.1`` -> ``1.0.2``, the build matching nginx
  1.31.9), addressing the HTTP/2 advisories CVE-2026-123633 and CVE-2026-123007 listed at
  https://nginx.org/en/security_advisories.html (fixed in 1.31.9+ and 1.30.7+). The apt source moves
  from ``nginx.org/packages/debian/`` to ``nginx.org/packages/mainline/debian/`` (bookworm, amd64
  and arm64 both publish the exact packages); versions stay exact pins, and the signing-key
  fingerprint checks, ``signed-by=`` verification, base image, uid/gid 121 and ``nginx.conf`` are unchanged.
* Updates version references in comments/docstrings (``Dockerfile``, ``nginx.conf``,
  ``test_nginx_failover.py``).


2.15.21
=======

`PR 794: feat: separate renamed and retracted files in tabs <https://github.com/smaht-dac/smaht-portal/pull/794>`_

* Separate Retracted Files and Renamed Files tables in tabs
* Consolidate static sections and render just one


2.15.20
=======

`PR 795: eHAT-Seq and scATAC-Seq updates <https://github.com/smaht-dac/smaht-portal/pull/795>`_

* Update annotated file names script so VCFs with germline and somatic variants don't include the string ``germline``
* Add enums to ``File.data_type`` and ``Software.category`` for scATAC-Seq


2.15.19
=======

`PR 792: feat: publication page update <https://github.com/smaht-dac/smaht-portal/pull/792>`_

* Make publication thumbnails clickable/expandable
* Pull files using previous_dois in addition to the current doi value


2.15.18
=======

`PR 793: Protected status mixin <https://github.com/smaht-dac/smaht-portal/pull/793>`_

* Add a protected_status mixin and use for ProtectedDonor and other ProtectedDonor linked metadata as a guard against public release.
* Add a script to allow generation of submitr compatible workbooks for non-submittable items as a convenience


2.15.17
=======

`PR 790: Cord blood release <https://github.com/smaht-dac/smaht-portal/pull/790>`_

* Add cord blood enums
* Update annotated file names script for cord blood samples


2.15.16
=======

`PR 791: Speed up and stabilize Cypress data tests <https://github.com/smaht-dac/smaht-portal/pull/791>`_

* Fix DataMatrix: clicking the already active matrix mode tab no longer clears results with a permanent spinner
* Speed up the Cypress data tests (09b covering combinations, single-pass matrix row checks, concurrent popover API total checks, SPA navigation in 09a/11a/11b) without reducing coverage
* Fix flaky Cypress tests: matrix loading waits, retry cascade in 09a, timeline toggle (01), browse menu navigation (03a/03b), detached rows and detail panels (03b), Hardy Scale N/A donors (11b), Sample Integrity load (09b), benchmarking tab load (06)
* Fail the Cypress data matrix checks when columns fall under the N/A column group, listing the affected columns


2.15.15
=======

`PR 787: Add SNV callset metadata TSV downloads to the Consortium Hub <https://github.com/smaht-dac/smaht-portal/pull/787>`_

* Rename the "Filtered Somatic Variant Callsets" quick link to "Filtered Somatic SNV Callsets (vcf)"
* Add download buttons for the v1 and v2 SNV callset metadata TSVs, resolving each file's ``href`` by UUID
* Disable download buttons for files the user cannot access, with a tooltip explaining why
* Move the ResourceFile search into a shared ``useResourceFileSearch`` hook, also used by the bulk donor metadata download button
* Add WGS - MGI, WGS - Ultima Genomics and SBX-D - Roche to the Bulk WGS column group in the data matrix
* Show HG002 as the donor label for hg002 in the data matrix


2.15.14
=======

`PR 773: feat: update donor browse dropdown requests <https://github.com/smaht-dac/smaht-portal/pull/773>`_

* Remove redundant fetches
* Update donor assay and tissue data to use context provider


2.15.13
======

`PR 782: fix: update facet overrides on portal pages <https://github.com/smaht-dac/smaht-portal/pull/782>`_

* Fix facet overrides in embedded search tables and data release page


2.15.12
=======

`PR 789: publication schema updates <https://github.com/smaht-dac/smaht-portal/pull/789>`_

* Add previous dois property to publication schema for easier provenance tracking of publication items
* add uniqueKey = true for doi (aleady is required) to enforce uniqueness.


2.15.11
=======

`PR 788: improve release email summary <https://github.com/smaht-dac/smaht-portal/pull/788>`_

* Release email summary (``/get_released_files_summary/``): add a compact overview of new and
  retracted data (file, donor, tissue and assay counts, with links) above the full per-tissue
  list; list tissues alphabetically with spelled-out donor sex and age
* Read released files with a single search instead of the ``recent_files_summary`` aggregation


2.15.10
=======

`PR 775: feat: improve renamed files table UI <https://github.com/smaht-dac/smaht-portal/pull/775>`_

* Add facets to retracted and renamed files tables
* Add a default-hidden "Retraction Date" facet to File, shown first in the retracted files table
* Show a scroll shadow on both tables while there are more rows below


2.15.9
======

`PR 785: update lock file <https://github.com/smaht-dac/smaht-portal/pull/785>`_

* Update pyproject.toml and lock file to reflect new dcicutils version


2.15.8
======

`PR 784: style: align publication thumbnails to top <https://github.com/smaht-dac/smaht-portal/pull/784>`_

* Align thumbnails on publication items to the top of container


2.15.7
======

`PR 761: WF Sample and File Nomenclature v3.0 <https://github.com/smaht-dac/smaht-portal/pull/761>`_

* Update Sample and File Nomenclature documentation to version 3.0


2.15.6
======

`PR 771: feat: pathology manifest download <https://github.com/smaht-dac/smaht-portal/pull/771>`_

* Create new pathology manifest download button


2.15.5
======

`PR 779: Data matrix: Benchmarking Donor x Assay tab and WGS Coverage view updates <https://github.com/smaht-dac/smaht-portal/pull/779>`_

* Show the matrix-mode tab bar in the Benchmarking data matrix with only the Donor x Assay tab, via a
  new ``matrixModeTabs`` DataMatrix prop that limits which mode tabs render (default: all)
* Rename the data matrix Coverage toggle to "WGS Coverage"
* In coverage view, fill cells that have files but no coverage value with a light blue (``#E7F1FA``)
  so they read as the same data as the Files view


2.15.4
======

`PR 781: Update path report outcome description <https://github.com/smaht-dac/smaht-portal/pull/781>`_

* Add specific information regarding unacceptable pathology report outcomes.


2.15.3
======

`PR 780: Update publication view to use citation_addon property <https://github.com/smaht-dac/smaht-portal/pull/780>`_

* Update publication view to use citation_addon property


2.15.2
======

`PR 778: Fix typo in facet <https://github.com/smaht-dac/smaht-portal/pull/778>`_

* Fix "SMaHT Variant Call Sets" facet title


2.15.1
=======

`PR 776: feat: add new files to genome reference table <https://github.com/smaht-dac/smaht-portal/pull/776>`_

* Update Genome Reference Page


2.15.0
======

`PR #716: Data-release email notifications <https://github.com/smaht-dac/smaht-portal/pull/716>`_

* Users with dbGaP access can subscribe to data-release emails from their profile page
* New admin-only Notification Status page to compose plain-text announcements, preview
  them, insert a summary of released and retracted files, and send a test email or an email
  to all subscribers (sending to all is limited to named accounts)
* New ``EmailNotification`` item type recording sent announcements


2.14.0
======

`PR 777: Add call_set to output files <https://github.com/smaht-dac/smaht-portal/pull/777>`_

* Add admin-only ``call_set`` (``name``, ``category``) to ``OutputFile`` and ``ExternalOutputFile``
* Replace the Data Description file facet with a Call Set facet grouped by category


2.13.13
=======

`PR 774 Another User management script update <https://github.com/smaht-dac/smaht-portal/pull/774>`_

* submits_for is set from submission-center code(s) in OC spreadsheet (used to be Yes or blank). 
* On update they replace the existing value; a change in order alone is not treated as a change.
* A blank or NIH-only cell removes submits_for (delete_fields).


2.13.12
=======

`PR 763 Generate static section workbooks <https://github.com/smaht-dac/smaht-portal/pull/763>`_

* Add new command for generating StaticSection workbook for publication static sections


2.13.11
=======

`PR 770: Update User management script <https://github.com/smaht-dac/smaht-portal/pull/770>`_

* include submission_center updating functionality
* if user is revoked=Yes in sheet their groups, submission_centers and consortia are removed
* updated warnings/logging


2.13.10
=======

`PR 767: Data matrix: case-insensitive assay mapping, auto row grouping, and reliable Benchmarking tab visibility <https://github.com/smaht-dac/smaht-portal/pull/767>`_

* Fix the Benchmarking tab sometimes being hidden or never loading: tab visibility now comes from an
  up-front ``/search/`` file count per tab instead of a 10s fallback timer and the selected matrix's
  (facet-filtered) results. Failed counts keep the tab visible.
* Make DataMatrix ``valueChangeMap`` lookups case-insensitive and align default column groups with
  backend spelling (e.g. ``Fiber-seq``, ``RNA-seq - Illumina``); remove redundant assay mappings.
* Resolve unknown composite assay values (e.g. ``Hi-C - NewSequencer``) onto their base column group
  and use the resolved map for browse links.
* Keep all raw assay/platform values mapping to one display value when filtering Donor x Tissue browse links.
* Assign row values not listed in any row group (e.g. new cell lines) to the single group whose
  ``customUrlParams`` they satisfy.
* Add ``COLO829VAI`` to the Benchmarking "Cell Line" row group.


2.13.9
======

`PR 768: feat: add colo829 vai tab on benchmarking table <https://github.com/smaht-dac/smaht-portal/pull/768>`_

* Add new benchmarking tab for colo829 vai


2.13.8
======

`PR 744: Add sample_summary.cell_lines to File calculated properties <https://github.com/smaht-dac/smaht-portal/pull/744>`_

* Adds ``sample_summary.cell_lines`` to File calculated properties, reporting resolved CellLine
  ``code`` values for files linked through direct ``CellCulture`` sample sources or
  ``CellCultureMixture`` component cultures.
* Refactors File cell culture/cell line item utility traversal to compute sample sources once and
  avoid redundant CellCultureMixture-to-CellLine expansion.
* Adds focused non-workbook unit coverage for tissue-only, direct CellCulture, and
  CellCultureMixture cell-line traversal paths.
* Documents testing guidance in ``AGENTS.md`` to prefer targeted non-workbook tests for new behavior
  and avoid mutating workbook items unless mutation is explicitly under test.


2.13.7
======

`PR 766: VAI COLO cell lines dataset and access status  <https://github.com/smaht-dac/smaht-portal/pull/766>`_

* Added new dataset for VAI COLO cell lines to the release_file command and dataset schema mixin.
* Added new access status mapping for sequencing supplement files for STORM-seq


2.13.6
======

`PR 762: Add tissue sample metadata transfer command <https://github.com/smaht-dac/smaht-portal/pull/762>`_

* Added a command to transfer selected metadata from NDRI TPC tissue samples to matching non-TPC samples.

2.13.5
======

`PR 764: Publication schema updates <https://github.com/smaht-dac/smaht-portal/pull/764>`_

* Properties
  - publication_categories - an array of categories with a suggested enum of 5 values
  - citation_addon - a string for text that can be added to end of citation in overview page - eg. accepted in Cell
* Adjusted facets - added categories and scope
* Adjusted columns - added categories as hidden. 


2.13.4
======

`PR 765: Update donor browse test limits and align Data Matrix button heights <https://github.com/smaht-dac/smaht-portal/pull/765>`_

* Increased the maximum expected count from 25 to 150 for three tissue-sequencer
  pairs in the donor browse Cypress tests.
* Matched the Data Matrix Refresh button height to Export using a shared line-height.


2.13.3
======

`PR 748: Pathology manifest backend <https://github.com/smaht-dac/smaht-portal/pull/748>`_

* Adds SAMPLE_PATHOLOGY metadata manifest backend functionality to smaht-portal.
* Adds to document describing the pathology manifest generation and download process to ``docs/source/manifest.rst``.
* Added unit tests
* NOTE: UI updates will be needed to support the new pathology manifest download functionality.


2.13.2
======

`PR 755: Publication updates <https://github.com/smaht-dac/smaht-portal/pull/755>`_

* Added Coming Soon styling and disabled publication title links for publications
  tagged with ``suppress_links``.
* Hide data analyzed statistics and the supplementary file table for publications
  tagged with ``suppress_data_banner``.
* Added clickable images with an enlarged modal view for static content.
* Updated publication citations, navigation, supplementary data labels, and page styling.
* Refreshed the publication collection header image and Benchmarking page layout.

2.13.1
======

`PR 760: Add user subscription property <https://github.com/smaht-dac/smaht-portal/pull/760>`_

* Added boolean property to User schema to indicate if the user has enrolled in the data release subscription service - default=false.

2.13.0
======

`PR 757: Harden OC user loading <https://github.com/smaht-dac/smaht-portal/pull/757>`_

* Hardened OC user loading with explicit create, update-changed, update-all,
  and validation-only modes.
* Added duplicate-email detection, safe link normalization, fresh database-backed
  reads, and idempotent update behavior.
* Preserved existing values for blank spreadsheet flags and protected DAC
 submission access during updates.
* Removed unsafe write retries to prevent accidental duplicate updates.
* Added comprehensive loader and safety tests and restored enforcement of the
 repository lint gate.
* Hardened manifest filename assertions and resolved the related Checkmarx
 unchecked-input finding.


2.12.3
======

`PR 758: fix(docker): move production image off EOL Debian bullseye to bookworm <https://github.com/smaht-dac/smaht-portal/pull/758>`_

* Moves the production image base from ``python:3.11.12-slim-bullseye`` to
  ``python:3.11.16-slim-bookworm``. Debian 11 bullseye LTS ended 2026-08-31, after which
  ``bullseye-security`` kept advertising package versions whose ``.deb`` files had been pruned
  from the pool, so a clean-cache ``docker build`` failed with apt 404s (exit 100) in both the
  builder and runtime stages. Debian 12 is under Debian LTS through 2028-06-30, outlasting
  Python 3.11's own 2027-10 EOL.
* Pins nginx to the nginx.org stable series at ``1.30.4-1~bookworm`` (njs ``1.0.1``), renaming
  ``install_nginx_bullseye.sh`` to ``install_nginx_bookworm.sh``. The previous ``1.21.6`` mainline
  pin required ``libssl1.1``, which bookworm does not ship and bullseye no longer serves.
* Enables apt signature verification for the nginx.org repository: the ``deb [ trusted=yes ]``
  source and deprecated ``apt-key adv`` keyserver fetch are replaced by a ``signed-by=`` keyring
  built from nginx.org's published key bundle, with all three expected fingerprints checked.
* Removes two unreferenced nginx install scripts:
  ``deploy/docker/production/install_nginx.sh`` (half-templated and syntactically broken) and
  ``deploy/docker/local/install_nginx.sh`` (buster-era).
* Adds static contract checks that keep ``BASE_IMAGE`` off an end-of-life Debian release, keep the
  nginx script's apt suite on the same release as the base image, and fail if remote apt signature
  verification is disabled again.
* No behavior change: the nginx user/group stay at uid/gid 121, ``nginx.conf`` is comment-only
  changed, and all 10 cases of the offline failover/retry harness pass against nginx 1.30.4.
* ``deploy/docker/postgres`` (already bookworm) and ``deploy/docker/elasticsearch`` (Amazon Linux,
  no apt) were verified unaffected and are unchanged.


2.12.2
======

`PR 753: feat: add smaht snv pipeline v2 to pipeline docs <https://github.com/smaht-dac/smaht-portal/pull/753>`_

* Update pipeline docs with new pipeline
* Move badge styles into larger scope


2.12.1
======

`PR 754: Fix transcript info code check for RNA QC files <https://github.com/smaht-dac/smaht-portal/pull/754>`_

* Annotated filename generation no longer requires a transcript information code for
  RNA Quantification files that are also in the ``Quality Control`` data category.


2.12.0
======

`PR 747: Archive source files during the file release <https://github.com/smaht-dac/smaht-portal/pull/747>`_

* Adds an opt-in ``--archive`` option to ``release-file``. When a final output BAM or CRAM is
  released with it, the source files of the associated file set(s) are archived, i.e.
  ``s3_lifecycle_category`` is set to ``long_term_archive`` on the submitted unaligned reads,
  the submitted CRAMs and the FASTQs that were generated from those CRAMs. This replaces the
  manual ``archive_unaligned_reads`` and ``archive_broad_crams_and_fastqs`` steps in magma.
* The archive patches are part of the regular two-step release flow, so they are listed in
  the release summary (counted by item type and file format), validated, and applied
  together with the other patches.
* Files that already have an ``s3_lifecycle_category`` are never archived. A warning is
  reported for those unless they are already set to ``long_term_archive``.


2.11.2
======

`PR 750: update VISTA-seq mapping in data matrix <https://github.com/smaht-dac/smaht-portal/pull/750>`_

* Renames the ``VISTA-META-seq``, ``scVISTA-META-seq``, and ``Microbulk VISTA-META-seq`` data matrix
  assay mappings to ``META-VISTA-seq``, ``scMETA-VISTA-seq``, and ``Microbulk META-VISTA-seq``,
  matching the updated backend assay display titles.
* Updates the corresponding Cypress post-deploy data matrix assertions.


2.11.1
======

`PR 749: feat: popover update to publication view <https://github.com/smaht-dac/smaht-portal/pull/749>`_

* Add popover for statistics link button and file search view when users are logged out
* Add string at the end of citation for SNV paper


2.11.0
======

`PR 736: Add validators for donor linked protected items <https://github.com/smaht-dac/smaht-portal/pull/736>`_

* Adds validators to enforce that a donor's linked protected items ('MedicalHistory', 'Demographic', 'FamilyHistory', 'DeathCircumstances' and 'TissueCollection') are only linked to ProtectedDonor items.
* Pulls in new snovault for fix for skip_links options


2.10.0
======

`PR 746: Add publication author_info schema support <https://github.com/smaht-dac/smaht-portal/pull/746>`_

* Adds optional ``author_info`` on ``Publication.authors`` as an array of constrained strings,
  supporting ``co-first author``, ``co-corresponding author``, and ``corresponding author``.
* Adds focused publication schema/type test coverage and workbook fixture updates to exercise
  ``author_info`` while preserving existing citation and short-citation behavior.
* Includes the publication author formatting and table-rendering follow-up already present on this
  branch, covering helper-based author formatting and the updated publication table/view rendering.


2.9.1
======

`PR 743: feat: publication pages followup <https://github.com/smaht-dac/smaht-portal/pull/743>`_

* Fixes ``PublicationView``'s static content sections to fall back correctly when a linked
  ``StaticSection`` is redacted for the viewer (e.g. still ``in review``), instead of rendering an
  empty "Reference Set Generation" or "Key / Novel Findings" section.
* Adds borders and spacing around the publication search tables and their facet dropdowns, and
  makes long facet lists horizontally scrollable on mobile.
* Bumps ``@hms-dbmi-bgm/shared-portal-components`` to ``0.1.101``.


2.9.0
======

`PR 637: feat: publication view <https://github.com/smaht-dac/smaht-portal/pull/637>`_

* Implement page for publication items


2.8.2
=====

`PR 734: WF Add annotated file names for scRNA-Seq data <https://github.com/smaht-dac/smaht-portal/pull/734>`_

* Update annotated file names script for scRNA-Seq data


2.8.1
=====

`PR 742: Rename VISTA-Seq to VISTA-META-seq in data matrix <https://github.com/smaht-dac/smaht-portal/pull/742>`_

* Renames the VISTA assay label from ``VISTA-Seq`` to ``VISTA-META-seq`` in the Donor x Tissue
  data matrix and its Cypress coverage.
* Raises ``MAX_BUCKET_COUNT`` (30 -> 200) in ``data_matrix_aggregations``, fixing a silent
  undercount where donors with low file counts in a tissue could be dropped from the Donor x
  Tissue matrix once that tissue's donor cardinality exceeded the old limit.


2.8.0
=====

`PR 728: Link fixed TissueSamples to their fresh/frozen source samples <https://github.com/smaht-dac/smaht-portal/pull/728>`_

* Adds a ``linked_fixed_samples`` field on fresh/frozen ``TissueSample``\ s, linking to
  TPC-submitted fixed ``TissueSample``\ s from the same tissue block (donor + protocol-pair
  match), restricted to admin-editable (``restricted_fields``).
* Adds a validator enforcing that ``linked_fixed_samples`` can only be set on a GCC-submitted
  fresh/frozen sample, targeting valid TPC-submitted fixed samples of the matching protocol and
  donor.
* Adds calculated properties ``pathology_reports`` (rev-link) and ``associated_pathology_reports``
  on ``TissueSample``, so a fresh/frozen sample surfaces the pathology reports of its linked fixed
  samples.
* Adds a new admin CLI command, ``associate-fixed-samples``, to populate or remove
  ``linked_fixed_samples`` across TissueSamples (supports ``--all``, ``--search-query``,
  ``--identifiers``/``--identifiers-file`` scopes, ``--delete``, and dry-run), including
  reconciliation of stale links and warnings for orphaned fresh/fixed groups.
* Adds ``FRESH_TO_FIXED_PROTOCOL_MAP`` and related helpers (``get_fixed_to_fresh_protocols``,
  ``get_protocol_id_from_external_id`` usage) centralizing the fresh/fixed protocol-code mapping
  used by both the validator and the linking script.
* Expands test coverage for ``TissueSample`` item utils and types to cover the new field,
  calculated properties, and validation logic.


2.7.1
=====

`PR 740: Fix: Donor x Tissue matrix cells don't dim on click <https://github.com/smaht-dac/smaht-portal/pull/740>`_

* Fixes the Data Matrix's Donor x Tissue tab so clicking a cell dims the other cells, matching the
  existing Donor x Assay / Tissue x Assay behavior.
* Removes the ``disableBlockOpen`` flag that was preventing ``openBlock`` state from ever being set
  in Donor x Tissue mode, and the now-dead early-return branch in ``StackedBlockVisual``'s
  ``handleBlockClick``.


2.7.0
=====

* Add an admin-only control panel to the User profile page that lets administrators edit a
  user's ``status``, ``groups``, and ``submits_for`` (submission centers) through searchable
  controls, applied as a single atomic PATCH of only the changed fields after a confirmation
  modal. The full ``status`` enum and all schema groups (including ``admin`` and
  ``read-only-admin``) are exposed, and an admin may edit their own account (warn-only). The
  panel is frontend-only: authorization is enforced by the existing backend
  ``restricted_fields`` permission, and the client-side admin gate is cosmetic. The panel is
  client-rendered only (never in server-rendered output).


2.6.6
=====

`PR 738: fix: remove symlink node_modules <https://github.com/smaht-dac/smaht-portal/pull/738>`_

* Remove node_modules symlink
* Change gitignore to include symlink


2.6.5
=====

`PR 735: fix 500 on self-registration when no Auth0 email was established <https://github.com/smaht-dac/smaht-portal/pull/735>`_

* Fixes an HTTP 500 (``IndexError``) on ``POST /create-unauthorized-user``: the restricted-email
  check ran ahead of the Auth0 email-match check, so the internal "no auth0 authenticated e-mail
  supplied" placeholder was passed to ``email_is_not_restricted`` and failed to parse. Callers with
  no established Auth0 email now get the intended 401.
* ``email_is_not_restricted`` now refuses an address whose domain cannot be determined with
  ``HTTPForbidden`` instead of raising ``IndexError``.
* Restricted domain/email semantics and self-registration privilege stripping are unchanged.


2.6.4
=====

`PR 733: update bulk donor manifest script to represent 89 as '89+' <https://github.com/smaht-dac/smaht-portal/pull/733>`_

* Handles the case where donor age is 89 and represents it as "89+" in the bulk donor manifest
* Ensures no newline characters are present in the bulk donor manifest output


2.6.3
=====

`PR 732: add SMAHT tissue color scheme data and fix donor x tissue column ordering <https://github.com/smaht-dac/smaht-portal/pull/732>`_

* Add the SMAHT tissue color scheme JSON data file
* Sort Donor x Tissue matrix columns by TPC tissue code within each germ layer


2.6.2
=====

`PR 723: test: add Cypress coverage for Data Matrix Export dropdown (Screenshot PNG / Export JSON) <https://github.com/smaht-dac/smaht-portal/pull/723>`_

* Add Cypress spec for the Data Matrix Export dropdown, covering both Screenshot PNG and Export JSON functionality


2.6.1
=====

`PR 727: add annotation mixin to supp file <https://github.com/smaht-dac/smaht-portal/pull/727>`_

* Add annotation mixin to supplementary file schema to support the `annotated_file_name` script


2.6.0
=====

`PR 719: Add restore-devtest-db command for snapshot-based devtest DB restore <https://github.com/smaht-dac/smaht-portal/pull/719>`_

* Add the ``restore-devtest-db`` operator command, which rebuilds the ``smaht-devtest``
  RDS database from a fresh snapshot of production and repoints the devtest IDENTITY
  secret at the new instance. See ``docs/operations/restore_devtest_db.md``.
* Update ``dcicsnovault`` to the newest compatible release ``11.34.0`` (within the
  existing ``^11.30.0`` constraint). ``11.34.0`` drops its ``pmdarima`` dependency,
  which had been transitively supplying ``pandas``; ``pandas`` is now declared
  directly (``^3.0.0``, unchanged resolution ``3.0.3``) so the existing
  ``create-bulk-donor-manifest`` command keeps working.


2.5.1
=====

* Disable Postgres revision-history tracking for ``Workflow`` and ``MetaWorkflowRun`` items, and add a deployment command that uses set-based deletion per item type to purge already-stored historical propsheet rows while preserving each item's current version.
* Emit bounded, structured progress events (initialization, resource/revision inventory scan start/periodic/complete, target-RID discovery, and cleanup phase/per-type boundaries) so a long-running ``delete-revision-history`` invocation stays visible instead of appearing silent, without changing its SQL, transaction, or batching behavior. Production evidence then showed the ``logger.info``-only path was not reliably reaching CloudWatch, so every operator-critical event and inventory summary line (per-type and database-total) is now also written directly and flushed to stdout, the one channel confirmed to reach CloudWatch, independent of logger level/handler configuration.
* Add ``create-mapping-on-deploy-verbose`` and use it in the deployment path in place of ``create-mapping-on-deploy``: it raises only the two logger namespaces that own this infrequent command's own mapping/reindex decision narration (previously silently dropped by a ``dcicsnovault`` logger-scoping gap the same package's source has acknowledged since January 2022) to INFO, and adds one narrow log line distinguishing an existing index being rebuilt due to a mapping/signature mismatch from a first-time index creation, without altering mapping comparison, signature generation, index deletion/recreation, reindex selection, or queueing behavior.
* Split ``delete-revision-history``'s single ``--batch-size`` into two independently configurable settings: a new ``--scan-batch-size`` (default 2000) bounding the read-only resource/revision inventory scans, and the existing ``--batch-size`` (default 500, unchanged) bounding deletion/would-be-deletion candidate pages and write transactions. Progress/boundary output now reports each phase's own batch size unambiguously; SQL predicates, ordering, transaction/commit boundaries, keyset advancement, interruption/resume, idempotency, and dry-run non-mutation are unchanged - this is page sizing only.
* Expand the ``delete-revision-history`` purge list from ``Workflow``/``MetaWorkflowRun`` to eight item types (``AccessKey``, ``FileFormat``, ``Workflow``, ``WorkflowRun``, ``MetaWorkflow``, ``MetaWorkflowRun``, ``Page``, ``StaticSection``), setting ``track_revisions = False`` on each type's own leaf class (never on a shared abstract base also extended by unrelated types like ``CellCulture``/``CellSample``/``CellCultureSample``), fixing a missing-comma adjacent-string-literal bug that had silently merged two of the intended targets into one bogus tuple element, and adding a registry-wide invariant test plus per-type revision-history-disabled coverage for every newly-added type.
* ``Tissue`` and ``TissueSample`` were briefly added to the purge list above and then removed on the same (still unreleased) branch: the captain decided both may need revision history in the future, so their Postgres revision tracking remains enabled (the ordinary Snovault default) and neither is ever selected for cleanup. Added a registry-level test proving both stay tracked and unpurged, and positive coverage proving representative edits continue to produce accessible ``@@revision-history`` entries.

  
2.5.0
=====

`PR 718: Submission Status: Add Auto-review QC <https://github.com/smaht-dac/smaht-portal/pull/718>`_

* Add automated file set QC review to the Submission Status page: evaluate Warn/Fail QC
  metrics on submitted and processed files and group coverage against target, then tag
  file sets ("reviewed", plus "ready_to_release" when they pass) and record an
  auto-review comment for each QC problem. Existing manual tags and comments are kept.
* Add an "Auto-review QC" action in the "QC status" column header (admin-only, with
  confirmation) that reviews every file set in the current view at once.
* Fix tissue filtering so benchmarking file sets (whose ``tissue_type`` omits the code
  prefix) are no longer dropped, and add ``tissue_type`` to the file set embedded list.


2.4.4
=====

`PR 714: fix: decrease select-all file limit to 3000 <https://github.com/smaht-dac/smaht-portal/pull/714>`_

* Decrease the "Select All" upper limit from 8000 to 3000 files
* Update the disabled-state tooltip to reflect the new limit


2.4.3
=====

`PR 724: fix: donor age on donor view <https://github.com/smaht-dac/smaht-portal/pull/724>`_

* Support "+" age in donor view
* Add popover for age field


2.4.2
=====

`PR 721: Harden nginx failover and observability while deferring the RSS-limit increase <https://github.com/smaht-dac/smaht-portal/pull/721>`_

nginx failover reliability and observability for worker SIGKILL/restart churn. The
per-worker ``rss_limit`` remains at ``450MB`` pending task-wide capacity evidence.

* ``deploy/docker/production/nginx.conf`` changes:

  * Make all 5 workers active in ``upstream app`` (port 6547 was ``backup``). This is a
    request-distribution change at the unchanged 450MB cap; failover is preserved by
    ``proxy_next_upstream``. (Note: warming the formerly-cold worker's lazy Node SSR
    children can raise task RSS even though the parent-process cap is unchanged.)
  * Reduce upstream ``fail_timeout`` from ``45s`` to ``15s`` so a recovered peer becomes
    selectable again sooner; ``max_fails`` left at its default (1). (The real pserve
    socket-ready time after SIGKILL is unmeasured; 15s is revisited once measured.)
  * Bound retry fan-out with ``proxy_next_upstream_tries 2`` (at most **two total** upstream
    attempts, not two retries) and ``proxy_next_upstream_timeout 30s`` (bounds only when a
    handoff to another peer may be *initiated* -- **not** an end-to-end request deadline).
    Deliberate availability trade: a request that hits two failed peers can error even if a
    third is healthy, in exchange for bounded amplification. Retry method policy is nginx's
    default: POST/LOCK/PATCH are not retried once sent to an upstream (after-send protection
    against duplicate side effects), while a pre-send connection failure and non-protected
    methods (GET/HEAD/PUT/DELETE/OPTIONS/...) may retry -- it is **not** "GET/HEAD only".
  * Add a targeted ``upstream_debug`` access log (to ``/dev/stdout``) for multiple-attempt
    failover and upstream 502/504 gateway failures. It logs ``$request_method`` and ``$uri``
    (no query string) plus ``$request_id``, but not the client address; ordinary application
    5xx responses remain solely in the LB log. This separate stream's retention/access
    controls must match the LB log's.
* Add ``RUN nginx -t`` to the production ``Dockerfile`` so the config is validated against the
  pinned nginx 1.21.6 during the CI Docker build, and add an offline behavioral harness
  (``deploy/docker/production/test_nginx_failover.py``) for the retry/method/logging cases.


2.4.1
=====

`PR 722: Down-sample Sentry performance transactions for the internal /index endpoint <https://github.com/smaht-dac/smaht-portal/pull/722>`_

* Replaces the flat ``traces_sample_rate`` with a ``traces_sampler`` in ``init_sentry`` (``src/encoded/__init__.py``) that samples the continuously-polled indexer ``/index`` transaction at a very low nonzero rate (0.001), preserves inherited sampling decisions for other transactions, and keeps locally started user-facing transactions at the normal 0.1 rate. This contains Sentry transaction-quota burn driven by the indexer without changing error/exception capture, which remains governed by the separate ``sample_rate`` (kept at its default 1.0).


2.4.0
=====

`PR 704: feat: add JSON and PNG screenshot export for Data Matrix <https://github.com/smaht-dac/smaht-portal/pull/704>`_

* Add JSON export of the current Data Matrix view, including all row/column data and summary counts, with a timestamped filename
* Add PNG screenshot export of the current Data Matrix view, including the visible matrix and its surrounding UI, with a timestamped filename


2.3.9
=====

`PR 720: fix: preserve Donor/Cohort toggle state across href changes (facet selection, "Explore Donors", etc.) <https://github.com/smaht-dac/smaht-portal/pull/720>`_

* Fixes a bug where the Donor/Cohort toggle state was lost when navigating to a new URL (e.g. selecting a facet, clicking "Explore Donors", etc.) by preserving the toggle state in the URL query string and restoring it on page load.


2.3.8
=====

* Preserve the Donor and Protected Donor browse ``/peek-metadata/`` optimization while using the progressive, concurrency-limited row-data queue: both callers share an explicit URL contract with ``skip_default_facets=true`` and request only ``sample_summary.tissues``, ``assays.display_title``, and ``file_size``.
* Avoid the HTTP 400 caused by combining ``skip_default_facets=true`` with ``additional_facet=type``. The File count now comes from the GET ``/peek-metadata/`` response's ``total`` alongside its ``facets``.


2.3.7  
=====
Fix /ingestion_status route collision with SMaHT's ingestion-status endpoints

* Fixes a bug where SMaHT's per-submission ingestion status endpoint reused Snovault's
  ``ingestion_status`` Pyramid route name, silently displacing Snovault's ``/ingestion_status``
  queue-health route. SMaHT's routes are renamed to ``submission_ingestion_status`` (current
  ``/ingestion-status/{submission_uuid}`` path) and ``legacy_submission_ingestion_status``
  (legacy ``/ingestion_status/{submission_uuid}`` path used by older smaht-submitr clients,
  preserved for compatibility); their URLs and behavior are unchanged. Snovault's
  ``/ingestion_status`` queue-health route now coexists with both.
* Updates ``dcicsnovault`` to ``11.33.0`` (from ``11.32.1``); the pinned range in
  ``pyproject.toml`` (``^11.30.0``) is unchanged. Confirmed Snovault's ``ingestion_status``
  route registration is unchanged in this version.


2.3.6
=====

`PR 711: Fix label_overrides not applying to FacetCharts on Donor/Protected Donor browse pages <https://github.com/smaht-dac/smaht-portal/pull/711>`_

* Fixes a bug where label_overrides were not being applied to FacetCharts on Donor and Protected Donor browse pages


2.3.5
=====

`PR 710: update annotated filename for SupplementaryFiles with category Annotation <https://github.com/smaht-dac/smaht-portal/pull/710>`_

* added genome annotation data class for benchmarking cell lines - for supplementary files to annotated_file_name script


2.3.4
=====

`PR 713: refactor: load donor browse row data progressively with a concurrency-limited queue <https://github.com/smaht-dac/smaht-portal/pull/713>`_

* Donor browse: load per-donor file data (tissues, assays, file count, file size) via a
  concurrency-limited queue (``DonorDataProvider``) so rows populate in display order
* Each donor issues one ``/peek-metadata/`` request with ``skip_default_facets=true``, cutting
  Elasticsearch aggregation work from 21 default File facets to 3


2.3.3
=====

`PR 703: Fix column-header select-all checkbox to select all matching files in Recent Releases page <https://github.com/smaht-dac/smaht-portal/pull/703>`_

* Fix the column-header select-all checkbox on file tables (e.g. Recent Releases) so it selects every matching file across all pages instead of silently capping at ``defaultPageSize``


2.3.2
=====

* Homepage (``/home``) efficiency and correctness fixes:

  * Dedupe redundant ES searches: run one ``limit=0`` search per distinct param dict
    (6 instead of 14) and derive every stat (total + facet counts) from that single
    captured response.
  * Stop mutating shared state from concurrent worker threads: build each search's
    param dict as a copy, and set the admin ``remote_user`` / strip the auth header on
    the subrequest rather than the shared parent request.
  * Never render the internal ``-1`` error sentinel to clients: failed sub-searches now
    coerce to ``0``.
  * ``generate_unique_facet_count`` no longer raises ``KeyError`` when a facet is absent
    from the response; a missing facet degrades to a count of ``0``.
  * Remove the unused ``pytz`` import and drop the always-hardcoded ``" EST"`` suffix
    from the ``date`` field (now a plain ``YYYY-MM-DD`` string).
  * Guard the release-date parse against the ``-1`` sentinel / non-ISO input so a single
    failed sub-search degrades ``date`` to ``None`` instead of 500ing the homepage.
  * Skip the full File default facet set on the homepage sub-searches: each search now
    passes ``skip_default_facets`` and requests (via ``additional_facet``) only the
    specific facets its stats read, instead of computing all ~21 File facets per search
    and discarding all but one. The ``PRODUCTION`` search's ``additional_facet`` was
    reconciled to declare ``donors.display_title`` and ``sample_summary.tissues`` (which
    its donor / tissue-type counts read but previously got only as default facets) and to
    drop the never-read ``...uberon_id`` facet. Stat values are unchanged.

* Chart-endpoint (``visualization.py``) efficiency fixes:

  * ``date_histogram_aggregations`` and ``bar_plot_chart`` now pass
    ``skip_default_facets`` so Elasticsearch no longer computes the full File default
    facet set that both endpoints immediately discard (custom aggregations are
    unaffected; ``data_matrix_aggregations`` still computes facets because it uses them).
  * ``bar_plot_chart`` no longer computes the per-bucket
    ``total_tissues``/``total_assays``/``total_file_size`` sub-aggregations that are only
    read at the top-level total; per-bucket aggregations are trimmed to the fields
    actually consumed. Response shape is unchanged.


2.3.1
=====

* Add some more tests for encoded/visualization.py


2.3.0
=====

* Convert Docker built to multi-stage to reduce image overhead


2.2.3
=====

`PR 701: test: add unit tests for core pure helper modules <https://github.com/smaht-dac/smaht-portal/pull/701>`_

* Add direct unit tests for previously under-tested pure helpers: ``encoded/utils.py`` (collection pluralization, resource-path formatting, ``get_configuration_value``), ``item_utils/utils.py`` (``dedupe_identifiers`` and ``RequestHandler`` validation), ``item_utils/file.py`` file-classification predicates, and ``schema_formats.is_accession``
* Extend coverage to more correctness-sensitive pure helpers: ``metadata.py`` (``_neutralize_formula_injection`` CSV/TSV formula-injection guard, ``handle_file_group``, ``handle_sample_type``/``handle_sample_source_type`` precedence), ``submission_status.py`` (``rgb_to_hex``, ``generate_html_colors``, ``get_qc_result``, ``get_output_files_info``/``get_submitted_files_info`` aggregation, ``get_latest_alignment_mwfr_for_fileset``), ``visualization.py`` (``convert_date_range``), and ``item_utils/tissue.py`` classification predicates
* Harden ``test_indexing.py::test_real_validation_error`` against eventual-consistency flakiness: replace the fixed ``time.sleep(2)`` + single ES read with an ``Eventually.consistent`` retry that tolerates the propagation window (matching the pattern used elsewhere in that module)

2.2.2
=====

`PR 700: Fix anonymous admin-scoped data exfiltration via /recent_files_summary <https://github.com/smaht-dac/smaht-portal/pull/700>`_

* Fix anonymous ACL-bypass in ``/recent_files_summary`` and ``/recent_release_days`` that returned protected/embargoed document contents to unauthenticated callers (the aggregation runs as the ``IMPORT`` admin user)
* Remove the troubleshooting document dump that embedded real documents (uuids, donor/cell-line identifiers) into ``debug.portal_hits``
* Allowlist the ``tissue_info_property_name`` additional-field name to prevent reading an arbitrary embedded field from matching documents
* Drop the ``top_hits_debug`` sub-aggregation that returned per-bucket document ids
* Preserve the intended global aggregate counts (aggregation buckets only, no document contents)


2.2.1
=====

* Update OIDC workflow and hook in assume_role usage for file upload/download

2.2.0
=====

`PR 693: Add Cypress coverage for Recent Releases and Consortium Hub pages <https://github.com/smaht-dac/smaht-portal/pull/693>`_

* Add Cypress spec for the Recent Releases page.
* Add Cypress spec for the Consortium Hub page.
* Add coverage for CODEC, NanoSeq, and VISTA-Seq assay types in the Donor x Assay data matrix view.


2.1.0
=====

`PR 698: Fix data matrix popover totals and donor counts in tissue/assay summaries <https://github.com/smaht-dac/smaht-portal/pull/698>`_

* added a shared helper to compute unique donor counts from grouped items
* improved Tissue x Assay popover details:
* updated column total aggregation so donor counts, file totals, and coverage totals are merged correctly across matching column entries
* preserved grouped row metadata when overriding collapsed DSA file totals, so popovers still have the right contextual information


2.0.0
=====

* Fix privilege escalation in self-registration endpoint
* Fix CSV/formula injection in metadata export


1.33.3
======

`PR 690: test: update cypress tests for retracted and renamed files table <https://github.com/smaht-dac/smaht-portal/pull/690>`_

* Fix click when shadow layer rendered above table
* Add tests for Renamed files table


1.33.2
======

`PR 695: Fix Recent Releases weekly navigation and September 2025 cutoff <https://github.com/smaht-dac/smaht-portal/pull/695>`_

* Recover the missing Sep 2025 files - Include exclude_from_release_tracker-tagged files by default in /recent_release_days
* Change the oldest navigable month from January 2025 to September 2025
* Add explicit month context to home page weekly links
* Preserve selected month context in Recent Releases URL state
* Keep month focus stable when switching between Daily / Weekly / Monthly timeline modes


1.33.1
======

`PR 694: Fix donor x assay matrix count inconsistencies <https://github.com/smaht-dac/smaht-portal/pull/694>`_

* Resolve count mismatches for CODEC, NanoSeq, and VISTA-Seq assay types between the data matrix and browse view


1.33.0
======

`PR 608: add publication <https://github.com/smaht-dac/smaht-portal/pull/608>`_

* Add publication item - schema, types, calcprops and dummy inserts for tests


1.32.3
======

`PR 692: fix: update vcf link <https://github.com/smaht-dac/smaht-portal/pull/692>`_

* Split VCF link into somatic and germline callsets


1.32.2
======

`PR 672: feat: release tracker restructure <https://github.com/smaht-dac/smaht-portal/pull/672>`_

* Update release tracker UI to group releases by week


1.32.1
======

* Small fixes to peek-metadata to route non-file requests back to search


1.32.0
======

`PR 686: feat: add Recent Releases timeline page with dynamic timeline navigation <https://github.com/smaht-dac/smaht-portal/pull/686>`_

* Add a new Recent Releases page with timeline views for recently released files


1.31.0
======

`PR 688: feat: consortium hub page <https://github.com/smaht-dac/smaht-portal/pull/688>`_

* Add a new ConsortiumHub static page


1.30.2
======

`PR 687: Improve Data Matrix coverage summaries and loading behavior <https://github.com/smaht-dac/smaht-portal/pull/687>`_

* added total coverage support to matrix summary rows and popovers
* improved compact coverage value formatting and tooltip behavior
* introduced a separate color range segment step for coverage values
* reset incompatible count toggles when switching between matrix modes
* refined loading-state rendering to avoid confusing stale data during tab/view transitions
* adjusted matrix loading layout and spinner positioning for a more stable UX


1.30.1
======

`PR 682: add new fields to file manifest <https://github.com/smaht-dac/smaht-portal/pull/682>`_

* Add new/missing fields to file manifest - 8 fields added including DataCategory and FileNotes and others that only apply to a subset of file types


1.30.0
======

* Optimize ``/metadata`` and ``/peek-metadata`` to handle thousands of files without upstream timeouts
* ``/metadata``: yield TSV rows from a generator instead of buffering the full manifest in memory; ES batch size is now constant regardless of file count
* ``/metadata``: top-level and sub-entity (sample/analyte/file_set) searches now bypass snovault's default-facet machinery and paginate via ES ``search_after`` (O(N) instead of O(N²) from/size), using a new ``execute_streaming_search`` primitive
* ``/metadata``: restrict ES ``_source`` to only the columns the TSV reads, dropping per-hit payload by ~10×
* ``/metadata``: pre-compile per-row field-path splits so each hit pays one dict lookup per column instead of repeated ``str.split`` calls
* ``/peek-metadata``: compute the file_size summary by streaming the matched docs (same path as ``/metadata``) and summing in Python, instead of issuing an ES ``stats`` aggregation that was blocking on slow-shard coordination
* ``/peek-metadata``: GET-style requests (search-filter URL params) now forward through snovault ``search()`` with the new ``skip_default_facets=true`` flag, preserving nested-field correctness while skipping the dozens of schema-default facet aggregations
* Fix ``TypeError: unhashable type: 'dict'`` raised from ``file.py:get_donors`` (and the parallel paths in ``get_cell_cultures``, ``get_cell_lines``, ``analysis_run.get_donors``, ``external_output_file.get_donors``) when an upstream ``@@object`` view carries an embedded sub-object where a bare linkTo path was expected
* Adds ``dedupe_identifiers`` in ``item_utils/utils.py`` that dedupes by string/uuid/@id instead of relying on ``set()``, preserving first-occurrence order
* Defensive only — the upstream cause was fixed in snovault 11.30.1; this prevents already-corrupted documents in ES from breaking rendering until a full reindex


1.29.4
======

`PR 683: feat: renamed files table <https://github.com/smaht-dac/smaht-portal/pull/683>`_

* Update retracted files table to include renamed files table


1.29.3
======

`PR 681: feat: update retracted files table <https://github.com/smaht-dac/smaht-portal/pull/681>`_

* Fix retraction table sorting param
* Update columns to access fallback fields for new SNV vcfs


1.29.2
======

`PR 678: feat: fix donor display_title column <https://github.com/smaht-dac/smaht-portal/pull/678>` 

* Update the donor display_title column to use correct field
* Refactor Donor Browse code


1.29.1
======

`PR 676: Improve donor x tissue controls and coverage rendering behavior <https://github.com/smaht-dac/smaht-portal/pull/676>`_

* Refines the Donor x Tissue matrix UI/behavior so assay filtering and coverage view are both usable and visually consistent


1.29.0
======

* Hook in snovault version solving memory management problems


1.28.1
======

`PR 675: chore: remove old announcements <https://github.com/smaht-dac/smaht-portal/pull/675>`_

* Remove old announcements from the notification panel


1.28.0
=======

`PR 677: Improve Select All scalability with paginated fetch + progress UI; remove Bluebird Babel coupling <https://github.com/smaht-dac/smaht-portal/pull/677>`_

* Improves the Select All workflow for large file result sets by replacing limit=all with paginated requests and adding user-visible progress feedback
* Removes a fragile Babel Bluebird coupling that caused CI/CodeBuild failures


1.27.10
=======

`PR 679: Enhance QC overview and search functionality with validation updates <https://github.com/smaht-dac/smaht-portal/pull/679>`_

* Better alignment with real role permissions and current QC lifecycle.
* Fewer flaky failures from loading/timing and tab order assumptions.
* Stronger, more semantically correct validations for QC visibility and content.


1.27.9
======

`PR 670: fix: prevent 0 value type cast <https://github.com/smaht-dac/smaht-portal/pull/670>` 

* Align Protected with Public donor browse pages
* Prevent "-" appearing for 0 value hardy_scale


1.27.8
======

`PR 688: feat: update latest release date on timeline <https://github.com/smaht-dac/smaht-portal/pull/688>`_

* Add parameters for latest file search for release date
* Update homepage tests


1.27.7
======

`PR 671: style: increase width of notifications panel <https://github.com/smaht-dac/smaht-portal/pull/671>`_

* Increase width of notifications panel on larger screens


1.27.6
======

`PR 673: feat: add p25 data freeze button on homepage <https://github.com/smaht-dac/smaht-portal/pull/673>`_

* Add p25 button for data freeze


1.27.5
======

`PR 674: fix: remove unecessary fields from selection query <https://github.com/smaht-dac/smaht-portal/pull/674>`_

* Remove unused fields from selectAll query


1.27.4
======

`PR 669: Stabilize Cypress docs navigation checks and allow donor-specific matrix total-check skip <https://github.com/smaht-dac/smaht-portal/pull/669>`_

* made pipeline docs dropdown expansion assertions resilient to re-render/navigation behavior
* normalized section-link text comparisons (e.g. donor-level vs donor level)
* added a donor-specific escape hatch for strict matrix column-summary total validation


1.27.3
======

* Bugfix - compute category for output files


1.27.2
======

`PR 663: fix: update status param for homepage endpoint <https://github.com/smaht-dac/smaht-portal/pull/663>`_

* Update statuses in homepage counts parameters


1.27.1
======

`PR 665: fix: update pipeline docs <https://github.com/smaht-dac/smaht-portal/pull/665>`_

* Update pipeline docs styles
* Update title of new pipeline docs page


1.27.0
======

`PR 666: QC metrics improvements <https://github.com/smaht-dac/smaht-portal/pull/666>`_

*Improve QC metrics visualizations: rotate x-axis labels when more than 5 groups are present, fix column header wrapping, and add minimal-width styling for the Platform column


1.26.2
======

`PR 661: feat: remove homepage top banner <https://github.com/smaht-dac/smaht-portal/pull/661>`_

* Remove restricted access top banner alert in homepage

1.26.1
======

`PR 657: Cypress: enhance data matrix tab routing and donor x tissue view validation tests <https://github.com/smaht-dac/smaht-portal/pull/657>`_

* Enhanced Cypress tests for data matrix tab routing to validate correct URL updates and view rendering when switching between Production, Benchmarking, Donor x Assay, and Tissue x Assay tabs


1.26.0
======

`PR 662: Fix Data Matrix count inconsistencies (DSA dedup + stable totals + Element AVITI mapping) <https://github.com/smaht-dac/smaht-portal/pull/662>`_

* Refactor data matrix file count logic to deduplicate DSA-associated files, ensure stable totals across views, and map Element AVITI files to the correct assay category for accurate counting in the data matrix.


1.25.0
======

`PR 624: SN EOF tissue info <https://github.com/smaht-dac/smaht-portal/pull/624>`_

* Update the `create_annotated_filenames` script to have special handling of the tissue aliquot part for ExternalOutputFiles
* For ExternalOutputFiles that don't have `file_sets` and do have `derived_from`, if the linked `derived_from` file has file_sets get tissue sample info from there, otherwise if the output MWFR of the `derived_from` file has `file_sets` get tissue sample info from there, otherwise check the input files of the output MWFR to get the tissue sample info. If none of these have `file_sets`, use "X"
* Fix DSA filenames to use directly linked `file_sets` on SupplementaryFile, rather than grabbing from `derived_from`
* Update the release script to release ExternalQualityMetrics items


1.24.9
======

`PR 660: feat: update npm packages <https://github.com/smaht-dac/smaht-portal/pull/660>`_

* Update npm packages to address vulnerabilities


1.24.8
======

`PR 659: style: update pipeline doc link style <https://github.com/smaht-dac/smaht-portal/pull/659>`_

* Update style for pipeline docs


1.24.7
======

`PR 658: Fix: URL truncation issue while sorting in browse/search view <https://github.com/smaht-dac/smaht-portal/pull/658>`_

* Fix URL truncation issue in browse/search view sorting when specific query param exceeds 20 values


1.24.6
======

`PR 635: feat: update account creation doc <https://github.com/smaht-dac/smaht-portal/pull/635>`_

* Update account creation documentation


1.24.5
======

`PR 639: feat: pipeline docs updates <https://github.com/smaht-dac/smaht-portal/pull/639>`_

* Update pipeline documentation pages


1.24.4
======

`PR 652: fix: move alert in registration modal to bottom of form <https://github.com/smaht-dac/smaht-portal/pull/652>`_

* Move the blocked email error registration alert to the bottom of the form


1.24.3
======

`PR 654: feat: add sort parameter to browse file link <https://github.com/smaht-dac/smaht-portal/pull/654>`_

* Sort browse view table by initial release date


1.24.2
======

`PR 653: feat: remove truth set tabs from benchmarking tables <https://github.com/smaht-dac/smaht-portal/pull/653>`_

* Remove truth set tabs from benchmarking


1.24.2
======

`PR 656: fix: decrease release tracker months <https://github.com/smaht-dac/smaht-portal/pull/656>`_

* Load only last 3 months in release tracker


1.24.1
======

`PR 655: Add donor_groups facet to donor and proected_donor schemas <https://github.com/smaht-dac/smaht-portal/pull/655>`_

* Add facet to Donor schemas for donor_groups property
* Update description of donor_groups property to clarify its purpose and usage


1.24.1
======

`PR 654: feat: add sort parameter to browse file link <https://github.com/smaht-dac/smaht-portal/pull/654>`_

* Sort browse view table by initial release date


1.24.0
======

`PR 651: Update donor x tissue data matrix view <https://github.com/smaht-dac/smaht-portal/pull/651>`_

* Enhance the Donor x tissue data matrix with donor-tissue assay selection, client-side assay filtering, and improved handling of available assay options
* Fix donor-tissue derived assay counts, hidden analysis field handling, and row summary popovers to show germ layer and tissue counts correctly
* Refine donor-tissue matrix presentation and interactions, including focus styling, color updates, assay selector polish, and removal of the Included Properties bottom border in that view only


1.23.1
======

`PR 650: Group by and sort tissue facet terms <https://github.com/smaht-dac/smaht-portal/pull/650>`_

* Groups tissue facet terms by germ layer and sorts them alphabetically within those groups


1.23.0
======

`PR 649: Add assays and sequencers calcprops to File <https://github.com/smaht-dac/smaht-portal/pull/649>`_

* Add ``assays`` (was already present) and ``sequencers`` as top-level calculated properties on File, derived from linked FileSets
* Add ``override_assays`` and ``override_sequencers`` restricted properties to allow manual overrides
* Update facet and column configuration to reference the new top-level ``assays`` and ``sequencers`` fields


1.22.7
======

`PR 648: SN Add pileup enum <https://github.com/smaht-dac/smaht-portal/pull/648>`_

* Add "Alignment Pileups" enum to `data_category`


1.22.6
======

`PR 647: Adjust filenames for multiple tissue DSAs <https://github.com/smaht-dac/smaht-portal/pull/647>`_

* Use code `MT` for DSA files with multiple tissue sources
* Update `get_access_status` for Benchmarking Genome Annotation files

1.22.5
======

`PR 644: Add donor_groups property to abstract_donor <https://github.com/smaht-dac/smaht-portal/pull/644>`_

* to allow arbitraty grouping of donors for faceting purposes - eg. P25 donors


1.22.4
======

`PR 645: fix: update enums in library_preparation <https://github.com/smaht-dac/smaht-portal/pull/645>`_

* Add to enum in library_preparation schema for adapter_inclusion_method and fragmentation_method to support STORM-seq libraries


1.22.3
======

`PR 642: update enum for braak_and_braak_ad field in brain_pathology_report <https://github.com/smaht-dac/smaht-portal/pull/642>`_

* add '0' to enum in brain_pathology_report schema in braak_and_braak_ad field"


1.22.2
======

`PR 638: Bump SPC to 0.1.97 <https://github.com/smaht-dac/smaht-portal/pull/638>`_

* Bump @hms-dbmi-bgm/shared-portal-components from 0.1.96 to 0.1.97 that basically fixes data fetch for 20+ selected facet terms.


1.22.1
======

`PR 636: Support release of core specific analysis files <https://github.com/smaht-dac/smaht-portal/pull/636>`_

* Support core specific analysis files in release script 


1.22.0
======

* Implement CADR email restrictions on login
* Add command for setting restricted emails to deleted
* Update user registration modal alerts


1.21.6
======

`PR 629: fix: prevent long URL generation from release tracker <https://github.com/smaht-dac/smaht-portal/pull/629>`_

* Prevent the release tracker queries from getting too long


1.21.5
======

`PR 634: feat: update auth0 text <https://github.com/smaht-dac/smaht-portal/pull/634>`_

* Update auth0 modal text


1.21.4
======

`PR 633: Add phased analysis support and fix donor count logic <https://github.com/smaht-dac/smaht-portal/pull/633>`_

* Include phased analysis files in Variant Call Sets for the Production data matrix and donor-view data matrices.
* Fix donor counts in Total Files summary popovers for DSA and Variant Call Sets.


1.21.3
======

`PR 631: feat: add homepage alerts for restricted user access <https://github.com/smaht-dac/smaht-portal/pull/631>`_

* Add alert in announcements section
* Add navigation bar alert


1.21.2
======
`PR 630: Apply facet label overrides in browse facet charts <https://github.com/smaht-dac/smaht-portal/pull/630>`_

* Use facet term label overrides for facet charts in file/donor browse views


1.21.1
======

`PR 623: Cypress browse view & donor view & data matrix updates <https://github.com/smaht-dac/smaht-portal/pull/623>`_

* Update Cypress tests for browse view, donor view, and data matrix to reflect recent UI changes and ensure continued test coverage of these features


1.21.0
======

`PR 609: feat: release tracker with alert <https://github.com/smaht-dac/smaht-portal/pull/609>`_

* Restructure Release Tracker for network members only
* Implement alert for public users
* Add new smaht-wolf cypress GA workflow


1.20.4
======

`PR 627: feat: analysis methods banner <https://github.com/smaht-dac/smaht-portal/pull/627>`_

* Adds banner to analysis methods page


1.20.3
======

`PR 625: Bug Fix - filtered variant calls in donor view data matrix <https://github.com/smaht-dac/smaht-portal/pull/625>`_

* Fixes missing Variant Call Sets column in Protected and Public Donor View data matrices


1.20.2
======

`PR 621: fix: update Reference Genome term value <https://github.com/smaht-dac/smaht-portal/pull/621>`_

* Update override label for No value in Reference Genome term


1.20.1
======

`PR 607: Support release of analysis files <https://github.com/smaht-dac/smaht-portal/pull/607>`_

* Support release of analysis files from an analysis run


1.20.0
======

`PR 599: Data Matrix: sticky headers, split Production matrices, and corrected donor/file summaries <https://github.com/smaht-dac/smaht-portal/pull/599>`_

* Expanded the data matrix to support multiple count modes, including files, donors, tissue files, and total coverage, with updated summary rows and popovers.
* Added a tabbed matrix mode and refreshed controls/layout for donor x assay and tissue x assay views, including improved facet-panel integration.
* Improved donor-count handling across tissue summaries, benchmarking views, and column totals so summary values and popovers stay consistent across metrics.
* Updated matrix styling and rendering for clearer donor-focused views, summary bands, coverage display, loading states, and sticky column-header behavior.
* Extended data-matrix aggregation and filtering logic to better handle analysis-derived columns, DSA/variant-call labeling, and browse/filter interactions.


1.19.1
======

`PR 622: fix: update mapping in donor view <https://github.com/smaht-dac/smaht-portal/pull/622>`_

* Update tissue name mapping for donor view


1.19.0
======

`PR 620: Browse Viz: add tissue type filtering <https://github.com/smaht-dac/smaht-portal/pull/620>`_

* Adds Tissue Type filtering to Facet Charts for tissue-based browse visualizations.
* Displays TPC/internal tissue codes on chart axis labels for cleaner, consistent tissue labeling.


1.18.0
======

`PR 618: SN Update DSA release <https://github.com/smaht-dac/smaht-portal/pull/618>`_

* Update `release_tracker_description` for SupplementaryFile to be "DSA" for files with `donor_specific_assembly` property
* Update the `release_file` script to allow batch release of files from the same DSA


1.17.4
======

`PR 619: feat: Add Link to DSA in Donor View <https://github.com/smaht-dac/smaht-portal/pull/619>`_

* Add link to DSA files associated with a donor if they exists


1.17.3
======

`PR 615: feat: facet overrides for variant call sets <https://github.com/smaht-dac/smaht-portal/pull/615>`_

* Add override fields for No value and Missing group terms in schema
* Create term transform function to update facet terms


1.17.2
======

`PR 617: Fetch tissues/donors, add copy button & cleanup <https://github.com/smaht-dac/smaht-portal/pull/617>`_

* Adjust Submission Status and Analysis status to work with new tissue labels. Some frontend improvements (which required minor schema changes)


1.17.1
======

`PR 616: feat: add software facet <https://github.com/smaht-dac/smaht-portal/pull/616>`_

* Add software facet
* Reorder facets


1.17.0
======

`PR 613: User registration form updates <https://github.com/smaht-dac/smaht-portal/pull/613>`_

* Enhances the user registration flow, especially for distinguishing between SMaHT Network members and self-registering users
* Improves the user interface and messaging for both groups


1.16.0
======

`PR 611: Update OutputFile calcprops <https://github.com/smaht-dac/smaht-portal/pull/611>`_

* Add calcprops to OutputFile to handle those files linked to AnalysisRuns instead of FileSets
* Added utility functions for this
* Updated tests and added new tests for these calcprops
* Added AnalysisRun linkTo to file_links mixin
* Added revlink to AnalysisRun for OutputFiles linked to it

1.15.0
======

* Fix propagation of links by disabling user email resolution by default in revision history


1.14.1
======

`PR 596: SN Update tissue type labels <https://github.com/smaht-dac/smaht-portal/pull/593>`_

* Update the calculated property for `sample_summary`` in files to adjust the tissue type label for Fibroblast and Benchmarking tissues


1.14.0
======

`PR 603: Add ExternalOutputFile <https://github.com/smaht-dac/smaht-portal/pull/603>`_

* Add new item ExternalOutputFile
* Update calcprops for sample_sources, donors, sample_summary, and release_tracker to function with new links
* Update annotated filename and release script to function for External Output Files
* Add new property analysis_details to File


1.13.1
======

`PR 606: Avoid rev_link_atids for ReferenceFile <https://github.com/smaht-dac/smaht-portal/pull/606>`_

* Avoid rev_link_atids for ReferenceFile
* Improve efficiency of `open_data_url`` calc prop


1.13.0
======

`PR 605: feat: new DSA column for production data matrix <https://github.com/smaht-dac/smaht-portal/pull/605>`_

* Adds DSA column for production data matrix to group files associated with multiple assay types and sequencers


1.12.2
======

`PR 598: feat: update modal and banner <https://github.com/smaht-dac/smaht-portal/pull/598>`_

* Update the Browse View Modal
* Update the Donor View redirect banner


1.12.1
======

`PR: 594: Sort tissues in alphabetical order in facet terms and the data matrix <https://github.com/smaht-dac/smaht-portal/pull/594>`_

* Sorts tissues in alphabetical order in facet terms and the data matrix
* Refactors data matrix in the process to simplify and remove redundant code


1.12.0
======

`PR 591: SN Fix DSA release script <https://github.com/smaht-dac/smaht-portal/pull/591>`_

* Update means of getting chain file code for annotated filenames to do a search query on `code` and `title` of ReferenceGenomes and return either "DSA" or the unique `code` value
* Add `version` as a required property to DonorSpecificAssembly
* Update the annotated filename for DSA fasta and bed files to include `DSA_[version]`
* Add bed files to access status function


1.11.7
======

`PR 600: feature: add tissue validator for preservation type <https://github.com/smaht-dac/smaht-portal/pull/600>`_

* Add a new validator to Tissue that checks if the external_id tissue code matches the expected preservation type based on the valid_protocol_ids of the linked OntologyTerms and the preservation_type property


1.11.6
======

* Remove loremipsum and rebuild poetry lockfile to resolve failing pep517 build


1.11.5
======

`PR 566: chore: update npm packages with vulnerabilities <https://github.com/smaht-dac/smaht-portal/pull/566>`_

* Run npm audit fix and update vulnerable dependencies


1.11.4
======

`PR 597: Fix: sticky headers in browse/search page's results table <https://github.com/smaht-dac/smaht-portal/pull/597>`_

* Fix CSS to ensure that sticky headers in the results table of browse and search pages function correctly without layout issues.


1.11.3
======

`PR 379: SN Submission spreadsheet update <https://github.com/smaht-dac/smaht-portal/pull/379`_

* Update `commands/write_submission_spreadsheets.py` to include capability to add "pseudo-properties" such as `expected_file_counts` in FileSet that are used for validation in submitr
* Update the `--eqm` flag to use config from GenericQcConfig item on portal and update error handling
* Reorder properties and format output of the PathologyReport schema for ease of submission for TPC


1.11.2
======

`PR 595: update TissueSample validator <https://github.com/smaht-dac/smaht-portal/pull/595>`_

* Add support for Tissue Aliquot category validation in TissueSample validator


1.11.1
======

`PR 593: Bugfix for Analysis Status page <https://github.com/smaht-dac/smaht-portal/pull/593>`_

* Make sure all final output files are displayed on the Analysis Status page


1.11.0
======

`PR 590: Data matrix germ layer - tissue mappings <https://github.com/smaht-dac/smaht-portal/pull/590>`_

* Convert hard-coded germ layer - tissue mappings to generate from fetched data on the fly


1.10.3
======

`PR 592: fix: modal styles udpate <https://github.com/smaht-dac/smaht-portal/pull/592>`_

* Fix browse page modal styles


1.10.2
=====

`PR 586: feat: update master-inserts to make pipeline docs open <https://github.com/smaht-dac/smaht-portal/pull/586>`_

* Update Page and StaticSection items related to the Analysis Pipeline


1.10.1
======

`PR 587: New cypress test for analysis pipeline documentation page <https://github.com/smaht-dac/smaht-portal/pull/587>`_

* Tests the new analysis pipeline page and its features (collapsible panels, links, and table of contents) are working properly


1.10.0
======

`PR 572: feat: Browse Page Modals <https://github.com/smaht-dac/smaht-portal/pull/572>`_

* Implement Modal for empty browse pages


1.9.0
=====

`PR 588: Add donors field and final outputs to AnalysisRun <https://github.com/smaht-dac/smaht-portal/pull/588>`_

* Add donor field to AnalysisRun
* Display final output files from completed MetaWorkflowRuns on Analysis Status page


1.8.8
=====

`PR 580: Pathology Report Schema updates <https://github.com/smaht-dac/smaht-portal/pull/580>`_

* Reconfigured the abstract pathology_report schema to accommodate the changes needded for brain_pathology_reports
* Made corresponding updates to non_brain_pathology_report schema - note that no major property changes were made here, primarily schema structure
* Updated brain_pathology_report schema to simplify and better reflect the data being collected
* fixed a couple of pre-existing typos
* added workbook insert for brain_pathology_report
* udated enum value from '[0]' to '0' for target_tissue_percentage as submitr was converting former to an array


1.8.7
=====

`PR 584: Snovault upgrade for range facet improvements <https://github.com/smaht-dac/smaht-portal/pull/584>`_

* Bumped snovault to 11.28.0
  - Range facet calculations excluded values equal to the upper bound. The intended margin
    using SMALLEST_NONZERO_IEEE_32 was ineffective due to precision limits. This has now been corrected


1.8.6
=====

`PR 583: Restrict QC metrics endpoint  <https://github.com/smaht-dac/smaht-portal/pull/583>`_

* Restrict QC metrics endpoint to users with dbgap access only


1.8.5
=====

`PR 579: feat: update hardy scale popover <https://github.com/smaht-dac/smaht-portal/pull/579>`_

* Update content of hardy scale popover


1.8.5
=====

`PR 581: udate README <https://github.com/smaht-dac/smaht-portal/pull/581>`_

* Update the README page


1.8.4
======

`PR 582: test: cypress updates <https://github.com/smaht-dac/smaht-portal/pull/582>`_

* Update the awardees page cypress tests


1.8.3
======

`PR 575: Donor Sequencing Progress Chart <https://github.com/smaht-dac/smaht-portal/pull/575>`_

* Add Donor Sequencing Progress chart to Browse by Donor page
* Remove Self-Reported Ethnicity chart from Browse by Donor page
* Add stroke while hovering for Donor Ages and Hardy Scale charts


1.8.2
======

`PR 577: feat: updates to Donor Metadata Dictionary page <https://github.com/smaht-dac/smaht-portal/pull/577>`_

* Update Availability and Access Doc table


1.8.1
=====

`PR 578: Update Sample and File Nomenclature <https://github.com/smaht-dac/smaht-portal/pull/578>`_

* Update Sample and File Nomenclature page, specifically adding new protocol IDs for fixed brain tissues


1.8.0
=====

`PR 518: feat: Add Pipeline Docs to portal <https://github.com/smaht-dac/smaht-portal/pull/518>`_

* Add Pipeline documentation to the portal as static pages


1.7.1
======

`PR 576: feat: reorder browse table columns <https://github.com/smaht-dac/smaht-portal/pull/576>`_

* Reorders table columns for browse view


1.7.0
=====

`PR 570: Add Analysis Status page <https://github.com/smaht-dac/smaht-portal/pull/570>`_

* Add Analysis Status page
* Add AnalysisRun item


1.6.5
=====

`PR 573: exclude deleted tissue_samples from validation <https://github.com/smaht-dac/smaht-portal/pull/573>`_

* filter out deleted tissue_samples from validator checks


1.6.4
=====

`PR 571: update calcprops for revlinks of meta_workflow_runs <https://github.com/smaht-dac/smaht-portal/pull/571>`_

* filter out deleted items from being retrieved as revlinks
* simplified calcprops that got file revlinks for meta_workflow_runs (No longer need to explicitly filter out deleted items)
* updated tests

1.6.3
======

`PR 574: feat: updates to Awardees page <https://github.com/smaht-dac/smaht-portal/pull/574>`_

* Update Awardees page content


1.6.2
======

`PR 563: feat: access doc updates <https://github.com/smaht-dac/smaht-portal/pull/563>`_

* Update Availability and Access Doc table


1.6.1
======

`PR 561: fix: update styles for dropdown toggle <https://github.com/smaht-dac/smaht-portal/pull/561>`_

* Fix incorrect CSS selector


1.6.0
=====

* Open Data URL support for SMaHT
* New calc-prop 'open_data_url' which will show the location
  of files in open data buckets
* Redirect with no auth will be processed for public files, otherwise
  a redirect with auth will be sent
* Requires update to permissions for S3 Federation user


1.5.17
======

`PR 565: Data matrix tab control <https://github.com/smaht-dac/smaht-portal/pull/565>`_

* Introduced the new DataMatrixComparisonTabs component that replaces the previous static tab layout
* Refactored Cypress tests for data matrix overview to interact with the new tab-based UI


1.5.16
======

`PR 564: Add react-workflow-viz build and watch tasks to Gulp <https://github.com/smaht-dac/smaht-portal/pull/564>`_

* adds support for linking, building, and watching the @hms-dbmi-bgm/react-workflow-viz package in the development workflow


1.5.15
=====

`PR 568: feat: add data retraction announcement <https://github.com/smaht-dac/smaht-portal/pull/568>`_

* Add data retraction announcement


1.5.14
======

`PR 567: Add flag for local deployment so es validator can be turned off <https://github.com/smaht-dac/smaht-portal/pull/567>`_

* Add 'skip_es_validation' flag to development.ini.template to allow local deployments to skip ES validation if needed
  NB: This flag should not be used in production deployments and is set to false - change to true if needed for local deployments
* added code in tissue_sample validator to skip ES validation if the flag is set to true


1.5.13
======

`PR 562: Add enum value for target_tissues.target_tissue_percentage in pathology_report <https://github.com/smaht-dac/smaht-portal/pull/562>`_

* TPC wants to be able to specify 0% for target_tissue_percentage in pathology_report when there is no target tissue present in the sample.


1.5.12
=====

`PR 547: Update tissue_sample validators <https://github.com/smaht-dac/smaht-portal/pull/547>`_

* Refactored the tissue_sample validators to enforce rules for non-TPC sample submissions
  - There must be an existing TPC tissue_sample with the same external_id as the submitted one
  - If a non-TPC sample already exists with the same external_id fail validation


1.5.11
======

`PR 560: Data matrix dataset filtering <https://github.com/smaht-dac/smaht-portal/pull/560>`_

* Filter-out 'No value' datasets from data matrix views for both Benchmarking, Production and Donor
* Update Cypress tests accordingly


1.5.10
======

`PR 558: Support release of RNA-Seq files <https://github.com/smaht-dac/smaht-portal/pull/558>`_

* Update the release_file.py logic to prevent files categorized as 'Quality Control' with data type 'Statistics' from being assigned a `dataset`, ensuring they are not included in Benchmarking/Production tables.
* Change search queries for the associated files tab to include all released files that were generated by us.


1.5.9
=====

`PR 548: feat: Submission Data Dictionary Update <https://github.com/smaht-dac/smaht-portal/pull/548>`_

* Support search by property in submission data dictionary


1.5.8
=====

`PR 552: Replace Warn with Flagged as QC status for public display <https://github.com/smaht-dac/smaht-portal/pull/552>`_

* Replace Warn with Flagged as QC status for public display


1.5.7
=====

`PR 557: feat: update Data Availability and Access page <https://github.com/smaht-dac/smaht-portal/pull/557>`_

* Update text and table in data availability and access doc page


1.5.6
=====

`PR 555: Bug fix: statistics page submission and usage tabs rendering <https://github.com/smaht-dac/smaht-portal/pull/555>`_

* Corrected the file release date key in submission statistics tab
* Fixed date handling in usage statistics tab to ensure proper rendering


1.5.5
=====

`PR 554: Display DSA, chain files in a separate column in data matrix <https://github.com/smaht-dac/smaht-portal/pull/554>`_

* Added a new "DSA" column group, enabling explicit visualization and grouping of DSA and Chain File data entries


1.5.4
=====

`PR: 553: Cypress - browse by donor updates + data matrix file count verification <https://github.com/smaht-dac/smaht-portal/pull/553>`_

* Updates to Cypress tests for browse by donor page
* Verification of file counts in data matrix popover using search file requests


1.5.3
=====

`PR 546: WF annotated file name update <https://github.com/smaht-dac/smaht-portal/pull/546>`_

* Update annotated file names script for Kinnex and Duplex-Seq files
* Update suggested enums for supplementary_file.haplotype


1.5.2
=====

`PR 551: feat: disable download button on search page for non-admin users <https://github.com/smaht-dac/smaht-portal/pull/551>`_

* Disable download button on search page for non-admin users


1.5.1
=====

`PR 538: feat: updates to documentation pages <https://github.com/smaht-dac/smaht-portal/pull/538>`_

* Updates image on the account creation page
* Fix typos/spacing


1.5.0
=====

`PR 545: Refactor Cypress tests for role-based testing <https://github.com/smaht-dac/smaht-portal/pull/545>`

* Refactor Cypress tests to add role-based testing capabilities
* Add new Cypress tests for Documentation page, Data Overview page, and File Overview page


1.4.8
=====

* Updates to the load-users-from-oc script to account for DUA status


1.4.7
=====

`PR 507: Adjust file release for public portal <https://github.com/smaht-dac/smaht-portal/pull/507>`_

* Adapt file release script to new statuses
* In release script distinguish between benchmarking and production tissue when getting access status


1.4.6
=====
`PR 542: Update bulk donor manifest script <https://github.com/smaht-dac/smaht-portal/pull/542>`_

* For those bulk-donor-manifest files generated from ProtectedDonors (i.e. contain protected data) add the public Donor accession as the first column.


1.4.5
=====

`PR 516: Update Donor release script <https://github.com/smaht-dac/smaht-portal/pull/532>`_

* Add/update donor release script to reflect new release statuses and default to network statuses for initial releases


1.4.4
=====
`PR 544 Data matrix and file search view permission updates <https://github.com/smaht-dac/smaht-portal/pull/544>`_

* Improved data matrix row summary file count calculation and fix browse files links in popover
* Added access control and download functionality in file search view based on user roles
* Hide production data matrix in Data Matrix page if no data available


1.4.3
=====
`PR 540 Refactor file status tracking structure <https://github.com/smaht-dac/smaht-portal/pull/540>`_

* The `file_status_tracking` calc prop now contains the dictionaries `status_tracking` and `release_dates`.
  `status_tracking` contains timestamps and dates when the file switched status.
  `release_dates` evaluates these status changes and provides timestamps and dates for
  `initial_release`, `public_release`, `network_release`.


1.4.2
=====

* Bug fix - repair missing s3 encryption key in select validation scenarios
* Update diff check during submission to exclude SubmittedFile items


1.4.1
=====
`PR 495 Script for Bulk Donor Manifests <https://github.com/smaht-dac/smaht-portal/pull/495>`_

* Add script to generate bulk donor metadata manifests - can generate the 4 different files containing
  public or protected donor metadata for production or benchmarking donors that have been publicly released
  or are only available to network members.


1.4.0
=====

`PR 516: feat: Browse By Donor + Visualizations + User Registration Form <https://github.com/smaht-dac/smaht-portal/pull/516>`_

* New browse by donor (and protected donor) view
* Visualizations for donor demographics including age, sex, and, hardy scale and self-reported ethnicity
* New user registration form with email verification and reCAPTCHA
* Updates "status" for browse views, data matrix and misc. filters


1.3.3
=====
`PR 515: feat: sort tables by date_released <https://github.com/smaht-dac/smaht-portal/pull/515>`_

* Sort benchmarking tables by date_released instead of date_created


1.3.2
=====
`PR 514: fix: correct assay counts for browse by file page <https://github.com/smaht-dac/smaht-portal/pull/514>`_

* Fix assay counts on File Browse Data Summary Statistics


1.3.1
=====
`PR 527: feat: homepage announcement for portal shutdown <https://github.com/smaht-dac/smaht-portal/pull/527>`_

* Implement announcement in homepage banner for portal shutdown
* Prevent non-admins from seeing the user registration modal during portal shutdown


1.3.0
=====
`PR 523: feat: Donor Metadata Dictionary <https://github.com/smaht-dac/smaht-portal/pull/523>`_

* Implement Donor Metadata Dictionary page


1.2.1
=====

* Correct link in submission doc page


1.2.0
=====

* Adjusts the user schema to replicate the attributions without
  serverDefault for submission center, ensuring attribution is not given
  erroneously to non-affiliated users
* Regression test for the above
* Change data release tracker to direct users to /browse, include only
  production files, update tests as needed


1.1.8
=====
`PR 524: fix: update uuids to match prod <https://github.com/smaht-dac/smaht-portal/pull/524>`_

* Fix uuids for the pages and static sections below in order to prevent uuid mismatches causing reindex crash


1.1.7
=====
`PR 511: SN Sample Nomenclature doc <https://github.com/smaht-dac/smaht-portal/pull/511>`_

* Update page to match newest version of the documentation
* Add newest version of the pdf document to the page


1.1.6
=====
`PR 526: feat: release tracker CRAM warning callout <https://github.com/smaht-dac/smaht-portal/pull/526>`_

* Add support for CRAM warning in release tracker items


1.1.5
=====
`PR 525: Fix: Re-include ingestion_processors in app config <https://github.com/smaht-dac/smaht-portal/pull/525>`_

* Re-include ingestion_processors in app config


1.1.4
=====
`PR 521: Modify production tissues in Submission Status page <https://github.com/smaht-dac/smaht-portal/pull/521>`_

* Adjust production tissues in Submission Status page


1.1.3
=====
`PR 499: WF Fix ingesting identical items <https://github.com/smaht-dac/smaht-portal/pull/499>`_

* Add diff check for ingested metadata


1.1.2
=====
`PR 520: Add tag filtering for release tracker and improve notifications panel UX <https://github.com/smaht-dac/smaht-portal/pull/520>`_

* Released files can now be excluded from the release tracker by adding the tag `exclude_from_release_tracker`
* Only show the last 3 months in the release tracker
* In the notification panel UX, handle the case correctly when there are no released files.


1.1.1
=====
`PR 513: feat: QC Tab update <https://github.com/smaht-dac/smaht-portal/pull/513>`_

* Show placeholder for QC Tab when user does not have access to related QC Items for that file


1.1.0
=====
`PR 508: SN Fibroblast tissue type  <https://github.com/smaht-dac/smaht-portal/pull/508>`_

* Update the `get_sample_summary` function in File to return "Fibroblast" for `sample_summary.tissues` if the linked tissues have a 3AC protocol ID, otherwise use the linked OntologyTerms


1.0.2
=====
`PR 517: Improve Submission Status page file display logic <https://github.com/smaht-dac/smaht-portal/pull/517>`_

* Show CRAM file on the Submission Status page if they were generated from a BAM to CRAM conversion workflow.
* Hide obsolete files from the Submission Status page.
* Make sure MetaWorkflowRuns are sorted by date created (oldest first) on the Submission Status page.


1.0.1
=====
`PR 498: SN Update manifest documentation <https://github.com/smaht-dac/smaht-portal/pull/498>`_

* Update the Interpreting Manifest Files page to include new columns added to the File Manifest and information on the multiple manifest files containing full file metadata.


1.0.0
=====

* Major version - introduction of public-restricted status, usability
  of data portal with expanded permissions for restricted metadata
* Adds two new ACLs for restricted and public-restricted that allows
  metadata items to be permissions via presence of the dbgap and
  public-dbgap
groups
* Expands the restricted status to apply a global block on dbGaP permission
  for certain metadata items
* Allow the public-restricted status to function similarly to how restricted
  functions for non-file items ie: anyone can view, only protected users can
  download
* Tests for protected donor and medical history using the restricted and
  public-restricted statuses, along with tests for files as well utilizing
  the new groups


0.195.3
=======
`PR 512: feat: remove quantity field from protected donor view <https://github.com/smaht-dac/smaht-portal/pull/512>`_

* Remove the quantity field from the Protected Donor view


0.195.2
=======
`PR 510: Cypress tests for protected/public donor views <https://github.com/smaht-dac/smaht-portal/pull/510>`_

* Add Cypress tests for protected and public donor views
* Move data matrix utility functions into `dataMatrixUtils`` file to use in multiple tests


0.195.1
=======
`PR 509: SN Fix donor metadata release <https://github.com/smaht-dac/smaht-portal/pull/509>`_

* Fix patching of release status to not ignore patching if the status is `released`


0.195.0
=======
`PR 503: feat: public donor view <https://github.com/smaht-dac/smaht-portal/pull/503>`_

* Implement Public Donor view


0.194.2
=======
`PR 506: feat: add tooltip to values column header <https://github.com/smaht-dac/smaht-portal/pull/506>`_

* Add tooltip for values column in Submission Data Dictionary


0.194.1
=======
`PR 504: feat: updates to portal for CRAM releases <https://github.com/smaht-dac/smaht-portal/pull/504>`_

* Update portal to reflect CRAM files being released


0.194.0
=======
`PR 496: Data matrix popover and style updates <https://github.com/smaht-dac/smaht-portal/pull/496>`_

* Move DataMatrix components to the Viz folder, enhance tab styles, and simplify data aggregation processes.
* Adjust visual elements and update tests to reflect the redesigned data matrix popover
* Add total coverage, tissue, and donor counts into the data matrix popover


0.193.2
=======
`PR 505: Handle Aorta correctly in tissue classification table <https://github.com/smaht-dac/smaht-portal/pull/505>`_

* Treat Aorta as a special case in the tissue classification table, as GTEX only has Blood Vessel.


0.193.1
=======
`PR 500: fix: update master inserts <https://github.com/smaht-dac/smaht-portal/pull/500>`_

* Correct master-inserts for data retraction and data QC


0.193.0
=======
`PR 491: SN Donor manifest embeds <https://github.com/smaht-dac/smaht-portal/pull/491>`_

* Create revlinks on ProtectedDonor and MedicalHistory for donor metadata items
* Embed all donor metadata properties on ProtectedDonor
* Create TSV columns in `metadata.py` for the Donor Manifest


0.192.8
=======
`PR 493: AV Updates to QC metrics and Submission Status page <http://github.com/smaht-dac/smaht-portal/pull/493>`_

* Update thresholds in the QC overview generation script
* Remove table from sample identity tab in QC metrics page
* Indictate retracted files on the Submission Status page
* Add copy button for group coverage on the Submission Status page
* Add retry logic when getting the QC overview data


0.192.7
=======
`PR 492: feat: add new announcement to homepage <https://github.com/smaht-dac/smaht-portal/pull/492>`_

* Add announcement for switching to CRAM files


0.192.6
=======
`PR 490: feat: benchmarking page updates <https://github.com/smaht-dac/smaht-portal/pull/490>`_

* Make benchmarking page titles clickable
* Remove Data Retraction Alerts in COLO829


0.192.5
=======
`PR 494: SN Somatic VCF access status <http://github.com/smaht-dac/smaht-portal/pull/494>`_

* In `commands/release_file.py`, update the `access_status` for somatic variant calls from tissues to be "Protected" instead of "Open"


0.192.4
=======
`PR 484: SN Donor metadata release <http://github.com/smaht-dac/smaht-portal/pull/484>`_

* Creates the script `commands/donor_metadata_release.py` which takes in one or multiple Donor accession IDs and releases the Donor item and all other donor metadata, tissue, and TPC-submitted tissue sample items associated with it
Includes the constants `PUBLIC_DONOR_RELEASE_STATUS` (currently set to `released`, but will later be changed to `public`) and `PROTECTED_DONOR_RELEASE_STATUS` (currently set to `released`, but will later be changed to `public-restricted`) to ensure only Donor, Tissue, and TissueSample items are made publicly viewable, and ProtectedDonor and all other downstream donor metadata items are only visible if users have dbGaP access


0.192.3
=======
`PR 486: SN Sequencing center patching for submitted files <http://github.com/smaht-dac/smaht-portal/pull/486>`_

* In `commands/release_file.py`, update the initial patch of the file to include the `sequencing center` as the `submission center` for SubmittedFiles (not OutputFiles)
* In `commands/create_annotated_filenames.py`, for SubmittedFiles use the `submission center` as the `sequencing center` for the center code


0.192.2
=======
`PR 489: feat: remove benchmarking QC button <https://github.com/smaht-dac/smaht-portal/pull/489>`_

* Remove benchmarking QC button


0.192.1
=======
`PR 488: fix: update qc-page content uuid <https://github.com/smaht-dac/smaht-portal/pull/488>`_

* Fix for updating the uuid in the qc-metrics content field in master-inserts


0.192.0
=======
`PR 458: Cypress tests for home page, documentation, data overview and file overview <https://github.com/smaht-dac/smaht-portal/pull/458>`_

* Various new Cypress tests to increase the test coverage for home page, documentation, data overview and file overview
* Update commands to support multi-roles with different permissions


0.191.0
=======
`PR 485: feat: add values column for enums and suggested values <https://github.com/smaht-dac/smaht-portal/pull/485>`_

* Add column for enums in Submission Data Dictionary


0.190.9
=======
`PR 487: SN Fix ResourceFile data_category <http://github.com/smaht-dac/smaht-portal/pull/487>`_

* Fix the `data_category` enums in ResourceFile to include "Donor Supplement" and set to `default`


0.190.8
=======
`PR 482: SN Revert RIN minimum <http://github.com/smaht-dac/smaht-portal/pull/482>`_

* Revert the minimum for `rna_integrity_number` to 1


0.190.7
=======
`PR 481: fix: update QC page/static section uuids to match portals <https://github.com/smaht-dac/smaht-portal/pull/481>`_

* Update master-inserts uuids to match portals


0.190.6
=======
`PR 480: SN File data type and data category <http://github.com/smaht-dac/smaht-portal/pull/480>`_

* Add enum "Fingerprint" to `data_type` for VariantCalls
* Add enum "Consensus Reads" to `data_category` in UnalignedReads


0.190.5
=======
`PR 475: fix: update name for coverage <http://github.com/smaht-dac/smaht-portal/pull/475>`_

* Update title for Dataset Per BAM Coverage in File Overview page


0.190.4
=======
`PR 478: fix: update breadcrumbs on File Overview page <https://github.com/smaht-dac/smaht-portal/pull/478>`_

* Update breadcrumbs on file overview page


0.190.3
=======
`PR 465 feat: protected donor view updates <https://github.com/smaht-dac/smaht-portal/pull/465>`_

* Update donor view following annual meeting feedback


0.190.2
=======
`PR 477: feat: add ST001 and ST002 skin to benchmarking <https://github.com/smaht-dac/smaht-portal/pull/477>`_

* Add ST001 and ST002 skin to benchmarking


0.190.1
=======
`PR 472: SN Add search columns <https://github.com/smaht-dac/smaht-portal/pull/472>`_

* Add columns to Tissue (`uberon_id.identifier`) and OntologyTerm (`valid_protocol_ids`) search views


0.190.0
=======
`PR 471: SN Update file merge group <https://github.com/smaht-dac/smaht-portal/pull/471>`_

* Update `generate_sample_source_part` in FileSet so that the sample source part of the `file_group` is Tissue, rather than TissueSample for single tissue samples with spatial information


0.189.1
=======
`PR 476: Add RIN and tissue types to Submission Status <https://github.com/smaht-dac/smaht-portal/pull/476>`_

* Add RIN values of the analyte and tissue types of a fileset to the Submission Status page
* Exclude Single-Cell PTA data from generating warnings in the sample identity check on the QC metrics page


0.189.0
=======
`PR 473: SN Add additional notes to exp manifest file <https://github.com/smaht-dac/smaht-portal/pull/473>`_

* Adds `sequencing.additional_notes` to the Experimental Manifest file


0.188.3
=======
`PR 474: SN Release preparation items <https://github.com/smaht-dac/smaht-portal/pull/474>`_

* Update the `release_file` script to also patch AnalytePreparation, LibraryPreparation, PreparationKit, and Treatment items to `released`


0.188.2
=======
`PR 466 feat: add estimated average coverage to file overview <https://github.com/smaht-dac/smaht-portal/pull/466>`_

* Add a new property to average coverage in file overview page


0.188.1
=======
`PR 467 feat: update bulk donor metadata download button <https://github.com/smaht-dac/smaht-portal/pull/467>`_

* Update download link for bulk donor metadata download link


0.188.0
=======
`PR 468: SN File QC notes <https://github.com/smaht-dac/smaht-portal/pull/468>`_

* Add `qc_notes` calc prop to QualityMetrics which uses `flag` to identify key metrics and build a concatenated string of Warn/Fail QC metrics
* Embed `quality_metrics.qc_notes` on File
* Add `quality_metrics.qc_notes` as column in File Manifest


0.187.3
=======
`PR 470: Bulk file release <https://github.com/smaht-dac/smaht-portal/pull/470>`_

* Modified the release script to allow multiple files to be released at once.
* Added a button to the Submission Status page, that will let you copy the accessions of all output files displayed, so that it can be used in the release script.
* Minor adjustments to the QC overview script.


0.187.2
=======
`PR 457 feat: update nomenclature doc table <https://github.com/smaht-dac/smaht-portal/pull/457>`_

* Update table 3A on nomenclature page


0.187.1
=======
`PR 469: SN RIN minimum to zero <https://github.com/smaht-dac/smaht-portal/pull/469>`_

* Change the minimum value for `rna_integrity_number` in Analyte to 0


0.187.0
=======
`PR 463: SN File average coverage <https://github.com/smaht-dac/smaht-portal/pull/463>`_

* Add `average_coverage` to the `data_generation_summary` calc prop on File, grabbed from `quality_metrics.coverage`
* Add property `override_average_coverage` to File, which can override the `average_coverage` value if present


0.186.2
=======
`PR 464 SN Add pluralize relatives <https://github.com/smaht-dac/smaht-portal/pull/464>`_

* For relatives in FamilyHistory, add plural options to enums


0.186.1
=======
`PR 456 feat: update status of FAQ, Submission Schema Dictionary, and other static pages <https://github.com/smaht-dac/smaht-portal/pull/456>`_

* Add released status to page items
* Update status of FAQ and Submission Schema Dictionary page items
* Update status of other static pages


0.186.0
=======
`PR 440: SN file merge group tag <https://github.com/smaht-dac/smaht-portal/pull/440>`_

* Add an optional part to the `file_group` calcprop in FileSet that is set by the property `group_tag`. If present, it is added to the `file_group` so that the FileSet is put in a different File Merge Group than other file sets.
* Adjust `generate_assay_part` of `file_group` to only a return a value if `cell_isolation_method` is "Bulk"
* Make `cell_isolation_method` a required property for Assay
* Adjust `generate_sample_source_part` to return the sample source for multiple tissues (regardless of if they contain spatial information)


0.185.0
=======
`PR 422 SN Upgrade treatment <https://github.com/smaht-dac/smaht-portal/pull/422>`_

* Add description property to Treatment
* Make `dependentRequired` for `concentration` and `concentration_units` in Treatment


0.184.8
=======
`PR 455 Cypress updates <https://github.com/smaht-dac/smaht-portal/pull/455>`_

* Updates: 03a_browse_views_basic via selectorVars, 04a_search_views_local, 06_benchmarking, 08_documentation


0.184.7
=======
`PR 454 SN Fix manifest file <https://github.com/smaht-dac/smaht-portal/pull/454>`_

* Prevent tissue histology placeholder image overflow


0.184.6
=======
`PR 453 fix: prevent tissue histology placeholder image overflow <https://github.com/smaht-dac/smaht-portal/pull/453>`_

* Prevent tissue histology placeholder image overflow


0.184.5
=======
`PR 452 fix: filter files for statistics by released <https://github.com/smaht-dac/smaht-portal/pull/452>`_

* fix donor view statistics counts


0.184.4
=======
`PR 451 fix: update status for embedded data matrix <https://github.com/smaht-dac/smaht-portal/pull/451>`_

* fix status for embedded data matrix


0.184.3
=======
`PR 449 feat: fix: update manifest download button text <https://github.com/smaht-dac/smaht-portal/pull/449>`_

* update manifest download button text


0.184.2
=======
`PR 448 feat: donor view updates <https://github.com/smaht-dac/smaht-portal/pull/448>`_

* Update Donor View


0.184.1
=======
`PR 447 Add missing mappings into donor page's data matrix <https://github.com/smaht-dac/smaht-portal/pull/447>`_

* Update mappings


0.184.0
=======

* Support multiple manifest files - analyte, sequencing, sample


0.183.0
=======
`PR 426 feat: Donor View page <https://github.com/smaht-dac/smaht-portal/pull/426>`_

* Implement Donor View


0.182.3
=======
`PR 445 Data matrix and top bar navigation updates <https://github.com/smaht-dac/smaht-portal/pull/445>`_

* Fixed assay and tissue mappings
* Fixed navigation URL in popover of benchmarking data rows summary
* Add Data Overview section into Data menu in top bar


0.182.2
=======
`PR 446 SN Fix tissue facet <https://github.com/smaht-dac/smaht-portal/pull/446>`_

* Remove outer grouping from tissue facet in File


0.182.1
=======
`PR 444 feat: fix: update suggestedFilename for additional manifests <https://github.com/smaht-dac/smaht-portal/pull/444>`_

* Replaces the suggestedFilename in the additional manifest download


0.182.0
=======
`PR 443: SN Update protected donor <https://github.com/smaht-dac/smaht-portal/pull/443>`_

* Embed `donors.protected_donor` on File
* Move `tissues` revlink from AbstractDonor to Donor
* Add embeds from MedicalHistory to ProtectedDonor


0.181.0
=======
`PR 438 feat: static page updates <https://github.com/smaht-dac/smaht-portal/pull/438>`_

* Add page for submission schema reference
* Implement FAQ documentation page


0.180.0
=======
`PR 441: feat: support download for multiple manifest files <https://github.com/smaht-dac/smaht-portal/pull/441>`_

* Support collection specific metadata download


0.179.0
=======
`PR 439: SN Ontology term germ layer <https://github.com/smaht-dac/smaht-portal/pull/439>`_

* Change the ontology_term function `get_top_grouping_term` to `get_grouping_term_from_tag`, which will recursively search links of OntologyTerm items by `grouping_term` to find the item with tags that contain tag (`tissue_type`,`germ_layer`)
* Add calculated property `category` to Tissue which uses OntologyTerm to classify tissue as a germ layer (Mesoderm, Ectoderm, Endoderm), Germ Cells, or Clinically Accessible
* Add `category` to the `sample_summary` calculated property to be accessible from File


0.178.0
=======
`PR 437: Data Matrix <https://github.com/smaht-dac/smaht-portal/pull/437>`_

* DataMatrix is a highly configurable React component for visualizing tabular data (like a matrix or heatmap), with support for grouping, aggregation, color ranges, and dynamic configuration.


0.177.0
=======
`PR 442: SN Add coverage calc prop <https://github.com/smaht-dac/smaht-portal/pull/442>`_

* Add `coverage` calculated property to QualityMetric and embed it on File


0.176.0
=======
`PR 429: QC metrics page improvements <https://github.com/smaht-dac/smaht-portal/pull/429>`_

* Improved warnings
* Adjusted colors for tags
* Fixed bug were contents of "Metrics By File" tab contents would not be correctly displayed when preselected tab was not "Metrics By File"
* Added grouping by donor


0.175.0
=======
`PR 427: SN Add protected donor item <https://github.com/smaht-dac/smaht-portal/pull/427>`_

* Create new item type ProtectedDonor and new abstract item type AbstractDonor, with both Donor and ProtectedDonor as children
* Adjust `linkTo` in schema of protected donor items (e.g. MedicalHistory, DeathCircumstances) to be for AbstractDonor temporarily. These will later be changed to `"linkTo": "ProtectedDonor"`` after item links have been patched.
* Add revlinks to MedicalHistory from ProtectedDonor and to Exposure (for alcohol and tobacco exposure only) from MedicalHistory
* Add necessary embeds to ProtectedDonor for generation of Donor Overview page


0.174.0
=======
`PR 436: SN Donor study calcprop <https://github.com/smaht-dac/smaht-portal/pull/436>`_

* Add `study` calculated property to Donor which uses the pattern of `external_id` to determine if the donor is Benchmarking or Production


0.173.0
=======
`PR 434: SN Reference genome preferred_name <https://github.com/smaht-dac/smaht-portal/pull/434>`_

* Update the `meta_workflow_run_inputs` calcprop in File to ignore ReferenceFile items
* Add the property `submitter_comments` to FileSet for display in Submission Status page


0.172.3
=======
`PR 433: fix: update status of pages <https://github.com/smaht-dac/smaht-portal/pull/433>`_

* Update status of pages


0.172.2
=======
`PR 430: Cypress tests for experimental assay terms grouping <https://github.com/smaht-dac/smaht-portal/pull/430>`_

* Updates for 06_benchmarking and 04a_search_views_local upon updates in facet terms grouping
* Add new steps into 03a_browse_view_basic for facet terms grouping for the Experimental Assay facet for both Include Properties and Exclude Properties


0.172.1
=======
`PR 423: feat: update consortium table and data matrix <https://github.com/smaht-dac/smaht-portal/pull/423>`_

* Add codes to the Consortium table
* Adjust data matrix styles


0.172.0
=======
`PR 425 SN Update schema properties <https://github.com/smaht-dac/smaht-portal/pull/425>`_

* In TissueSample, change the `enum` in `category` from "Aliquot" to "Tissue Aliquot"
* In File, add "Sequencing Supplement" to `data_category` and "Sequencing Information" to `data_type` and remove barcode values
* In File, add property `qc_comments` to be included in the file manifest
* In ResourceFile, add the `enum` "Donor Supplement" to `data_category` and "Donor Information" to `data_typ`e for the downloadable donor manifest file


0.171.1
=======
`PR 424 style: update text in sample category popover <https://github.com/smaht-dac/smaht-portal/pull/424>`_

* Updates category popover in File View


0.171.0
=======
`PR 421 SN DSA code <https://github.com/smaht-dac/smaht-portal/pull/421>`_

* Make `code` in DonorSpecificAssembly not a unique key. The expected value for these will now be "DSA"


0.170.1
=======
`PR 417 fix: update capitalization for retraction_reason property <https://github.com/smaht-dac/smaht-portal/pull/417>`_

* Update retraction table to capitalize reason
* Update alert banner on file overview page to not lowercase


0.170.0
=======
`PR 413 SN Generic Config item <https://github.com/smaht-dac/smaht-portal/pull/413>`

* Add new item, GenericConfig, that can be used to hold JSON objects


0.169.0
=======
`PR 419: Update MWFR inputs calcprop <https://github.com/smaht-dac/smaht-portal/pull/419>`_

* Only show MWFRs that are not deleted on the file
* Adjust the QC metrics page JSON script to use the new tissue_types property on Fileset


0.168.5
=======
`PR 418: style: update QC tab <https://github.com/smaht-dac/smaht-portal/pull/418>`_

* Adjust column widths
* Update button colors


0.168.4
=======
`PR 415 SN Fix validator error message <https://github.com/smaht-dac/smaht-portal/pull/415>`

* Fix the TissueSample custom validator for valid combination of `external_id` and `category` to print out the expected `category` value in the error message
* Add `link_related_validator` decorator to the custom validator for fastq read pairs being linked to the same FileSet


0.168.3
=======
`PR 416: Add file set accession copy button to Submission Status page <https://github.com/smaht-dac/smaht-portal/pull/416>`_

* Add file set accession copy button to Submission Status page


0.168.2
=======
`PR 410 fix: use retraction_reason in file view alert <https://github.com/smaht-dac/smaht-portal/pull/410>`_

* Use retraction_reason property to create file overview alert string instead of notes_to_tsv


0.168.1
=======
`PR 414 fix: adjust status icon in file overview page <https://github.com/smaht-dac/smaht-portal/pull/414>`_

* Capitalize status title in file overview page
* Organize status icon colors for item pages


0.168.0
=======
`PR 379: feat: implement QC Overview Tab <https://github.com/smaht-dac/smaht-portal/pull/384>`_

* Populate quality metrics tab in QC overview tab


0.167.0
=======
`PR 412 Submission Status page: Add Donor and Tissue select fields <https://github.com/smaht-dac/smaht-portal/pull/412>`

* Replace the Sample Source select field with a Tissue select field
* Add Donor select field
* Embed donor display title into `file_set`


0.166.0
=======
`PR 411 SN Diagnosis age maximum <https://github.com/smaht-dac/smaht-portal/pull/411>`

* Set maximum to 89 for `age_at_diagnosis` and `age_at_resolution` to protect donor privacy


0.165.0
=======
`PR 334 feat: tooltip for sample information definitions <https://github.com/smaht-dac/smaht-portal/pull/334>`

* Adds popover for sample description definitions


0.164.1
=======
`PR 409: fix: update browse view tissue statistic <https://github.com/smaht-dac/smaht-portal/pull/409>`_

* Update Browse View statistics to correct tissue count


0.164.0
=======
`PR 408: SN Add additional_notes <https://github.com/smaht-dac/smaht-portal/pull/408>`_

* Add property `additional_notes` to Sequencing


0.163.0
=======
`PR 407: SN upgradeAnalytePrep <https://github.com/smaht-dac/smaht-portal/pull/407>`_

* Add upgrader changing property `cell_sorting_method` to `cell_selection_method` in AnalytePreparation and update enums
* Add enums to File data_category and data_type for STORM-Seq metadata files


0.162.2
=======
`PR 400: feat: add tissue codes to benchmarking page titles <https://github.com/smaht-dac/smaht-portal/pull/400>`_

* Add tissue code to the benchmarking page titles


0.162.1
=======
`PR 392: Add tissue type calc prop to filesets <https://github.com/smaht-dac/smaht-portal/pull/392>`_

* Adds a calculated property to filesets that contains the higher level tissue type.


0.162.0
=======
`PR 406: SN Add AlignedReads enum <https://github.com/smaht-dac/smaht-portal/pull/406>`_

* Add "Consensus Reads" enum to data_category for AlignedReads
* Fix loadxl order for `external_quality_metric`


0.161.0
=======
`PR 397 feat: implement bulk donor metadata download button <https://github.com/smaht-dac/smaht-portal/pull/397>`_

* Implement bulk donor metadata download button
* Update bootstrap button style overrides


0.160.3
=======
`PR 405: SN Update release MWFR check <https://github.com/smaht-dac/smaht-portal/pull/405>`_

* In `commands/release_file.py` , adjust `get_output_meta_workflow_run` to only throw an error if the file type is OutputFile, as submitted files won't be the output of a MWFR


0.160.2
=======
`PR 402 feat: about page visualization updates <https://github.com/smaht-dac/smaht-portal/pull/402>`_

* Update copy for About page
* Fix assay table descriptions


0.160.1
=======
`PR 404: QC metrics: Support preselected files in Sample Integrity tab <https://github.com/smaht-dac/smaht-portal/pull/404>`_

* Support preselected files in the Sample Integrity and Metrics by File tab


0.160.0
=======
`PR 394: SN Update RNA fileset validator <https://github.com/smaht-dac/smaht-portal/pull/394>`_

* Update the Sequencing validator on FileSet so that it only enforces for RNA and not DNA
* Add a skip validation option, `force_pass` for custom validators
* Minor changes: remove "Not Applicable" as an enum for `strand` and embed assay `category` on File


0.159.0
=======
`PR 399: feat: update links to existing data doc <https://github.com/smaht-dac/smaht-portal/pull/399>`_

* Update Links to Existing Data doc


0.158.0
=======
`PR 398: SN Create resource file <https://github.com/smaht-dac/smaht-portal/pull/398>`_

* Create new file item type, ResourceFile, for DAC-generated files not used in analysis pipelines


0.157.0
=======
`PR 403: Retracted files page <https://github.com/smaht-dac/smaht-portal/pull/403>`_

* Add `/retracted-files` path and master-inserts for listing the retracted data
* Add footer to home page announcements
* Export SVG arrow icon component to reuse in timeline item, data release tracker, and announcement item footer in home page


0.156.2
=======
`PR 401: Submission Status page improvement <https://github.com/smaht-dac/smaht-portal/pull/401>`_

* Add copy button for MetaworkflowRuns on Submission Status page
* Add submission status page to master inserts


0.156.1
=======
`PR 396: SN Fix donor sex facet <https://github.com/smaht-dac/smaht-portal/pull/396>`_

* Fix facet for "Donor Sex" in File


0.156.0
=======
`PR 314 feat: about page updates <https://github.com/smaht-dac/smaht-portal/pull/314>`_

* Update the About page Alluvial plot and data matrix
* Refactor showHideInformationToggle component for additional customization


0.155.0
=======
`PR 395: SN Update MWFR outputs calcprop <https://github.com/smaht-dac/smaht-portal/pull/395>`_

* In the revlink calcprop `meta_workflow_run_outputs`, filter out MetaWorkflowRun items with `status` "deleted"


0.154.2
=======
`PR 390: feat: add tissue details and tissue subtype to File Overview page <https://github.com/smaht-dac/smaht-portal/pull/390>`_

* Add tissue details and tissue subtype to File Overview page


0.154.1
=======
`PR 361: fix: comment out unused Submissions page <https://github.com/smaht-dac/smaht-portal/pull/361>`_

* Comment out the submissions page calculated property


0.154.0
=======
`PR 389: SN Update treatment <https://github.com/smaht-dac/smaht-portal/pull/389>`_

* Update the Treatment item so that `agent` is a string, rather than a linkTo to OntologyTerm, and add enum values to `concentration_unit`


0.153.2
=======
`PR 393: chore: update footer text <https://github.com/smaht-dac/smaht-portal/pull/393>`_

* Update text in footer


0.153.1
=======
`PR 391: SN Fix pathology report <https://github.com/smaht-dac/smaht-portal/pull/391>`_

* Fix enum typo for percentage in PathologyReport
* Reformat and reorder properties in BrainPathologyReport and NonBrainPathologyReport


0.153.0
=======
`PR 385: SN Fix release tracker calcprop <https://github.com/smaht-dac/smaht-portal/pull/385>`_

* Fix the `release_tracker_title` and `release_tracker_description` calcprops to have the override property function in the case of having multiple values from `file_sets`
* Make `file_sets` a required property for SupplementaryFile, as it is for all other SubmittedFile types, so that the File Overview display and Manifest File generation work properly


0.152.0
=======
`PR 387: QC metrics page improvements <https://github.com/smaht-dac/smaht-portal/pull/387>`_

* Redesign of the Key metrics tab
* Added Tissue classification table for RNA-Seq data under Key metrics tab
* Add "Metrics by file" tab, that can be linked from the file overview page
* Alerts on the sample contamination heatmap are now determined on a file (and not donor) level. Retracted files do not generate a warning.


0.151.0
=======
`PR 388: SN Add retraction_reason <https://github.com/smaht-dac/smaht-portal/pull/388>`_

* Add property `retraction_reason` to File for display in the Data Retraction page and File Manifest


0.150.1
=======
`PR 386: Fix page title registry for /browse <https://github.com/smaht-dac/smaht-portal/pull/386>`_

* Fix broken page title in Browse View


0.150.0
=======
`PR 375: SN gpu upgrade <https://github.com/smaht-dac/smaht-portal/pull/375>`_

* Change the property `gpu` to `gpu_architecture` in Software
* Include upgrader with test


0.149.0
=======
`PR 381: Home and Search Page Updates <https://github.com/smaht-dac/smaht-portal/pull/381>`_

* Enables the previously disabled data release tracker links on the home page
* Adds date for announcements on the home page when applicable
* Fixes overflow/overlapping issues in the facet date range
* Replaces erroneously displayed date_created under the Released column with file_tracking_status.released_date in file tables
* Updates data retraction notice in the COLO829 benchmarking page
* Makes the released files title in file search view more prominent


0.148.2
=======
`PR 382: Add file_status_tracking.retracted <https://github.com/smaht-dac/smaht-portal/pull/382>`_

* Adds `file_status_tracking.retracted` and `file_status_tracking.retracted_date`` into File item


0.148.1
=======
`PR 380: File release: Check required QC runs and support RNA-Seq <https://github.com/smaht-dac/smaht-portal/pull/380>`_

* Prevent files (BAMs) from being released if certain QC metaworkflows have not been run on them
* Search for associated final output files and releases them together with the targeted file. Currently implemented for RNA-Seq datasets.


0.148.0
=======
* Update to dcicutils 8.18.3 for fix for smaht-submitr (to respect the custom column mappings
  even when using, for example, XYZY_ExternalQualityMetric style sheet names.


0.147.0
=======
`PR 370: SN Add liquid category check <https://github.com/smaht-dac/smaht-portal/pull/370>`_

* Add check to TissueSample ensuring that items with `external_id `values with protocol id for blood or buccal swab (3A or 3B) have category of "Liquid" and fibroblasts (3AC) have category of "Cells"


0.146.1
=======
`PR 376: SN search columns facets <https://github.com/smaht-dac/smaht-portal/pull/376>`_

* Add columns and facets to items frequently used for searching during submission


0.146.0
=======
`PR 378: SN Move ONT validator <https://github.com/smaht-dac/smaht-portal/pull/378>`_

* Move custom validator for basecalling software for ONT files to UnalignedReads from SubmittedFile, as this does not need to be applied to every file item type, just raw sequencing reads

0.145.0
=======
`PR 373: SN Add property replaced_by <https://github.com/smaht-dac/smaht-portal/pull/373>`_

* Add property `replaced_by` to File to link to replacement files for files that are retracted or obsolete

0.144.0
=======
`PR 371: SN Add uberon_id check for tissue <https://github.com/smaht-dac/smaht-portal/pull/371>`_

* Add property `valid_protocol_ids` to OntologyTerm that is a list of protocol IDs (e.g. 1D, 3A), the portion of `external_id` indicating tissue types
* Add a check to Tissue ensuring that the protocol ID in `external_id` is among the `valid_protocol_ids` for the OntologyTerm linked with uberon_id
* Add checks to Donor and Tissue ensuring that `external_id` matches expected format for Benchmarking and Production
* Makes `external_id` a required property for Donor


0.143.3
=======
`PR 377: Add not logged in alerts while navigating <https://github.com/smaht-dac/smaht-portal/pull/377>`_

* Adds "Not Logged In" alert to /search and /qc-metrics pages when navigated from another page like home page notifications or documentation pages
* Adds login popup link to logging in text in "Access was denied to this resource" alert


0.143.2
=======
`PR 374: Cypress Test.04 - search view updates <https://github.com/smaht-dac/smaht-portal/pull/374>`_

* Updates 04a_search_views_local.cy.js upon recent file search view and other search view changes


0.143.1
=======
`PR 372: chore: update text in data retraction alert <https://github.com/smaht-dac/smaht-portal/pull/372>`_

* Change "The" to "This"
* Remove hyperlink on file


0.143.0
=======
`PR 367: feat: COLO829BLT50 bam file retraction announcement <https://github.com/smaht-dac/smaht-portal/pull/367>`_

* Implement default warning banner for retracted files
* Add retraction announcement


0.142.3
=======
`PR 369: fix: file size NaN bug <https://github.com/smaht-dac/smaht-portal/pull/369>`_

* Prevent file size from rendering as NaN when undefined


0.142.2
=======
`PR 368: fix: prevent version tag bug <https://github.com/smaht-dac/smaht-portal/pull/368>`_

* style: keep version on one line
* fix: don't append "v" to version if already present


0.142.1
=======
`PR 359: feat: release tracker updates <https://github.com/smaht-dac/smaht-portal/pull/359>`_

* Enable release tracker Links


0.142.0
=======
`PR 309: SN validate external_id <https://github.com/smaht-dac/smaht-portal/pull/309>`_

* Add a custom validator to TissueSample that ensures the `external_id` for items from benchmarking and production Donors matches the pattern expected for category (currently only applied to TPC submitted items)
* Make `tpc_submitted` a required property for Donor


0.141.2
=======
`PR 366: SN reference genome facet <https://github.com/smaht-dac/smaht-portal/pull/366>`_

* Add `reference_genome.display_title` facet to all file types with a `reference_genome` property (AlignedReads, OutputFile, SupplementaryFile, and VariantCalls) so that the facet shows up in File Search view


0.141.1
=======
`PR 365: SN relatives enums <https://github.com/smaht-dac/smaht-portal/pull/365>`_

* Add enums to `relatives` in FamilyHistory


0.141.0
=======
`PR 349: SN OntologyTerm update <https://github.com/smaht-dac/smaht-portal/pull/349>`_

* Change `uberon_id`` in Tissue from a string to a linkTo to OntologyTerm
* Add upgrader for tissue
* Update File `sample_summary` to include tissue information from OntologyTerm


0.140.2
=======
`PR 362: page title and search table style updates <https://github.com/smaht-dac/smaht-portal/pull/362>`_

* Adds background and breadcrumb to Search View, My Profile, and Impersonate a User page titles
* Left aligns all search result table column's content unless it is explicitly defined (e.g. Benchmarking, Browse View, and File Search Views)
* Fixes missing File Search View registration with SubmittedFile
* Fixes LoadMoreAsYouScroll bug


0.140.1
=======
`PR 364: SN Release Tracker title <https://github.com/smaht-dac/smaht-portal/pull/364>`_

* Add "Consensus Reads" to `data_category` enums for File


0.140.0
=======
`PR 354: SN Release Tracker title <https://github.com/smaht-dac/smaht-portal/pull/354>`_
* 2025-02-21 / dmichaels
  - Branch: dmichaels-20250221-release-tracker-api-title | PR-355
    - Derived from branch: sn_release_tracker_title (commit: d202c1c55b69389d031070ada85ce180b1ed603d)
  - Changes to the release tracker API (i.e. /recent_files_summary) to use the new (calculated)
    property release_tracker_title (created by Sarah in branch: sn_release_tracker_title);
    old way of doing it can be accessed using the legacy=true URL query argument.
* Add calcprop to File, `release_tracker_title`, which displays in order of priority `override_release_tracker_title`, `CellCultureMixture.code`, `CellLine.code`, or `Tissue.display_title` for use as a header in the Release Tracker on the home page

0.139.0
=======
`PR 360: fix: add resources to hard-coded disabled breadcrumbs <https://github.com/smaht-dac/smaht-portal/pull/360>`_

* Disable breadcrumbs for resources pages


0.138.0
=======
`PR 351: FileSearchView for type=File search <https://github.com/smaht-dac/smaht-portal/pull/351>`

* New FileSearchView component to handle type=File searches
* Refactoring and improvements to BrowseView


0.137.4
=======
`PR 358: Cypress homepage and benchmarking facets test updates <https://github.com/smaht-dac/smaht-portal/pull/358>`

* Homepage: Test for timeline items and below-figure button clicks were improved
* Benchmarking: Bug fix for Exclude Properties test
* Browse view: Quick Info Bar test is skipped until data is available


0.137.3
=======
`PR 356: fix: correct existing data link <https://github.com/smaht-dac/smaht-portal/pull/356>`_

* fix: update link in doc


0.137.2
=======
`PR 353: fix: remove "DAC_DONOR_" from sample group title <https://github.com/smaht-dac/smaht-portal/pull/353>`_

* Remove "DAC_DONOR_" from sample group title


0.137.1
=======
`PR 352: SN Fix release date facet <https://github.com/smaht-dac/smaht-portal/pull/352>`_

* Fix facet for `file.json` so Release Date shows `file_status_tracking.released_date`


0.137.0
=======
`PR 350: SN Release tracker description <https://github.com/smaht-dac/smaht-portal/pull/350>`_

* Add property `override_release_tracker_description` to file.json that can set the calcprop `release_tracker_description` to desired value
* In `release-file.py`, require that a file has `release_tracker_description` set prior to release
* Make reference_genome `code` non-unique


0.136.0
=======
`PR 308 SN Pathology report <https://github.com/smaht-dac/smaht-portal/pull/308>`

* Add items PathologyReport, NonBrainPathologyReport, BrainPathologyReport, and HistologyImage


0.135.2
=======
`PR 343: feat: iPSC alert <https://github.com/smaht-dac/smaht-portal/pull/343>`_

* Add alert banner for iPSC


0.135.1
=======
`PR 347 feat: remove release tracker links <https://github.com/smaht-dac/smaht-portal/pull/347>`

* Remove links from release tracker


0.135.0
=======
* 2025-02-05 / dmichaels
  - Branch: dmichaels-20250130-release-tracker-api-add-submitted-file | PR-337
    - Derived from branch: main (commit: 8616c891bb93001d756f5a7eb6cbe0910d74780c)
    - With merged in branch: sn_dsa_embed -> NEVERMIND -> BACKED OUT THIS MERGE FOR THIS BRANCH
  - Added support for additional SubmittedFile type to release tracker API i.e. /recent_released_files.
    This requires that the new File.override_release_tracker_description property be populated for affected types;
    the calculated property release_tracker_description will depend on this (TODO: how is that populated).
  - Added support for qc_values "psuedo-columns" for smaht-submitr; and also for multiple sheets of same type.
    This is by virtue of using dcicutils.submitr.custom_excel.CustomExcel in ingestion_processor.py.
  - In ingestion/submission_folio.py no longer assume consortia comes through from submitr;
    this was causing problems for non-admin users; but actually changed it back to let it come through;
    went back/forth on this; in the end removed restricted_fields designation for consortia in mixins.json.
  - In ingestion/load_extensions.py use  noset_last_modified=True for loadxl call;
    this was causing problems for non-admin users; requires dcicsnovault 11.24.0+.
  - Updated the smaht-submitr spreadsheet template version;
    see SUBMITR_METADATA_TEMPLATE_SHEET_ID and METADATA_TEMPLATE_VERSION_SHEET in metadata_template.py


0.134.1
=======
`PR 329 SN Add Kinnex enums <https://github.com/smaht-dac/smaht-portal/pull/329>`

* Add enums to `data_category` and `data_type` in File schema for Kinnex file types


0.134.0
=======
`PR227: feat: VCF comparator and software information  <https://github.com/smaht-dac/smaht-portal/pull/227>`_

* Provide comparator information for VCFs in the file overview page


0.133.8
=======
`PR 312: BM submission doc fix<https://github.com/smaht-dac/smaht-portal/pull/312>`_

* Swap the "Validation" and "Submission" sections
* Slight text edit for first line in Validation section to remove reference to Submission paragraph


0.133.7
=======
`PR 338: Browse view 2 <https://github.com/smaht-dac/smaht-portal/pull/338>`_

* Add link to browse view from production data arrow
* Enlarge size of file data modal image
* Rework statistics data components to use new search method; pull more accurate data


0.133.6
=======
`PR 327: chore: add month back to latest header <https://github.com/smaht-dac/smaht-portal/pull/327>`_

* Update the notifications panel latest release item header to show month and year


0.133.5
=======
`PR 341 feat: add title row to top of detail page <https://github.com/smaht-dac/smaht-portal/pull/341>`_

- Remove title from excluded keys
- Add title row to top of details


0.133.4
=======
`PR 339 Embedd Metaworflow name into file <https://github.com/smaht-dac/smaht-portal/pull/339>`_

* Minor changes to the script that creates the input for the QC overview page
* Embedd Metaworflow name into file, so that we can query if a file has been the input to a specific MWF


0.133.3
=======
`PR 336 Cypress test updates <https://github.com/smaht-dac/smaht-portal/pull/336>`_

* Home page: added new tests for Data Release Tracker and Announcements feeds
* Home page: updated benchmarking/broduction expand/collapse panels
* Benchmarking: updated traversing tabs, sidebar navigation
* Benchmarking: added COLO829 SNV/Indel Detection Challenge tests
* Browse View: added new tests for results table and quick info bar


0.133.2
=======
* 2025-02-04 / dmichaels
  - Branch: dmichaels-20250204-fix-types-file | from main (94e6200508ee4116fefd54134eb24cd1a56fdf33) | PR-335
  - Fixed typo (missing comma in array list) in types/file.py.


0.133.1
=======
`PR 330 chore: update PI information for UW <https://github.com/smaht-dac/smaht-portal/pull/330>`_

* Update PI information in awardees page


0.133.0
=======
* 2025-02-03 / dmichaels
  - Branch: dmichaels-20250203-non-admin-view-raw | from main (54b86b7c6cd0910daafbe9c31c1be90d9120dcd3) | PR-333
  - Changed to allow non-admin users to use frame=raw; for smaht-submitr which relies on this.


0.132.2
=======
`PR 332 feat: add animation to sidebar <https://github.com/smaht-dac/smaht-portal/pull/332>`_

* Add animation to sliding sidebar


0.132.1
=======
`PR 328 fix: update broken link in error page <https://github.com/smaht-dac/smaht-portal/pull/328>`_

* Correct broken link to account creation doc


=======
0.132.0
=======
`PR 323 SN Ontology terms <https://github.com/smaht-dac/smaht-portal/pull/323>`_

* Update properties for OntologyTerm item to be implemented with Tissue `uberon_id`
* Add parent item Ontology


0.131.1
=======

* Show archival status of Unaligned Reads on Submission Status page


0.131.0
=======
`PR 319 SN Reference file columns <https://github.com/smaht-dac/smaht-portal/pull/319>`

* Remove `height`, `weight`, and `body_mass_index` from Donor, as these properties have been transferred to MedicalHistory;  remove `hardy_scale` from DeathCircumstances, as this property has been transferred to Donor

0.130.1
=======
`PR 325: feat: updates to notifications panel <https://github.com/smaht-dac/smaht-portal/pull/325>`

* Refactor Notifications Panel component


0.130.0
=======
* 2025-01-25 / dmichaels / branch: dmichaels-20250125-recent-files-summary-fix / PR-??
* Fix in endpoints/recent_files_summary/recent_files_summary.py/hoist_items_additional_value_up_one_level;
  was not checking existence first for: del item[additional_value_property_name]


0.129.0
=======
`Submissions statistics updates  <https://github.com/smaht-dac/smaht-portal/pull/317>`_

* New GCC-only, TTD-only etc. filtering options for the submission statistics page
* New hide empty columns setting in the usage statistics page
* New high contrast setting for the usage statistics page
* New date histogram interval options for the submission statistics page
* Change file item type to SubmittedFile for the submission statistics page
* Refactor cumulative sum calculation


0.128.2
=======

* Add key metrics to QC metrics


0.128.1
=======
`PR 307: fix: adjust data release date on safari <https://github.com/smaht-dac/smaht-portal/pull/307>`

* Adjust release date to prevent safari "Invalid date" bug


0.128.0
=======
`PR 322: QC metrics visualization <https://github.com/smaht-dac/smaht-portal/pull/322>`_

* Add QC metrics visualization


0.127.1
=======
Hotfixes for browse view
* Remove reference to `reference_genome` from File schema https://github.com/smaht-dac/smaht-portal/pull/320
* Remove `reference_genome` embed from UnalignedReads/Reference File https://github.com/smaht-dac/smaht-portal/pull/321


0.127.0
=======
`PR 305: BM Browse View <https://github.com/smaht-dac/smaht-portal/pull/305>`_

* Implements UI of browse view + generalization of benchmarking layout
* Rework navbar to include new structure
* Adjustments to home page to include only two tiers
* Slight schema edits for facets and columns
* Update to SPC version 0.1.92


0.126.1
=======
`PR 313 SN Reference file columns <https://github.com/smaht-dac/smaht-portal/pull/313>`_

* Add `title` and `version` to columns for ReferenceFile
* Minor fix: remove Basecalling from the automated spreadsheet script


0.126.0
=======
`PR246: feat: homepage updates <https://github.com/smaht-dac/smaht-portal/pull/246>`_

* Implement new announcements panel on homepage
* Resize homepage layout for larger screens


0.125.0
=======

* 2024-11-20/dmichaels - branch: dmichaels-20241119-browse-view (PR-295)

* Added module browse.py for /browse; adapted from fourfront/.../search.py/browse.
  This is for ticket: https://hms-dbmi.atlassian.net/browse/C4-1184

* New endpoint /recent_files_summary which, by default, returns info for files released
  within the past three months grouped by release-date, cell-line or donor, and
  file-description. The specific fields used for these groupings are:

  - release-date: file_status_tracking.released
  - cell-line: file_sets.libraries.analytes.samples.sample_sources.cell_line.code
  - donor: donors.display_title
  - file-dsecription: release_tracker_description

  Note that release_tracker_description is a newer (2024-12) calcprop (PR-298/sn_file_release_tracker);
  and included in this branch are these files from the branch sn_file_release_tracker:

  - src/encoded/item_utils/file.py
  - src/encoded/types/file.py

  Added these new modules to support this new endpoint:

  - src/encoded/endpoints/recent_files_summary/recent_files_summary.py
  - src/encoded/endpoints/recent_files_summary/recent_files_summary_fields.py
  - src/encoded/endpoints/recent_files_summary/recent_files_summary_troubleshooting.py (functionally unnecessary)
  - src/encoded/endpoints/elasticsearch_utils.py (maybe move to dcicutils eventually)
  - src/encoded/endpoints/endpoint_utils.py (maybe move to dcicutils eventually)

  This is for ticket: https://hms-dbmi.atlassian.net/browse/C4-1192

  - FYI commit before recent (2025-01-13) change for additional tissue info: bf7ed2bcb9df387721fd329e36e8c15b97a43681


0.124.2
=======
`Increase limit of SampleSources retrieved for SubmissionStatus page <https://github.com/smaht-dac/smaht-portal/pull/315>`_

* Increase limit of SampleSources retrieved for SubmissionStatus page select to 300


0.124.1
=======
`PR 297: BM Register Text Fix <https://github.com/smaht-dac/smaht-portal/pull/297>`_

* Update text in UserRegistrationModal to not refer to 2023 data release


0.124.0
=======
`PR 311 SN Move donor properties <https://github.com/smaht-dac/smaht-portal/pull/311>`_

* For protection of potentially identifiable information, move properties `height`, `weight`, and `body_mass_index` to MedicalHistory. These will later be removed from Donor
* Move `hardy_scale` to Donor, as this can be public information. Later will be removed from DeathCircumstances


0.123.0
=======
`PR 310 SN Add liquid category <https://github.com/smaht-dac/smaht-portal/pull/310>`_

* Add "Liquid" to `category` for TissueSample, to be used to liquid tissue and cell culture samples
* Adjust `FileSet.file_group` and `commands/create_annotated_filename.py` to reflect this change


0.122.0
=======
`PR 277 DSA Release <https://github.com/smaht-dac/smaht-portal/pull/277>`_

* In `commands/release-file.py` and `commands/create-annotated-filenames.py`:
  * Assay and sequencer codes value set to XX for DSA fasta files and chain files
  * For Supplementary Files, use `haplotype`, `target_assembly`, and `source_assembly` properties to create annotated filenames for chain and fasta files


0.121.0
=======
`PR 300 SN Remove basecalling <https://github.com/smaht-dac/smaht-portal/pull/300>`_

* Remove Basecalling item and transfer properties to Software item


0.120.0
=======
`PR 306 SN Add cell_sorting_method <https://github.com/smaht-dac/smaht-portal/pull/306>`_

* Add property `cell_sorting_method` to AnalytePreparation


0.119.0
=======
`PR 304 SN remove recovery_datetime from tissue <https://github.com/smaht-dac/smaht-portal/pull/304>`_

* Remove `recovery_datetime` from Tissue after having moved the property to TissueCollection, as it is protected information


0.118.0
=======
`PR 303 SN Rnaseq filenames <https://github.com/smaht-dac/smaht-portal/pull/303>`_

* Make `annotation` link in OutputFile an array of links to ReferenceFile
* Add `code` property to ReferenceFile


0.117.1
=======
`PR 284: Bm nomenclature page3 <https://github.com/smaht-dac/smaht-portal/pull/284>`_

* Rework various tables to match the new version of the documentation
* Add newest version of the pdf document to the page


0.117.0
=======
`PR 298 SN File release tracker <https://github.com/smaht-dac/smaht-portal/pull/298>`_

* Add calcprop to file returning concatenated string of `file_sets.libraries.assays.display_title`, `file_sets.sequencing.sequencer.display_title`, and `file_format.display_title`
* If there are multiple values for assay or sequencer, return an empty string

0.116.0
=======
`PR 299 SN RNA-seq filenames <https://github.com/smaht-dac/smaht-portal/pull/299>`_

* Create new item GeneAnnotation that OutputFile and SupplementaryFile link to with property `gene_annotation`
* Update `commands/create_annotated_filenames.py` to include gencode version and gene/isoform information for RSEM tsv output files and RNA-seq aligned bams


0.115.1
=======
`PR 302 SN fix sequencing validator <https://github.com/smaht-dac/smaht-portal/pull/302>`_

* Adds `on_target_rate` to sequencing validator in FileSet for DNA libraries


0.115.0
=======
`PR 296 SN Sequencing validation <https://github.com/smaht-dac/smaht-portal/pull/296>`_

* Add custom validator to FileSet to ensure that `sequencing.target_coverage` is present if `libraries.analytes.molecule` contains "DNA" and `sequencing.target_read_count` is present if `libraries.analytes.molecule` contains "RNA"
* Refactor custom validators
* Specify molecule type in `submitted_ids` for workbook-inserts to keep track across tests


0.114.1
=======
`PR 301 SN Add enum to extraction method <https://github.com/smaht-dac/smaht-portal/pull/301>`_

* Add "Mechanical Dissociation" as an enum for `extraction_method` in AnalytePreparation


0.114.0
=======
`PR 288 SN comparators description <https://github.com/smaht-dac/smaht-portal/pull/288>`_

* Add property `comparator_description` to Variant Calls that is required if `mode` is "Paired"


0.113.1
=======
`PR 294 BM Truth Set <https://github.com/smaht-dac/smaht-portal/pull/294>`_

* Add "coming soon" tabs for HapMap and iPSC truth sets
* Comment out URLs for real search tables for future use, once data is ready


0.113.0
=======
`PR 282 New Cypress Tests <https://github.com/smaht-dac/smaht-portal/pull/282>`_

* Upgrade: Cypress v10 to v13
* Add new cypress tests
  - Authentication & Basic Functionality
  - Home Page Tests
  - User Impersonation
  - Documentation Page
  - Search View Tests
  - Post-Deployment Validation
  - Statistics Page
  - Benchmarking Page
  - About Page
* Cypress Commands: Introduced commands for testing across environments (data, local, staging, etc.).


0.112.3
=======
* 2024-11-08/dmichaels
* Updated some demo_inserts data files to make them more consistent with what is in production;
  i.e. e.g. some of the submission-center uuids here were in conflict with production which
  impedes local development when exporting from production and importing locally.
* Added /debug_user_principals endpoint for debugging/troubleshooting/undestanding only;
  this will simply return the list of principals for the calling user.
* Updated dcicutils to latest version (8.16.4).


0.112.2
=======
`PR 293 SN extraction enum <https://github.com/smaht-dac/smaht-portal/pull/293>`_

* Add enum "Density Gradient Centrifugation" to `extraction_method` in AnalytePreparation
* Update description for `homogenization_method`


0.112.1
=======
`PR 292 SN dataset enums<https://github.com/smaht-dac/smaht-portal/pull/292>`_

* Add `hapmap_snv_indel_challenge_data` and `ipsc_snv_indel_challenge_data` to dataset enums list


0.112.0
=======
`PR 287 SN Override Coverage <https://github.com/smaht-dac/smaht-portal/pull/287>`_

* Add property to file, `override_group_coverage` that displays in `data_generation_summary` calculated property for the File Overview page, which takes precedence  over `file_set.sequencing.target_coverage` if set


0.111.0
=======
`PR 291 SN recovery_datetime <https://github.com/smaht-dac/smaht-portal/pull/291>`_

* Add `recovery_datetime` to Tissue Collection, to then remove this property from Tissue, as this can be considered identifying information


0.110.1
======
`PR259: fix: target coverage and read count <https://github.com/smaht-dac/smaht-portal/pull/259>`_

* Show total target coverage for aligned wgs, fiber-seq, or hi-c bam
* Show target read count for rna-seq and mas-iso-seq
* Show N/A where unavailable


0.110.0
=======

* 2024-11-04/dmichaels
* Fix for unexpected-sid validation-error (snovault 11.23.0).
* Updated rsa library version (4.9) from vulnerability scan alerts for CVE-2020-13757).
* Updated idna library version (3.10) (from vulnerability scan alerts for CVE-2024-3651).
* Fix in download_cli to check for dbgap group user exactly like the download endpoint.


0.109.0
=======

`PR 280 SN Assay info <https://github.com/smaht-dac/smaht-portal/pull/280>`_
* Add `amplification_method`, `cell_isolation_method`, and `molecule_specificity` properties to Assay

0.108.0
=======
`PR 279: BM Create Account Doc <https://github.com/smaht-dac/smaht-portal/pull/279>`_

* Rework create account documentation to be clearer.
* Add some new styling to support various versions of RST admonitions
* Remove variant_type column and facet.
* Rename data_type column.


0.107.5
=======
`PR 283: SN Ploidy fix <https://github.com/smaht-dac/smaht-portal/pull/283>`_

* Re-add `ploidy` property to DonorSpecificAssembly

0.107.4
=======
`PR 271: SN Links to Existing Data <https://github.com/smaht-dac/smaht-portal/pull/271>`_

* Update text descriptions and add images for Links to Existing Data page


0.107.3
=======
`PR 274: chore: add new TEnCATS assay to table <https://github.com/smaht-dac/smaht-portal/pull/274>`_

* Update assay table with new TEnCATS assay


0.107.2
=======

`PR 265: Bm links to existing data <https://github.com/smaht-dac/smaht-portal/pull/265>`_

* Add two new links for SupplementaryFile and DonorSpecificAssembly items


0.107.1
=======

`PR 281: Access table button and table styles <https://github.com/smaht-dac/smaht-portal/pull/281>`_

* Bug fix: Make link buttons not underlined and access keys table reponsive for small and mid-size screens


0.107.0
=======

`PR 235: Sn ExternalQualityMetric submission template <https://github.com/smaht-dac/smaht-portal/pull/235>`_

* In `commands/write_submission_spreadsheets.py`:

  * Add `--eqm [dsa duplexseq]` argument that grabs `tooltip`, `key`, and `derived_from` from the appropriate `ExternalQualityMetric` template and writes out to a new tab in the spreadsheet

* Remove properties from DonorSpecificAssembly that are now on ExternalQualityMetric


0.106.0
=======

`PR 263: React bootstrap v2, React 18, Redux and Misc. Npm Packages Upgrade <https://github.com/smaht-dac/smaht-portal/pull/263>`_

* Upgrade: React v17 to v18
* Upgrade: Redux v4 to v5 (there are breaking changes in store and dispatchers. SPC is updated to support both new and legacy usage)
* Upgrade: auth0-Lock v11 to v12
* Upgrade: gulp.js v4 to v5
* Upgrade: react-workflow-viz (animation updates to eliminate findDOMNode errors)
* Fix: User Content updates to fix markdown, jsx, and HTML static section rendering
* Upgrade: Bootstrap v5
* Upgrade: React-Bootstrap v2
* Upgrade: FontAwesome v6


0.105.0
=====

`PR 266: Node v20 Upgrade <https://github.com/smaht-dac/smaht-portal/pull/266>`_

* Node 18 to 20 upgrade including GitHub actions


0.104.2
=======

`PR 276: Updates for Statistics Legend Section & Mobile UI <https://github.com/smaht-dac/smaht-portal/pull/276>`_

* Adjust legend's items size for sm to xl displays
* Truncate long text for dropdown text for lg and md displays
* Fix toggle display for upcoming xxl displays upon react-bootstrap v2 upgrade


0.104.1
=======

`PR 272: SN Enzymes optional <https://github.com/smaht-dac/smaht-portal/pull/272>`_

* Make property `enzymes` in LibraryPreparation optional if `fragmentation_method` does not contain "Transposase" or "Restriction Enzyme", otherwise required


0.104.0
=======

* 2024-10-11/dmichaels
* Updated dcicutils version (8.16.1) for vulnerabilities.


0.103.0
=======

`PR 273: GA4 & Usage Statistics Follow-up <https://github.com/smaht-dac/smaht-portal/pull/273>`_

* New/Updated charts:

  * File downloads
  * Top file set downloads by file type - file format
  * File detail views by file type - file format
  * File search result appearances by file type - file format
  * File search result clicks by file type - file format
  * Metadata.tsv included file counts by location

* New options:

  * 6-12-18 months and All date interval options added
  * Toggle for charts



0.102.2
=======

`PR 224: feat: error state for homepage timeline <https://github.com/smaht-dac/smaht-portal/pull/224>`_

* Implement error state for homepage timeline


0.102.1
=======
* Bugfix on Submission Status page. Could not set tags from Review File Group Qc modal when there were no tags present


0.102.0
=======
`PR267: SN Add target_read_count <https://github.com/smaht-dac/smaht-portal/pull/267>`_

* Add `target_read_count` to File `data_generation_summary`


0.101.0
=======
* Added scripts/opensearch-dashboard-start.bash and Makefile target opensearch-dashboard-starto
  now that we are using OpenSearch rather than ElasticSearch we seem to need this rather than Kibana.
* Simplified Makefile for deploy1/1a/1b/2 for dcicsnovault 11.21.1 changes;
  related to allowing smaht-portal and cgap-portal to run at the same time locally.
* Added /files/upload_file_size endpoint (types/file.py); for use by smaht-submitr to determine if a file to
  upload has already been uploaded; and get its size as a side-effect; returns HTTP 200 if found otherwise 404);
  in particular we want to check if it has been uploaded but is still marked as 'uploading' because its md5 is
  still in the process of being computed (i.e. otherwise we could simply look at the file status an be done with it).
* New protection of /ingestion-status endpoint used by smaht-submitr (in ingestion/ingestion_status.py) for
  authenticated users only; and also limit /ingestion-status/{keys,keys_sorted,flush} to admin users only.


0.100.1
=======
`PR268: SN Validator Fix <https://github.com/smaht-dac/smaht-portal/pull/268>`_

* Add decorator link_related_validator to edit validators as well as add


0.100.0
=======
`PR260: SN Add assay and vcf properties <https://github.com/smaht-dac/smaht-portal/pull/260>`_

* Add property 'category' to Assay
* Add property `mode` to VariantCalls
* Fix `age` maximum to 89 for Donor
* Add property `rna_seq_protocol` to LibraryPreparation and adjust enums for `insert_selection_method`


0.99.3
======
`PR 231: Bm file overview updates <https://github.com/smaht-dac/smaht-portal/pull/231>`_

* Change warning banner on COLO829
* Improve status indicators to File Overview Page
* Add support for tsv notes
* Ajax in related files to display status indicator warning for files with obsolete & retracted statuses and available notes


0.99.2
======
`PR 242: BM colo829 truth set <https://github.com/smaht-dac/smaht-portal/pull/242>`_

* Add COLO829 Truth Set Tab to benchmarking page
* Add a way to change facets and columns from BenchmarkingDataMap


0.99.1
======
`PR264: SN remove tissue from cell culture  <https://github.com/smaht-dac/smaht-portal/pull/264>`_
* Remove tissue link from CellCulture as part of switch to TissueSample link


0.99.0
======
`PR261: Bring QC information to the Submission Status page <https://github.com/smaht-dac/smaht-portal/pull/261>`_
* New version of Submission Status page


0.98.0
======
`PR256: SN Write automated example <https://github.com/smaht-dac/smaht-portal/pull/256>`_

* In `commands/write_submission_spreadsheets.py`:

  * Add argument `--example` that will pull metadata from a template uuid to fill out an example submission spreadsheet for the current schema


0.97.1
======
`PR257: SN Update DSA calc_prop <https://github.com/smaht-dac/smaht-portal/pull/257>`_

* Change DSA calc prop for non-fasta files `supplementary_files`


0.97.0
======
`PR238: SN Add valid_molecules required <https://github.com/smaht-dac/smaht-portal/pull/238>`_

* Add `valid_molecules` as a required property for Assay


0.96.4
======
`PR 252: feat: add manifest type to button <https://github.com/smaht-dac/smaht-portal/pull/252>`_

* Add manifest type to download manifest button


0.96.3
======
`PR247: feat: add downsampled tab <https://github.com/smaht-dac/smaht-portal/pull/247>`_

* Add downsampled hapmap tab
* Update benchmarking descriptions


0.96.2
======
`PR 258: Usage Stats Updates <https://github.com/smaht-dac/smaht-portal/pull/258>`_

* Adds data table view
* Links to data table view to related tracking-item


0.96.1
======
`PR 253: SN file_group update <https://github.com/smaht-dac/smaht-portal/pull/253>`_

* Add to `file_group` calc_prop to accommodate FileSets with multiple samples

  * If samples are homogenate tissue samples, `sample_source` is the Tissue
  * If samples are cell culture samples, `sample_source` is the CellCulture
  * If samples are intact tissue samples, `sample_source` is TissueSample (not mergeable)


0.96.0
======
`PR255: SN Add on_target_rate <https://github.com/smaht-dac/smaht-portal/pull/255>`_

* Add property `on_target_rate` to Sequencing that is included in the `anyOf` with `target_coverage` and `target_read_count`


0.95.1
======
`PR 254: Bm doc tweaks <https://github.com/smaht-dac/smaht-portal/pull/254>`_

* Update links to go to newest documentation
* Add a tip with a warning about submissions


0.95.0
======
`PR 215: Bm genome reference <https://github.com/smaht-dac/smaht-portal/pull/215>`_

* Add "Resources" to navigation
* Add "Genome Reference & Related Data" page


0.94.0
======
`PR251: SN Donor schema update <https://github.com/smaht-dac/smaht-portal/pull/251>`_

* Add property `tpc_submitted` for whether or not the donor was submitted by the TPC
* Include a maximum value of 90 for `age` to remove identifiable information


0.93.2
======
`PR 240: fix: SN TPC samples annotated_filenames <https://github.com/smaht-dac/smaht-portal/pull/240>`_

* In `commands/create_annotated_filename.py`:

  * Grab unique `aliquot_ids` so that files with tissue samples from TPC are not considered to have merged aliquots e.g. file has identical samples `ST001-1A-001A1` from GCC and `ST001-1A-001A1` from TPC. The TPC item is used for metadata cross-checking, and shouldn't be considered when checking if samples were merged for analyte extraction.


0.93.1
======
`PR249: SN Revert FileSet calcprop <https://github.com/smaht-dac/smaht-portal/pull/249>`_

* Revert PR 244, removing `files_status_retracted` calc_prop from FileSet


0.93.0
======
* Effectively disable server-side validators which reference
  linked objects for smaht-submitr, when the skip_links=True.


0.92.0
======
`PR244: SN FileSet calcprop <https://github.com/smaht-dac/smaht-portal/pull/244>`_

* Create calcprop for FileSet, `files_status_retracted`, that returns "True" if a file in files has the status of `obsolete` or `retracted`
* Embed `file_set.files_status_retracted` in File


0.91.0
======
`PR234: SN Cell Line links <https://github.com/smaht-dac/smaht-portal/pull/234>`_

* Allow `CellLine` to link to itself with `parent_cell_lines`
* Allow `CellLine` to link to `TissueSample` (`Sample`) with `tissue_samples`
* Allow `CellCulture` to link to `TissueSample`. Keeping `Tissue` link for now, to remove later.
* Add a calculated property to `CellLine`, `source_donor`, that gets the donor information, if present, from `donor`, `tissue_samples`, or `parent_cell_lines`


0.90.2
======
`PR 245: SN Make antibody an array <https://github.com/smaht-dac/smaht-portal/pull/245>`_
* In Library, make `antibody` and array of strings
* Small fix to submission template delimiter description


0.90.1
======

* Add operator `is_type` to QC thresholds schema


0.90.0
======
`PR241: SN Add properties to library <https://github.com/smaht-dac/smaht-portal/pull/241>`_

* Add properties `dna_target`, `guide_sequence`, and `antibody` to Library schema
* Change property `restriction_enzymes` to `enzymes` in LibraryPreparation (recently added property so it is empty in the portal) to apply for transposase enzymes as well and update associated tests.


0.89.3
======
`PR239: Add mei_detection_challenge_data enum ot dataset <https://github.com/smaht-dac/smaht-portal/pull/239>`_

* Add `mei_detection_challenge_data` enum to `dataset`


0.89.2
======

* Update manifest to prioritize `filename` over `display_title`


0.89.1
======

`PR222: feat: add dataset target coverage row <https://github.com/smaht-dac/smaht-portal/pull/222>`_
* Add dataset target coverage row to File Overview's Data Information card


0.89.0
======

`PR 232: SN RE property <https://github.com/smaht-dac/smaht-portal/pull/232>`_
* Add a property `restriction_enzymes` to `LibraryPreparation`
* Add columns to `SubmissionCenter` search page for `identifier` and `code`
* Add `description` property to `VariantCalls`


0.88.0
======

* Add new section to Data nav for challenge results
* Add COLO829 SNV/Indel V1 Challenge Page + tables

0.87.0
======

`PR 219: SN Metadata Custom Validators<https://github.com/smaht-dac/smaht-portal/pull/219>`_

* Add custom validators for metadata audit checks with tests for POST and PATCH:
  * Update `assay.json``` schema to include properties `valid_molecules` and `valid_sequencers` to assist in validation. Will need to patch current assay items for this to function
  * In `FileSet`, check that the combination of `libraries.analytes.assay` and `sequencing.sequencer` are compatible
  * In `Library`, check that assay-specific properties are compatible with the linked assay (e.g. `bulk_mas_iso_seq` and `target_monomer_size`)
  * In `Library` and `Analyte` , check that `molecule` is compatible with molecule-specific properties
  * In `UnalignedReads`, check that `paired_with` is only present for R2 files and that the linked file is R1. Also check the the R1 and R2 files are linked to the same `FileSet`
  * Add more specific error messages to help with submission


0.86.0
======

`PR 230: SN Update annotated_filenames <https://github.com/smaht-dac/smaht-portal/pull/230>`_

* In `commands/create_annotated_filenames.py`:
  * For annotated filenames, update `aliquot_id` to be `[aliquot_id]MC` if multiple benchmarking or production tissue samples from the same tissue aliquot but multiple cores (e.g. ST001-1A-001A1 and ST001-1A-001B2) and` MAMC` if from multiple tissue samples from different tissue aliquots
  * Remove the variant type from the end of annotated filenames for vcfs
* In `commands/write_submission_spreadsheets.py`
  * Add notes for properties that allow commas for large numbers and allow abbreviations (e.g. 100M or 3.1 Gb)
* In `schemas/file.json`
  * Add a `version` property for front-end


0.85.1
======

* Update to `file_group` to evaluate homogenate samples as if they are cell lines (using `sample_source`)


0.85.0
======
`PR 225: SN Improvements to automated submission spreadsheet <https://github.com/smaht-dac/smaht-portal/pull/226>`_

* In `write-submission-spreadsheet`:
  * clean up args messages
  * Add functionality for` --item` working with `--google`
  * Adjust comment descriptions to clarify | delimiter and add search links for submitted items
* In `schemas/`:
  * Include schema description for GCC-submitted items


0.84.0
======
`PR 229`: SN Cell Culture upgrade `<https://github.com/smaht-dac/smaht-portal/pull/229>`_

* Change `CellCulture.cell_line` property to be an array of strings linking to `CellLine`, rather than a string.
  * Adds an upgrader with test for `cell_culture`


0.83.1
======

* Updates `file_group` calcprop to properly resolve analyte.samples only when computing the `sample_source_part`


0.83.0
======
`PR226: SN Add tissue link to cell_culture <https://github.com/smaht-dac/smaht-portal/pull/226>`_
* Add `parent_samples` link in `cell_culture_sample.json`
* Add `tissue` link in `cell_culture.json`
* Make `anyOf` for requiring `cell_line` and/or `tissue`


0.82.1
======

`PR 207: feat: about page visualization updates <https://github.com/smaht-dac/smaht-portal/pull/207>`_

* Reorganize Awardees Visualizations
* Provide links to individual PI's labs
* Reformat/reword copy


0.82.0
======

* Added validators endpoint to validate (initially) submitted_id for smaht-submitr.
* Added allow_multiplier_suffix and allow_commas properties (both true) to these schemas properties:
  - Sequencing.target_read_length
  - DonorSpecificAssembly.contig_n50
  - DonorSpecificAssembly.genome_size
  - DonorSpecificAssembly.largest_contig_size
  - DonorSpecificAssembly.scaffold_n50
  - DonorSpecificAssembly.total_ungapped_length


0.81.0
======

`PR 209: Statistics Y-Axis Scale <https://github.com/smaht-dac/smaht-portal/pull/209>`_

* Usage stats: Add y-axis linear/pow/log scale options
* Usage stats: Split file downlods into two sections as file downloads and top file downloads (/w top 10/25/50/100 options) for clarity
* Usage stats: Exclude index file downloads (external_files)
* Submission stats: Fix custom date range filtering bug
* Misc: Improve charts and filters rendering in small and mid-size devices
* Misc: Improves warning messages displayed when the charts fail to render


0.80.0
======
`PR216: Add ExternalQualityMetric <https://github.com/smaht-dac/smaht-portal/pull/216>`_

* Add `ExternalQualityMetric` item type which is a submitted item inheriting some properties from pre-existing `QualityMetric`
* Create new linking property `external_quality_metrics` in `file.json`
* Add new properties to `variant_calls.json` schema: `comparator`, `external_databases`, and `filtering_methods`


0.79.0
======
`PR221: Include target_coverage in file data_generation_summary <https://github.com/smaht-dac/smaht-portal/pull/221>`_

* Embed `file_sets.sequencing.target_coverage`` in file.py and adds "Target Group Coverage" to `data_generation_summary`` used in the File Overview Page


0.78.5
======

`PR 220: fix: move modal styles into search.scss <https://github.com/smaht-dac/smaht-portal/pull/220>`_

* fix: styling issue in File Overview metadata download modal
* Move modal styles into _search.scss file


0.78.4
======

`PR 218: fix: typerror in ItemDetailList's ShouldUseTable <https://github.com/smaht-dac/smaht-portal/pull/218>`_

* fix: typerror, support number value being first


0.78.3
======

`PR 213: Bm homepage drawer update <https://github.com/smaht-dac/smaht-portal/pull/213>`_

* Change defaultActiveKey and activeKey settings to get different home page drawer-tiers to stay open once selected


0.78.2
======

`PR 208: feat: AWS CLI command <https://github.com/smaht-dac/smaht-portal/pull/208>`_

* Reorganize CLI commands components
* Utilize bootstrap Tabs component
* Styling updates for the command container


0.78.1
======

* Disable tagging and commenting functionality for non-admins on Submission Status page


0.78.0
======
`PR212: Add functionality for arrays of objects <https://github.com/smaht-dac/smaht-portal/pull/212>`_

* Updates write_submission_spreadsheets to write out columns for arrays of objects
* Currently relevant for CellCultureMixture and the components property which has two nested properties, `ratio` and `cull_culture`


0.77.0
======

`PR210: DSA Schema Update <https://github.com/smaht-dac/smaht-portal/pull/210>`_

* Changes to DonorSpecificAssembly and SupplementaryFile schemas to reflect GCC feedback:
  * BUSCO score properties created for each haplotype  (e.g. `percent_single_copy` to `percent_single_copy_hap1` and `percent_single_copy_hap2`)
  * Change property name from `percent_duplicate` to `percent_multi_copy` for clarity
  * Change property name from `largest_contig` to `largest_contig_size` for clartiy
  * Change enums for `data_type` and `data_category` specific to SupplementaryFile fasta and chain files
  * Fix descriptions of some properties


0.76.2
======

* Remove Doug user


0.76.1
======

`PR 195: fix: tablet navigation collapse <https://github.com/smaht-dac/smaht-portal/pull/195>`_

* Fix collapsing navigation bar for tablet size screens
* Switch to mobile navigation component early
* Show initials for username in tablet screen size
* Fix mobile styling bugs


0.76.0
======

* Minor documentation updates for how to install awscli in docs/source/{file_download,download_cli}.rst.
* Update to dcicutils 8.13.3.


0.75.0
======

* Bug fix: consider loadxl order in staggered reindexing
* Add ``retracted`` status to Files with submission center only view


0.74.1
======

`PR 188: feat: increase benchmarking table visibility <https://github.com/smaht-dac/smaht-portal/pull/188>`_

* Increase height of benchmarking tables
* Support toggling the benchmarking page descriptions
* Upgrade SPC to v0.1.86


0.74.0
======
`PR 205: Update submission schema from TPC and GCC feedback <https://github.com/smaht-dac/smaht-portal/pull/205>`_

* Adds two arguments to `write-submission-spreadsheets` that create submission_workbook templates with a subset of ordered tabs consistent with the submission templates shared with TPCs and GCCs/TDDs.
  * `--tpc` outputs tabs for the TPC submission
  * `--gcc` outputs tabs for the GCC/TDD submissions


0.73.0
=======
`PR 206: SN Remove tissue recovery_interval  <https://github.com/smaht-dac/smaht-portal/pull/206>`_

* Removes `recovery_interval` property from Tissue schema
* Includes upgrader for tissue schema from version 2 to 3 with test
* All existing `recovery_interval` values for Tissue items have already been transferred to TissueCollection items linked to Donor


0.72.0
======

`PR 204: Update submission schema from TPC and GCC feedback <https://github.com/smaht-dac/smaht-portal/pull/204>`_

* For MedicalHistory, change `enum` from "Not done" to "Not Done" for consistency


0.71.1
======

`PR 198: Bm accessibility font fix <https://github.com/smaht-dac/smaht-portal/pull/198>`_

* Convert pixel font sizes to use rem


0.71.0
======

`PR 189: Update submission schema from TPC and GCC feedback <https://github.com/smaht-dac/smaht-portal/pull/189>`_

* Create DonorSpecificAssembly item type that contains information and QC metrics, and links to FileSet and Software used to generate the assembly.
* Create a submittable SupplementaryFile that can contain files as reference fasta and chain files. These can link to DSA.
* Add notes_to_tsv property to file.json schema for including static banners for notes on file pages.
* Add test for DonorSpecificAssembly rev_links


0.70.0
======

`PR 200: SN TPC Schema update <https://github.com/smaht-dac/smaht-portal/pull/200>`_

* Follow-up changes to the TPC submission schema:
* Add `preservation_type` and `preservation_medium` properties to Tissue.
* Make `preservation_type` an enum for Tissue and Sample
* Make `core_size` a string enum
* Add `size_unit` to Tissue to account for tissues measured in cm^2 instead of cm^3


0.69.1
======
* Update ``/homepage`` to include counts for benchmarking tissues
* Update ``file_group`` calcprop to account for tissue data


0.69.0
======
* Documentation for smaht-submitr binary (pyinstaller-based) installation.
* Updates related to Python 3.12.
* New (and commented out by default) elasticsearch.server.actual_port property in base.ini
  to facilitate running a local ElasticSearch proxy to observe traffic (resquests/responses)
  between the portal and ElasticSearch with a tool like mitmproxy or mitmweb; see comments
  in base.ini; and see in snovault/dev_server for where this is handled.


0.68.5
======

* Quick fix to hide validation errors facet


0.68.4
======

*  Update /homepage to include counts for benchmarking tissues

`PR 196: Bm primary tissue fixes <https://github.com/smaht-dac/smaht-portal/pull/196>`_

* Hide unexpected facets
* Fix tab title counts
* Fix for home page link to primary/benchmarking tissue page


0.68.3
======

`PR 194: Fix constants casing <https://github.com/smaht-dac/smaht-portal/pull/194>`_

* Fix `access_status` enum options case in `item_utils`


0.68.2
======

`PR 190: Bm primary tissue ui 2 <https://github.com/smaht-dac/smaht-portal/pull/190>`_

* Add brain table for donors 3 & 4
* Remaining update to use `dataset=tissue`


0.68.1
======

`PR 192: fix: include missing TPC and GCC in awardees table <https://github.com/smaht-dac/smaht-portal/pull/192>`_

* Fix missing consortium entries in the awardees table


0.68.0
======

`PR 193: Add routes endpoint <https://github.com/smaht-dac/smaht-portal/pull/193>`_

* Add `/routes` endpoint to return all available routes


0.67.0
======

`PR 187: Update file naming and release commands <https://github.com/smaht-dac/smaht-portal/pull/187>`_

* Refactor and improve commands `release_file` and `create_annotated_filenames`
  * Add test coverage, especially for annotated filenames
  * Add to `item_utils` and use extensively in commands
  * Fix command names in pyproject.toml
  * Update commands for tissue data
* Add `tissue` to `dataset` enum for benchmarking files + update benchmarking searches


0.66.0
======

`PR 184: Update submission schema from TPC and GCC feedback <https://github.com/smaht-dac/smaht-portal/pull/184>`_

* Remove SamplePreparation item and merges the property homogenization_method with AnalytePreparation
* Add properties to Analyte based on GCC Benchmarking Extraction input
* Change to properties of Library based on GCC feedback
* Include more detailed descriptions and examples of some fields that are technology-specific (i.e. Kinnex)
* Minor change to TCC submission schema related to units and changing enums to suggested enums
* Update documentation for setting up Google Sheet API credentials for automated submission templates


0.65.3
======

`PR 186: Bm primary tissue ui <https://github.com/smaht-dac/smaht-portal/pull/186>`_

* Enable benchmarking tables for Donor 1 and Donor 2 primary tissues
* Fix bug with Donor 2 data table


0.65.2
======

`PR 185: Bm link fix <https://github.com/smaht-dac/smaht-portal/pull/185>`_

* Move "credentials for submission" to Access and rename it to "access key generation"
* Set up an additional re-direct, update old redirect


0.65.1
======

`PR 182: Bm nomenclature fix jun2024 <https://github.com/smaht-dac/smaht-portal/pull/182>`_

* Update PDF with brain and change version
* Update RST file with brain

0.65.0
======

* Adds a new API /download_cli that accepts a resource path as a URL or POST param and returns federation token for use with `awscli`
* Updates /metadata to allow download_cli links


0.64.0
======

`PR 181: Submission and Usage Statistics Follow-up Updates  <https://github.com/smaht-dac/smaht-portal/pull/181>`_

* Filtering
  * Previous 60 days added to date range options
  * Cumulative sum checkbox added to switch between individual bars and cumulative sum
* File downloads
  * File downloads splitted into two charts (count and volume)
  * Assay Type and Dataset views added
* File views
  * Assay Type and Dataset views added
* Page Views
  * Page views, Uniqe users by country/city views added
  * Page title and URL views added
* Schema and Style
  * `tracking_item`` schema fields that are still mapped to Universal Analytics naming convention are renamed/replaced
  * glitches in mobile view fixed


0.63.0
======

`PR 169: Submission Templates <https://github.com/smaht-dac/smaht-portal/pull/169>`_

* Add new command `write-submission-spreadsheets` to generate submission spreadsheets (Excel or Google sheets) for submittable items
* Schema updates
  * Update descriptions for many properties with standardized units formatting
  * Misc. updates to TPC-related properties
  * Breaking change: Tissue `location` renamed to `anatomical_location`; upgrader included


0.62.1
======

* Fix minor issue on Submission Status page


0.62.0
======

Submission Status page updates:
* Add filters for CellLine and CellCultureMixture
* Some refactoring of the React component
* Color filesets by file group


0.61.0
======

* Added src/encoded/tests/data/demo_inserts with (well) demo inserts for objects needed
  by the demo metadata spreadsheet (for annual meeting 2024): bcm_formatted_hapmapmix.xlsx ...
  https://docs.google.com/spreadsheets/d/1qCm0bY-vG4a9uiaOvmKHZ12MvhmMKKRfEpgAm-7Hsh4/edit#gid=1472887809
  FYI: To cause these to be loaded at startup when running locally, edit development.ini and
  set load_test_data = snovault.loadxl:load_local_data (rather than the default load_prod_data).
* Updated dcicutils to 8.10.0 (mostly merge support in structured_data).
* Changed workbook-inserts/assay.json bulk_wgs item to code 002 (to match data/staging/wolf).
* Changed workbook-inserts/sequencer.json code from A to X (interfering with demo testing).
* Support merge in ingester for partial object updates from metedata.
  -  Removed ref_lookup_strategy references for structured_data; refactored/internalized in dcicutils.
* Added rclone (Google-to-AWS) related documentation.
* Some make lint fixups.


0.60.2
======

* Ensure ``docutils`` is a true dependency


0.60.1
======

* Add new command ``check-insert-consistency`` to quickly detect errors on live environments related to inconsistencies with ``master-inserts``
* Add new command ``load-data-from-local`` to allow interactive updates from ``master-inserts``


0.60.0
======

`PR 123: File Overview Page <https://github.com/smaht-dac/smaht-portal/pull/123>`_

* Add File Overview Page for improved view of additional details for File items
* Upgrade SPC to v0.1.85


0.59.3
======

`PR 179: Bring in inserts command fix <https://github.com/smaht-dac/smaht-portal/pull/179>`_

* Bring in snovault with fix for help strings for command to update inserts


0.59.2
======

`PR 178: Clean up poetry commands <https://github.com/smaht-dac/smaht-portal/pull/178>`_

* Clean up commands in `pyproject.toml`
  * Remove commands not present in repo
  * Use snovault commands where possible
  * Reorganize commands by source repo


0.59.1
======

`PR 175: Fix command to load inserts <https://github.com/smaht-dac/smaht-portal/pull/175>`_

* Update snovault and use its updated command to load inserts


0.59.0
======

`PR 148: Submission statistics <https://github.com/smaht-dac/smaht-portal/pull/148>`_

* Submission statistics charts for metadata submitted, data submitted and data released files with various group by options


0.58.0
======

`PR 176: Bm benchmarking v3 <https://github.com/smaht-dac/smaht-portal/pull/176>`_

* Add benchmarking tables for primary tissue data, organized by Donor, then Tissue type
* Update navbar and navbar links


0.57.0
======

`PR 173: Multiple analytes per library <https://github.com/smaht-dac/smaht-portal/pull/173>`_

* **Breaking change**: Remove `analyte` from Library and replace with `analytes` array of linkTos
* Includes corresponding changes to `item_utils`, commands, calcprops, embeds, front-end, and tests


0.56.0
======

`PR 171: Bm docs nav update <https://github.com/smaht-dac/smaht-portal/pull/171>`_

* Add a bunch of new inserts to serve as the new links to these various pages
* Rework the old inserts into redirect-only pages, so that people who have bookmarked old links don't lose their place
* Permission and order tweaks for sanity's sake


0.55.0
======

`PR 141: Link FileSets to Samples <https://github.com/smaht-dac/smaht-portal/pull/141>`_

* Add `samples` linkTo to FileSet to track related samples for single-cell data
* Update `item_utils` to handle new linkTo (+ misc. cleanup)


0.54.0
======

`PR 170: Added SN User <https://github.com/smaht-dac/smaht-portal/pull/170>`_

* Added Sarah Nicholson to user.json master-inserts


0.53.0
=======
`PR 168: Update columns/facets <https://github.com/smaht-dac/smaht-portal/pull/168>`_

* Update file columns and facets for benchmarking tables
* Add `released_date` to file calcprop for display in benchmarking tables
* Update Donor, Tissue, and TissueSample columns and facets for searches
* Add Donor and Tissue links from doc page


0.52.4
======

`PR 167: Bm select all fix <https://github.com/smaht-dac/smaht-portal/pull/167>`_

* Load search tables on tab open (instead of all at once on initial page load)
* Cleanup of context and fix for select all button and checkbox bugs
* Enable SPC fix of selected items clearing on filter by passing props to EmbeddedSearchView (spc v0.1.82b1)

0.52.3
======

* Extend release script to handle obsolete files


0.52.2
======

* 2024-05-08/dmichaels/PR-163
* Added option to ingester to skip validation on submit.
  With smaht-submitr/submit-metadata-bundle --validate-remote-skip flag;
  this flag previously only prevented server-side validation from being
  kicked off by submitr, but on actual submit server-side validation
  was still being done before loadxl; this flag now prevents that as well.
  This is hooked on a (submission folio) validate_skip flag; and this is
  ONLY allowed for admin users; if non-admin validate_skip forced to False.


0.52.1
======

`PR 162: Broaden derived_from link <https://github.com/smaht-dac/smaht-portal/pull/162>`_

* Update `derived_from` linkTo from SubmittedFile to File
* Change File `unique_key` to `submitted_id` to allow finding SubmittedFiles by `submitted_id`
* Add `accession` to default lookup field for all collections, i.e. `/<collection>/<accession>/` will work for all collections with accessions


0.52.0
======

`PR 165: Update preparation items <https://github.com/smaht-dac/smaht-portal/pull/165>`_

* Move common preparation links to parent item and share props with all children
* Remove stale properties from preparation items
* Update workbook inserts to reflect changes


0.51.0
======

`PR 164: Add Tissue code for table search <https://github.com/smaht-dac/smaht-portal/pull/164>`_

* Add `code` property to Tissue to be used in benchmarking table search


0.50.0
======

`PR 160: Add N50 prop + in silico data type <https://github.com/smaht-dac/smaht-portal/pull/160>`_

* Add N50 property to UnalignedReads and AlignedReads
* Add in silico enum to File `data_type`


0.49.0
======

`PR 161: feat: file download doc page <https://github.com/smaht-dac/smaht-portal/pull/161>`_

* Add file download doc page


0.48.0
======

`PR 159: feat: colo829 benchmarking page banner <https://github.com/smaht-dac/smaht-portal/pull/159>`_

* Add callout banner for colo829 dataset benchmarking pages


0.47.2
======

* Add `paired_with` property to OutputFiles


0.47.1
======

`PR 155: BM In Silico Mix <https://github.com/smaht-dac/smaht-portal/pull/155>`_

* Add in silico mix tab to COLO829 benchmarking


0.47.0
======

* Add calcprop `file_merge_group` as a tag on file sets to help determine which file sets contain files that are candidates for merging
* Add additional fields to manifest files
* Documentation on manifest files
* Documentation on data release via status
* Adjust access key expiration down to 30 days


0.46.2
======

`PR 151: fix: HapMap description formatting / Access key button text update <https://github.com/smaht-dac/smaht-portal/pull/151>`_

* Fix formatting issue with HapMap description
* Remove empty div element when BamQCLink not provided
* Update the access key button text


0.46.1
======

`PR 152: Bm small fixes <https://github.com/smaht-dac/smaht-portal/pull/152>`_

* Fix for front page links and update to tab titles for iPSC


0.46.0
======

`PR 153: New dataset for in silico Colo829 mixes <https://github.com/smaht-dac/smaht-portal/pull/153>`_

* Add new option for in silico Colo829 mixtures to File `dataset` enum


0.45.0
======

`PR 129: Categories for RNASeq pipelines <https://github.com/smaht-dac/smaht-portal/pull/129>`_

* Add category enums for RNASeq pipelines to MWF, Workflow, Software, and File


0.44.0
======

`PR 140: Basecalling details <https://github.com/smaht-dac/smaht-portal/pull/140>`_

* Create new item (Basecalling) to track basecalling details
* Add link from Sequencing to Basecalling


0.43.0
======

`PR 149: File overview sample summary <https://github.com/smaht-dac/smaht-portal/pull/149>`_

* Complete sample summary calcprop for file overview page
* Refactor `utils` modules to enable test app integration
* Fix bugs + type hints and add more functionality to `item_utils` modules


0.42.2
======

* Improvements to Status Submission page (refactoring + new filters)


0.42.1
======

`PR 128: Bm nomenclature page2 <https://github.com/smaht-dac/smaht-portal/pull/128>`_

* Improvements to SMaHT Nomenclature Page
* Update SMaHT Nomenclature PDF document


0.42.0
======

`PR 143: Flow cell lane data <https://github.com/smaht-dac/smaht-portal/pull/143>`_

* Add properties to capture flow cell lane data on UnalignedReads and AlignedReads


0.41.1
======

* Add tagging and direct fileset search to Submission Status page


0.41.0
======

`PR 145: ReferenceGenome build info <https://github.com/smaht-dac/smaht-portal/blob/main/src/encoded/schemas/file.json#L182-L184>`_

* Add properties to capture build information for ReferenceGenome
* Add URL property to ReferenceFile to track source of files


0.40.0
======

`PR 144: Add parent samples to TissueSample <https://github.com/smaht-dac/smaht-portal/pull/144>`_

* Add `parent_samples` to TissueSample to track related samples


0.39.3
======

`PR 124: File release <https://github.com/smaht-dac/smaht-portal/pull/124>`_

* Add scripts to release files and create annotated filenames


0.39.2
======

`PR 138: feat: total file counts for benchmarking page tabs <https://github.com/smaht-dac/smaht-portal/pull/138>`_

* Fetch total number of files and render as a badge on benchmarking tabs (next to the title)


0.39.1
======

* Improve Submission Status page styling


0.39.0
======

`PR 134: Updates for TPC metadata <https://github.com/smaht-dac/smaht-portal/pull/134>`_

* Reorganize donor-related items and fields following discussions/feedback from the TPC
  * Add new item types: FamilyHistory and MedicalTreatment
  * Delete unused item types: Therapeutic and MolecularTest
  * Removal, addition, and renaming of many properties
* Add `external_id` mixin to multiple SubmittedItem types for tracking identifiers from submitters


0.38.1
======

* Improve Submission Status page styling


0.38.0
======

* Add Submission Status page
* Add various embeddings to FileSet
* Add ``file_status_tracking`` calc prop to File


0.37.4
======

* Dumb typo/mistake in ingestion.loadxl_extensions (portal.is_file_schema -> is_schema_file_type)


0.37.3
======

* Added expiration for access-keys on user profile page.
* New version of dcicutils with minor fix in structured_data for smaht-submitr progress monitoring.
* Added support to get the version of the latest smaht-submitr Google Sheets metadata template;
  added endpoint /submitr_metadata_template_info (defined ingestion.metadata_template); added
  GOOGLE_API_KEY in development.ini.template, smaht_any_alpha.ini, and dcicutils.deployment_utils.


0.37.2
======

`PR 131: feat: Benchmarking Page navigation toggle functionality <https://github.com/smaht-dac/smaht-portal/pull/131>`_

* Enable toggle for benchmarking page navigation


0.37.1
======

`PR 132: Fix file embeds <https://github.com/smaht-dac/smaht-portal/pull/132>`_

* Fix file embeds by removing sub-type LinkTos from Samples to SampleSources and deletion of unused embed


0.37.0
======

`PR 127: File Overview Calcprops + Item Utils <https://github.com/smaht-dac/smaht-portal/pull/127>`_

* Add calcprops for file overview page
* Add calcprops for associated items on files
* Add item_utils module for common item functions


0.36.0
======

* 2024-03-25
* Changes to support tracking ingestion progess for smaht-submitr (via Redis).
* Minor documentation tweaks.


0.35.2
======

`PR 139: feat: format latest release date string <https://github.com/smaht-dac/smaht-portal/pull/130>`_

* Format latest release date

0.35.1
======

* Fix sex not appearing on donor (and other) detail pages


0.35.0
======

* Dynamic homepage count support
* Isolate workbook and non-workbook tests


0.34.1
======

* Add facets to HapMap and iPSC
* Fix HapMap and iPSC links


0.34.0
======

* 2024-03-14: This is a temporary branch (extra_files_plus_main_20240314)
  which is Will's extra_files branch with main merged in (2024-03-14), and
  also Utku's utk_es_max_hit branch (PR-114) with documentation changes merge in.
  FYI: Branch utk_es_max_hit was merged into main 2024-03-19.
* Added missing import of calculated_property from snovault to types/submitted_file.py.
* Documentation changes.

* Changes to support "resuming" smaht-submitr submission after a server
  validation "submission" timed out while waiting (via submit-metadata-bundle).

  In this (server validation timeout) case the user can then run check-submission with
  the UUID for the validation submission, and if/when it is complete and successful,
  the user will be allowed to continue on to do the actual submission. Slightly tricky
  because the metadata file was uploaded (to S3) as a part of the validation submission,
  and/but when check-submission is run we don't want the user to have to specify this
  file again, partly because it is an odd user experience, but mostly because when we
  do the actual submission we want to make sure we use the EXACT file that was validated;
  and so to do this we grab the file from where it was uploaded as part of the validation
  submission (i.e. under an S3 key with the validation UUID) and copy it over to where
  it would normally be (i.e. under an S3 key with the submission UUID); and from there
  things continue as normal. Note also that both of the IngestionSubmission objects have
  a pointer to the other; i.e. the validation submission object has "submission_uuid"
  and the actual submission object has a "validation_uuid" (in the "parameters");
  this hookup is done by the smaht-submitr code.

  The "resuming" scare-quotes are because this is not really resuming a submission but
  rather resuming the process the submit-metadata-bundle was doing, i.e. where it does
  a server validation then then, if successful and okay with the user, it continues on
  to do the actual submission. The "submission" scare-quotes for the server validation
  is because this is a submission in the sense that an IngestionSubmission object is
  created, but not an actual submission because it is a validate_only submission.

* Added display_title calculated property to IngestionSubmission to display either
  Validation or Submission depending on validate_only (followed by colon and uuid).


0.33.3
======

`PR 114: ES total count, HealthView and rst content updates <https://github.com/smaht-dac/smaht-portal/pull/114>`_

* Adds UI updates implemented in https://github.com/smaht-dac/smaht-portal/pull/114
* Ports HealthView page fixes previously implemented in 4DN for package-lock.json v3
* Adds admonition support for rst-to-html conversion in static content


0.33.2
======

`PR 121: Upgrader additions <https://github.com/smaht-dac/smaht-portal/pull/121>`_

* Add upgraders for Sequencing and CellCulture for properties changed or removed in prior PRs


0.33.1
======

* Updating ethnicity/nationality descriptions for HapMap


0.33.0
======

`PR 117: Assay link change #2 <https://github.com/smaht-dac/smaht-portal/pull/117>`_

* Breaking scheme change: Assay link removed from file set and required on library
* Create FileSet upgrader to remove assay link for schema version 1 items
* Update loadxl order to account for new assay linkTo location


0.32.2
======

* Add common_fields to MetaWorkflowRun and sequencing_center to WorkflowRun and QualityMetric


0.32.1
======

* Add new option to Software category enum


0.32.0
======

* Removed master-inserts/file_format.json.
* Changes for new skip_links (snovault.loadxl) mode for smaht-submitr.
* Added submits_for to master-inserts/users.json.
* Documentation related to smaht-submitr updates.
* FYI: For the record some merging complications (2024-03-09 ~ 15:35) ...
  Merged in some changes from commit c67d442e for __init__.py and server_defaults.py as
  issues with make deploy1a load errors related to user_submission_centers, after merging
  in from main, which had issues with make deploy1b WRT circular dependencies like
  ImportError: cannot import name 'test_accession' from partially initialized
  module 'snovault.server_defaults' (most likely due to a circular import).


0.31.0
======

* Updates nginx version to latest as of 03/13/2024 to resolve security alerts


0.30.2
======

`PR 112: Assay link change #1 <https://github.com/smaht-dac/smaht-portal/pull/112>`_

* Add assay linkTo to library in preparation for future removal from current location on file set
* Add anyOf requirement on sequencing for coverage or read count


0.30.1
======

`PR 111: Minor schema updates <https://github.com/smaht-dac/smaht-portal/pull/111>`_

* Update select item properties to match those desired for "automated" submission


0.30.0
======

* Only documentation updates (related to smaht-submitr) from add_valid_item_types_to_fileformat_in_masterinserts branch.


0.29.0
======

* Permissions update: support for ``submits_for`` and ``restricted`` status


0.28.0
======

`PR 82: UI Dev 5 - March 1st Benchmarking Release <https://github.com/smaht-dac/smaht-portal/pull/82>`_

* Feedback and bugfixes from v1 release (see trello for full list: https://trello.com/c/2TSRUHWT/880-feedback-from-feb-1-release)
* v2 benchmarking with support for cell line pages
* Updated/improved alluvial, etc. visualizations
* New documentation page for SMaHT nomenclature PDF download
* Merged PRs:
  - https://github.com/smaht-dac/smaht-portal/pull/101
  - https://github.com/smaht-dac/smaht-portal/pull/85
  - https://github.com/smaht-dac/smaht-portal/pull/97
  - https://github.com/smaht-dac/smaht-portal/pull/103
  - https://github.com/smaht-dac/smaht-portal/pull/86


0.27.2
======

`PR 107: Documentation updates <https://github.com/smaht-dac/smaht-portal/pull/107>`_

* Update small sections of documentation for referencing existing items


0.27.1
======

`PR 105: GA4 file sequencing center updates <https://github.com/smaht-dac/smaht-portal/pull/105>`_

* Replaces submission center with sequencing center in file views/downloads GA4 analytics


0.27.0
======

`PR 104: Automated submission alignment <https://github.com/smaht-dac/smaht-portal/pull/104>`_

* Update select property names to align with those in the 'manual' submission template
* Remove select properties suggested by feedback from submitters
* Create defaults and remove requirements for properties that currently only have one enum value
* Fix UUIDs in master-inserts to match items in the database


0.26.0
======

`PR 99: Submission links <https://github.com/smaht-dac/smaht-portal/pull/99>`_

* Add documentation page for finding data relevant to submissions
* Add templates for submissions
* Improve columns + facets for searching on collections
* Add calcprops for searching on collections


0.25.3
======

`PR 100: Upgrader fixes <https://github.com/smaht-dac/smaht-portal/pull/100>`_

* Fix file upgrader for handling additional enum values
* Add upgrader for MetaWorkflow `custom_pf_fields`


0.25.2
======

`PR 96: Bm robots fix <https://github.com/smaht-dac/smaht-portal/pull/96>`_

* Updated robots.txt to allow search engines, disallow known bots, and block /ingestion_status & /\*-files downloads
* Update SEO utilities to reflect SMaHT-specific text & branding (will need further adjustments in future, most likely)
* Add small square SMaHT logo for use in search engines


0.25.1
======

* Remove unnecessary file_format.json & insert from master-inserts
* Remove duplicate code key from smaht-dac submission center in master-inserts


0.25.0
======

`PR 92: Schema updates for submission <https://github.com/smaht-dac/smaht-portal/pull/92>`_

* Add new properties suggested by previous submitters
* Add fields to MetaWorkflow `custom_pf_fields` to bring in metadata from pipelines to files required for release
* Breaking property requirement changes with upgraders to clean up schema changes from benchmarking data model release


0.24.1
======

`PR 95: Tracking Item and Misc. Google Analytics Updates <https://github.com/smaht-dac/smaht-portal/pull/95>`_

* Fixed a bug that prevents collecting submission center and file type dimensions in file views
* Fixed the incorrect links in top files download statistics tooltip
* Adds tracking_item py test
* Removes/Replaces legacy 4DN-specific reports and styles


0.24.0
======

* Documentation updates related to submission.
* Test fixes for test_structured_data related to date/time type handling.
* Update for smaht-submitr to suppress reference (linkTo) errors on validate_only,
  iff not reference errors according to structured_data; has dependent
  changes in snovault loadxl and schema_validation (version >= 11.11.0.1b2).
* Update for smaht-submitr to support --validate-first option, which means
  we do a validate_only check first before loading the data (both via loadxl).


0.23.2
======

* Schema additions to facilitate automation


0.23.1
======

* Hooks in QC Download API


0.23.0
======

`PR 84: More Benchmarking Data Sets <https://github.com/smaht-dac/smaht-portal/pull/84>`_

* Update enums File `dataset` to include all expected cell line benchmarking data sets


0.22.0
======

`PR 57: Submitter ID Validation <https://github.com/smaht-dac/smaht-portal/pull/57>`_

* Validate `submitter_id` for all submitted items
  * Validation includes: SubmissionCenter code, item type, and unique identifier


0.21.6
======

* Repair test namespacing in unit tests


0.21.5
======

* Adds `last_modified` to all items for edit tracking


0.21.4
======

`PR 74: Table of Content improvements for RST content <https://github.com/smaht-dac/smaht-portal/pull/74>`_

* user_content.py is updated to support multi-level TOC generation for RST content
* Static_section.json in master-inserts is updated to correct text and navigation URL in Next - Previous links under the TOC
* Level 1 titles are disabled under Documents in top navigation bar
* Serkan Utku Öztürk added to users


0.21.3
======

* Update `derived_from` linkTo from File to SubmittedFile


0.21.2
======

* Add lifecycle properties to File schema


0.21.1
======

* Update SPC from 0.1.76b1 to 0.1.76


0.21.0
======

`PR 45: UI Dev 4: End of January Release w/Benchmarking <https://github.com/smaht-dac/smaht-portal/pull/45>`_

* UIs for Benchmarking Data
* Google Analytics implementation
* Navigation edits to accommodate new documentation, about, data pages
* Various other front-end tweaks to home page, user pages, etc
* Note: many PRs included in this one - see link above for breakdown, commit history


0.20.0
======

`PR 63: Benchmarking release data model <https://github.com/smaht-dac/smaht-portal/pull/63>`_

* Add two new item types: Sequencer + Assay
* Add `code` property to multiple item types to store file naming conventions
* Share SubmittedFile release properties with OutputFile
* Update file facets + columns and embed fields for search


0.19.0
======

* Repair small bug in extra file line generation, implement/test field fallbacks
* Repair permissions issues coming from snovault
* Update extra file names in encoded-core


0.18.0
======

* Adds a command to load users from a master OC spreadsheet (not tracked in git)


0.17.0
======

* Version updates to dcicutils, dcicsnovault, encoded-core.
  Changes to itemize SMaHT submission ingestion create/update/diff situation and deletes.
* Removed Rahi from admin group for submission ingestion testing purposes (master-inserts/user.json).


0.16.0
======

* Adds `/peak-metadata` support for retrieving facet information from the metadata.tsv


0.15.0
======

* Added gitinfo.json to buildspec.yml to make available to the app basic git info (branch/commit).
* Updated test_structured_data.py to (optionally - default for now) insulate itself from change to the
  schemas while they are undergoing a lot of modification, leading to frequent/annoying test breakage.
* Fixed load(xl) error handling for ingestion submission to report back to submitr properly.


0.14.0
======

* Adds `/metadata` support


0.13.1
======

`PR 58: Culture mixture parent types <https://github.com/smaht-dac/smaht-portal/pull/58>`_

* Include CellCulture as parent item of CellCultureMixture for resolving reference during submissions


0.13.0
======

`PR 56: Implement submittable item API <https://github.com/smaht-dac/smaht-portal/pull/56>`_

* Add functionality and tests for submittable item api to smaht portal
* update lockfile with latest snovault that contains the primitive for this


0.12.0
======

`PR 50: Upgrader implementation <https://github.com/smaht-dac/smaht-portal/pull/50>`_

* Add upgrader functionality from encoded-core + tests
* Update dcicutils with schema_utils module


0.11.8
======

* Add portal side validation for QC rulesets


0.11.7
======

* Fix in ingestion.loadxl_extensions.load_data_into_database to handle errors correctly.
* Added record (uw_gcc) to master-inserts/submission_center.json for testing.
* Added test_structured_data.py back in after resolved GitHub Actions (only) failure.


0.11.6
======

`PR 47: Fix admin affiliation validation <https://github.com/smaht-dac/smaht-portal/pull/47>`_

* Fix and test item affiliation validation for admins


0.11.5
======

`PR 48: More QC value types <https://github.com/smaht-dac/smaht-portal/pull/48>`_

* Allow any non-object JSON type for QC values instead of just strings


0.11.4
======

* Final adjustments to documentation, namely help desk email references


0.11.3
======

`PR 42: Bm user org profile <https://github.com/smaht-dac/smaht-portal/pull/42/files>`_

* Rework broken editable fields on User Page
* Add consortia and submission centers to User Page


0.11.2
======

* Broaden software version pattern pending further discussion with bioinformatics.


0.11.1
======

* Add some adapted user facing documentation


0.11.0
======

* Merge in ui-dev3 branch: `PR: 39: UI-Dev 3 <https://github.com/smaht-dac/smaht-portal/pull/39>`_
  * [Cfm homepage updates] (https://github.com/smaht-dac/smaht-portal/pull/39)
  * Additional UI changes for V1 pre-release, including updates to user page, registration modal, nav, etc.


0.10.0
======
* SMaHT ingestion related work.


0.9.0
=====

* Add first cut at "submittable" data model
* Fix default collection ACLs
* Add inserts for all item types to workbook-inserts
* Increase test coverage for schemas, types, item creation permissions, and various calcprops
* Remove redundant tests now covered by workbook inserts or elsewhere


0.8.1
=====

* Update encoded-core with fix to `extra_files` property on File items


0.8.0
=====

* Refactor schemas for increased sharing and less duplication
* Update bioinformatics-related schemas based on feedback + testing
* Update identifying properties in schemas for loadxl handling
* Clean up unique keys for item types
* Improve test coverage for schemas and types


0.7.1
=====

* Fix statuses in inserts
* Fix ingester permissions


0.7.0
=====

* Expanded permissions implementation
* Remove statuses no longer in use
* Refine the state each status corresponds to
* Update and add additional tests for this functionality


0.6.0
=====

* Repair various schema and core data model issues associated with bioinformatics processing


0.5.0
=====

* Merge in ui-dev2 branch: `PR 28: UI-Dev 2 <https://github.com/smaht-dac/smaht-portal/pull/28>`_
  * Fixes for UI broken by data model update (including SPC update to [v0.1.73b1] (https://github.com/4dn-dcic/shared-portal-components/releases/tag/0.1.73b1))
  * [Cfm map popover #27] (https://github.com/smaht-dac/smaht-portal/pull/27)


0.4.0
=====

* Merge in drr_shared_schemas branch.
* Merge in ui-dev branch: `PR 19: UI-Dev <https://github.com/smaht-dac/smaht-portal/pull/20>`_
  * Remove Splash Page + [re-add various features](https://github.com/smaht-dac/smaht-portal/pull/19)
  * Series of Fixes for Static Sections and Pages
  * [Bm homepage and more inserts #22] (https://github.com/smaht-dac/smaht-portal/pull/22)
  * [Bm cypress + studio #16] (https://github.com/smaht-dac/smaht-portal/pull/16)
  * [Cfm data viz integration #23] (https://github.com/smaht-dac/smaht-portal/pull/23)
  * [Cfm homepage figure #25] (https://github.com/smaht-dac/smaht-portal/pull/25)
* Update dcicutils to ^8.2.0.
* 2023-11.02


0.3.0
=====
* Upgrade to Python 3.11.
* Adding ingestion processor.
  * Added/implemented ingestion_processor.py.
  * Added generate-local-access-key script (from snovault) to pyproject.toml.
  * Added view-local-object script (from snovault) to pyproject.toml.
  * Changed metadata_bundles_bucket to smaht-production-application-metadata-bundles in development.ini.template.
* Removed types/access_key.py and schemas/access_key.json as the ones in snovault are sufficient.


0.2.0
=====
`PR 18: Prettier bulk reformat <https://github.com/smaht-dac/smaht-portal/pull/18>`_

* What it says on the tin: ran `npm run format` to reformat JS/JSX files


0.1.1
=====
`PR 17: Webpack 5 Config Fixes + Prettier Install & Config <https://github.com/smaht-dac/smaht-portal/pull/17>`_

* Remove direct Terser-Webpack-Plugin from dev-dependencies
* Fix NODE_ENV warning on webpack build
* Add some comments for profiling webpack easily
* Also included changes from: https://github.com/smaht-dac/smaht-portal/pull/15


0.1.0
=====
`PR 10: Bm-node18-upgrade <https://github.com/smaht-dac/smaht-portal/pull/10>`_

* Update Docker's MakeFile to use Node version 18.17.0
* Update SPC to 0.1.69
* Fix for search view error
* Fix for auth0 bug when SPC symlinking


0.0.9
=====

* Hook in and test DRS implementation


0.0.8
=====
* Lock newer snovault, utils versions with bug fixes


0.0.7
=====

* Made scripts/psql-start.bash and bin/macpoetry-install.bash executable.
* Makefile invokes macbuild rather than build if this looks like Mac (uname -s contains Darwin).
* Corrected Makefile to refer to psql-start.bash and macpoetry-install.bash (with the .bash suffix).
* Pinned PyYAML version in pyproject.toml to 5.3.1 (as Mac M1 really wants this one, not 5.4.1).
* Fix to src/encoded/__init__.py for allowedConnections in /auth0_config endpoint.


0.0.6
=====

* Removes ``jsonschema_serialize_fork``, use new schema draft version
* Implement ``$merge`` referential schema fields


0.0.5
=====

* Improve testing by porting relevant tests as needed
* Changes to accommodate working search/other tests
* Allow testing with ES in GA with smaht-development credentials
* Build Docker as part of GA


0.0.4
=====

* Implementation of SMaHT splash page UI as temporary placeholder
* Some additional clean up of front end described in more detail here: https://github.com/smaht-dac/smaht-portal/pull/5
* Update to use Webpack 5
* Do some light adjustments to be more compatible with Google Analytics 4 down the line


0.0.3
=====

* Implements various changes across repos to allow deployment of the smaht-portal


0.0.2
=====

* Implement base level permissioning scheme working with ``consortia`` and ``submission_center``


0.0.1
=====

* Initial version
* TODO: update base.ini, various other ini file templates once new AWS is provisioned
* TOOD: build GLOBAL_ENV_BUCKET for testing (conftest.py)
