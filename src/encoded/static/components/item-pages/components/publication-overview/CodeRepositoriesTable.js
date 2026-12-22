'use strict';

import React from 'react';

// Hosts whose repository URLs follow the /<owner>/<repo> convention
const CODE_HOSTS = ['github.com', 'gitlab.com', 'bitbucket.org'];

/**
 * Derives a display name from a code repository URL: "owner/repo" for known
 * code hosts, otherwise the hostname (e.g. "basespace.illumina.com").
 * @param {string} repoUrl
 * @returns {string}
 */
export function getCodeRepositoryName(repoUrl) {
    let parsed;
    try {
        parsed = new URL(repoUrl);
    } catch (e) {
        return repoUrl;
    }
    const host = parsed.hostname.replace(/^www\./, '');
    const [owner, repo] = parsed.pathname.split('/').filter(Boolean);
    if (CODE_HOSTS.includes(host) && owner && repo) {
        return `${owner}/${repo.replace(/\.git$/, '')}`;
    }
    return host;
}

/**
 * Pairs each repository URL with its display name, sorted alphabetically
 * (case-insensitive) by name, then URL.
 * @param {string[]} repositories
 * @returns {{ name: string, url: string }[]}
 */
export function getSortedCodeRepositories(repositories = []) {
    return repositories
        .map((url) => {
            return { name: getCodeRepositoryName(url), url };
        })
        .sort(
            (a, b) =>
                // Fixed locale so server and browser renders sort the same
                a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) ||
                a.url.localeCompare(b.url, 'en')
        );
}

/**
 * Lists a publication's code repositories, styled after the file overview
 * search tables (e.g. Associated Files).
 */
export const CodeRepositoriesTable = ({ repositories = [] }) => (
    <div className="content code-repositories">
        <h2 className="header">Code Repositories</h2>
        <div className="code-repositories-count">
            <span className="text-400">{repositories.length}</span> Repositories
        </div>
        <table className="code-repositories-table">
            <thead>
                <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Link</th>
                </tr>
            </thead>
            <tbody>
                {getSortedCodeRepositories(repositories).map(
                    ({ name, url }, i) => (
                        <tr key={i}>
                            <td>{name}</td>
                            <td>
                                <a
                                    href={url}
                                    target="_blank"
                                    rel="noopener noreferrer">
                                    {url}
                                    <i className="icon icon-external-link-alt fas" />
                                </a>
                            </td>
                        </tr>
                    )
                )}
            </tbody>
        </table>
    </div>
);
