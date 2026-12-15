import React from 'react';
import { Collapsible, SourceLinks, fieldName } from './shared';
import { relationshipPresentation } from './relationship-presentation';

// `meaning`, when given, is the link-specific explanation written for a single relationship; it replaces the
// field's generic meaning on its card.
export default function RelationshipDetails({ references, index, intro, meaning, sources, onSource }) {
    const presented = relationshipPresentation(references, index);
    const entries = meaning && presented.length === 1 ? [{ ...presented[0], meaning }] : presented;
    return (
        <div className="se-connection-details">
            {entries.map((entry) => (
                <article className="se-connection-card" key={entry.key}>
                    <h4>{entry.title}</h4>
                    {entry.meaning && <p>{entry.meaning}</p>}
                    <div className="se-connection-meta">
                        <code>{fieldName(entry.field)}</code>
                        <span>{entry.from.length === 1 ? entry.from[0] : `${entry.from.length} source types`} → {entry.to}</span>
                        <span>{entry.multiple ? 'One or more references' : 'Single reference'}</span>
                        {entry.kind !== 'linkTo' && <span>{entry.kind === 'reverse' ? 'Reverse relationship' : 'Calculated relationship'}</span>}
                    </div>
                </article>
            ))}
            <Collapsible className="se-connection-technical" title="Technical details" note="fields, JSON and sources">
                {intro && <p>{intro}</p>}
                <ul>{references.map((edge, i) => <li key={i}><code>{edge.from}.{edge.field}</code> → <code>{edge.to}</code></li>)}</ul>
                {entries.filter((entry) => entry.description && entry.description !== entry.meaning).map((entry) => (
                    <p key={entry.key}><code>{entry.field}</code>: {entry.description}</p>
                ))}
                <SourceLinks sources={sources} onSource={onSource} />
                <pre>{JSON.stringify(references, null, 2)}</pre>
            </Collapsible>
        </div>
    );
}
