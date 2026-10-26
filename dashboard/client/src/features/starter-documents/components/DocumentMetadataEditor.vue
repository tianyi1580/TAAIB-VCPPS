<script setup lang="ts">
import { ref, watch } from 'vue';
import type { AdminDocument,Visibility } from '../types';
const props=defineProps<{document:AdminDocument;busy:boolean;canPublish:boolean}>();
const emit=defineEmits<{save:[fields:{title:string;description:string;category:string;sortOrder:number;visibility:Visibility}];cancel:[]}>();
const title=ref('');const description=ref('');const category=ref('');const sortOrder=ref(0);const visibility=ref<Visibility>('admin-only');
const attempted=ref(false);
watch(()=>[props.document.id,props.document.updatedAt] as const,()=>{
  title.value=props.document.title;description.value=props.document.description;
  category.value=props.document.category;sortOrder.value=props.document.sortOrder;visibility.value=props.document.visibility;
  attempted.value=false;
},{immediate:true});
function submit(){attempted.value=true;if(!title.value.trim()||title.value.length>180)return;
  emit('save',{title:title.value,description:description.value,category:category.value,sortOrder:sortOrder.value,visibility:visibility.value});
}
</script>

<template>
  <form class="suc-form" aria-label="Edit document metadata" @submit.prevent="submit">
    <div class="suc-form-grid">
      <label class="suc-field suc-wide"><span>Document title <b aria-hidden="true">*</b></span>
        <input v-model="title" maxlength="180" required :disabled="busy" :aria-invalid="attempted&&!title.trim()" /></label>
      <label class="suc-field"><span>Category</span><input v-model="category" maxlength="80" :disabled="busy" placeholder="e.g., Operating Guide" /></label>
      <label class="suc-field"><span>Display order</span><input v-model.number="sortOrder" type="number" min="0" max="100000" step="1" :disabled="busy" /></label>
      <label class="suc-field suc-wide"><span>Description</span><textarea v-model="description" rows="3" maxlength="2000" :disabled="busy" /></label>
      <label class="suc-field suc-wide"><span>Document visibility</span>
        <select v-model="visibility" :disabled="busy||!canPublish">
          <option value="admin-only">Admin only</option>
          <option value="platform-authorized">Authorized platform users</option>
          <option value="public">Public visitors</option>
        </select>
        <small>Visibility and publication are separate. Public requires explicit publication and a ready active revision.</small>
      </label>
    </div>
    <div class="suc-form-actions"><button type="button" class="suc-secondary" :disabled="busy" @click="emit('cancel')">Cancel</button>
      <button type="submit" class="suc-primary" :disabled="busy||!title.trim()">{{ busy?'Saving…':'Save changes' }}</button></div>
  </form>
</template>

<style scoped>
.suc-form{padding:16px;background:#0b2331;border:1px solid #3c687f;border-radius:12px;color:#e9f4fa}.suc-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:13px}.suc-field{display:grid;gap:6px;font-size:12px;font-weight:700}.suc-field span b{color:#ffd476}.suc-wide{grid-column:1/-1}.suc-field input,.suc-field textarea,.suc-field select{width:100%;box-sizing:border-box;border:1px solid #466b7c;background:#081c2a;color:#f5f9fc;border-radius:8px;padding:10px;font:inherit;font-size:13px}.suc-field small{font-size:11px;line-height:1.5;color:#9fbccb;font-weight:400}.suc-form-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}.suc-form-actions button{padding:9px 16px;border-radius:8px;cursor:pointer;font-weight:800}.suc-primary{background:#f6c453;color:#071d28;border:1px solid #f6c453}.suc-secondary{color:#e5f4fb;border:1px solid #50748a;background:transparent}.suc-form-actions button:disabled{opacity:.55;cursor:not-allowed}input:focus-visible,select:focus-visible,textarea:focus-visible,button:focus-visible{outline:2px solid #42cfff;outline-offset:2px}@media(max-width:620px){.suc-form-grid{grid-template-columns:1fr}}
</style>
