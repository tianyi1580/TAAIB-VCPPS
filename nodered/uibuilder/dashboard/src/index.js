const { createApp, ref, computed, onMounted, watch } = Vue;

const app = createApp({
    setup() {
        const userId = ref('N/A');
        const companyId = ref('N/A');
        const vcppsId = ref('N/A');
        const simulationSMID = ref('N/A');
        const sessionTime = ref(0);
        const logo = ref(null);
        const productionTime = ref(0);
        const simulationSpeedMultiplier = ref(1);
        const vcppsDuration = ref(0);
        const lastUpdated = ref(null);
        const sensorData = ref(null);
        const actuatorStates = ref({});
        const productionCounts = ref({});
        const wipBinStatus = ref({});
        const executionLogs = ref([]);
        const charts = ref({});
        const activeSku = ref('N/A');
        const skuProduction = ref({});
        const defectStatus = ref({});

        const formattedSessionTime = computed(() => {
            const minutes = Math.floor(sessionTime.value / 60);
            const seconds = sessionTime.value % 60;
            return `${minutes}:${seconds.toString().padStart(2, '0')}`;
        });

        const formattedVcppsDuration = computed(() => {
            const minutes = Math.floor(vcppsDuration.value / 60);
            const seconds = vcppsDuration.value % 60;
            return `${minutes}:${seconds.toString().padStart(2, '0')}`;
        });

        function createChart(processArea, machine, sensor, data) {
            const chartId = `chart-${processArea}-${machine}-${sensor}`;
            const canvas = document.getElementById(chartId);
            if (!canvas) return;

            // Destroy existing chart if it exists
            if (charts.value[chartId]) {
                charts.value[chartId].destroy();
            }

            const timestamps = data.map(d => new Date(d.timestamp).toLocaleTimeString());
            const values = data.map(d => d.value);

            charts.value[chartId] = new Chart(canvas, {
                type: 'line',
                data: {
                    labels: timestamps,
                    datasets: [{
                        label: sensor,
                        data: values,
                        borderColor: 'rgb(75, 192, 192)',
                        tension: 0.1
                    }]
                },
                options: {
                    responsive: true,
                    scales: {
                        y: {
                            beginAtZero: true
                        }
                    },
                    animation: {
                        duration: 0
                    }
                }
            });
        }

        watch(sensorData, (newData) => {
            if (!newData) return;
            
            // Update charts for each sensor
            Object.entries(newData).forEach(([processArea, machines]) => {
                Object.entries(machines).forEach(([machine, sensors]) => {
                    Object.entries(sensors).forEach(([sensor, data]) => {
                        if (data.history && data.history.length > 0) {
                            createChart(processArea, machine, sensor, data.history);
                        }
                    });
                });
            });
        }, { deep: true });

        onMounted(() => {
            setInterval(() => {
                sessionTime.value++;
                vcppsDuration.value++;
            }, 1000);

            const urlParams = new URLSearchParams(window.location.search);
            userId.value = urlParams.get('userId') || urlParams.get('userid') || 'N/A';
            companyId.value = urlParams.get('companyId') || urlParams.get('companyid') || 'N/A';
            vcppsId.value = urlParams.get('vcppsId') || urlParams.get('vcppsid') || 'N/A';
            simulationSMID.value = urlParams.get('simulationSMID') || urlParams.get('simulationsmid') || 'N/A';

            uibuilder.send({ topic: 'get-logo', payload: { userId: userId.value } });
            uibuilder.send({ 
                topic: 'get-vcpps-states', 
                payload: { 
                    userId: userId.value, 
                    vcppsId: vcppsId.value 
                } 
            });

            // Set up 5-second refresh interval for vcpps states
            setInterval(() => {
                uibuilder.send({
                    topic: 'get-vcpps-states',
                    payload: { 
                        userId: userId.value, 
                        vcppsId: vcppsId.value 
                    }
                });
            }, 5000);

            // Update message handling to check session info
            uibuilder.onChange('msg', (msg) => {
                try {
                    // Check if message belongs to current session
                    if (msg.sessionInfo && 
                        (msg.sessionInfo.userId !== userId.value || 
                         msg.sessionInfo.vcppsId !== vcppsId.value)) {
                        // Skip messages not meant for this session
                        return;
                    }

                    switch (msg.topic) {
                        case 'logo-data':
                            logo.value = msg.payload.logo ? msg.payload.logo : null;
                            break;
                        case 'vcpps-info':
                            lastUpdated.value = new Date(msg.payload.lastUpdated).toLocaleString();
                            // Only update these if they match current session
                            if (msg.payload.userId === userId.value && msg.payload.vcppsId === vcppsId.value) {
                                if (msg.payload.simulationSpeedMultiplier) {
                                    simulationSpeedMultiplier.value = msg.payload.simulationSpeedMultiplier;
                                }
                            }
                            break;
                        case 'sku-production':
                            activeSku.value = msg.payload.activeSku;
                            skuProduction.value = msg.payload.skuProduction;
                            // Add new log entry for SKU changes
                            executionLogs.value.push({
                                id: Date.now(),
                                timestamp: new Date().toLocaleString(),
                                message: `Active SKU: ${activeSku.value}, Production updated`
                            });
                            break;
                        case 'sensor-states':
                            sensorData.value = msg.payload;
                            break;
                        case 'actuator-states':
                            actuatorStates.value = msg.payload;
                            break;
                        case 'production-counts':
                            productionCounts.value = msg.payload;
                            break;
                        case 'defect-status':
                            defectStatus.value = msg.payload;
                            break;
                        case 'wip-counts':
                            wipBinStatus.value = msg.payload;
                            break;
                    }

                    // Keep only last 100 logs
                    if (executionLogs.value.length > 100) {
                        executionLogs.value = executionLogs.value.slice(-100);
                    }
                } catch (error) {
                    console.error('Error processing message:', error);
                    executionLogs.value.push({
                        id: Date.now(),
                        timestamp: new Date().toLocaleString(),
                        message: `Error: ${error.message}`
                    });
                }
            });

            // Set up heartbeat to maintain session
            setInterval(() => {
                uibuilder.send({
                    topic: 'session-heartbeat',
                    payload: {
                        userId: userId.value,
                        vcppsId: vcppsId.value,
                        timestamp: new Date().toISOString()
                    }
                });
            }, 30000); // Send heartbeat every 30 seconds
        });

        return {
            userId,
            companyId,
            vcppsId,
            simulationSMID,
            sessionTime,
            formattedSessionTime,
            logo,
            productionTime,
            simulationSpeedMultiplier,
            vcppsDuration,
            formattedVcppsDuration,
            lastUpdated,
            sensorData,
            actuatorStates,
            productionCounts,
            wipBinStatus,
            executionLogs,
            activeSku,
            skuProduction,
            defectStatus
        };
    }
});

app.mount('#app');
