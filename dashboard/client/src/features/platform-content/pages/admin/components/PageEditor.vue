<template>
  <fieldset :disabled="disabled" class="page-editor border-0 p-0 m-0 min-w-0">
    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Page header</span>
          <h2>Identity and message</h2>
        </div>
      </div>

      <div class="admin-form-grid two-col">
        <label class="span-two">
          <span>Title</span>
          <input v-model.trim="page.title" type="text" maxlength="180" />
        </label>
        <label class="span-two">
          <span>Subtitle</span>
          <textarea v-model.trim="page.subtitle" rows="2" maxlength="320"></textarea>
        </label>
        <label>
          <span>Header micro-slogan</span>
          <input v-model.trim="page.headerMicroSlogan" type="text" maxlength="120" />
        </label>
        <label>
          <span>Maximum content width (px)</span>
          <input v-model.number="page.layout.maxWidthPx" type="number" min="960" max="2400" />
        </label>
        <label>
          <span>Desktop columns</span>
          <select v-model.number="page.layout.columns">
            <option :value="2">2</option>
            <option :value="3">3</option>
            <option :value="4">4</option>
          </select>
        </label>
        <label class="admin-toggle-field">
          <input v-model="page.layout.centerLastRow" type="checkbox" />
          <span>Center incomplete final row</span>
        </label>
      </div>

      <div class="admin-repeat-list compact">
        <div v-for="(_line, index) in page.headerSloganLines" :key="index" class="admin-repeat-row">
          <label>
            <span>Slogan line {{ index + 1 }}</span>
            <input v-model.trim="page.headerSloganLines[index]" type="text" maxlength="90" />
          </label>
          <button type="button" class="icon-only danger" title="Remove slogan line" @click="page.headerSloganLines.splice(index, 1)"><Trash2 :size="15" /></button>
        </div>
        <button v-if="page.headerSloganLines.length < 8" type="button" class="admin-secondary-button" @click="page.headerSloganLines.push('New slogan line')">
          <Plus :size="15" /> Add slogan line
        </button>
      </div>
    </section>

    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Module containers</span>
          <h2>Cards shown on the page</h2>
          <p>Every visible container is data-driven. Titles, descriptions, icons, accent tones, visibility, and order can be changed here.</p>
        </div>
        <button type="button" class="admin-primary-button" @click="addCard"><Plus :size="16" /> Add container</button>
      </div>

      <div class="admin-card-editor-list">
        <CardEditor
          v-for="(card, index) in page.cards"
          :key="card.id"
          :card="card"
          :index="index"
          :count="page.cards.length"
          :icon-options="iconOptions"
          @move-up="moveCard(index, -1)"
          @move-down="moveCard(index, 1)"
          @delete="removeCard(index)"
        />
      </div>
    </section>

    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Industrial AI summary</span>
          <h2>Bottom message container</h2>
        </div>
      </div>

      <div class="admin-form-grid two-col">
        <label class="span-two">
          <span>Summary title</span>
          <input v-model.trim="page.summary.title" type="text" maxlength="180" />
        </label>
        <label>
          <span>Summary icon source</span>
          <select v-model="page.summary.iconSource">
            <option value="asset">Design guide PNG</option>
            <option value="vector">Lucide vector</option>
          </select>
        </label>
        <label v-if="page.summary.iconSource === 'vector'">
          <span>Lucide icon</span>
          <select v-model="page.summary.iconKey">
            <option v-for="icon in iconOptions" :key="icon" :value="icon">{{ icon }}</option>
          </select>
        </label>
        <label v-else class="span-two">
          <span>PNG asset path</span>
          <input
            v-model.trim="page.summary.iconAsset"
            type="text"
            maxlength="240"
            placeholder="/content-icons/erp-summary.png"
          />
          <small>Seeded design-guide crops live under /content-icons/</small>
        </label>
        <label class="span-two">
          <span>Summary body</span>
          <textarea v-model.trim="page.summary.body" rows="6" maxlength="1600"></textarea>
        </label>
      </div>
    </section>

    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Destination button</span>
          <h2>Action wiring</h2>
          <p>ERP and ISG are external sites and intentionally perform their own login. Smart Manufacturing points to an internal route. No authentication tokens are forwarded by this component.</p>
        </div>
      </div>

      <div class="admin-form-grid two-col">
        <label>
          <span>Button label</span>
          <input v-model.trim="page.cta.label" type="text" maxlength="80" />
        </label>
        <label>
          <span>Destination type</span>
          <select v-model="page.cta.kind">
            <option value="external">External HTTPS site</option>
            <option value="internal">Internal Vue route</option>
          </select>
        </label>
        <label class="span-two">
          <span>{{ page.cta.kind === 'external' ? 'HTTPS URL' : 'Internal route' }}</span>
          <input
            v-model.trim="page.cta.target"
            type="text"
            :placeholder="page.cta.kind === 'external' ? 'https://...' : '/smart-manufacturing/workspace'"
          />
          <small>Seeded blank by design because the deployment-specific destination was not supplied. A blank target leaves the button visible but disabled.</small>
        </label>
        <div class="span-two admin-toggle-row">
          <label class="admin-toggle-field">
            <input v-model="page.cta.enabled" type="checkbox" />
            <span>Button visible</span>
          </label>
          <label class="admin-toggle-field" :class="{ 'is-disabled': page.cta.kind !== 'external' }">
            <input v-model="page.cta.openInNewTab" type="checkbox" :disabled="page.cta.kind !== 'external'" />
            <span>Open external site in new tab</span>
          </label>
          <label class="admin-toggle-field" :class="{ 'is-disabled': page.cta.kind !== 'external' }">
            <input v-model="page.cta.requiresSeparateLogin" type="checkbox" :disabled="page.cta.kind !== 'external'" />
            <span>Show separate-login note</span>
          </label>
        </div>
      </div>
    </section>

    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Footer</span>
          <h2>Controlled page identity</h2>
        </div>
      </div>
      <div class="admin-form-grid two-col">
        <label>
          <span>Owner text</span>
          <input v-model.trim="page.footer.ownerText" type="text" maxlength="140" />
        </label>
        <label>
          <span>Version / area text</span>
          <input v-model.trim="page.footer.versionText" type="text" maxlength="120" />
        </label>
        <label class="span-two">
          <span>Footer slogan</span>
          <input v-model.trim="page.footer.sloganText" type="text" maxlength="160" />
        </label>
      </div>
    </section>

    <section class="admin-editor-section">
      <div class="admin-section-heading">
        <div>
          <span class="admin-kicker">Theme</span>
          <h2>Page color tokens</h2>
          <p>These values are scoped CSS custom properties; developers can also change the global defaults in styles/tokens.css.</p>
        </div>
      </div>
      <div class="admin-color-grid">
        <label v-for="key in themeKeys" :key="key">
          <span>{{ labelize(key) }}</span>
          <div class="admin-color-control">
            <input v-model="page.theme[key]" type="color" />
            <input v-model.trim="page.theme[key]" type="text" maxlength="7" />
          </div>
        </label>
      </div>
    </section>
  </fieldset>
</template>

<script setup>
import { Plus, Trash2 } from 'lucide-vue-next';
import { ICON_OPTIONS } from '../../../components/iconRegistry.js';
import CardEditor from './CardEditor.vue';

defineProps({
  disabled: { type: Boolean, default: false },
});

const page = defineModel({ type: Object, required: true });
const iconOptions = ICON_OPTIONS;
const themeKeys = ['primary', 'secondary', 'accent', 'surface', 'surfaceAlt', 'border', 'text', 'muted'];

function labelize(value) {
  return value.replace(/([A-Z])/g, ' $1').replace(/^./, (m) => m.toUpperCase());
}

function normalizeOrders() {
  page.value.cards.forEach((card, index) => { card.order = index + 1; });
}

function moveCard(index, delta) {
  const target = index + delta;
  if (target < 0 || target >= page.value.cards.length) return;
  const [card] = page.value.cards.splice(index, 1);
  page.value.cards.splice(target, 0, card);
  normalizeOrders();
}

function removeCard(index) {
  if (!window.confirm('Delete this container from the draft?')) return;
  page.value.cards.splice(index, 1);
  normalizeOrders();
}

function addCard() {
  const id = `container-${crypto.randomUUID().slice(0, 8)}`;
  page.value.cards.push({
    id,
    title: 'New container',
    body: 'Describe the relevance of this capability to the vCPPS.',
    iconSource: 'vector',
    iconKey: 'Box',
    iconAsset: '',
    tone: 'blue',
    order: page.value.cards.length + 1,
    enabled: true
  });
}
</script>
