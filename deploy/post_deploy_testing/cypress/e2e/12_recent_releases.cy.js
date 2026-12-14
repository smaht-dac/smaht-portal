import { cypressVisitHeaders, ROLE_TYPES } from "../support";

const ROLE_MATRIX = {
    UNAUTH: {
        label: "Unauthenticated",
        isAuthenticated: false,

        canViewRecentReleases: false,
        runInitialLoadChecks: false,
        runDailyModeChecks: false,
        runWeeklyModeChecks: false,
        runMonthlyModeChecks: false,
        runCustomModeChecks: false,
    },

    [ROLE_TYPES.SMAHT_DBGAP]: {
        label: "SMAHT_DBGAP",
        isAuthenticated: true,

        canViewRecentReleases: true,
        runInitialLoadChecks: true,
        runDailyModeChecks: true,
        runWeeklyModeChecks: true,
        runMonthlyModeChecks: true,
        runCustomModeChecks: true,
    },

    [ROLE_TYPES.SMAHT_NON_DBGAP]: {
        label: "SMAHT_NON_DBGAP",
        isAuthenticated: true,

        canViewRecentReleases: true,
        runInitialLoadChecks: true,
        runDailyModeChecks: true,
        runWeeklyModeChecks: true,
        runMonthlyModeChecks: true,
        runCustomModeChecks: true,
    },

    [ROLE_TYPES.PUBLIC_DBGAP]: {
        label: "PUBLIC_DBGAP",
        isAuthenticated: true,

        canViewRecentReleases: false,
        runInitialLoadChecks: false,
        runDailyModeChecks: false,
        runWeeklyModeChecks: false,
        runMonthlyModeChecks: false,
        runCustomModeChecks: false,
    },

    [ROLE_TYPES.PUBLIC_NON_DBGAP]: {
        label: "PUBLIC_NON_DBGAP",
        isAuthenticated: true,

        canViewRecentReleases: false,
        runInitialLoadChecks: false,
        runDailyModeChecks: false,
        runWeeklyModeChecks: false,
        runMonthlyModeChecks: false,
        runCustomModeChecks: false,
    },
};

const ROLES_TO_TEST = [
    "UNAUTH",
    ROLE_TYPES.SMAHT_DBGAP,
    ROLE_TYPES.SMAHT_NON_DBGAP,
    ROLE_TYPES.PUBLIC_DBGAP,
    ROLE_TYPES.PUBLIC_NON_DBGAP,
];

function loginIfNeeded(roleKey) {
    const caps = ROLE_MATRIX[roleKey];
    if (caps.isAuthenticated) {
        cy.loginSMaHT(roleKey).end();
    }
}

function visitRecentReleases(roleKey) {
    cy.visit("/", { headers: cypressVisitHeaders });
    loginIfNeeded(roleKey);
    cy.visit("/recent-releases", {
        headers: cypressVisitHeaders,
        failOnStatusCode: false,
    });
}

function assertLocationState(expectedView, datePattern) {
    cy.location("search").should((search) => {
        const params = new URLSearchParams(search);
        expect(params.get("view"), "view query param").to.equal(expectedView);
        // The default selection is kept in `date`, the user's own in `dates` or `months`.
        const selection =
            params.get("date") || params.get("dates") || params.get("months");
        expect(selection, "selected period in URL").to.match(datePattern);
    });
}

function assertDetailsHeading(expectedHeading) {
    cy.get(".recent-releases-matrix-column .recent-releases-title")
        .should("contain", "Released Files:");
    cy.get(".recent-releases-matrix-column .recent-releases-subtitle")
        .should("have.text", expectedHeading);
}

function parseRecentReleasesCount(text = "") {
    const cleaned = String(text).trim().replace(/^(?:Results?\s*)?/i, "");
    const match = cleaned.match(/^(\d+(?:\.\d+)?)([KM]?)$/i);
    if (!match) {
        return Number.parseInt(cleaned.replace(/[^\d]/g, ""), 10) || 0;
    }

    const value = Number.parseFloat(match[1]) || 0;
    const suffix = match[2].toUpperCase();
    if (suffix === "K") return Math.round(value * 1000);
    if (suffix === "M") return Math.round(value * 1000000);
    return Math.round(value);
}

function logViewMode(viewMode, message) {
    cy.log(`[Recent Releases][${viewMode}] ${message}`);
}

function assertSelectedCountMatchesResultsCount(expectedText) {
    const expectedCount = parseRecentReleasesCount(expectedText);
    expect(expectedCount, "expected selected bucket count").to.be.greaterThan(0);

    cy.get(".recent-releases-table-scroll").should("be.visible");
    cy.get(".recent-releases-table-scroll .icon-spinner").should("not.exist");
    cy.get(".recent-releases-table-scroll #results-count")
        .should("be.visible")
        .should(($resultsCount) => {
            const resultsCount = parseRecentReleasesCount(
                $resultsCount.text()
            );
            expect(resultsCount, "results table count").to.equal(
                expectedCount
            );
        });
}

function assertReleaseDateFacetIsHidden() {
    cy.get(".facets-container").should("be.visible");
    cy.get(".facets-container .facet[data-field=\"file_status_tracking.release_dates.initial_release_date\"]")
        .should("not.exist");
    cy.get(".facets-container .facet[data-field=\"file_status_tracking.release_dates.initial_release\"]")
        .should("not.exist");
    cy.get(".facets-container .facet-title")
        .should("not.contain.text", "Release Date");
}

function assertMonthNavButtonsAreFunctional() {
    const parseMonthHeading = (headingText) => new Date(`${headingText.trim()} 1`);

    cy.get(".recent-releases-months .release-month-section h4")
        .first()
        .invoke("text")
        .then((initialMonthLabel) => {
            const initialMonthDate = parseMonthHeading(initialMonthLabel);
            cy.log(`[Recent Releases][Weekly] month nav starts at ${initialMonthLabel}`);

            cy.log("[Recent Releases][Weekly] Older");
            cy.contains(".release-month-nav button", "Older")
                .click({ force: true });

            cy.get(".release-month-nav button").first().should(($btn) => {
                expect($btn.text().trim()).to.match(/^(Older|Loading)$/);
            });

            cy.get(".recent-releases-months .release-month-section h4")
                .first()
                .should(($heading) => {
                    expect(
                        $heading.text().trim(),
                        "month heading after Older"
                    ).to.not.equal(initialMonthLabel);
                })
                .invoke("text")
                .then((olderMonthLabel) => {
                    const trimmedOlderMonthLabel = olderMonthLabel.trim();
                    const olderMonthDate = parseMonthHeading(trimmedOlderMonthLabel);
                    cy.log(`[Recent Releases][Weekly] moved to ${trimmedOlderMonthLabel}`);
                    expect(
                        olderMonthDate.getTime(),
                        "month heading after Older should move backward"
                    ).to.be.lessThan(initialMonthDate.getTime());

                    cy.contains(".release-month-nav button", "Older")
                        .should("be.visible")
                        .then(($btn) => {
                            cy.log(`[Recent Releases][Weekly] Older button: ${$btn.text().trim()}`);
                        });

                    cy.log("[Recent Releases][Weekly] Newer");
                    cy.contains(".release-month-nav button", "Newer")
                        .click({ force: true });

                    cy.get(".recent-releases-months .release-month-section h4")
                        .first()
                        .invoke("text")
                        .then((newerMonthLabel) => {
                            const trimmedNewerMonthLabel = newerMonthLabel.trim();
                            const newerMonthDate = parseMonthHeading(trimmedNewerMonthLabel);
                            expect(
                                newerMonthDate.getTime(),
                                "month heading after Newer should move forward"
                            ).to.be.greaterThan(olderMonthDate.getTime());
                            cy.log(`[Recent Releases][Weekly] advanced to ${trimmedNewerMonthLabel}`);
                        });
                });
        });
}

function assertMonthCountBadgeSwitchesToMonthlyView(viewLabel) {
    cy.get(".recent-releases-months .release-month-section")
        .filter((_, el) => Cypress.$(el).find(".count-badge-link").length > 0)
        .first()
        .as("firstMonthSection");

    cy.get("@firstMonthSection")
        .find("h4")
        .invoke("text")
        .then((monthLabel) => {
            const trimmedMonthLabel = monthLabel.trim();
            cy.log(
                `[Recent Releases][${viewLabel}] month badge -> Monthly: ${trimmedMonthLabel}`
            );

            cy.get("@firstMonthSection")
                .find(".count-badge-link")
                .should("be.visible")
                .click({ force: true });

            assertDetailsHeading("Release Details");
            cy.contains(".release-view-mode-toggle button", "Monthly")
                .should("have.class", "active");
            cy.get(".release-bucket-btn.selected .bucket-label")
                .should("have.length", 1)
                .and("have.text", trimmedMonthLabel);
            cy.get(".release-bucket-btn.selected .bucket-count")
                .should("have.length", 1)
                .invoke("text")
                .then((text) => {
                    cy.log(
                        `[Recent Releases][Monthly] month results: ${String(text).trim()}`
                    );
                    assertSelectedCountMatchesResultsCount(text);
                });
            assertLocationState("monthly", /^\d{4}-\d{2}$/);
        });
}

function assertMonthlyBucketClickStaysMonthly() {
    cy.get(".release-bucket-list .release-bucket-btn")
        .should("have.length.at.least", 1)
        .then(($buttons) => {
            const targetIndex = $buttons.length > 1 ? 1 : 0;
            const targetButton = $buttons.eq(targetIndex);
            const targetLabel = Cypress.$(targetButton)
                .find(".bucket-label")
                .text()
                .trim();

            cy.log(
                `[Recent Releases][Monthly] bucket ${targetIndex + 1}/${$buttons.length}: ${targetLabel}`
            );

            cy.wrap(targetButton).click({ force: true });

            assertDetailsHeading("Release Details");
            cy.contains(".release-view-mode-toggle button", "Monthly")
                .should("have.class", "active");
            cy.get(".release-bucket-btn.selected .bucket-label")
                .should("have.text", targetLabel);
            cy.get(".release-bucket-btn.selected .bucket-count")
                .should("have.length", 1)
                .invoke("text")
                .then((text) => {
                    cy.log(
                        `[Recent Releases][Monthly] bucket results: ${String(text).trim()}`
                    );
                    assertSelectedCountMatchesResultsCount(text);
                });
            assertLocationState("monthly", /^\d{4}-\d{2}$/);
        });
}

function assertSelectedBuckets(expectedLabels, isChecking) {
    cy.get(".release-bucket-btn.selected .bucket-label").should(($labels) => {
        const labels = $labels.toArray().map((el) => el.textContent.trim());
        expect(labels, "selected buckets").to.have.members(expectedLabels);
    });
    cy.get(".recent-releases-months")
        .should(isChecking ? "have.class" : "not.have.class", "is-checking");
    cy.get(".release-bucket-check input:checked")
        .should("have.length", isChecking ? expectedLabels.length : 0);
    cy.get(".release-selection-reset")
        .should(expectedLabels.length > 1 ? "be.visible" : "not.exist");
}

// Like an email list: a row click views one period, checkboxes select several.
function assertCheckboxSelection(viewLabel, urlParam) {
    const checkbox = (label) =>
        cy.get(`.release-bucket-check input[aria-label="Include ${label}"]`);

    cy.get(".release-bucket-row:not(.selected)").then(($rows) => {
        const buckets = $rows
            .toArray()
            .map((row) => {
                return {
                    label: row.querySelector(".bucket-label").textContent.trim(),
                    count: parseRecentReleasesCount(
                        row.querySelector(".bucket-count").textContent
                    ),
                };
            })
            .filter(({ count }) => count > 0);
        expect(buckets.length, "unselected buckets with files").to.be.at.least(2);
        const [first, second] = buckets;

        logViewMode(viewLabel, `check ${first.label}, then ${second.label}`);
        checkbox(first.label).check({ force: true });
        assertSelectedBuckets([first.label], true);
        cy.get(".release-selection-prompt")
            .should("contain", "to view a wider date range");

        checkbox(second.label).check({ force: true });
        assertSelectedBuckets([first.label, second.label], true);
        cy.location("search").should((search) => {
            const values = new URLSearchParams(search).get(urlParam) || "";
            expect(values.split(","), `${urlParam} query param`).to.have.length(2);
        });
        // Weekly counts may be abbreviated (e.g. 1.2K), so only months add up exactly.
        if (viewLabel === "Monthly") {
            assertSelectedCountMatchesResultsCount(
                String(first.count + second.count)
            );
        }

        logViewMode(viewLabel, "uncheck one, then view a single bucket");
        checkbox(first.label).uncheck({ force: true });
        assertSelectedBuckets([second.label], true);
        cy.contains(".release-bucket-btn", first.label).click({ force: true });
        assertSelectedBuckets([first.label], false);

        logViewMode(viewLabel, "reset a multiple selection");
        checkbox(first.label).check({ force: true });
        checkbox(second.label).check({ force: true });
        assertSelectedBuckets([first.label, second.label], true);
        cy.get(".release-selection-reset button").click({ force: true });
        cy.get(".release-selection-reset").should("not.exist");
        cy.get(".recent-releases-months").should("not.have.class", "is-checking");
        cy.get(".release-bucket-btn.selected").should("have.length", 1);
    });
}

function stepInitialLoad(caps) {
    if (!caps.runInitialLoadChecks) return;

    cy.get(".recent-releases-timeline-column").should("be.visible");
    cy.get(".recent-releases-matrix-column").should("be.visible");
    cy.get(".recent-releases-title").first().should(
        "contain",
        "Recently Released Files"
    );
    cy.get(".recent-releases-subtitle")
        .first()
        .should("contain", "Select a time range below to view files");
    cy.get(".release-view-mode-toggle button").should("have.length", 4);
    cy.contains(".release-view-mode-toggle button", "Daily").should("be.visible");
    cy.contains(".release-view-mode-toggle button", "Weekly").should("be.visible");
    cy.contains(".release-view-mode-toggle button", "Monthly").should("be.visible");
    cy.contains(".release-view-mode-toggle button", "Custom").should("be.visible");
    cy.get(".release-month-nav").should("exist");
    cy.contains(".release-month-nav button", "Older").should("be.visible");
    cy.contains(".release-month-nav button", "Newer").should("be.visible");
    cy.get(".recent-releases-months .release-month-section")
        .should("have.length.at.least", 1);
    cy.get(".recent-releases-months .release-month-section")
        .first()
        .find(".count-badge, .count-badge-link")
        .invoke("text")
        .then((text) => {
            expect(text.trim(), "month count badge").to.match(/^\d+\s+Files?$/);
        });
    assertDetailsHeading("Release Week Details");
    assertReleaseDateFacetIsHidden();
    cy.get(".release-bucket-btn.selected .bucket-count")
        .should("have.length", 1)
        .invoke("text")
        .then((text) => {
            assertSelectedCountMatchesResultsCount(text);
        });
    assertLocationState("weekly", /^\d{4}-\d{2}-\d{2}$/);
}

function stepDailyMode(caps) {
    if (!caps.runDailyModeChecks) return;

    logViewMode("Daily", "switch to Daily");
    cy.contains(".release-view-mode-toggle button", "Daily")
        .click({ force: true });

    logViewMode("Daily", "check day view and results");
    assertDetailsHeading("Release Day Details");
    assertReleaseDateFacetIsHidden();
    cy.get(".release-calendar-grid .release-day-btn.has-data")
        .should("have.length.at.least", 1);
    cy.get(".release-day-btn.selected")
        .should("have.length", 1)
        .and("have.class", "has-data");
    cy.get(".release-day-btn.selected .day-count")
        .should("have.length", 1)
        .invoke("text")
        .then((text) => {
            assertSelectedCountMatchesResultsCount(text);
        });
    cy.get(".release-day-btn.selected")
        .invoke("attr", "title")
        .should("match", /^[A-Za-z]+\s+\d{1,2},\s+\d{4}$/);

    assertLocationState("daily", /^\d{4}-\d{2}-\d{2}$/);
    logViewMode(
        "Daily",
        "month badge -> Monthly"
    );
    assertMonthCountBadgeSwitchesToMonthlyView("Daily");
}

function stepWeeklyMode(caps) {
    if (!caps.runWeeklyModeChecks) return;

    logViewMode("Weekly", "switch to Weekly");
    cy.contains(".release-view-mode-toggle button", "Weekly")
        .click({ force: true });

    logViewMode("Weekly", "check week bucket and results");
    assertDetailsHeading("Release Week Details");
    assertReleaseDateFacetIsHidden();
    cy.get(".release-bucket-list .release-bucket-btn")
        .should("have.length.at.least", 1);
    cy.get(".release-bucket-list .release-bucket-btn").then(($buttons) => {
        const targetIndex = $buttons.length > 1 ? 1 : 0;
        cy.log(
            `Selecting weekly bucket ${targetIndex + 1} of ${$buttons.length}`
        );
        cy.wrap($buttons.eq(targetIndex)).click({ force: true });
    });
    cy.get(".release-bucket-btn.selected .bucket-count")
        .should("have.length", 1)
        .invoke("text")
        .then((text) => {
            cy.log(`[Recent Releases][Weekly] bucket results: ${String(text).trim()}`);
            assertSelectedCountMatchesResultsCount(text);
            assertLocationState("weekly", /^\d{4}-\d{2}-\d{2}$/);
            assertCheckboxSelection("Weekly", "dates");
            assertMonthNavButtonsAreFunctional();
            logViewMode(
                "Weekly",
                "month badge -> Monthly"
            );
            assertMonthCountBadgeSwitchesToMonthlyView("Weekly");
        });
}

function stepMonthlyMode(caps) {
    if (!caps.runMonthlyModeChecks) return;

    logViewMode("Monthly", "switch to Monthly");
    cy.contains(".release-view-mode-toggle button", "Monthly")
        .click({ force: true });

    logViewMode("Monthly", "check month bucket and results");
    assertDetailsHeading("Release Details");
    assertReleaseDateFacetIsHidden();
    logViewMode("Monthly", "bucket click stays Monthly");
    assertMonthlyBucketClickStaysMonthly();
    assertCheckboxSelection("Monthly", "months");

    assertLocationState("monthly", /^\d{4}-\d{2}$/);
}

function assertCustomRangeIsShown(range) {
    cy.contains(".release-view-mode-toggle button", "Custom")
        .should("have.class", "active");
    cy.contains(".release-view-mode-toggle button", "Monthly")
        .should("not.have.class", "active");
    cy.get(".release-custom-range").should("be.visible");
    cy.get(".release-month-nav").should("not.exist");
    cy.get(".release-range-inputs input[type=date]").eq(0).should("have.value", range.from);
    cy.get(".release-range-inputs input[type=date]").eq(1).should("have.value", range.to);
    cy.location("search").should((search) => {
        const params = new URLSearchParams(search);
        expect(params.get("view"), "view query param").to.equal("range");
        expect(params.get("from"), "from query param").to.equal(range.from);
        expect(params.get("to"), "to query param").to.equal(range.to);
        expect(params.get("months"), "months query param").to.equal(null);
    });
    assertDetailsHeading("Release Details");
}

// A range that covers whole months must stay in Custom after Apply, not jump to Monthly.
function stepCustomMode(caps) {
    if (!caps.runCustomModeChecks) return;

    logViewMode("Custom", "start from one month with files");
    cy.contains(".release-view-mode-toggle button", "Monthly")
        .click({ force: true });
    cy.get(".release-bucket-row")
        .filter((_, row) => parseRecentReleasesCount(
            Cypress.$(row).find(".bucket-count").text()
        ) > 0)
        .first()
        .find(".release-bucket-btn")
        .click({ force: true });
    cy.get(".release-bucket-btn.selected .bucket-count")
        .should("have.length", 1)
        .invoke("text")
        .then((monthCountText) => {
            logViewMode("Custom", "switch to Custom; draft is the selected month");
            cy.contains(".release-view-mode-toggle button", "Custom")
                .click({ force: true });
            cy.get(".release-range-inputs input[type=date]").eq(0)
                .invoke("val")
                .should("match", /^\d{4}-\d{2}-01$/);
            cy.get(".release-range-inputs input[type=date]").then(($inputs) => {
                const range = { from: $inputs.eq(0).val(), to: $inputs.eq(1).val() };
                const dayAfterEnd = new Date(`${range.to}T00:00:00Z`);
                dayAfterEnd.setUTCDate(dayAfterEnd.getUTCDate() + 1);
                expect(dayAfterEnd.getUTCDate(), "draft ends on a month's last day").to.equal(1);

                logViewMode("Custom", `apply ${range.from} to ${range.to}`);
                cy.contains(".release-custom-range button", "Apply Custom Date Range")
                    .click({ force: true });
                assertCustomRangeIsShown(range);
                assertSelectedCountMatchesResultsCount(monthCountText);

                logViewMode("Custom", "the link reopens Custom");
                cy.visit(`/recent-releases?view=range&from=${range.from}&to=${range.to}`, {
                    headers: cypressVisitHeaders,
                });
                assertCustomRangeIsShown(range);
                assertSelectedCountMatchesResultsCount(monthCountText);

                logViewMode("Custom", "Monthly focuses the range's month");
                const monthLabel = new Date(`${range.from}T00:00:00`)
                    .toLocaleDateString("en-US", { month: "long", year: "numeric" });
                cy.contains(".release-view-mode-toggle button", "Monthly")
                    .click({ force: true });
                cy.get(".release-bucket-btn.selected .bucket-label")
                    .should("have.length", 1)
                    .and("have.text", monthLabel);
                assertLocationState("monthly", /^\d{4}-\d{2}$/);
            });
        });
}

// The list's counts come from /recent_release_days (also used by the home page and the
// newsletter); the table's totals from /browse/. The calendar query also requires a release
// tracker title and description, so a file missing either shows in the table but not
// in the count. Compare every month and Sunday–Saturday week the page loads.
const CALENDAR_MONTHS = 6;
const RELEASE_DATE_RANGE_FIELD = "file_status_tracking.release_dates.initial_release";
const jsonHeaders = { Accept: "application/json" };

function getBrowseTotal(query) {
    return cy.request({
        url: `${query}&format=json&limit=0&skip_default_facets=true`,
        headers: jsonHeaders,
        failOnStatusCode: false,
    }).then((resp) => {
        // Search answers 404 when nothing matches.
        if (resp.status === 404) return 0;
        expect(resp.status, `status of ${query}`).to.equal(200);
        return resp.body.total || 0;
    });
}

function withDateRange(query, from, to) {
    const [path, search = ""] = query.split("?");
    const params = new URLSearchParams(search);
    params.set(`${RELEASE_DATE_RANGE_FIELD}.from`, from);
    params.set(`${RELEASE_DATE_RANGE_FIELD}.to`, to);
    return `${path}?${params.toString()}`;
}

function getCalendarPeriods(calendar) {
    const periods = [];
    const weeks = {};
    // The calendar starts at its oldest month: cut the first week there, or the table would
    // also count the days before it.
    const months = calendar.items || [];
    const firstDay = months.length ? `${months[months.length - 1].value}-01` : null;
    months.forEach((month) => {
        periods.push({ label: `month ${month.value}`, count: month.count, query: month.query });
        (month.items || []).forEach((day) => {
            const start = new Date(`${day.value}T00:00:00Z`);
            start.setUTCDate(start.getUTCDate() - start.getUTCDay());
            const end = new Date(start);
            end.setUTCDate(start.getUTCDate() + 6);
            const weekStart = start.toISOString().slice(0, 10);
            const from = firstDay && weekStart < firstDay ? firstDay : weekStart;
            const to = end.toISOString().slice(0, 10);
            if (!weeks[from]) {
                weeks[from] = { label: `week ${from} to ${to}`, count: 0, query: withDateRange(month.query, from, to) };
            }
            weeks[from].count += day.count;
        });
    });
    return periods.concat(Object.values(weeks));
}

// Name the files in the table that the calendar leaves out, so a failure points at the data.
function describeUncountedFiles(query) {
    const fields = ["accession", "release_tracker_title", "release_tracker_description"]
        .map((field) => `&field=${field}`).join("");
    return cy.request({
        url: `${query}&format=json&limit=50&skip_default_facets=true${fields}`,
        headers: jsonHeaders,
        failOnStatusCode: false,
    }).then((resp) => {
        const missing = (resp.body?.["@graph"] || [])
            .filter((file) => !file.release_tracker_title || !file.release_tracker_description)
            .map((file) => `${file.accession} (${[
                !file.release_tracker_title && "no release_tracker_title",
                !file.release_tracker_description && "no release_tracker_description",
            ].filter(Boolean).join(", ")})`);
        return missing.length ? missing.join("; ") : "no file in the first 50 lacks a title or description";
    });
}

function assertCalendarCountsMatchBrowse() {
    cy.request({
        url: `/recent_release_days?format=json&nmonths=${CALENDAR_MONTHS}`,
        headers: jsonHeaders,
    }).then(({ body: calendar }) => {
        const periods = getCalendarPeriods(calendar);
        expect(periods.length, "months and weeks with releases").to.be.at.least(1);
        periods.forEach((period) => {
            getBrowseTotal(period.query).then((total) => {
                if (total === period.count) {
                    cy.log(`[Recent Releases][API] ${period.label}: ${total}`);
                    return;
                }
                // Files can be indexed between the two requests: ask once more before failing.
                cy.request({
                    url: `/recent_release_days?format=json&nmonths=${CALENDAR_MONTHS}`,
                    headers: jsonHeaders,
                }).then(({ body: freshCalendar }) => {
                    const fresh = getCalendarPeriods(freshCalendar)
                        .find((item) => item.label === period.label);
                    getBrowseTotal(period.query).then((freshTotal) => {
                        if (fresh && fresh.count === freshTotal) return;
                        describeUncountedFiles(period.query).then((details) => {
                            expect(
                                freshTotal,
                                `${period.label}: /browse/ total vs /recent_release_days count ${fresh?.count}. ${details}`
                            ).to.equal(fresh?.count);
                        });
                    });
                });
            });
        });
    });
}

describe("Recent Releases by role", () => {
    ROLES_TO_TEST.forEach((roleKey) => {
        const caps = ROLE_MATRIX[roleKey];
        const label = caps.label || String(roleKey);

        describe(label, () => {
            beforeEach(() => {
                visitRecentReleases(roleKey);
            });

            if (!caps.canViewRecentReleases) {
                it("should show a Forbidden page when Recent Releases is blocked", () => {
                    cy.contains("h1.page-title", "Forbidden").should("be.visible");
                    cy.request({
                        url: "/recent-releases",
                        failOnStatusCode: false,
                        headers: cypressVisitHeaders,
                    }).then((resp) => {
                        expect(resp.status).to.equal(403);
                    });
                });
            } else {
                it("should open Recent Releases and verify the timeline controls", () => {
                    logViewMode("All", "default view is Weekly");
                    cy.location("pathname").should("eq", "/recent-releases");
                    cy.title().should("contain", "Recent Releases");
                    cy.get(".recent-releases-page").should("be.visible");
                    stepInitialLoad(caps);
                    stepDailyMode(caps);
                    stepWeeklyMode(caps);
                    stepMonthlyMode(caps);
                    stepCustomMode(caps);
                });

                it("should count the same files in the list as in the file table", () => {
                    assertCalendarCountsMatchBrowse();
                });
            }
        });
    });
});
