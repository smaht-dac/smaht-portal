import React, { useState, useEffect, useRef, useMemo } from 'react';
import Modal from 'react-bootstrap/esm/Modal';
import ItemLinkDiagram from './ItemLinkDiagram';
import { navigate } from '@hms-dbmi-bgm/shared-portal-components/es/components/util/navigate';
import Diagram from './Diagram';
import ExplorerNav from './ExplorerNav';
import SchemaFinder from './SchemaFinder';
import { domains, domainFor } from './domains';
import { concepts } from './research-map';
import SlidingSidebarLayout from '../../shared/SlidingSidebarLayout';
import { overviewRoute, startRoute, parseRoute, routeHash, sameRoute, isMapRoute } from './explorer-route';
import SchemaCatalog from './SchemaCatalog';
import { explorerIndex } from './explorer-scope';
import RelationshipDetails from './RelationshipDetails';
import Planner from './Planner';
import LiveItem, { OriginTags } from './LiveItem';
import { describe } from './provenance';
import {
    Collapsible,
    SourceLinks,
    fieldName,
    linkTargets,
    portalRequest,
    shortValue,
} from './shared';

// Puts the explorer's place in the page URL's hash through the portal's own navigation, which keeps the page
// without a new request; outside the portal app (tests, embeds) the History API does the same.
function pushLocation(hash) {
    const href = `${window.location.pathname}${window.location.search}${hash}`;
    try { navigate(href, { skipRequest: true }); }
    catch { window.history.pushState(window.history.state, '', href); }
}

// Short class names, qualified by their module when two bases share a name (base.Item, resources.Item).
function baseLabel(id, bases) {
    const name = id.split('.').pop();
    return bases.filter((base) => base.id.split('.').pop() === name).length > 1 ? id.split('.').slice(-2).join('.') : name;
}

const hasOwnDescription = (model) => {
    const description = typeof model.schema?.description === 'string' ? model.schema.description.trim() : '';
    return !!description && description.replace(/[\s_.-]/g, '').toLowerCase() !== model.name.toLowerCase();
};

// A field's type in everyday words: "Text", "Link", "List of links" rather than string, linkTo or array.
const typeWords = { string: ['Text', 'text'], integer: ['Number', 'numbers'], number: ['Number', 'numbers'],
    boolean: ['Yes or no', 'yes or no values'], object: ['Group of fields', 'groups of fields'] };
function typeLabel(schema) {
    if (schema.type === 'array') {
        const items = schema.items || {};
        const words = items.linkTo ? 'links' : typeWords[items.type]?.[1];
        return words ? `List of ${words}` : 'List';
    }
    if (schema.linkTo) return 'Link';
    if (Array.isArray(schema.type)) return schema.type.map((type) => typeWords[type]?.[0] || type).join(' or ');
    return typeWords[schema.type]?.[0] || schema.type || '—';
}

// A schema's contents, read top to bottom: its links on the map (when selected there), its fields, and the
// technical details (embeds, diagnostics) folded away at the end.
// Fields most schemas share (uuid, status, submitted_by, accession…): they say little about one schema, so they are
// listed apart from the fields that make the schema what it is. Measured on the model rather than listed by hand.
function standardFieldNames(index) {
    const counts = new Map();
    for (const model of index.models) for (const field of model.fields) counts.set(field.name, (counts.get(field.name) || 0) + 1);
    return new Set([...counts].filter(([, count]) => count > index.models.length / 2).map(([name]) => name));
}

function Inspector({ model, index, query, onDetail, onSource, live, links }) {
    const [queries, setQueries] = useState({ fields: '', embeds: '' });
    const standard = useMemo(() => standardFieldNames(index), [index]);
    const match = (value, local) => {
        const text = String(value).toLowerCase();
        return text.includes(query.toLowerCase()) && text.includes(local.toLowerCase());
    };
    const fields = model.fields
        .filter((f) => match(`${f.name} ${JSON.stringify(f.schema)}${f.calculated ? ' calculated' : ''}`, queries.fields))
        .sort((a, b) => a.name.localeCompare(b.name));
    const embeds = model.embeds.filter((path) => match(path, queries.embeds));
    // Outgoing links on the map, by the field that holds them (a nested path such as input_files[].value belongs
    // to input_files).
    const outgoing = new Map();
    for (const row of links?.outgoing || []) {
        const root = fieldName(row.field).split('.')[0];
        if (!outgoing.has(root)) outgoing.set(root, []);
        outgoing.get(root).push(row);
    }
    const search = (key, label, shown, all) => (
        <div className="se-inspector-search">
            <input type="search" aria-label={`Search ${label}`} placeholder={`Search ${label}…`} value={queries[key]}
                onChange={(e) => setQueries({ ...queries, [key]: e.target.value })} />
            {shown !== all && <span>{shown} of {all}</span>}
        </div>
    );
    const liveShown = live?.model === model.name;
    // The value a field holds, in words; a link field names the schemas it points to (from the map when the schema is
    // selected there, so the concrete view lists concrete types) with its relationship details.
    const valueCell = (field) => {
        const label = typeLabel(field.schema);
        const mapped = outgoing.get(field.name);
        if (mapped) return mapped.map((link) => (
            <span className="se-field-links" key={link.key}>
                {label} to{' '}
                {link.names.map((name, n) => (
                    <React.Fragment key={name}>
                        {n > 0 && ', '}
                        <button type="button" className="se-selected-schema" onClick={() => links.onSchema(name)}>{name}</button>
                    </React.Fragment>
                ))}
                <button type="button" className="se-field-link-details" onClick={() => links.onDetails(link)}>Details <i className="icon icon-fw icon-angle-right fas" aria-hidden="true" /></button>
            </span>
        ));
        const targets = linkTargets(field.schema);
        return targets.length ? `${label} to ${targets.join(', ')}` : label;
    };
    const fieldTable = (rows) => (
        <table className="table table-bordered table-striped se-selected-table se-fields-table">
            <colgroup><col className="se-col-name" /><col /><col className="se-col-value" />{liveShown && <col className="se-col-value" />}</colgroup>
            <thead className="thead-smaht"><tr><th scope="col">Field</th><th scope="col">Description</th><th scope="col">Value</th>{liveShown && <th scope="col">Live value</th>}</tr></thead>
            <tbody>
                {rows.map((field) => {
                    const row = liveShown ? live.rows.find((r) => r.name === field.name) : null;
                    const notes = [field.required && 'required', field.calculated && 'calculated'].filter(Boolean);
                    return (
                        <tr key={field.name}>
                            <th scope="row">
                                <button type="button" className="se-field-open"
                                    onClick={() =>
                                        onDetail({
                                            title: `${model.name}.${field.name}`,
                                            value: field.schema,
                                            sources: field.sources,
                                            intro: field.calculated ? `Calculated property · ${field.owner || ''}` : 'Stored schema field',
                                            sections: row ? [['Live value', row.value], ['Origin evidence', row.evidence]] : [],
                                        })
                                    }>
                                    {/* Long names break after an underscore, not inside a word. */}
                                    <code>{field.name.split('_').map((part, n) => <React.Fragment key={n}>{n > 0 && <>_<wbr /></>}{part}</React.Fragment>)}</code>
                                </button>
                                {notes.length > 0 && <small className="se-link-notes">{notes.join(' · ')}</small>}
                            </th>
                            <td className="se-field-description">{field.schema.description || field.schema.title || ''}</td>
                            <td>{valueCell(field)}</td>
                            {liveShown && (
                                <td className="se-field-live">
                                    {row && <><OriginTags row={row} />{shortValue(row.value)}{row.sourceItem && <small> · {row.sourceItem}</small>}</>}
                                </td>
                            )}
                        </tr>
                    );
                })}
            </tbody>
        </table>
    );
    const own = fields.filter((field) => !standard.has(field.name));
    const common = fields.filter((field) => standard.has(field.name));
    const incoming = links?.incomingRows || [];
    return (
        <>
            <section className="se-inspector" aria-label={`${model.name} contents`}>
                <div className="se-inspector-section">
                    <h3 className="se-inspector-heading">What {/^[AEIOU]/.test(model.name) ? 'an' : 'a'} {model.name} records</h3>
                    {search('fields', 'fields', fields.length, model.fields.length)}
                    <div className="se-inspector-table">
                        {own.length > 0 ? fieldTable(own) : <p className="se-inspector-empty">{queries.fields ? 'No fields match.' : 'Only the standard fields below.'}</p>}
                    </div>
                </div>
                {links && (
                    <div className="se-inspector-section">
                        <h3 className="se-inspector-heading">Linked from</h3>
                        <div className="se-inspector-table">
                            {incoming.length > 0 ? (
                                <table className="table table-bordered table-striped se-selected-table se-fields-table">
                                    <colgroup><col className="se-col-name" /><col /><col className="se-col-value" /></colgroup>
                                    <thead className="thead-smaht"><tr><th scope="col">Schema</th><th scope="col">How</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
                                    <tbody>
                                        {incoming.map((row) => (
                                            <tr key={row.key}>
                                                <th scope="row">
                                                    {row.names.map((name, n) => (
                                                        <React.Fragment key={name}>
                                                            {n > 0 && ', '}
                                                            <button type="button" className="se-selected-schema" onClick={() => links.onSchema(name)}>{name}</button>
                                                        </React.Fragment>
                                                    ))}
                                                </th>
                                                <td>
                                                    {row.names.length > 1 ? 'List' : 'Lists'} {model.name} items in {row.names.length > 1 ? 'their' : 'its'} <code>{fieldName(row.field)}</code> field
                                                    {row.notes.length > 0 && <small className="se-link-notes">{row.notes.join(' · ')}</small>}
                                                </td>
                                                <td><button type="button" className="se-field-link-details" onClick={() => links.onIncomingDetails(row)}>Details <i className="icon icon-fw icon-angle-right fas" aria-hidden="true" /></button></td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            ) : <p className="se-inspector-empty">No other schema on this map links to {model.name}.</p>}
                        </div>
                    </div>
                )}
            </section>
            {/* Standard fields open by themselves while a search matches one of them. */}
            <Collapsible className="se-inspector-panel" heading="h3" open={!!queries.fields && common.length > 0}
                title="Standard fields" note={`${common.length} · identifiers, status and submission details that most items share`}>
                <div className="se-inspector-table">{common.length > 0 && fieldTable(common)}</div>
            </Collapsible>
            <Collapsible className="se-inspector-panel" heading="h3" title="Technical details" note={`Embeds ${model.embeds.length} · Diagnostics ${index.warnings.length}`}>
                <h4 className="se-inspector-subheading">Embeds</h4>
                <p className="se-inspector-note">Explicit and inherited embedded_list entries. Automatic framework embeds are not included.</p>
                <SourceLinks sources={[model.embedded_listSource]} onSource={onSource} />
                {search('embeds', 'embeds', embeds.length, model.embeds.length)}
                <div className="se-inspector-list">
                    {/* An embed path can be listed twice (own and inherited), so the position keeps keys unique. */}
                    {embeds.map((path, n) => (
                        <button type="button"
                            className="se-field se-embed"
                            key={`${path}-${n}`}
                            onClick={() =>
                                onDetail({
                                    title: path,
                                    value: { path, segments: path.split('.') },
                                    sources: [model.embedded_listSource].filter(Boolean),
                                })
                            }>
                            {path.split('.').map((segment, i) => (
                                <React.Fragment key={`${segment}-${i}`}>
                                    {i > 0 && <span className="se-embed-sep" aria-hidden="true">›</span>}
                                    <code>{segment}</code>
                                </React.Fragment>
                            ))}
                        </button>
                    ))}
                    {!embeds.length && <p className="se-inspector-empty">No embeds match.</p>}
                </div>
                <h4 className="se-inspector-subheading">Diagnostics</h4>
                <p className="se-inspector-note">Diagnostics cover the whole snapshot, not only {model.name}. Static analysis does not execute calculated properties, so dynamic definitions may be incomplete.</p>
                {index.warnings.map((warning, i) => <p key={i} className="se-diagnostic">{warning}</p>)}
            </Collapsible>
        </>
    );
}

export default function Explorer() {
    const [index, setIndex] = useState(null),
        [error, setError] = useState(''),
        [loading, setLoading] = useState(true);
    const [refresh, setRefresh] = useState(0),
        [query, setQuery] = useState('');
    // Where the reader is (see explorer-route.js). The map keeps its last place while schema details are open.
    const [route, setRoute] = useState(startRoute),
        [mapRoute, setMapRoute] = useState(overviewRoute);
    // A schema chosen from the catalog opens on its own connections (its neighborhood), and can go straight back.
    const [catalogSchema, setCatalogSchema] = useState('');
    const mode = isMapRoute(route) ? 'map' : 'item';
    const explorerRoot = useRef();
    const show = (next) => {
        setRoute(next);
        if (isMapRoute(next)) setMapRoute(next);
    };
    // The URL is read after mounting (the server renders no location) and again on Back/Forward.
    useEffect(() => {
        const sync = () => show(parseRoute(window.location.hash));
        sync();
        window.addEventListener('popstate', sync);
        window.addEventListener('hashchange', sync);
        return () => { window.removeEventListener('popstate', sync); window.removeEventListener('hashchange', sync); };
    }, []);
    // A schema shares its group's page: selecting schemas on one group map stays on that page.
    const page = (r) => (r.view === 'schema' ? `group:${domainFor(r.schema)}` : `${r.view}:${r.concept || r.group || ''}`);
    // `reveal` scrolls to a schema's map when it is opened from elsewhere (search, catalog, links): the diagram comes
    // first, its details follow underneath.
    function go(next, { reveal = false } = {}) {
        if (sameRoute(next, route)) return;
        const samePage = page(next) === page(route);
        show(next);
        pushLocation(routeHash(next));
        // A search belongs to the page it was typed on (it also filters the catalog), so a new page starts clear.
        if (!samePage) setQuery('');
        requestAnimationFrame(() => requestAnimationFrame(() => {
            if (reveal && next.view === 'schema') explorerRoot.current?.querySelector('#entity-svg')?.closest('.se-diagram')?.scrollIntoView({ block: 'start' });
            // A new page starts at the explorer's top.
            else if (!samePage && explorerRoot.current?.getBoundingClientRect().top < 0) explorerRoot.current.scrollIntoView({ block: 'start' });
        }));
    }
    const [planner, setPlanner] = useState(null),
        [detail, setDetail] = useState(null),
        [bundle, setBundle] = useState(null);
    const sourceController = useRef();
    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setError('');
        portalRequest('/schema-explorer/model?format=json', controller.signal)
            .then((data) => {
                if (!controller.signal.aborted) {
                    setIndex(explorerIndex(data));
                    setLoading(false);
                }
            })
            .catch((err) => {
                if (!controller.signal.aborted) {
                    setError(err.message);
                    setLoading(false);
                }
            });
        return () => controller.abort();
    }, [refresh]);
    useEffect(
        () => () => {
            sourceController.current?.abort();
        },
        []
    );
    const isAdmin = index?.can_view_items === true;
    const live = useMemo(
        () => (index && bundle ? describe(bundle, index) : null),
        [index, bundle]
    );
    const select = (name) => go(name ? { view: 'schema', schema: name } : { view: 'schemas' }, { reveal: true });
    // In-page links keep their URL for new tabs; a plain click moves within the explorer.
    const follow = (event, next) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        go(next);
    };
    async function source(location) {
        if (!location) return;
        sourceController.current?.abort();
        const controller = new AbortController();
        sourceController.current = controller;
        setDetail({ title: 'Loading source…', value: null });
        try {
            const result = await portalRequest(
                `/schema-explorer/source?format=json&file=${encodeURIComponent(
                    location.file
                )}`,
                controller.signal
            );
            if (controller.signal.aborted) return;
            const lines = result.text.split('\n');
            const line = Math.max(
                1,
                Math.min(lines.length, Number(location.line) || 1)
            );
            const definition = result.definitions?.find((entry) => entry.line === line);
            const start = definition?.start ?? line;
            const end = definition?.end ?? line;
            setDetail({
                title: `${result.file}:${line}`,
                sourceLines: lines
                    .slice(Math.max(0, start - 5), Math.max(end + 4, line + 28))
                    .map((text, i) => {
                        const number = Math.max(0, start - 5) + i + 1;
                        return { text, number, selected: number >= start && number <= end };
                    }),
                sections: [['Full source', result.text]],
            });
        } catch (err) {
            if (!controller.signal.aborted)
                setDetail({ title: 'Source unavailable', value: err.message });
        }
    }
    // A schema is shown on its group map: selecting it there opens these details under the map, with its links
    // on the map as the first tab beside its fields, embeds and diagnostics.
    const renderSchema = (name, links) => {
        const model = index.models.find((m) => m.name === name);
        if (!model) return links?.incoming;
        const modelConcept = concepts.find((concept) => concept.types.split(' ').includes(model.name));
        return (
            <>
                {/* Laid out like the concept heading and the portal's item pages: title, description, then ruled
                    label | value rows with plain links. */}
                <header id="heading" className="se-schema-heading">
                    {/* Embed paths start from a schema, so the tool lives on the schema it starts from. */}
                    <button type="button" id="open-path-finder" className="se-heading-action"
                        title={`Find how ${model.name} can embed fields from another schema`}
                        onClick={() => setPlanner({ source: model.name })}>
                        Find embed path…
                    </button>
                    <h2>{model.name}</h2>
                    {/* A description that only restates the name (e.g. death_circumstances) adds nothing under the title. */}
                    {hasOwnDescription(model) && <p className="se-schema-description">{model.schema.description}</p>}
                    <dl className="se-schema-facts">
                        <dt>Schema group</dt>
                        <dd>
                            <a href={routeHash({ view: 'group', group: domainFor(model.name) })} onClick={(event) => follow(event, { view: 'group', group: domainFor(model.name) })}>
                                {domains.find((d) => d.id === domainFor(model.name))?.label}
                            </a>
                        </dd>
                        {modelConcept && (
                            <>
                                <dt>Donor to data</dt>
                                <dd>
                                    <a href={routeHash({ view: 'concept', concept: modelConcept.id })} onClick={(event) => follow(event, { view: 'concept', concept: modelConcept.id })}>
                                        {modelConcept.step ? `${modelConcept.step}. ` : ''}{modelConcept.label}
                                    </a>
                                </dd>
                            </>
                        )}
                        {/* Source sits in the narrow column; the longer inheritance chain takes the wide one. */}
                        <dt>Source</dt>
                        <dd>
                            <button type="button" className="se-text-link" onClick={() => source(model.source)}>Python source</button>
                            {model.schemaSource && <><span className="se-schema-sep" aria-hidden="true">·</span><button type="button" className="se-text-link" onClick={() => source(model.schemaSource)}>JSON schema</button></>}
                        </dd>
                        {model.bases.length > 0 && (
                            <>
                                <dt>Inherits from</dt>
                                <dd aria-label="Inheritance (method resolution order)">
                                    {model.bases.map((base, i) => (
                                        <React.Fragment key={base.id}>
                                            {i > 0 && <span className="se-schema-sep" aria-hidden="true">›</span>}
                                            <button type="button" className="se-text-link" title={`${base.id} · open source`} onClick={() => source(base.source)}>{baseLabel(base.id, model.bases)}</button>
                                        </React.Fragment>
                                    ))}
                                </dd>
                            </>
                        )}
                    </dl>
                </header>
                {isAdmin && (
                    <Collapsible className="se-live-panel" title={`Inspect a live ${model.name} item`} note="Admin only · loads current portal data">
                        {/* A loaded item selects its own schema without moving the reader: the map stays in the view it is
                            in (group map or neighborhood) and the page does not scroll away from the item. */}
                        <LiveItem index={index} query="" onBundle={setBundle} onDetail={setDetail}
                            onSelect={(name) => go({ view: 'schema', schema: name, ...(route.view === 'schema' && route.connections ? { connections: true } : {}) })} />
                    </Collapsible>
                )}
                <Inspector key={model.name} {...{ model, index, live, links }} query="" onDetail={setDetail} onSource={source} />
            </>
        );
    };
    const closeDetail = () => {
        sourceController.current?.abort();
        setDetail(null);
    };
    if (!index && loading) return <p role="status">Loading Schema Explorer…</p>;
    if (!index)
        return (
            <div className="alert alert-warning" role="alert">
                {error}
                <button type="button" onClick={() => setRefresh((n) => n + 1)}>Retry</button>
            </div>
        );
    return (
        <div className="schema-explorer" data-schema-explorer="" ref={explorerRoot}>
            <SlidingSidebarLayout>
                <ExplorerNav route={route} onNavigate={go} />
                <div className="se-main">
                    <SchemaFinder index={index} query={query} onQuery={setQuery} onOpen={select} />
                    {error && (
                        <p role="alert" className="alert alert-warning">
                            {error}
                        </p>
                    )}
                    <div hidden={mode !== 'map'}>
                        <Diagram
                            index={index}
                            route={mapRoute}
                            onNavigate={go}
                            renderSchema={renderSchema}
                            onBrowseAll={() => go({ view: 'schemas' })}
                            onPlanner={(name) => setPlanner({ source: name })}
                            onDetail={setDetail}
                            catalogSchema={catalogSchema}
                        />
                    </div>
                    <div hidden={mode !== 'item'} className="se-item-view">
                        <SchemaCatalog index={index} query={query}
                            onOpen={(name) => { setCatalogSchema(name); go({ view: 'schema', schema: name, connections: true }, { reveal: true }); }} onOpenGroup={(id) => go({ view: 'group', group: id })} />
                    </div>
                </div>
            </SlidingSidebarLayout>
            {planner && (
                <Planner
                    index={index}
                    initialSource={planner.source}
                    onClose={() => setPlanner(null)}
                    onSource={source}
                />
            )}
            <Modal
                show={!!detail}
                onHide={closeDetail}
                size={detail?.itemMap ? 'xl' : 'lg'}
                className="schema-explorer-modal"
                aria-labelledby="se-detail-title">
                <Modal.Header closeButton>
                    <Modal.Title id="se-detail-title">
                        {detail?.title}
                    </Modal.Title>
                </Modal.Header>
                <Modal.Body id="detail-content">
                    {detail?.itemMap ? (
                        <ItemLinkDiagram key={`${detail.itemMap.field}|${detail.itemMap.id}`} map={detail.itemMap.map}
                            initialField={detail.itemMap.field} initialId={detail.itemMap.id} onSource={source}
                            onInspect={(id) => { closeDetail(); detail.itemMap.inspect(id); }} />
                    ) : detail?.relationship ? (
                        <RelationshipDetails references={detail.relationship} index={index}
                            intro={detail.intro} meaning={detail.meaning} sources={detail.sources} onSource={source} />
                    ) : (
                        <>
                            {detail?.intro && <p>{detail.intro}</p>}
                            {detail?.metadata && (
                                <pre>{JSON.stringify(detail.metadata, null, 2)}</pre>
                            )}
                            <SourceLinks sources={detail?.sources} onSource={source} />
                            {detail?.sourceLines ? (
                                <pre className="se-source-code" aria-label="Source code; selected definition highlighted">
                                    {detail.sourceLines.map((entry) => (
                                        <span key={entry.number} className={entry.selected ? 'se-source-line se-source-selected' : 'se-source-line'}>
                                            <span className="se-line-number">{entry.number}</span>{entry.text}{'\n'}
                                        </span>
                                    ))}
                                </pre>
                            ) : (
                                <pre>{detail?.text ?? JSON.stringify(detail?.value, null, 2)}</pre>
                            )}
                        </>
                    )}
                    {detail?.actions?.map((action, i) => (
                        <button type="button"
                            key={i}
                            onClick={() => {
                                closeDetail();
                                action.run();
                            }}>
                            {action.label}
                        </button>
                    ))}
                    {detail?.sections?.map(([label, value], i) => (
                        <Collapsible key={i} title={label}>
                            <pre>
                                {typeof value === 'string'
                                    ? value
                                    : JSON.stringify(value, null, 2)}
                            </pre>
                        </Collapsible>
                    ))}
                </Modal.Body>
            </Modal>
        </div>
    );
}
