<template>
  <fieldset :disabled="disabled" class="navigation-editor border-0 p-0 m-0 min-w-0">
    <div class="admin-section-heading">
      <div>
        <span class="admin-kicker">Sidebar contribution</span>
        <h2>Business Operating Layer + Smart Manufacturing</h2>
        <p>Edit user-facing labels, ordering, icons, expansion behavior, routes, and visibility. Keep sidebar group labels short (for example, “Business Layer”). Stable technical IDs remain unchanged.</p>
      </div>
    </div>

    <article v-for="item in navigation" :key="item.id" class="admin-nav-editor-item">
      <div class="admin-form-grid three-col">
        <label>
          <span>Label</span>
          <input v-model.trim="item.label" type="text" maxlength="100" />
        </label>
        <label>
          <span>Icon</span>
          <select v-model="item.iconKey">
            <option v-for="icon in iconOptions" :key="icon" :value="icon">{{ icon }}</option>
          </select>
        </label>
        <label>
          <span>Order</span>
          <input v-model.number="item.order" type="number" min="0" max="999" />
        </label>
        <label class="admin-toggle-field">
          <input v-model="item.enabled" type="checkbox" />
          <span>Visible</span>
        </label>
        <label v-if="item.type === 'group'" class="admin-toggle-field">
          <input v-model="item.defaultExpanded" type="checkbox" />
          <span>Expanded by default</span>
        </label>
        <label v-if="item.type === 'item'" class="span-two">
          <span>Route</span>
          <input v-model.trim="item.route" type="text" />
        </label>
      </div>

      <div v-if="item.type === 'group'" class="admin-nav-children">
        <h3>Submenus</h3>
        <div v-for="child in item.children" :key="child.id" class="admin-nav-child-row">
          <label>
            <span>Label</span>
            <input v-model.trim="child.label" type="text" maxlength="100" />
          </label>
          <label>
            <span>Icon</span>
            <select v-model="child.iconKey">
              <option v-for="icon in iconOptions" :key="icon" :value="icon">{{ icon }}</option>
            </select>
          </label>
          <label>
            <span>Route</span>
            <input v-model.trim="child.route" type="text" />
          </label>
          <label>
            <span>Order</span>
            <input v-model.number="child.order" type="number" min="0" max="999" />
          </label>
          <label class="admin-toggle-field">
            <input v-model="child.enabled" type="checkbox" />
            <span>Visible</span>
          </label>
        </div>
      </div>
    </article>
  </fieldset>
</template>

<script setup>
import { ICON_OPTIONS } from '../../../components/iconRegistry.js';

defineProps({
  disabled: { type: Boolean, default: false },
});

const navigation = defineModel({ type: Array, required: true });
const iconOptions = ICON_OPTIONS;
</script>
