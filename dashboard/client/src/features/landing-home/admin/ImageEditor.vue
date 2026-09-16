<script setup lang="ts">
import { computed } from 'vue';
import type { PropType } from 'vue';
import { contentApi } from '../services/contentApi';
import DynamicIcon from '../components/DynamicIcon.vue';

type Asset = { src: string; alt: string; focalX: number; focalY: number };
const props = defineProps({ modelValue: { type: Object as PropType<Asset>, required: true }, assets: { type: Array as PropType<{name:string;url:string;folder:string}[]>, default: () => [] } });
const emit = defineEmits<{ 'update:modelValue': [value: Asset]; upload: [file: File] }>();
const value = computed({ get: () => props.modelValue, set: v => emit('update:modelValue', v) });
function patch(partial: Partial<Asset>) { value.value = { ...value.value, ...partial }; }
function pick(e: Event) { const file=(e.target as HTMLInputElement).files?.[0]; if(file) emit('upload', file); }
</script>
<template>
  <div class="repeat-row">
    <div class="repeat-head"><strong>Image asset</strong></div>
    <img :src="contentApi.mediaUrl(value.src)" :alt="value.alt" style="width:100%;max-height:160px;object-fit:cover;border-radius:8px;background:#0f2a3e" />
    <div class="field" style="margin-top:9px"><label>Asset URL</label><input :value="value.src" @input="patch({src:($event.target as HTMLInputElement).value})" /></div>
    <div class="field"><label>Alt text</label><input :value="value.alt" @input="patch({alt:($event.target as HTMLInputElement).value})" /></div>
    <div class="two-col">
      <div class="field"><label>Focal X %</label><input type="number" min="0" max="100" :value="value.focalX" @input="patch({focalX:Number(($event.target as HTMLInputElement).value)})" /></div>
      <div class="field"><label>Focal Y %</label><input type="number" min="0" max="100" :value="value.focalY" @input="patch({focalY:Number(($event.target as HTMLInputElement).value)})" /></div>
    </div>
    <div class="field"><label>Choose existing asset</label><select :value="value.src" @change="patch({src:($event.target as HTMLSelectElement).value})"><option :value="value.src">Current</option><option v-for="asset in assets" :key="asset.url" :value="asset.url">{{ asset.folder }}/{{ asset.name }}</option></select></div>
    <label style="display:inline-flex;gap:7px;align-items:center;border:1px solid #35516a;padding:8px 10px;border-radius:8px;cursor:pointer"><DynamicIcon name="upload" :size="15" /> Upload replacement<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden @change="pick" /></label>
  </div>
</template>
