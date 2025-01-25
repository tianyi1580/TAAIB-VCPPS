<template>
  <div>
    <div v-if="!loading">
      <iframe
          :src="dockerUiUrl"
          width="100%"
          height="630"
          frameborder="0"
          @load="loading = false"
      ></iframe>
    </div>
    <div v-else>
      <div class="loading-spinner"></div>
    </div>
  </div>
</template>

<script lang="ts">
export default {
  data() {
    return {
      dockerUiUrl: window.location.protocol +"//"+ window.location.hostname + "/iframe/",
      loading: true
    };
  },
  mounted() {
    this.checkUrlAccess();
  },
  methods: {
    checkUrlAccess() {


      console.log('Domain Name:', window.location.protocol +"//"+ window.location.hostname + "/iframe/");

      const iframe = document.createElement('iframe');
      iframe.src = window.location.protocol +"//"+ window.location.hostname + "/iframe/";
      iframe.onload = () => {
        this.loading = false;
      };
      iframe.onerror = () => {
        this.loading = true;
      };
      document.body.appendChild(iframe);
      setTimeout(() => {
        document.body.removeChild(iframe);
      }, 1000);
    }
  }
};
</script>

<style scoped>
iframe {
  border: 1px solid #ddd;
  border-radius: 8px;
}

.loading-spinner {
  display: inline-block;
  width: 50px;
  height: 50px;
  border: 3px solid #f3f3f3;
  border-radius: 50%;
  border-top: 3px solid #3498db;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  0% {
    transform: rotate(0deg);
  }
  100% {
    transform: rotate(360deg);
  }
}
</style>
