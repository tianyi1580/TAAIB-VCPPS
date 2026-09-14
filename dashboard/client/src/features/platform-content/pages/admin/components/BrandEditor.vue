<template>
  <fieldset class="admin-editor-section" :disabled="disabled">
    <div class="admin-section-heading">
      <div>
        <span class="admin-kicker">Global identity</span>
        <h2>Platform brand</h2>
        <p>Logo and tagline appear on ERP, ISG, and Smart Manufacturing landing pages.</p>
      </div>
    </div>

    <div class="admin-brand-preview">
      <img v-if="brand.logoUrl" :src="brand.logoUrl" alt="" class="admin-brand-preview-logo" />
      <div v-else class="admin-brand-preview-fallback">{{ brand.name || 'Tiemac' }}</div>
      <div>
        <strong>{{ brand.name || 'Tiemac' }}</strong>
        <span v-if="brand.tagline">{{ brand.tagline }}</span>
      </div>
    </div>

    <div class="admin-form-grid two-col">
      <label>
        <span>Brand name</span>
        <input v-model.trim="brand.name" type="text" maxlength="100" />
      </label>
      <label>
        <span>Owner text</span>
        <input v-model.trim="brand.ownerText" type="text" maxlength="140" />
      </label>
      <label class="span-two">
        <span>Tagline</span>
        <input v-model.trim="brand.tagline" type="text" maxlength="160" />
      </label>
      <label class="span-two">
        <span>Logo asset path</span>
        <input
          v-model.trim="brand.logoUrl"
          type="text"
          maxlength="240"
          placeholder="/branding/tiemac-header-logo.png"
        />
        <small>Seeded logos live under /branding/</small>
      </label>
    </div>
  </fieldset>
</template>

<script setup>
defineProps({
  disabled: { type: Boolean, default: false },
});

const brand = defineModel({ type: Object, required: true });
</script>

<style scoped>
.admin-brand-preview {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
  padding: 12px;
  border: 1px solid rgb(75 85 99);
  border-radius: 0.5rem;
  background: rgb(17 24 39 / 0.5);
}

.admin-brand-preview-logo {
  width: 52px;
  height: 52px;
  object-fit: contain;
  border-radius: 6px;
  background: white;
}

.admin-brand-preview-fallback {
  width: 52px;
  height: 52px;
  display: grid;
  place-items: center;
  border-radius: 6px;
  background: rgb(55 65 81);
  color: #ecbe41;
  font-size: 0.75rem;
  font-weight: 700;
}

.admin-brand-preview strong {
  display: block;
  color: rgb(243 244 246);
  font-size: 0.95rem;
}

.admin-brand-preview span {
  display: block;
  color: rgb(156 163 175);
  font-size: 0.75rem;
}
</style>
