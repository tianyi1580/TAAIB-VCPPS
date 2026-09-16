<script setup lang="ts">
import type { ValueBandSection } from '../schemas/landingSchemas';
import type { PropType } from 'vue';
import AdminField from './AdminField.vue';
import ImageEditor from './ImageEditor.vue';
const props=defineProps({modelValue:{type:Object as PropType<ValueBandSection>,required:true},assets:{type:Array as PropType<any[]>,default:()=>[]}});
const emit=defineEmits<{ 'update:modelValue':[ValueBandSection]; upload:[File] }>();
const patch=(partial:any)=>emit('update:modelValue',{...props.modelValue,content:{...props.modelValue.content,...partial}});
function patchConcept(i:number,partial:any){const concepts=props.modelValue.content.concepts.map((x,j)=>j===i?{...x,...partial}:x);patch({concepts});}
function addConcept(){patch({concepts:[...props.modelValue.content.concepts,{id:`concept-${Date.now()}`,iconKey:'lightbulb',label:'New\nConcept',enabled:true}]});}
function removeConcept(i:number){patch({concepts:props.modelValue.content.concepts.filter((_,j)=>j!==i)});}
</script>
<template>
  <AdminField label="Kicker" :model-value="modelValue.content.kicker" @update:model-value="patch({kicker:$event})" />
  <AdminField label="Title" :model-value="modelValue.content.title" @update:model-value="patch({title:$event})" />
  <AdminField label="Body" multiline :rows="4" :model-value="modelValue.content.body" @update:model-value="patch({body:$event})" />
  <div class="repeat-row"><div class="repeat-head"><strong>Value proposition concepts</strong><button @click="addConcept">Add</button></div><div v-for="(item,i) in modelValue.content.concepts" :key="item.id" class="repeat-row"><div class="two-col"><AdminField label="Label" multiline :rows="2" :model-value="item.label" @update:model-value="patchConcept(i,{label:$event})" /><AdminField label="Icon key" :model-value="item.iconKey" @update:model-value="patchConcept(i,{iconKey:$event})" /></div><div class="repeat-head"><label><input type="checkbox" :checked="item.enabled" @change="patchConcept(i,{enabled:($event.target as HTMLInputElement).checked})" /> Enabled</label><button class="danger" @click="removeConcept(i)">Remove</button></div></div></div>
  <div class="two-col"><div class="repeat-row"><strong>Left callout</strong><div v-for="(line,i) in modelValue.content.leftCallout" :key="i" class="field" style="margin-top:6px"><input :value="line" @input="{const a=[...modelValue.content.leftCallout];a[i]=($event.target as HTMLInputElement).value;patch({leftCallout:a})}" /></div></div><div class="repeat-row"><strong>Right callout</strong><div v-for="(line,i) in modelValue.content.rightCallout" :key="i" class="field" style="margin-top:6px"><input :value="line" @input="{const a=[...modelValue.content.rightCallout];a[i]=($event.target as HTMLInputElement).value;patch({rightCallout:a})}" /></div></div></div>
  <ImageEditor :model-value="modelValue.content.backgroundImage" :assets="assets" @update:model-value="patch({backgroundImage:$event})" @upload="emit('upload',$event)" />
</template>
