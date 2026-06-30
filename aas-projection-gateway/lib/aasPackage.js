/**
 * Resolve the AAS package from an inbound simulation save body.
 * Vue sends the same shape as savesimulation: { metadata: { assetAdministrationShells, submodels, ... } }
 */
function extractAasPackage(payload) {
    if (!payload || typeof payload !== 'object') {
        throw new Error('Payload must be a JSON object');
    }

    const candidate = payload.metadata || payload.aasPackage || payload;
    if (candidate?.assetAdministrationShells || candidate?.submodels) {
        return candidate;
    }

    throw new Error('Payload missing metadata.assetAdministrationShells / submodels (expected savesimulation shape)');
}

function listProcessAreaIds(aasPackage) {
    const ids = new Set();
    const paSubmodel = (aasPackage.submodels || []).find((sm) => sm?.idShort === 'ProcessAreas');
    for (const elem of paSubmodel?.submodelElements || []) {
        if (elem?.idShort) ids.add(String(elem.idShort));
    }
    return [...ids].sort();
}

module.exports = {
    extractAasPackage,
    listProcessAreaIds,
};
