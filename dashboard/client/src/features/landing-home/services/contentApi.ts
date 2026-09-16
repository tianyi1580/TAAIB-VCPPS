import axios, { type AxiosRequestConfig } from 'axios';
import keycloak from '../../../auth/keycloak';
import type { LandingPage, PageEnvelope } from '../schemas/landingSchemas';

const BASE = '/api/subscription';

function auth() {
  return { headers: { Authorization: `Bearer ${keycloak.token}`, 'Content-Type': 'application/json' } };
}

async function request<T>(config: AxiosRequestConfig): Promise<T> {
  try {
    const response = await axios(config);
    return response.data as T;
  } catch (err: unknown) {
    const axiosErr = err as { response?: { data?: { message?: string; error?: string }; status?: number }; message?: string };
    const body = axiosErr?.response?.data;
    const error = new Error(body?.message || axiosErr.message || 'Request failed') as Error & {
      status?: number;
      code?: string;
      payload?: unknown;
    };
    error.status = axiosErr?.response?.status || 500;
    error.code = body?.error;
    error.payload = body;
    throw error;
  }
}

type ApiEnvelope = PageEnvelope & { status?: boolean; assets?: { name: string; url: string; folder: string }[]; asset?: { name: string; url: string; folder: string } };

export const contentApi = {
  mediaUrl(src: string): string {
    if (!src) return '';
    if (/^https?:\/\//i.test(src) || src.startsWith('data:')) return src;
    return src.startsWith('/') ? src : `/${src}`;
  },
  getPublished(): Promise<PageEnvelope> {
    return request<ApiEnvelope>({
      url: `${BASE}/public/landing-home`,
      method: 'GET',
    }).then((data) => ({
      revision: data.revision,
      page: data.page,
      publishedAt: data.publishedAt,
    }));
  },
  getAdmin(): Promise<PageEnvelope> {
    return request<ApiEnvelope>({
      url: `${BASE}/admin/landing-home`,
      method: 'GET',
      ...auth(),
    }).then((data) => ({
      revision: data.revision,
      draft: data.draft,
      published: data.published,
      publishedAt: data.publishedAt,
    }));
  },
  saveDraft(page: LandingPage, expectedRevision: number): Promise<PageEnvelope> {
    return request<ApiEnvelope>({
      url: `${BASE}/admin/landing-home/draft`,
      method: 'PUT',
      data: { page, expectedRevision },
      ...auth(),
    }).then((data) => ({
      revision: data.revision,
      draft: data.draft,
      published: data.published,
    }));
  },
  publish(expectedRevision: number): Promise<PageEnvelope> {
    return request<ApiEnvelope>({
      url: `${BASE}/admin/landing-home/publish`,
      method: 'POST',
      data: { expectedRevision },
      ...auth(),
    }).then((data) => ({
      revision: data.revision,
      draft: data.draft,
      published: data.published,
    }));
  },
  resetDraft(): Promise<PageEnvelope> {
    return request<ApiEnvelope>({
      url: `${BASE}/admin/landing-home/reset-draft`,
      method: 'POST',
      data: {},
      ...auth(),
    }).then((data) => ({
      revision: data.revision,
      draft: data.draft,
      published: data.published,
    }));
  },
  listAssets(): Promise<{ assets: { name: string; url: string; folder: string }[] }> {
    return request<ApiEnvelope>({
      url: `${BASE}/admin/landing-home/assets`,
      method: 'GET',
      ...auth(),
    }).then((data) => ({ assets: data.assets || [] }));
  },
  async uploadAsset(file: File): Promise<{ asset: { name: string; url: string; folder: string } }> {
    const form = new FormData();
    form.append('file', file);
    const response = await axios.post(`${BASE}/admin/landing-home/assets`, form, {
      headers: {
        Authorization: `Bearer ${keycloak.token}`,
      },
    });
    return response.data;
  },
};
