'use strict';

import React from 'react';
import JsxParser from 'react-jsx-parser';
import { ConsortiumMap } from '../../viz/AboutPageVisualizations/ConsortiumMap';
import { SubmissionStatus } from '../components/internal/SubmissionStatus';
import { NotificationStatus } from '../components/internal/NotificationStatus';
import { AnalysisRuns } from '../components/internal/AnalysisRuns';
import { Alluvial } from '../../viz/AboutPageVisualizations/Alluvial';
import { StackRowTable } from '../../viz/AboutPageVisualizations/StackRowTable';
import { QualityMetricVisualizations } from '../../viz/QualityMetricVisualizations';
import memoize from 'memoize-one';
import _ from 'underscore';

import {
    EmbeddedItemSearchTable,
    SearchTableTitle,
} from './../../item-pages/components/EmbeddedItemSearchTable';
import { YoutubeVideoEmbed } from '../components/YoutubeVideoEmbed';
import { ClickableImage } from '../components/ClickableImage';
import {
    BenchmarkingUI,
    COLO829Data,
    HapMapData,
    IPSCFibroblastData,
    Donor1Data,
    Donor2Data,
    Donor3Data,
    Donor4Data,
} from '../components/benchmarking';
import { DownloadAllFilesFromSearchHrefButton } from '../components/challenges/DownloadAllFilesFromSearchHrefButton';
import { ChallengeTableWrapper } from '../components/challenges/ChallengeTables';
import DataMatrix from '../../viz/Matrix/DataMatrix';
import RetractedFilesTable from '../components/RetractedFilesTable';
import RenamedFilesTable from '../components/RenamedFilesTable';
import { SubmissionDataDictionary } from '../SubmissionDataDictionary';
import { DonorManifestDataDictionary } from '../DonorManifestDataDictionary';
import { PipelineDocsNavigation } from '../PipelineDocsNavigation';
import { DataMatrixComparisonTabs } from '../components/DataMatrixComparisonTabs';
import { DataRetractionTabs } from '../components/DataRetractionTabs';
import { PublicationCollectionsNavigation } from '../PublicationCollectionsNavigation';
import { PublicationCollection } from '../PublicationCollection';
import { RecentReleasesTimelineMatrix } from '../components/RecentReleasesTimelineMatrix';
import { ConsortiumHub } from '../ConsortiumHub';
import { CurrentUserProfileLink } from '../components/CurrentUserProfileLink';
import Announcements from '../components/Announcements';

/**
 * Any placeholder(s) used in a StaticSection _must_ get imported here
 * and be available here.
 */
const placeholders = {
    Announcements,
    CurrentUserProfileLink,
    EmbeddedItemSearchTable,
    SearchTableTitle,
    YoutubeVideoEmbed,
    ClickableImage,
    ConsortiumMap,
    Alluvial,
    QualityMetricVisualizations,
    SubmissionStatus,
    NotificationStatus,
    AnalysisRuns,
    StackRowTable,
    BenchmarkingUI,
    COLO829Data,
    HapMapData,
    IPSCFibroblastData,
    Donor1Data,
    Donor2Data,
    Donor3Data,
    Donor4Data,
    DownloadAllFilesFromSearchHrefButton,
    ChallengeTableWrapper,
    RetractedFilesTable,
    RenamedFilesTable,
    DataMatrixComparisonTabs,
    DataRetractionTabs,
    DataMatrix,
    SubmissionDataDictionary,
    DonorManifestDataDictionary,
    PipelineDocsNavigation,
    PublicationCollectionsNavigation,
    PublicationCollection,
    RecentReleasesTimelineMatrix,
    ConsortiumHub,
};

export const replaceString = memoize(
    function (placeholderString, props) {
        var parsedJSXContent = (
            <JsxParser
                bindings={props}
                jsx={placeholderString}
                components={placeholders}
                key="placeholder-replacement"
                renderInWrapper={false}
                showWarnings
                onError={onError}
                disableKeyGeneration
            />
        );

        if (parsedJSXContent) {
            return parsedJSXContent;
        } else {
            return placeholderString;
        }
    },
    function (
        [nextPlaceHolderString, nextProps],
        [pastPlaceHolderString, pastProps]
    ) {
        if (nextPlaceHolderString !== pastPlaceHolderString) return false;
        var keys = _.keys(nextProps),
            keysLen = keys.length,
            i,
            k;
        for (i = 0; i < keysLen; i++) {
            k = keys[i];
            if (nextProps[k] !== pastProps[k]) return false;
        }
        return true;
    }
);

function onError(err) {
    console.error('Error in JSX Parser --', err);
}
