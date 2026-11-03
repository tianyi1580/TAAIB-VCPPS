<script setup lang="ts">
import { provideBackupAdminHost, type BackupAdminHost } from './host/bridge'
import BackupAdminModule from './components/BackupAdminModule.vue'
const props = defineProps<{ host: BackupAdminHost }>()
provideBackupAdminHost(props.host)
</script>
<template><BackupAdminModule/></template>
