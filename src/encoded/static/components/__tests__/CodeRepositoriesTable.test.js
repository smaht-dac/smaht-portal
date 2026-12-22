import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
    CodeRepositoriesTable,
    getCodeRepositoryName,
    getSortedCodeRepositories,
} from '../item-pages/components/publication-overview/CodeRepositoriesTable';

describe('getCodeRepositoryName', () => {
    it('returns owner/repo for code hosts', () => {
        expect(
            getCodeRepositoryName('https://github.com/samtools/bcftools')
        ).toBe('samtools/bcftools');
        expect(getCodeRepositoryName('https://gitlab.com/group/project')).toBe(
            'group/project'
        );
        expect(getCodeRepositoryName('https://bitbucket.org/team/tool')).toBe(
            'team/tool'
        );
    });

    it('ignores trailing slashes, .git suffixes, deeper paths and www', () => {
        expect(
            getCodeRepositoryName(
                'https://github.com/smaht-dac/calling-pipelines/'
            )
        ).toBe('smaht-dac/calling-pipelines');
        expect(
            getCodeRepositoryName(
                'https://github.com/Yang-Zhang-717/SMaHT-Duplex-Benchmark-scripts.git'
            )
        ).toBe('Yang-Zhang-717/SMaHT-Duplex-Benchmark-scripts');
        expect(
            getCodeRepositoryName(
                'https://www.github.com/owner/repo/tree/main/src'
            )
        ).toBe('owner/repo');
    });

    it('falls back to the hostname for other sites', () => {
        expect(
            getCodeRepositoryName(
                'https://basespace.illumina.com/s/otSPW8hnhaZR'
            )
        ).toBe('basespace.illumina.com');
        expect(
            getCodeRepositoryName('https://zenodo.org/records/14009132')
        ).toBe('zenodo.org');
        // A code host URL without a repo path is not owner/repo
        expect(getCodeRepositoryName('https://github.com/samtools')).toBe(
            'github.com'
        );
    });

    it('returns unparseable values unchanged', () => {
        expect(getCodeRepositoryName('not a url')).toBe('not a url');
    });
});

describe('getSortedCodeRepositories', () => {
    it('sorts by display name, ignoring case', () => {
        const sorted = getSortedCodeRepositories([
            'https://github.com/zonglab/CompDuplex',
            'https://github.com/Illumina/PromoterAI',
            'https://basespace.illumina.com/s/otSPW8hnhaZR',
            'https://github.com/broadinstitute/CODECsuite',
        ]);
        expect(sorted.map(({ name }) => name)).toEqual([
            'basespace.illumina.com',
            'broadinstitute/CODECsuite',
            'Illumina/PromoterAI',
            'zonglab/CompDuplex',
        ]);
    });

    it('breaks name ties by URL and leaves the input array unchanged', () => {
        const repositories = [
            'https://basespace.illumina.com/s/b',
            'https://basespace.illumina.com/s/a',
        ];
        expect(
            getSortedCodeRepositories(repositories).map(({ url }) => url)
        ).toEqual([
            'https://basespace.illumina.com/s/a',
            'https://basespace.illumina.com/s/b',
        ]);
        expect(repositories[0]).toBe('https://basespace.illumina.com/s/b');
    });
});

describe('CodeRepositoriesTable', () => {
    const repositories = [
        'https://github.com/samtools/bcftools',
        'https://basespace.illumina.com/s/otSPW8hnhaZR',
    ];

    it('renders a row with the name and link for each repository', () => {
        const html = renderToStaticMarkup(
            <CodeRepositoriesTable repositories={repositories} />
        );

        expect(html).toContain('<th scope="col">Name</th>');
        expect(html).toContain('<th scope="col">Link</th>');
        expect(html.match(/<tbody>.*<\/tbody>/)[0].match(/<tr>/g)).toHaveLength(
            2
        );
        expect(html).toContain('<td>samtools/bcftools</td>');
        expect(html).toContain('<td>basespace.illumina.com</td>');
        repositories.forEach((repoUrl) => {
            expect(html).toContain(
                `<a href="${repoUrl}" target="_blank" rel="noopener noreferrer">${repoUrl}`
            );
        });
        expect(html).toContain('<span class="text-400">2</span> Repositories');
    });
});
