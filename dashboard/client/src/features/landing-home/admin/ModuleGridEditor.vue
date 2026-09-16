<script setup lang="ts">
import type { ModuleGridSection } from '../schemas/landingSchemas';
import type { PropType } from 'vue';
import AdminField from './AdminField.vue';
import ImageEditor from './ImageEditor.vue';
const props=defineProps({modelValue:{type:Object as PropType<ModuleGridSection>,required:true},assets:{type:Array as PropType<any[]>,default:()=>[]}});
const emit=defineEmits<{ 'update:modelValue':[ModuleGridSection]; upload:[File] }>();
const patch=(partial:any)=>emit('update:modelValue',{...props.modelValue,content:{...props.modelValue.content,...partial}});
function patchCard(index:number,partial:any){ const cards=props.modelValue.content.cards.map((x,i)=>i===index?{...x,...partial}:x); patch({cards}); }
function move(index:number,delta:number){ const cards=[...props.modelValue.content.cards]; const next=index+delta; if(next<0||next>=cards.length)return; [cards[index],cards[next]]=[cards[next],cards[index]]; cards.forEach((c,i)=>c.order=(i+1)*10); patch({cards}); }
function add(){ patch({cards:[...props.modelValue.content.cards,{id:`module-${Date.now()}`,title:'New Module',description:'Describe the relevance of this module.',image:{src:'/media/seed/icon-databases.png',alt:'Module icon',focalX:50,focalY:50},action:{label:'Open module',href:'',mode:'none',enabled:true},accent:'#f6a300',enabled:true,order:(props.modelValue.content.cards.length+1)*10}]}); }
function remove(index:number){ patch({cards:props.modelValue.content.cards.filter((_,i)=>i!==index)}); }
</script>
<template>
  <div class="two-col"><div class="field"><label>Desktop columns</label><input type="number" min="1" max="6" :value="modelValue.content.columnsDesktop" @input="patch({columnsDesktop:Number(($event.target as HTMLInputElement).value)})" /></div><div></div></div>
  <div class="repeat-head"><strong>Module cards</strong><button type="button" @click="add">Add module</button></div>
  <div v-for="(card,i) in modelValue.content.cards" :key="card.id" class="repeat-row">
    <div class="repeat-head"><strong>{{ i+1 }} · {{ card.title.replace(/\n/g,' ') }}</strong><div class="mini-actions"><button @click="move(i,-1)" :disabled="i===0">↑</button><button @click="move(i,1)" :disabled="i===modelValue.content.cards.length-1">↓</button><button class="danger" @click="remove(i)">Remove</button></div></div>
    <div class="two-col"><AdminField label="Title" multiline :rows="2" :model-value="card.title" @update:model-value="patchCard(i,{title:$event})" /><AdminField label="Accent" :model-value="card.accent" @update:model-value="patchCard(i,{accent:$event})" /></div>
    <AdminField label="Description" multiline :rows="3" :model-value="card.description" @update:model-value="patchCard(i,{description:$event})" />
    <ImageEditor :model-value="card.image" :assets="assets" @update:model-value="patchCard(i,{image:$event})" @upload="emit('upload',$event)" />
    <div class="two-col"><AdminField label="Action label" :model-value="card.action.label" @update:model-value="patchCard(i,{action:{...card.action,label:$event}})" /><AdminField label="Route / URL" :model-value="card.action.href" @update:model-value="patchCard(i,{action:{...card.action,href:$event}})" /></div>
    <div class="two-col"><div class="field"><label>Action mode</label><select :value="card.action.mode" @change="patchCard(i,{action:{...card.action,mode:($event.target as HTMLSelectElement).value}})"><option value="none">none</option><option value="anchor">anchor</option><option value="internal">internal</option><option value="external">external</option></select></div><label style="align-self:center"><input type="checkbox" :checked="card.enabled" @change="patchCard(i,{enabled:($event.target as HTMLInputElement).checked})" /> Card enabled</label></div>
  </div>
</template>
