import axios from 'axios';
import keycloak from '../../../auth/keycloak';

const BASE = '/api/subscription';

function auth() {
  return { headers: { Authorization: `Bearer ${keycloak.token}`, 'Content-Type': 'application/json' } };
}

async function request(config) {
  try {
    const response = await axios(config);
    return response.data;
  } catch (err) {
    const body = err?.response?.data;
    const error = new Error(body?.message || err.message || 'Request failed');
    error.status = err?.response?.status || 500;
    error.code = body?.error;
    error.payload = body;
    throw error;
  }
}

export const contentApi = {
  getNavigation() {
    return request({
      url: `${BASE}/public/platform-content/navigation`,
      method: 'GET',
    }).then((data) => ({
      version: data.version,
      navigation: data.navigation,
    }));
  },
  getPage(slug) {
    return request({
      url: `${BASE}/public/platform-content/pages/${encodeURIComponent(slug)}`,
      method: 'GET',
    }).then((data) => ({
      version: data.version,
      brand: data.brand,
      page: data.page,
    }));
  },
  getPublishedIndustryExplorer() {
    return request({
      url: `${BASE}/public/platform-content/industry-explorer`,
      method: 'GET',
    }).then((data) => ({
      version: data.version,
      industryExplorer: data.industryExplorer,
    }));
  },
  getAdminBundle() {
    return request({
      url: `${BASE}/admin/platform-content`,
      method: 'GET',
      ...auth(),
    }).then((data) => ({
      publishedVersion: data.publishedVersion,
      draftVersion: data.draftVersion,
      published: data.published,
      draft: data.draft,
      audit: data.audit || [],
    }));
  },
  saveDraftPage(slug, page, expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/pages/${encodeURIComponent(slug)}/draft`,
      method: 'PUT',
      data: { page, expectedDraftVersion },
      ...auth(),
    });
  },
  publishPage(slug, expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/pages/${encodeURIComponent(slug)}/publish`,
      method: 'POST',
      data: { expectedDraftVersion },
      ...auth(),
    });
  },
  revertPage(slug, expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/pages/${encodeURIComponent(slug)}/revert`,
      method: 'POST',
      data: { expectedDraftVersion },
      ...auth(),
    });
  },
  saveDraftNavigation(navigation, expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/navigation/draft`,
      method: 'PUT',
      data: { navigation, expectedDraftVersion },
      ...auth(),
    });
  },
  publishNavigation(expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/navigation/publish`,
      method: 'POST',
      data: { expectedDraftVersion },
      ...auth(),
    });
  },
  revertNavigation(expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/navigation/revert`,
      method: 'POST',
      data: { expectedDraftVersion },
      ...auth(),
    });
  },
  saveDraftIndustryExplorer(industryExplorer, expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/industry-explorer/draft`,
      method: 'PUT',
      data: { industryExplorer, expectedDraftVersion },
      ...auth(),
    });
  },
  publishIndustryExplorer(expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/industry-explorer/publish`,
      method: 'POST',
      data: { expectedDraftVersion },
      ...auth(),
    });
  },
  revertIndustryExplorer(expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/industry-explorer/revert`,
      method: 'POST',
      data: { expectedDraftVersion },
      ...auth(),
    });
  },
  saveDraftBrand(brand, expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/brand/draft`,
      method: 'PUT',
      data: { brand, expectedDraftVersion },
      ...auth(),
    });
  },
  publishBrand(expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/brand/publish`,
      method: 'POST',
      data: { expectedDraftVersion },
      ...auth(),
    });
  },
  revertBrand(expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/brand/revert`,
      method: 'POST',
      data: { expectedDraftVersion },
      ...auth(),
    });
  },
  publishAll(expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/publish-all`,
      method: 'POST',
      data: { expectedDraftVersion },
      ...auth(),
    });
  },
  resetDraftToSeed(expectedDraftVersion) {
    return request({
      url: `${BASE}/admin/platform-content/draft/reset-to-seed`,
      method: 'POST',
      data: { expectedDraftVersion },
      ...auth(),
    });
  },
};
