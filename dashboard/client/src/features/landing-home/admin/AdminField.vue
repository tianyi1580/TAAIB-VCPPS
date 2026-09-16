<script setup lang="ts">
withDefaults(defineProps<{ label: string; hint?: string; multiline?: boolean; rows?: number; modelValue: string | number }>(), { multiline: false, rows: 3, hint: '' });
const emit = defineEmits<{ 'update:modelValue': [value: string | number] }>();
</script>
<template>
  <div class="field">
    <label>{{ label }}</label>
    <textarea v-if="multiline" :rows="rows" :value="modelValue" @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)" />
    <input v-else :value="modelValue" @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)" />
    <small v-if="hint" style="color:#8198aa">{{ hint }}</small>
  </div>
</template>
