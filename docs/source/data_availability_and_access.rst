.. raw:: html

    <div class="callout data-available mb-3">
        <span class="callout-text">
            <b>Data Access Update</b>: Protected-access data on the SMaHT Data Portal are currently available to verified SMaHT Network members who have signed the Data Use Agreements. Other researchers can access these data through dbGaP. See <a href="#portal-access-to-protected-data">Portal Access to Protected Data</a> below.
        </span>
    </div>

.. raw:: html

    <h3>What are SMaHT Data?</h3>

The Somatic Mosaicism across Human Tissues (SMaHT) Network aims to create a reference catalog of somatic mutations across a wide range of tissue types from 150 non-diseased donors, applying multiple state-of-the-art experimental assays and computational methods.

The data generated from the SMaHT Network provide a comprehensive and rich public resource for genomic studies that aim to characterize somatic mosaicism and understand its role in human biology and disease.

The primary experimental assays of the SMaHT Network include bulk whole genome sequencing (WGS) using both Illumina-based short-read, and PacBio- or ONT-based long-read sequencing platforms, as well as bulk whole transcriptome sequencing on Illumina (total RNA-Seq) and PacBio (Kinnex) platforms.

.. raw:: html

    <h3 id="how-can-i-access-smaht-data">How Can I Access SMaHT Data?</h3>

Access to SMaHT data and metadata is determined by each user's authorization level.

- **Protected-access** data are available to users with approved dbGaP access or verified SMaHT Network members who have signed the applicable Data Use Agreements (DUAs).
- **Open-access** data only are available to users who do not have approved dbGaP access or are not SMaHT Network members with DUAs. These users self-register for a Portal account, and they can access data following the official data releases.

Users must be logged in to download any data from the Portal.

SMaHT data can also be obtained through the NIH database of Genotypes and Phenotypes (`dbGaP <https://www.ncbi.nlm.nih.gov/gap/>`_). Researchers who would like to obtain SMaHT data through dbGaP must submit a Data Access Request (DAR) through the `dbGaP Authorized Access Portal <https://dbgap.ncbi.nlm.nih.gov/aa/landing/>`_ for the relevant SMaHT Studies:

- **SMaHT Benchmarking Data**: dbGaP study `phs004193 <https://dbgap.ncbi.nlm.nih.gov/study/phs004193.v1.p1/#study>`_
- **SMaHT Production Data**: dbGaP study `phs004194 <https://dbgap.ncbi.nlm.nih.gov/study/phs004194.v1.p1/#study>`_

Upon approval by the NIH Data Access Committee, researchers can access and download the authorized protected-access data through dbGaP. Please see our `Getting dbGaP Access page </docs/access/getting-dbgap-access>`_ for more information on the SMaHT dbGaP studies and how to request access.

.. raw:: html

    <h3 id="smaht-production-data-on-dbgap">SMaHT Production Data on dbGaP</h3>

The first release of the SMaHT Production Data, covering core-assay data from 25 donors (P25), is now available on dbGaP as study `phs004194.v1.p1 <https://dbgap.ncbi.nlm.nih.gov/study/phs004194.v1.p1/#study>`__ (released December 21, 2026). Researchers outside of the SMaHT Network can now request access to these data.

- **Individual-level data** are available for download by authorized investigators through the `dbGaP Authorized Access System <https://dbgap.ncbi.nlm.nih.gov/aa/landing/>`__.
- **Data dictionaries and variable summaries** are available on the `dbGaP public FTP site <https://ftp.ncbi.nlm.nih.gov/dbgap/studies/phs004194/phs004194.v1.p1>`__.
- **Public summary-level phenotype data** may be browsed on the `dbGaP study report page <https://www.ncbi.nlm.nih.gov/projects/gap/cgi-bin/study.cgi?study_id=phs004194.v1.p1>`__.
- **Subject Sample Telemetry Report (SSTR)**: subject and sample IDs, consents, summary counts, processing status, and molecular and sequence sample uses are available on the `SSTR site <https://www.ncbi.nlm.nih.gov/gap/sstr/report/phs004194.v1.p1>`__.

Please refer to the `release notes <https://ftp.ncbi.nlm.nih.gov/dbgap/studies/phs004194/phs004194.v1.p1/release_notes/Release_Notes.phs004194.SMaHT_Production_Data.v1.p1.MULTI.pdf>`__ (PDF) for more details.

.. _portal-access-to-protected-data:

.. admonition:: Portal Access to Protected Data
   :class: tip

   Protected-access data on the SMaHT Data Portal are currently available to verified SMaHT Network members, while researchers outside of the SMaHT Network can access these data through dbGaP. Integration with the NIH Researcher Auth Service (RAS) is underway to enable researchers with approved dbGaP access to download protected data directly from the SMaHT Data Portal in the future.

|

.. raw:: html

    <br />
    <br />
    <div class="table-responsive">
        <table class="data-availability-table table-sm">
            <thead>
                <tr>
                    <th></th>
                    <th><b>COLO829</b></th>
                    <th><b>HapMap Mixture</b></th>
                    <th><b>LB-LA Fibroblasts and Derived iPSCs</b></th>
                    <th><b>Benchmarking Donors</b></th>
                    <th><b>Production Donors</b></th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <td class="row-label"><b>Sequence Data</b><br/> &lpar;FASTQ, BAM/CRAM&rpar;</td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                    <td class="protected">protected</td>
                    <td class="protected">protected</td>
                    <td class="protected">protected</td>
                </tr>
                <tr>
                    <td class="row-label"><b>Germline Variants</b><br/></td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                    <td class="protected">protected</td>
                    <td class="protected">protected</td>
                    <td class="protected">protected</td>
                </tr>
                <tr>
                    <td class="row-label"><b>Somatic Variants</b><br/>&lpar;all variant types, from individual donor or aggregated samples&rpar;</td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                    <td class="protected">protected</td>
                    <td class="protected">protected</td>
                    <td class="open">open</td>
                </tr>
                <tr>
                    <td class="row-label"><b>Gene Expression Profile</b><br/></td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                    <td class="protected">protected</td>
                    <td class="protected">protected</td>
                    <td class="open">open</td>
                </tr>
                <tr>
                    <td class="row-label"><b>Epigenetic Profile</b><br/></td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                    <td class="protected">protected</td>
                    <td class="protected">protected</td>
                    <td class="open">open</td>
                </tr>
                <tr>
                    <td class="row-label"><b>Limited Donor Metadata</b><br/> &lpar;i.e., age, sex, Hardy Scale&rpar;</td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                </tr>
                <tr>
                    <td class="row-label"><b>Full Donor Metadata</b><br/> &lpar;e.g., smoking status, environmental exposure, prior clinical history&rpar;</td>
                    <td class="not-applicable">N/A</td>
                    <td class="not-applicable">N/A</td>
                    <td class="not-applicable">N/A</td>
                    <td class="protected">protected</td>
                    <td class="protected">protected</td>
                </tr>
                <tr>
                    <td class="row-label"><b>Reference Files</b><br/> &lpar;e.g., Human genome reference, gene models, genome stratification into easy/difficult/extreme-to-map regions&rpar;</td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                    <td class="open">open</td>
                </tr>
                <tr>
                    <td class="row-label"><b>Histology</b><br/> &lpar;Aperio SVS images, histology and pathology data&rpar;</td>
                    <td class="not-applicable">N/A</td>
                    <td class="not-applicable">N/A</td>
                    <td class="not-applicable">N/A</td>
                    <td class="not-applicable">N/A</td>
                    <td class="open">open</td>
                </tr>
            </tbody>
        </table>
    </div>
