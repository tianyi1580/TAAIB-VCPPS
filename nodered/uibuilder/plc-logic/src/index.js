// TAAIB - vCPPS Platform Smart Manufacturing Module Version 1
// Frontend logic for no-code PLC logic configuration using Vue.js and UIBuilder
// Handles advanced rule creation, state tracking, SKU switching, and integration with Node-RED, MongoDB, InfluxDB, and BaSyx

const { createApp, ref, computed, onMounted, watch } = Vue;

const app = createApp({
    setup() {
        // User and session data
        const userId = ref('N/A');
        const companyId = ref('N/A');
        const simulationSMID = ref('N/A');
        const vcppsId = ref('N/A');
        const sessionTime = ref(0);
        const logo = ref(null);
        const userFriendlyName = ref(''); // Add this line
        // vCPPS configuration data
        const vcppsData = ref({
            vcppsDetails: { productionTime: 0, simulationSpeedMultiplier: 1, totalProductionTarget: 0 },
            availableComponents: [],
            communicationProtocol: '',
            plcs: [],
            otherInformation: { createdAt: '', updatedAt: '', mode: 'operations', additionalInfo: {} }
        });

        // PLC logic rules
        const plcLogic = ref([]);
        const monitoringData = ref(null);
        const partsCount = ref(0);
        const wipBinStatus = ref({});
        const executionLogs = ref([]);

        // UI state
        const currentTab = ref('skus');
        const skusConfigured = ref(false);
        const processAreasConfigured = ref(false);
        const rulesConfigured = ref(false);
        const protocolConfigured = ref(false);

        // New rule structure supporting advanced features
        const newRule = ref({
            id: null,
            groupLogic: 'AND',
            conditions: [{
                processArea: '',
                machine: '',
                sensor: '',
                comparison: 'gt',
                value: 0,
                evaluationMode: 'real-time',
                duration: 0,
                hysteresis: 0,
                fuzzyThreshold: 0.1,
                spcRule: 'none'
            }],
            actions: [{
                processArea: '',
                machine: '',
                actuator: '',
                command: 'true',
                pulseDuration: 0,
                safetyInterlock: 'none'
            }],
            sku: '',
            plc: '',
            priority: 1,
            comment: '',
            isContinuous: false,
            wipBinCapacity: 100,
            template: ''
        });

        // Session timer
        const formattedSessionTime = computed(() => {
            const minutes = Math.floor(sessionTime.value / 60);
            const seconds = sessionTime.value % 60;
            return `${minutes}:${seconds.toString().padStart(2, '0')}`;
        });

        // Computed properties for dropdowns
        const machinesForProcessArea = (processAreaName) => {
            if (!processAreaName) return [];
            const processArea = vcppsData.value.availableComponents.find(pa => pa.name === processAreaName);
            return processArea?.machineries || [];
        };

        const sensorsForMachine = (processAreaName, machineName) => {
            if (!processAreaName || !machineName) return [];
            const processArea = vcppsData.value.availableComponents.find(pa => pa.name === processAreaName);
            const machine = processArea?.machineries.find(m => m.name === machineName);
            return machine?.sensors || [];
        };

        const actuatorsForMachine = (processAreaName, machineName) => {
            if (!processAreaName || !machineName) return [];
            const processArea = vcppsData.value.availableComponents.find(pa => pa.name === processAreaName);
            const machine = processArea?.machineries.find(m => m.name === machineName);
            return machine?.actuators || [];
        };

        const conditionDisplay = (comparison) => {
            return {
                'gt': '>',
                'lt': '<',
                'eq': '==',
                'ne': '!=',
                'gte': '>=',
                'lte': '<='
            }[comparison] || comparison;
        };

        // Machine grouping
        const getOtherMachines = (paIndex, mIndex) => {
            const processArea = vcppsData.value.availableComponents[paIndex];
            return processArea.machineries.filter((_, index) => index !== mIndex);
        };

        const updateMachineGroup = (paIndex, mIndex) => {
            const machine = vcppsData.value.availableComponents[paIndex].machineries[mIndex];
            if (!machine.isGrouped) {
                machine.groupWith = '';
                machine.batchSize = 1;
            } else {
                machine.batchSize = 1;
            }
        };

        // WIP bin updates
        const updateWipBin = (paIndex) => {
            const processArea = vcppsData.value.availableComponents[paIndex];
            if (!processArea.wipBinCapacity) {
                processArea.wipBinCapacity = 100;
            }
        };

        // Toggle continuous/discrete
        const toggleContinuous = (event, value) => {
            newRule.value.isContinuous = value;
        };

        // Rule conditions and actions
        const addCondition = () => {
            newRule.value.conditions.push({
                processArea: '',
                machine: '',
                sensor: '',
                comparison: 'gt',
                value: 0,
                evaluationMode: 'real-time',
                duration: 0,
                hysteresis: 0,
                fuzzyThreshold: 0.1,
                spcRule: 'none'
            });
        };

        const removeCondition = (index) => {
            if (newRule.value.conditions.length > 1) {
                newRule.value.conditions.splice(index, 1);
            } else {
                alert('At least one condition is required.');
            }
        };

        const clearConditionFields = (index, level = 'processArea') => {
            const condition = newRule.value.conditions[index];
            if (level === 'processArea') {
                condition.machine = '';
                condition.sensor = '';
            } else if (level === 'machine') {
                condition.sensor = '';
            }
        };

        const addAction = () => {
            newRule.value.actions.push({
                processArea: '',
                machine: '',
                actuator: '',
                command: 'true',
                pulseDuration: 0,
                safetyInterlock: 'none'
            });
        };

        const removeAction = (index) => {
            if (newRule.value.actions.length > 1) {
                newRule.value.actions.splice(index, 1);
            } else {
                alert('At least one action is required.');
            }
        };

        const clearActionFields = (index, level = 'processArea') => {
            const action = newRule.value.actions[index];
            if (level === 'processArea') {
                action.machine = '';
                action.actuator = '';
            } else if (level === 'machine') {
                action.actuator = '';
            }
        };

        // Rule templates
        const applyRuleTemplate = () => {
            const template = newRule.value.template;
            if (template === 'threshold') {
                newRule.value.conditions = [{
                    processArea: '',
                    machine: '',
                    sensor: '',
                    comparison: 'gt',
                    value: 0,
                    evaluationMode: 'real-time',
                    duration: 0,
                    hysteresis: 0,
                    fuzzyThreshold: 0.1,
                    spcRule: 'none'
                }];
                newRule.value.actions = [{
                    processArea: '',
                    machine: '',
                    actuator: '',
                    command: 'true',
                    pulseDuration: 0,
                    safetyInterlock: 'none'
                }];
            } else if (template === 'sequence') {
                newRule.value.conditions = [{
                    processArea: '',
                    machine: '',
                    sensor: '',
                    comparison: 'eq',
                    value: 1,
                    evaluationMode: 'sequential',
                    duration: 0,
                    hysteresis: 0,
                    fuzzyThreshold: 0.1,
                    spcRule: 'none'
                }];
                newRule.value.actions = [
                    { processArea: '', machine: '', actuator: '', command: 'true', pulseDuration: 0, safetyInterlock: 'none' },
                    { processArea: '', machine: '', actuator: '', command: 'true', pulseDuration: 0, safetyInterlock: 'none' }
                ];
            } else if (template === 'safety') {
                newRule.value.conditions = [{
                    processArea: '',
                    machine: '',
                    sensor: '',
                    comparison: 'gt',
                    value: 0,
                    evaluationMode: 'real-time',
                    duration: 0,
                    hysteresis: 0,
                    fuzzyThreshold: 0.1,
                    spcRule: 'none'
                }];
                newRule.value.actions = [{
                    processArea: '',
                    machine: '',
                    actuator: '',
                    command: 'false',
                    pulseDuration: 0,
                    safetyInterlock: 'fail-safe'
                }];
            }
        };

        // Watch for SKU changes and sync across all process areas
        watch(() => vcppsData.value?.availableComponents?.[0]?.skus, (newSkus) => {
            if (newSkus) {
                vcppsData.value.availableComponents.forEach((pa, index) => {
                    if (index > 0) { // Skip first process area since it's the source
                        pa.skus = newSkus.map(sku => ({...sku}));
                    }
                });
            }
        }, { deep: true });

        // Tab navigation with validation
        const nextTab = (tab) => {
            if (tab === 'skus') {
                const firstProcessArea = vcppsData.value?.availableComponents?.[0];
                if (firstProcessArea?.skus?.every(sku => 
                    typeof sku.minSimulationVolume === 'number' && sku.minSimulationVolume >= 0 && 
                    typeof sku.dailyMinSimulationVolume === 'number' && sku.dailyMinSimulationVolume >= 0
                )) {
                    // Update SKU values across all process areas to maintain consistency
                    const updatedSkus = firstProcessArea.skus;
                    vcppsData.value.availableComponents.forEach(pa => {
                        pa.skus = updatedSkus.map(sku => ({...sku}));
                    });
                    skusConfigured.value = true;
                    currentTab.value = 'processAreas';
                } else {
                    alert('Please ensure all SKU volumes are valid numbers greater than or equal to 0.');
                }
            } else if (tab === 'processAreas') {
                if (vcppsData.value.availableComponents.every(pa => pa.wipBinCapacity > 0 && pa.machineries.every(m => m.randomness >= 0 && m.errorRate >= 0))) {
                    processAreasConfigured.value = true;
                    currentTab.value = 'rules';
                } else {
                    alert('Please ensure all process area settings are valid.');
                }
            } else if (tab === 'rules') {
                if (plcLogic.value.length > 0) {
                    rulesConfigured.value = true;
                    currentTab.value = 'protocol';
                } else {
                    alert('Please add at least one rule.');
                }
            } else if (tab === 'protocol') {
                if (vcppsData.value.communicationProtocol) {
                    protocolConfigured.value = true;
                    currentTab.value = 'review';
                } else {
                    alert('Please select a communication protocol.');
                }
            }
        };

        const prevTab = (tab) => {
            if (tab === 'processAreas') {
                currentTab.value = 'skus';
            } else if (tab === 'rules') {
                currentTab.value = 'processAreas';
            } else if (tab === 'protocol') {
                currentTab.value = 'rules';
            } else if (tab === 'review') {
                currentTab.value = 'protocol';
            }
        };

        // Add a new rule
        const addRule = () => {
            // Validate conditions
            for (const condition of newRule.value.conditions) {
                if (!condition.processArea || !condition.machine || !condition.sensor || condition.value == null) {
                    alert('Please fill in all required condition fields (Process Area, Machine, Sensor, Value).');
                    return;
                }
            }
            // Validate actions
            for (const action of newRule.value.actions) {
                if (!action.processArea || !action.machine || !action.actuator) {
                    alert('Please fill in all required action fields (Process Area, Machine, Actuator).');
                    return;
                }
            }
            // Assign unique ID and add rule
            newRule.value.id = Date.now();
            plcLogic.value.push({ ...newRule.value });
            // Reset form
            newRule.value = {
                id: null,
                groupLogic: 'AND',
                conditions: [{
                    processArea: '',
                    machine: '',
                    sensor: '',
                    comparison: 'gt',
                    value: 0,
                    evaluationMode: 'real-time',
                    duration: 0,
                    hysteresis: 0,
                    fuzzyThreshold: 0.1,
                    spcRule: 'none'
                }],
                actions: [{
                    processArea: '',
                    machine: '',
                    actuator: '',
                    command: 'true',
                    pulseDuration: 0,
                    safetyInterlock: 'none'
                }],
                sku: '',
                plc: '',
                priority: 1,
                comment: '',
                isContinuous: false,
                wipBinCapacity: 100,
                template: ''
            };
            // Log rule addition
            executionLogs.value.push({
                id: Date.now(),
                timestamp: new Date().toISOString(),
                message: `Added rule with priority ${newRule.value.priority}`
            });
        };

        // Remove a rule
        const removeRule = (index) => {
            const rule = plcLogic.value[index];
            plcLogic.value.splice(index, 1);
            executionLogs.value.push({
                id: Date.now(),
                timestamp: new Date().toISOString(),
                message: `Removed rule with priority ${rule.priority}`
            });
        };        // Commit and save vCPPS
        const commitAndSave = () => {
            const existingName = userFriendlyName.value || '';
            const userFriendlyNameInput = prompt('Enter a descriptive name for this vCPPS (max 50 characters). You can keep the same name. This name helps identify your vCPPS in the list:', existingName);
            if (!userFriendlyNameInput || userFriendlyNameInput.length > 50) {
                alert('Please provide a name that is 50 characters or less.');
                return;
            }
            const userLocalDateTime = new Date().toISOString();
            
            // Map SKU data back to MongoDB format
            const mappedSkuProduction = {};
            vcppsData.value.availableComponents[0].skus.forEach(sku => {
                mappedSkuProduction[sku.name] = {
                    total: sku.total || 0,
                    dailyTotal: sku.dailyTotal || 0,
                    lastDayChecked: sku.lastDayChecked || 0,
                    volume: sku.minSimulationVolume,
                    dailyVolume: sku.dailyMinSimulationVolume,
                    defaultPercentage: sku.defaultPercentage || 50,
                    maximumSimulationVolume: sku.maximumSimulationVolume || sku.minSimulationVolume
                };
            });

            const payload = {
                topic: 'submit-logic',
                payload: {
                    userId: userId.value,
                    companyId: companyId.value,
                    vcppsId: vcppsId.value,
                    userFriendlyName: userFriendlyNameInput,
                    simulationSMID: simulationSMID.value,
                    status: vcppsData.value.status || 'created',
                    activeSku: vcppsData.value.activeSku || 'SKU1',
                    actualTime: vcppsData.value.actualTime || 0,
                    skuProduction: mappedSkuProduction,
                    data: {
                        processAreas: vcppsData.value.availableComponents,
                        productionTime: vcppsData.value.vcppsDetails.productionTime,
                        simulationSpeedMultiplier: vcppsData.value.vcppsDetails.simulationSpeedMultiplier,
                        totalProductionTarget: vcppsData.value.vcppsDetails.totalProductionTarget,
                        communicationProtocol: vcppsData.value.communicationProtocol,
                        plcs: vcppsData.value.plcs || []  // Preserve PLCs array in the data object
                    },
                    plcLogic: plcLogic.value,
                    createdAt: vcppsData.value.createdAt || userLocalDateTime,
                    updatedAt: userLocalDateTime,
                    mode: vcppsData.value.otherInformation.mode || 'operations'
                }
            };
            
            uibuilder.send({
                topic: 'submit-logic',
                payload: payload
            });
            
            // Trigger BaSyx update
            uibuilder.send({
                topic: 'update-basyx-aas',
                payload: payload
            });
        };

        // Fetch data on mount
        onMounted(() => {
            // Start session timer
            setInterval(() => {
                sessionTime.value++;
            }, 1000);

            // Parse URL parameters
            const urlParams = new URLSearchParams(window.location.search);
            userId.value = urlParams.get('userId') || urlParams.get('userid') || 'N/A';
            // companyId.value = urlParams.get('companyId') || urlParams.get('companyid') || 'N/A';
            // simulationSMID.value = urlParams.get('simulationSMID') || urlParams.get('simulationsmid') || 'N/A';
            vcppsId.value = urlParams.get('vcppsId') || urlParams.get('vcppsid') || `${simulationSMID.value}-${userId.value}-${Date.now()}`;

            // Fetch initial data
            uibuilder.send({ topic: 'get-logo', payload: { userId: userId.value } });
            uibuilder.send({ 
                topic: 'get-vcpps', 
                payload: { userId: userId.value, vcppsId: vcppsId.value } 
            });

            // Poll for real-time monitoring data
            setInterval(() => {
                uibuilder.send({
                    topic: 'get-monitoring-data',
                    payload: { userId: userId.value, vcppsId: vcppsId.value }
                });
            }, 5000);
        });

        // Handle incoming messages from Node-RED
        uibuilder.onChange('msg', (msg) => {
            try {
                if (msg.topic === 'logo-data') {
                    logo.value = msg.payload.logo ? `data:image/png;base64,${msg.payload.logo}` : null;
                } else if (msg.topic === 'hierarchy') {
                    console.log('Hierarchy data received:', msg.payload);                    // Preserve all existing data while merging new data
                    vcppsData.value = {
                        ...vcppsData.value,
                        vcppsDetails: msg.payload.vcppsDetails || vcppsData.value.vcppsDetails,
                        availableComponents: msg.payload.availableComponents || vcppsData.value.availableComponents,
                        communicationProtocol: msg.payload.communicationProtocol || vcppsData.value.communicationProtocol,
                        otherInformation: msg.payload.otherInformation || vcppsData.value.otherInformation,
                        status: msg.payload.status || vcppsData.value.status,
                        activeSku: msg.payload.activeSku || vcppsData.value.activeSku,
                        actualTime: msg.payload.actualTime || vcppsData.value.actualTime,
                        skuProduction: msg.payload.skuProduction || vcppsData.value.skuProduction,
                        createdAt: msg.payload.createdAt || vcppsData.value.createdAt,
                        updatedAt: msg.payload.updatedAt || vcppsData.value.updatedAt,
                        plcs: msg.payload.plcs || vcppsData.value.plcs || []
                    };
                    // Initialize plcLogic from hierarchy data if available
                    plcLogic.value = msg.payload.plcLogic || msg.payload.otherInformation?.plcLogic || [];
                    
                    // Initialize additional fields for components
                    vcppsData.value.availableComponents.forEach(pa => {
                        if (!pa.outputType) pa.outputType = 'discrete';
                        if (!pa.wipBinCapacity) pa.wipBinCapacity = 100;
                        pa.machineries.forEach(m => {
                            if (!m.randomness) m.randomness = pa.randomness || 0;
                            if (!m.errorRate) m.errorRate = pa.errorRate || 0;
                            if (!m.isGrouped) m.isGrouped = false;
                            if (!m.groupWith) m.groupWith = '';
                            if (!m.batchSize) m.batchSize = 1;
                        });
                    });                    // Update the IDs from vcppsDetails
                    userId.value = msg.payload.vcppsDetails.userId;
                    companyId.value = msg.payload.vcppsDetails.companyId;
                    userFriendlyName.value = msg.payload.otherInformation?.userFriendlyName || '';
                    simulationSMID.value = msg.payload.vcppsDetails.simulationId;} else if (msg.topic === 'vcpps-data' && msg.payload) {
                    vcppsData.value = {
                        ...msg.payload,
                        availableComponents: msg.payload.availableComponents.map(pa => ({
                            ...pa,
                            skus: pa.skus.map(sku => ({
                                ...sku,
                                minSimulationVolume: sku.minSimulationVolume || 0,
                                dailyMinSimulationVolume: sku.dailyMinSimulationVolume || 0
                            }))
                        })),
                        plcs: msg.payload.plcs || []
                    };
                } else if (msg.topic === 'monitoring-data') {
                    monitoringData.value = msg.payload.data;
                    partsCount.value = msg.payload.partsCount || 0;
                    wipBinStatus.value = msg.payload.wipBinStatus || {};
                    executionLogs.value.push(...(msg.payload.logs || []).map(log => ({
                        id: Date.now(),
                        timestamp: log.timestamp,
                        message: log.message
                    })));
                } else if (msg.topic === 'redirect-plc-logic') {
                    window.location.href = msg.payload.url;
                } else {
                    console.warn('Unhandled message topic:', msg.topic);
                }
            } catch (error) {
                console.error('Error processing message:', error);
                alert('An error occurred while processing data. Please try again.');
            }
        });        return {
            userId,
            companyId,
            simulationSMID,
            vcppsId,
            sessionTime,
            formattedSessionTime,
            logo,
            userFriendlyName,
            vcppsData,
            plcLogic,
            monitoringData,
            partsCount,
            wipBinStatus,
            executionLogs,
            currentTab,
            skusConfigured,
            processAreasConfigured,
            rulesConfigured,
            protocolConfigured,
            newRule,
            machinesForProcessArea,
            sensorsForMachine,
            actuatorsForMachine,
            conditionDisplay,
            getOtherMachines,
            updateMachineGroup,
            updateWipBin,
            toggleContinuous,
            addCondition,
            removeCondition,
            clearConditionFields,
            addAction,
            removeAction,
            clearActionFields,
            applyRuleTemplate,
            nextTab,
            prevTab,
            addRule,
            removeRule,
            commitAndSave
        };
    }
});
app.mount('#app');
