import { defineStore } from 'pinia';
import type { LandingPage } from '../schemas/landingSchemas';
import { contentApi } from '../services/contentApi';

export const useLandingStore = defineStore('landing', {
  state: () => ({
    page: null as LandingPage | null,
    loading: false,
    error: '' as string,
    revision: 0,
  }),
  actions: {
    async load() {
      this.loading = true; this.error = '';
      try {
        const envelope = await contentApi.getPublished();
        if (!envelope.page) throw new Error('Home landing content is unavailable.');
        this.page = envelope.page;
        this.revision = envelope.revision;
      } catch (e) {
        this.error = e instanceof Error ? e.message : 'Unable to load landing page.';
      } finally { this.loading = false; }
    },
  },
});
