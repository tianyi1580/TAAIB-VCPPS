import { ref, watch, onMounted } from 'vue';
import { contentApi } from '../services/apiClient.js';

export function usePageContent(slugRef) {
  const loading = ref(true);
  const error = ref('');
  const page = ref(null);
  const brand = ref(null);
  const version = ref(null);

  async function load() {
    loading.value = true;
    error.value = '';
    try {
      const slug = typeof slugRef === 'function' ? slugRef() : slugRef.value ?? slugRef;
      const response = await contentApi.getPage(slug);
      page.value = response.page;
      brand.value = response.brand;
      version.value = response.version;
    } catch (err) {
      error.value = err.message || 'Unable to load page content.';
    } finally {
      loading.value = false;
    }
  }

  onMounted(load);
  if (slugRef && typeof slugRef === 'object' && 'value' in slugRef) watch(slugRef, load);

  return { loading, error, page, brand, version, reload: load };
}
