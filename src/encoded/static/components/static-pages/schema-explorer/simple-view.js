import { abstractTypes } from './domains';

// The simple view reads the model through concrete types only. Abstract collections are left out; a subtype's copy
// of an inherited reference is already in the model, so dropping the abstract type's own edges loses nothing. A
// reference whose declared target is abstract is drawn to each concrete subtype of that target and marked
// `inferred`: the schema allows any of them, which says nothing about which ones the data actually uses.
export function simpleIndex(index) {
    const concrete = index.models.filter((model) => !abstractTypes.has(model.name));
    const subtypes = new Map();
    for (const name of abstractTypes)
        subtypes.set(name, concrete.filter((model) => model.bases?.some((base) => base.name === name)).map((model) => model.name));
    const edges = [];
    for (const edge of index.edges) {
        if (abstractTypes.has(edge.from)) continue;
        if (!abstractTypes.has(edge.to)) { edges.push(edge); continue; }
        for (const to of subtypes.get(edge.to) || [])
            edges.push({ ...edge, to, inferred: true, declaredTarget: edge.to });
    }
    return { ...index, models: concrete, edges };
}

export const isInferred = (group) => !!group.edges?.length && group.edges.every((edge) => edge.inferred);
