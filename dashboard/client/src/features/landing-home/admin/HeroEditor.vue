<script setup lang="ts">
import type { HeroSection } from '../schemas/landingSchemas';
import type { PropType } from 'vue';
import AdminField from './AdminField.vue';
import ImageEditor from './ImageEditor.vue';

const props = defineProps({ modelValue:{type:Object as PropType<HeroSection>,required:true}, assets:{type:Array as PropType<any[]>,default:()=>[]} });
const emit=defineEmits<{ 'update:modelValue':[HeroSection]; upload:[File] }>();
const patch=(partial:any)=>emit('update:modelValue',{...props.modelValue,content:{...props.modelValue.content,...partial}});
function patchBadge(index:number, partial:any){ const badges=props.modelValue.content.badges.map((x,i)=>i===index?{...x,...partial}:x); patch({badges}); }
function addBadge(){ patch({badges:[...props.modelValue.content.badges,{id:`badge-${Date.now()}`,iconKey:'settings',label:'NEW\nBADGE',enabled:true}]}); }
function removeBadge(index:number){ patch({badges:props.modelValue.content.badges.filter((_,i)=>i!==index)}); }
</script>
<template>
  <AdminField label="Title prefix" :model-value="modelValue.content.titlePrefix" @update:model-value="patch({titlePrefix:$event})" />
  <AdminField label="Title accent" :model-value="modelValue.content.titleAccent" @update:model-value="patch({titleAccent:$event})" />
  <AdminField label="Subtitle" :model-value="modelValue.content.subtitle" @update:model-value="patch({subtitle:$event})" />
  <AdminField label="Body" multiline :rows="3" :model-value="modelValue.content.body" @update:model-value="patch({body:$event})" />
  <ImageEditor :model-value="modelValue.content.image" :assets="assets" @update:model-value="patch({image:$event})" @upload="emit('upload',$event)" />
  <div class="repeat-row"><div class="repeat-head"><strong>Top-right tagline</strong></div><div v-for="(line,i) in modelValue.content.topRightTagline" :key="i" class="field"><input :value="line" @input="{const a=[...modelValue.content.topRightTagline];a[i]=($event.target as HTMLInputElement).value;patch({topRightTagline:a})}" /></div></div>
  <div class="repeat-row"><div class="repeat-head"><strong>Hero badges</strong><button type="button" @click="addBadge">Add</button></div><div v-for="(badge,i) in modelValue.content.badges" :key="badge.id" class="repeat-row"><div class="two-col"><div class="field"><label>Label</label><textarea rows="2" :value="badge.label" @input="patchBadge(i,{label:($event.target as HTMLTextAreaElement).value})" /></div><div class="field"><label>Icon key</label><input :value="badge.iconKey" @input="patchBadge(i,{iconKey:($event.target as HTMLInputElement).value})" /></div></div><div class="repeat-head"><label><input type="checkbox" :checked="badge.enabled" @change="patchBadge(i,{enabled:($event.target as HTMLInputElement).checked})" /> Enabled</label><button class="danger" type="button" @click="removeBadge(i)">Remove</button></div></div></div>
</template>
