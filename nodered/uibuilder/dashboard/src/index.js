/*
 * TAAIB - vCPPS Platform Dashboard - Vue.js Frontend
 * 
 * Refactored for better maintainability and code organization
 * - Separated configuration constants
 * - Extracted helper functions
 * - Improved message handling
 * - Better error handling and logging
 */

const { createApp, ref, computed, onMounted, watch } = Vue;

// Configuration constants
const CONFIG = {
    REFRESH_INTERVAL: 5000,      // 5 seconds
    HEARTBEAT_INTERVAL: 30000,   // 30 seconds  
    MAX_LOGS: 100,               // Maximum execution logs to keep
    NUMBER_DECIMAL_PLACES: 3     // Decimal places for number formatting
};

// Message topics for better maintainability
const TOPICS = {
    GET_LOGO: 'get-logo',
    GET_VCPPS_STATES: 'get-vcpps-states',
    SESSION_HEARTBEAT: 'session-heartbeat',
    LOGO_DATA: 'logo-data',
    VCPPS_INFO: 'vcpps-info',
    SKU_PRODUCTION: 'sku-production',
    SENSOR_STATES: 'sensor-states',
    SENSOR_DATA: 'sensor-data',
    ACTUATOR_STATES: 'actuator-states',
    MACHINE_STATES: 'machine-states',
    PRODUCTION_COUNTS: 'production-counts',
    DEFECT_STATUS: 'defect-status',
    DEFECTS: 'defects',
    DEFECT_DATA: 'defect-data',
    WIP_DATA: 'wip-data',
    WIP_BIN_STATUS: 'wip-bin-status',
    VCPPS_DATA: 'vcpps-data',
    EXECUTION_LOG: 'execution-log',
    AMBP_CONFIGS: 'ambp-configs',
    AMBP_STATUS: 'ambp-status',
    BEHAVIOR_PROFILES: 'behavior-profiles',
    STATISTICAL_DATA: 'statistical-data',
    MACHINE_GROUPS: 'machine-groups'
};

const app = createApp({
    setup() {
        const userId = ref('N/A');
        const companyId = ref('N/A');
        const vcppsId = ref('N/A');
        const simulationSMID = ref('N/A');
        const sessionTime = ref(0);
        const logo = ref(null);
        const simulationTime = ref(0);
        const elapsedSimulationDays = ref(0);
        const simulationDayIndex = ref(0);
        const plannedProductionDays = ref(0);
        const dailyProductionHistoryRecent = ref([]);
        const simulationSpeedMultiplier = ref(1);
        const actualTime = ref(0);
        const skuSwitchingMode = ref('none');
        const status = ref('none');
        const aiControl = ref('no');
        const vcppsDuration = ref(0);
        const simulationCreatedAt = ref(null);
        const nowTick = ref(Date.now());
        const lastUpdated = ref(null);
        const sensorData = ref(null);
        const actuatorStates = ref({});
        const machineStatesFromNode = ref({}); // Machine states from the new node
        const productionCounts = ref({});
        const wipBinStatus = ref({});
        const wipBinCapacities = ref({}); // Add capacity storage
        const executionLogs = ref([]);
        const charts = ref({}); 
        const activeSku = ref('N/A');
        const skuProduction = ref({});
        const defectStatus = ref({});
        const defectData = ref({});
        const machineGroups = ref({});
        const dashboardInitStarted = ref(false);

        // AMBP (Advanced Machine Behavior Profile) state
        const ambpConfigs = ref({});
        const ambpStatus = ref({});
        const behaviorProfiles = ref({});
        const statisticalData = ref({});

        // Tabulator instance
        let machineTable = null;

        // Helper function to extract URL parameters
        const getUrlParams = () => {
            const urlParams = new URLSearchParams(window.location.search);
            return {
                userId: urlParams.get('userId') || urlParams.get('userid') || 'N/A',
                companyId: urlParams.get('companyId') || urlParams.get('companyid') || 'N/A',
                vcppsId: urlParams.get('vcppsId') || urlParams.get('vcppsid') || 'N/A',
                simulationSMID: urlParams.get('simulationSMID') || urlParams.get('simulationsmid') || 'N/A',
                processAreaSMID: urlParams.get('processAreaSMID') || urlParams.get('processareasmid') || 'N/A'
            };
        };

        // Helper function to send uibuilder messages
        const sendMessage = (topic, payload = {}) => {
            uibuilder.send({ topic, payload });
        };

        // --- Process Area helpers: normalize names->ids and filter by active SKU ---
        // Return a deduplicated array of process area objects regardless of original format
        const getAllProcessAreasArray = () => {
            const raw = window.lastVcppsData?.data?.processAreas;
            let arr = [];
            if (Array.isArray(raw)) {
                arr = raw.slice();
            } else if (raw && typeof raw === 'object') {
                // raw is { SKU1: [...], SKU2: [...] }
                try {
                    arr = Object.values(raw).flat();
                } catch (e) {
                    arr = [];
                }
            }

            // Deduplicate by id (or name) to avoid repeated process areas across SKUs
            const seen = new Set();
            const result = [];
            arr.forEach(pa => {
                if (!pa) return;
                const id = pa.id || pa.name;
                if (!id) return;
                if (!seen.has(id)) {
                    seen.add(id);
                    result.push(pa);
                }
            });
            return result;
        };

        const getProcessAreaMaps = () => {
            const processAreas = getAllProcessAreasArray();
            const raw = window.lastVcppsData?.data?.processAreas;
            const nameToId = {};
            const idToName = {};
            const idToSkuNames = {};

            // Build SKU membership from raw (non-deduplicated) source to avoid losing SKU2
            // when multiple SKUs share the same processArea id.
            const skuSetById = {};
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
                Object.entries(raw).forEach(([skuName, areas]) => {
                    (areas || []).forEach((pa) => {
                        const id = pa && (pa.id || pa.name);
                        if (!id) return;
                        if (!skuSetById[id]) skuSetById[id] = new Set();
                        if (skuName) skuSetById[id].add(skuName);
                        if (pa && pa.skuName) skuSetById[id].add(pa.skuName);
                    });
                });
            }

            processAreas.forEach(pa => {
                if (!pa) return;
                const id = pa.id || pa.name;
                const name = pa.name || pa.id;
                nameToId[name] = id;
                idToName[id] = name;
                const fromRaw = skuSetById[id] ? Array.from(skuSetById[id]) : [];
                const fromPa = pa.skuName
                    ? [pa.skuName]
                    : (pa.skus || []).map(s => s.name).filter(Boolean);
                idToSkuNames[id] = Array.from(new Set([...(idToSkuNames[id] || []), ...fromRaw, ...fromPa]));
            });
            return { nameToId, idToName, idToSkuNames };
        };

        const normalizeProcessAreaKey = (key) => {
            const { nameToId } = getProcessAreaMaps();
            return nameToId[key] || key;
        };

        const isProcessAreaVisibleForActiveSku = (paId) => {
            const { idToSkuNames } = getProcessAreaMaps();
            const sku = activeSku.value;
            if (!sku || sku === 'N/A') return true; // no filter if unknown
            const skuNames = idToSkuNames[paId] || [];
            return skuNames.length === 0 ? true : skuNames.includes(sku);
        };

        // Helper function to add execution log
        const addExecutionLog = (message) => {
            executionLogs.value.push({
                id: Date.now(),
                timestamp: new Date().toLocaleString(),
                message
            });

            // Keep only last MAX_LOGS entries
            if (executionLogs.value.length > CONFIG.MAX_LOGS) {
                executionLogs.value = executionLogs.value.slice(-CONFIG.MAX_LOGS);
            }
        };

        // Helper function to check if message belongs to current session
        const isSessionMessage = (msg) => {
            if (!msg.sessionInfo) return true; // Allow messages without session info

            return msg.sessionInfo.userId === userId.value &&
                msg.sessionInfo.vcppsId === vcppsId.value;
        };

        const formatNumber = (value) => {
            if (value === null || value === undefined || value === '') return 'N/A';
            const num = parseFloat(value);
            if (isNaN(num)) return value;

            if (num % 1 === 0) {
                return num.toString();
            }
            return parseFloat(num.toFixed(CONFIG.NUMBER_DECIMAL_PLACES)).toString();
        };

        const formatSimulationTimeReadable = (secondsValue) => {
            const totalSec = Math.max(0, Math.floor(Number(secondsValue || 0)));
            const days = Math.floor(totalSec / 86400);
            const hours = Math.floor((totalSec % 86400) / 3600);
            const minutes = Math.floor((totalSec % 3600) / 60);
            const seconds = totalSec % 60;
            if (days > 0) return `${days}d ${hours}h ${minutes}m`;
            if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
            if (minutes > 0) return `${minutes}m ${seconds}s`;
            return `${seconds}s`;
        };

        const calculateQualityRate = (defects, totalProduction) => {
            if (totalProduction === 0) return '100.0';
            const goodParts = Math.max(0, totalProduction - defects);
            const rate = (goodParts / totalProduction) * 100;
            return rate.toFixed(1);
        };

        const getQualityRateClass = (defects, totalProduction) => {
            if (totalProduction === 0) return 'quality-perfect';
            const rate = parseFloat(calculateQualityRate(defects, totalProduction));
            if (rate >= 95) return 'quality-excellent';
            if (rate >= 85) return 'quality-good';
            if (rate >= 70) return 'quality-fair';
            return 'quality-poor';
        };

        const getWipPercentage = (current, capacity) => {
            if (!capacity || capacity === 0) return 0;
            return Math.min(100, Math.round((current / capacity) * 100));
        };

        const getWipStatusClass = (current, capacity) => {
            const percentage = getWipPercentage(current, capacity);
            if (current === 0) return 'wip-empty';
            if (percentage >= 100) return 'wip-full';
            if (percentage >= 80) return 'wip-high';
            if (percentage >= 50) return 'wip-medium';
            if (percentage >= 20) return 'wip-low';
            return 'wip-very-low';
        };

        const getWipIcon = (current, capacity) => {
            const percentage = getWipPercentage(current, capacity);
            if (current === 0) return '⚠️';
            if (percentage >= 100) return '🔴';
            if (percentage >= 80) return '🟠';
            if (percentage >= 50) return '🟡';
            if (percentage >= 20) return '🟢';
            return '🔵';
        };

        const getWipStatusText = (current, capacity) => {
            const percentage = getWipPercentage(current, capacity);
            if (current === 0) return 'Empty - Starving';
            if (percentage >= 100) return 'Full - Blocking';
            if (percentage >= 80) return 'Near Full';
            if (percentage >= 50) return 'Optimal Level';
            if (percentage >= 20) return 'Low Level';
            return 'Very Low';
        };

        const getTotalProduction = () => {
            // Use canonical SKU total from simulation state.
            // Summing machine production counts double-counts parts across process stages.
            const sku = activeSku.value;
            const total = Number((skuProduction.value?.[sku] || {}).total || 0);
            return formatNumber(total);
        };

        const getTotalDefects = () => {
            const sku = activeSku.value;
            const defects = defectStatus.value?.[sku] || {};
            let total = 0;
            Object.values(defects).forEach(processArea => {
                Object.values(processArea).forEach(defectInfo => {
                    total += defectInfo.count || 0;
                });
            });
            return total;
        };

        const getOverallQualityRate = () => {
            const production = getTotalProduction();
            const productionNum = parseFloat(production.replace(/,/g, '')) || 0;
            const defects = getTotalDefects();
            if (productionNum === 0) return '100.0';
            return calculateQualityRate(defects, productionNum);
        };

        const getOverallQualityClass = () => {
            const production = getTotalProduction();
            const productionNum = parseFloat(production.replace(/,/g, '')) || 0;
            const defects = getTotalDefects();
            return getQualityRateClass(defects, productionNum);
        };

        const getActiveMachinesCount = () => {
            const states = machineStates.value;
            let activeCount = 0;
            Object.values(states).forEach(processArea => {
                Object.values(processArea).forEach(machineState => {
                    if (machineState.status === 'PROCESSING' || machineState.state === 'PROCESSING' || machineState.state === 'OPTIMAL') {
                        activeCount++;
                    }
                });
            });
            return activeCount;
        };

        const getSkuTotalTarget = (skuData) => {
            if (!skuData) return 0;
            return Number(skuData.totalTarget || skuData.maximumSimulationVolume || 0) || 0;
        };

        const getSkuDailyTarget = (skuData) => {
            if (!skuData) return 0;
            return Number(skuData.dailyTarget || skuData.dailyMinimumVolume || skuData.dailyVolume || 0) || 0;
        };

        const getSkuRemaining = (current, target) => {
            const c = Number(current || 0);
            const t = Number(target || 0);
            if (t <= 0) return null;
            return Math.max(0, t - c);
        };

        const getSkuPercentOfTarget = (current, target) => {
            const c = Number(current || 0);
            const t = Number(target || 0);
            if (t <= 0) return null;
            return Number((((c / t) * 100)).toFixed(2));
        };

        // Helper function to format actuator values appropriately
        const formatActuatorValue = (value, unit) => {
            if (value === null || value === undefined) return 'N/A';
            
            // Handle boolean values (true/false)
            if (typeof value === 'boolean') {
                return value ? 'ON' : 'OFF';
            }
            
            // Handle string values that might be 'true'/'false'
            if (typeof value === 'string') {
                if (value.toLowerCase() === 'true') return 'ON';
                if (value.toLowerCase() === 'false') return 'OFF';
                return value; // Return as-is if not boolean string
            }
            
            // Handle numeric values
            if (typeof value === 'number') {
                // If unit is empty or '-', just show the number
                if (!unit || unit === '-' || unit === '') {
                    return value.toFixed(2);
                }
                // If unit is 'rpm', show as "XXX rpm"
                if (unit.toLowerCase() === 'rpm') {
                    return value > 0 ? `${value.toFixed(0)} rpm` : 'OFF rpm';
                }
                // For other units, show "value unit"
                return `${value.toFixed(2)} ${unit}`;
            }
            
            // Fallback
            return String(value);
        };

        // Helper function to clear AMBP data (for session changes)
        const clearAmbpData = () => {
            ambpConfigs.value = {};
            ambpStatus.value = {};
            behaviorProfiles.value = {};
            statisticalData.value = {};
            console.log('Cleared AMBP data for session change');
        };

        const AMBP_ASPECT_KEYS = ['mttf', 'liquidFlow', 'energy', 'quality', 'supplyChain'];

        const buildAmbpConfigsFromVcpps = (vcppsData) => {
            const configs = {};
            const bySku = vcppsData?.data?.processAreas;
            if (!bySku || typeof bySku !== 'object') return configs;

            Object.values(bySku).forEach((areas) => {
                if (!Array.isArray(areas)) return;
                areas.forEach((pa) => {
                    (pa.machineries || pa.machinaries || []).forEach((ma) => {
                        const ambp = ma?.ambp;
                        if (!ambp) return;
                        const enabledComponents = {
                            mttf: !!ambp.mttf?.enabled,
                            liquidFlow: !!ambp.liquidFlow?.enabled,
                            energy: !!ambp.energy?.enabled,
                            quality: !!ambp.quality?.enabled,
                            supplyChain: !!ambp.supplyChain?.enabled
                        };
                        if (!Object.values(enabledComponents).some(Boolean)) return;
                        const machineKey = ma.name || ma.id;
                        if (!machineKey) return;
                        configs[machineKey] = {
                            machine: machineKey,
                            processArea: pa.id || pa.name || 'Unknown',
                            enabledComponents,
                            rawConfig: ambp
                        };
                    });
                });
            });
            return configs;
        };

        const hydrateAmbpFromVcpps = (vcppsData) => {
            const extracted = buildAmbpConfigsFromVcpps(vcppsData);
            if (Object.keys(extracted).length === 0) return;
            ambpConfigs.value = { ...ambpConfigs.value, ...extracted };
            applyStatisticalFromConfigs(ambpConfigs.value);
        };

        const applyStatisticalFromConfigs = (configs) => {
            const componentBreakdown = { mttf: 0, liquidFlow: 0, energy: 0, quality: 0, supplyChain: 0 };
            const distributionTypes = { weibull: 0, normal: 0, exponential: 0, binomial: 0, poisson: 0, gamma: 0 };
            let totalEnabledComponents = 0;

            Object.values(configs || {}).forEach((cfg) => {
                if (!cfg || cfg.sessionInfo) return;
                const raw = cfg.rawConfig || cfg;
                const enabled = cfg.enabledComponents || {};
                AMBP_ASPECT_KEYS.forEach((aspect) => {
                    const isOn = enabled[aspect] || raw?.[aspect]?.enabled;
                    if (!isOn) return;
                    componentBreakdown[aspect]++;
                    totalEnabledComponents++;
                    const dist = raw?.[aspect]?.distribution;
                    if (dist && Object.prototype.hasOwnProperty.call(distributionTypes, dist)) {
                        distributionTypes[dist]++;
                    }
                });
            });

            if (totalEnabledComponents === 0) return;

            statisticalData.value = {
                ...statisticalData.value,
                totalEnabledComponents,
                totalMachinesWithAMBP: Object.keys(configs).filter((k) => k !== 'sessionInfo').length,
                componentBreakdown,
                configuredOnly: !statisticalData.value?.totalEnabledComponents || statisticalData.value?.configuredOnly
            };
            ambpStatus.value = {
                ...ambpStatus.value,
                distributionTypes: ambpStatus.value?.distributionTypes || distributionTypes,
                processedMachines: ambpStatus.value?.processedMachines || Object.keys(configs).filter((k) => k !== 'sessionInfo').length
            };
        };

        const AMBP_PARAM_LABELS = {
            distribution: 'Distribution',
            beta: 'Weibull β',
            eta: 'Weibull η (cycles)',
            lambda: 'λ (rate)',
            mean: 'Mean',
            stdDev: 'Std dev',
            shape: 'Shape',
            scale: 'Scale',
            trials: 'Trials',
            probability: 'Probability',
            basePower: 'Base power',
            cycleCount: 'Cycle count',
            motorEfficiency: 'Motor efficiency',
            faultIncrease: 'Fault increase',
            valvePosition: 'Valve position (%)'
        };

        const AMBP_ASPECT_LABELS = {
            mttf: 'MTTF (Mean Time to Failure)',
            liquidFlow: 'Liquid Flow Modeling',
            energy: 'Energy Consumption',
            quality: 'Quality Control',
            supplyChain: 'Supply Chain Modeling'
        };

        const getAmbpAspectDetails = (rawConfig) => {
            if (!rawConfig || typeof rawConfig !== 'object') return [];
            return AMBP_ASPECT_KEYS
                .filter((aspect) => rawConfig[aspect]?.enabled)
                .map((aspect) => {
                    const aspectCfg = rawConfig[aspect] || {};
                    const params = Object.entries(aspectCfg)
                        .filter(([key, val]) => key !== 'enabled' && val !== null && val !== undefined && val !== '' && typeof val !== 'object')
                        .map(([key, val]) => ({
                            key,
                            label: AMBP_PARAM_LABELS[key] || key,
                            value: typeof val === 'number' ? (Number.isInteger(val) ? val : Number(val.toFixed(4))) : val
                        }));
                    return { aspect, label: AMBP_ASPECT_LABELS[aspect] || aspect, params };
                });
        };

        const hasRuntimeBehaviorProfiles = computed(() => {
            const profiles = behaviorProfiles.value || {};
            return Object.keys(profiles).some((k) => k !== 'sessionInfo');
        });

        const hasConfiguredAmbp = computed(() => {
            const configs = ambpConfigs.value || {};
            return Object.values(configs).some((cfg) => {
                if (cfg?.enabledComponents && Object.values(cfg.enabledComponents).some(Boolean)) return true;
                const raw = cfg?.rawConfig || cfg;
                return AMBP_ASPECT_KEYS.some((k) => raw?.[k]?.enabled);
            });
        });

        const showAmbpSection = computed(() => {
            if (ambpStatus.value?.enabled) return true;
            if (ambpStatus.value?.configured) return true;
            if (behaviorProfiles.value && Object.keys(behaviorProfiles.value).length > 0) return true;
            return hasConfiguredAmbp.value;
        });

        // Message handlers for better organization
        const messageHandlers = {
            [TOPICS.LOGO_DATA]: (payload) => {
                logo.value = payload.logo ? payload.logo : null;
            },

            [TOPICS.VCPPS_INFO]: (payload) => {
                lastUpdated.value = new Date(payload.lastUpdated).toLocaleString();

                    // Store full vCPPS data for flow analysis. Accept either payload.vcppsData or payload itself
                    window.lastVcppsData = payload.vcppsData || payload;
                    hydrateAmbpFromVcpps(window.lastVcppsData);

                // Only update these if they match current session
                if (payload.userId === userId.value && payload.vcppsId === vcppsId.value) {
                    if (Object.prototype.hasOwnProperty.call(payload, 'aiControl')) {
                        aiControl.value = payload.aiControl != null && payload.aiControl !== ''
                            ? payload.aiControl
                            : 'no';
                    }
                    if (Object.prototype.hasOwnProperty.call(payload, 'simulationSpeedMultiplier')) {
                        simulationSpeedMultiplier.value = payload.simulationSpeedMultiplier;
                    }
                    if (Object.prototype.hasOwnProperty.call(payload, 'actualTime')) {
                        actualTime.value = payload.actualTime || 0;
                    }
                    if (Object.prototype.hasOwnProperty.call(payload, 'simulationTime')) {
                        simulationTime.value = payload.simulationTime || 0;
                    }
                    if (Object.prototype.hasOwnProperty.call(payload, 'createdAt')) {
                        simulationCreatedAt.value = payload.createdAt;
                    }
                    if (Object.prototype.hasOwnProperty.call(payload, 'simulationDayIndex')) {
                        const fromPayload = Number(payload.simulationDayIndex) || 0;
                        const fromSimulationTime = Math.floor((simulationTime.value || 0) / 86400);
                        // Guard against stale payload values (e.g. resumed sessions with old field).
                        simulationDayIndex.value = Math.max(fromPayload, fromSimulationTime);
                    }
                    if (Object.prototype.hasOwnProperty.call(payload, 'plannedProductionDays')) {
                        plannedProductionDays.value = Number(payload.plannedProductionDays) || 0;
                    }
                    if (Object.prototype.hasOwnProperty.call(payload, 'elapsedSimulationDays')) {
                        elapsedSimulationDays.value = Number(payload.elapsedSimulationDays) || 0;
                    }
                    if (Object.prototype.hasOwnProperty.call(payload, 'dailyProductionHistoryRecent')) {
                        dailyProductionHistoryRecent.value = Array.isArray(payload.dailyProductionHistoryRecent)
                            ? payload.dailyProductionHistoryRecent
                            : [];
                    }
                    if (Object.prototype.hasOwnProperty.call(payload, 'simulationSpeedMultiplier') ||
                        Object.prototype.hasOwnProperty.call(payload, 'actualTime') ||
                        Object.prototype.hasOwnProperty.call(payload, 'simulationTime')) {
                        elapsedSimulationDays.value = Number(
                            ((simulationTime.value || 0) / 86400).toFixed(4)
                        );
                        simulationDayIndex.value = Math.floor((simulationTime.value || 0) / 86400);
                        if (!Object.prototype.hasOwnProperty.call(payload, 'plannedProductionDays')) {
                            const payloadProductionTime =
                                payload &&
                                payload.vcppsData &&
                                payload.vcppsData.data &&
                                payload.vcppsData.data.productionTime !== undefined &&
                                payload.vcppsData.data.productionTime !== null
                                    ? payload.vcppsData.data.productionTime
                                    : undefined;
                            const lastProductionTime =
                                window.lastVcppsData &&
                                window.lastVcppsData.data &&
                                window.lastVcppsData.data.productionTime !== undefined &&
                                window.lastVcppsData.data.productionTime !== null
                                    ? window.lastVcppsData.data.productionTime
                                    : undefined;
                            const cfg = payloadProductionTime !== undefined ? payloadProductionTime : lastProductionTime;
                            plannedProductionDays.value = Number(cfg) || 0;
                        }
                        skuSwitchingMode.value = payload.skuSwitchingMode || 'none';
                        status.value = payload.status || 'running';
                    }
                }
            },

            [TOPICS.SKU_PRODUCTION]: (payload) => {
                // Only update SKU data if it belongs to current vCPPS session
                if (!payload.sessionInfo ||
                    (payload.sessionInfo.userId === userId.value &&
                        payload.sessionInfo.vcppsId === vcppsId.value)) {
                    activeSku.value = payload.activeSku || 'N/A';
                    skuProduction.value = payload.skuProduction || {};
                    addExecutionLog(`Active SKU: ${activeSku.value}, Production updated`);
                } else {
                    console.log(`[vCPPS ${vcppsId.value}] Ignoring SKU data from vCPPS ${payload.sessionInfo?.vcppsId}`);
                }
            },

            [TOPICS.SENSOR_STATES]: (payload) => {
                // Only update sensor data if it belongs to current vCPPS session
                if (!payload.sessionInfo ||
                    (payload.sessionInfo.userId === userId.value &&
                        payload.sessionInfo.vcppsId === vcppsId.value)) {
                    // Normalize keys to PA IDs and filter by active SKU
                    const normalizeAndFilter = (obj) => {
                        const { nameToId } = getProcessAreaMaps();
                        const result = {};
                        Object.keys(obj || {}).forEach(rawKey => {
                            const paId = nameToId[rawKey] || rawKey;
                            if (!isProcessAreaVisibleForActiveSku(paId)) return;
                            result[paId] = { ...(result[paId] || {}), ...(obj[rawKey] || {}) };
                        });
                        return result;
                    };
                    sensorData.value = normalizeAndFilter(payload);

                    // Extract AMBP data if present and belongs to current session
                    if (payload.ambpConfigs) {
                        ambpConfigs.value = payload.ambpConfigs;
                    }
                    if (payload.ambpStatus) {
                        ambpStatus.value = payload.ambpStatus;
                    }
                    if (payload.behaviorProfiles) {
                        behaviorProfiles.value = payload.behaviorProfiles;
                    }
                    if (payload.statisticalData) {
                        statisticalData.value = payload.statisticalData;
                    }
                } else {
                    console.log(`[vCPPS ${vcppsId.value}] Ignoring sensor data from vCPPS ${payload.sessionInfo?.vcppsId}`);
                }
            },

            [TOPICS.ACTUATOR_STATES]: (payload) => {
                // Only update actuator data if it belongs to current vCPPS session
                if (!payload.sessionInfo ||
                    (payload.sessionInfo.userId === userId.value &&
                        payload.sessionInfo.vcppsId === vcppsId.value)) {
                    const normalizeAndFilter = (obj) => {
                        const { nameToId } = getProcessAreaMaps();
                        const result = {};
                        Object.keys(obj || {}).forEach(rawKey => {
                            const paId = nameToId[rawKey] || rawKey;
                            if (!isProcessAreaVisibleForActiveSku(paId)) return;
                            result[paId] = { ...(result[paId] || {}), ...(obj[rawKey] || {}) };
                        });
                        return result;
                    };
                    actuatorStates.value = normalizeAndFilter(payload);
                } else {
                    console.log(`[vCPPS ${vcppsId.value}] Ignoring actuator data from vCPPS ${payload.sessionInfo?.vcppsId}`);
                }
            },

            [TOPICS.MACHINE_STATES]: (payload) => {
                // Only update machine state data if it belongs to current vCPPS session
                if (!payload.sessionInfo ||
                    (payload.sessionInfo.userId === userId.value &&
                        payload.sessionInfo.vcppsId === vcppsId.value)) {
                    // Store the machine states from the node - already filtered by active SKU
                    machineStatesFromNode.value = payload || {};
                    addExecutionLog(`Machine states updated for ${Object.keys(payload || {}).length} process areas`);
                } else {
                    console.log(`[vCPPS ${vcppsId.value}] Ignoring machine states from vCPPS ${payload.sessionInfo?.vcppsId}`);
                }
            },

            [TOPICS.PRODUCTION_COUNTS]: (payload) => {
                if (!payload.sessionInfo ||
                    (payload.sessionInfo.userId === userId.value &&
                        payload.sessionInfo.vcppsId === vcppsId.value)) {
                    productionCounts.value = payload || {};
                } else {
                    // ignore foreign session message
                }
            },

            [TOPICS.DEFECT_STATUS]: (payload) => {
                defectStatus.value = payload || {};
                defectData.value = payload || {};
            },

            [TOPICS.DEFECTS]: (payload) => {
                // Only update defect data if it belongs to current vCPPS session
                if (!payload.sessionInfo ||
                    (payload.sessionInfo.userId === userId.value &&
                        payload.sessionInfo.vcppsId === vcppsId.value)) {
                    const normalizeAndFilter = (obj) => {
                        const { nameToId } = getProcessAreaMaps();
                        const result = {};
                        Object.keys(obj || {}).forEach(rawKey => {
                            if (rawKey === 'sessionInfo') return;
                            const paId = nameToId[rawKey] || rawKey;
                            if (!isProcessAreaVisibleForActiveSku(paId)) return;
                            result[paId] = { ...(result[paId] || {}), ...(obj[rawKey] || {}) };
                        });
                        return result;
                    };
                    defectData.value = normalizeAndFilter(payload);
                } else {
                    console.log(`[vCPPS ${vcppsId.value}] Ignoring defect data from vCPPS ${payload.sessionInfo?.vcppsId}`);
                }
            },

            [TOPICS.WIP_DATA]: (payload) => {
                // Only update WIP data if it belongs to current vCPPS session
                if (!payload.sessionInfo ||
                    (payload.sessionInfo.userId === userId.value &&
                        payload.sessionInfo.vcppsId === vcppsId.value)) {

                    const wipCounts = payload.counts || {};
                    const wipCapacities = payload.capacities || {};

                    const combinedStatus = {};
                    Object.keys(wipCounts).forEach(binName => {
                        combinedStatus[binName] = {
                            currentValue: wipCounts[binName],
                            capacity: wipCapacities[binName] || 'Unknown'
                        };
                    });

                    wipBinStatus.value = combinedStatus;
                    wipBinCapacities.value = wipCapacities;
                } else {
                    console.log(`[vCPPS ${vcppsId.value}] Ignoring WIP data from vCPPS ${payload.sessionInfo?.vcppsId}`);
                }
            },

            [TOPICS.VCPPS_DATA]: (payload) => {
                window.lastVcppsData = payload;
                hydrateAmbpFromVcpps(payload);
            },

            [TOPICS.AMBP_CONFIGS]: (payload) => {
                const raw = payload?.data || payload || {};
                if (raw.sessionInfo &&
                    (raw.sessionInfo.userId !== userId.value ||
                        raw.sessionInfo.vcppsId !== vcppsId.value)) {
                    return;
                }
                const { sessionInfo: _ignored, ...incoming } = raw;
                ambpConfigs.value = { ...ambpConfigs.value, ...incoming };
                applyStatisticalFromConfigs(ambpConfigs.value);
            },

            [TOPICS.AMBP_STATUS]: (payload) => {
                const raw = payload?.data || payload || {};
                if (raw.sessionInfo &&
                    (raw.sessionInfo.userId !== userId.value ||
                        raw.sessionInfo.vcppsId !== vcppsId.value)) {
                    return;
                }
                const { sessionInfo: _ignored, ...status } = raw;
                if (status.configured && !status.enabled) {
                    ambpStatus.value = { ...ambpStatus.value, ...status };
                } else {
                    ambpStatus.value = status;
                }
            },

            [TOPICS.BEHAVIOR_PROFILES]: (payload) => {
                const raw = payload?.data || payload || {};
                if (raw.sessionInfo &&
                    (raw.sessionInfo.userId !== userId.value ||
                        raw.sessionInfo.vcppsId !== vcppsId.value)) {
                    return;
                }
                const { sessionInfo: _ignored, ...profiles } = raw;
                behaviorProfiles.value = profiles;
            },

            [TOPICS.STATISTICAL_DATA]: (payload) => {
                const raw = payload?.data || payload || {};
                if (raw.sessionInfo &&
                    (raw.sessionInfo.userId !== userId.value ||
                        raw.sessionInfo.vcppsId !== vcppsId.value)) {
                    return;
                }
                const { sessionInfo: _ignored, ...stats } = raw;
                if (stats.configuredOnly) {
                    if (!statisticalData.value?.totalEnabledComponents || statisticalData.value?.configuredOnly) {
                        statisticalData.value = stats;
                    }
                } else {
                    statisticalData.value = stats;
                }
            },

            [TOPICS.MACHINE_GROUPS]: (payload) => {
                if (!payload.sessionInfo ||
                    (payload.sessionInfo.userId === userId.value &&
                        payload.sessionInfo.vcppsId === vcppsId.value)) {
                    machineGroups.value = payload || {};
                }
            }
        };

        // Process incoming messages
        const handleMessage = (msg) => {
            try {
                // Check if message belongs to current session
                if (!isSessionMessage(msg)) return;

                const handler = messageHandlers[msg.topic];
                if (handler) {
                    handler(msg.payload);
                } else {
                    console.warn(`No handler found for topic: ${msg.topic}`);
                }

            } catch (error) {
                console.error('Error processing message:', error);
                addExecutionLog(`Error: ${error.message}`);
            }
        };
        const formattedSessionTime = computed(() => {
            const minutes = Math.floor(sessionTime.value / 60);
            const seconds = sessionTime.value % 60;
            return `${minutes}:${seconds.toString().padStart(2, '0')}`;
        });
        const formattedVcppsDuration = computed(() => {
            const createdAtMs = simulationCreatedAt.value ? new Date(simulationCreatedAt.value).getTime() : NaN;
            const runtimeSeconds = Number.isFinite(createdAtMs)
                ? Math.max(0, Math.floor((nowTick.value - createdAtMs) / 1000))
                : Math.floor(vcppsDuration.value || 0);
            const totalSeconds = runtimeSeconds;
            const hours = Math.floor(totalSeconds / 3600);
            const minutes = Math.floor((totalSeconds % 3600) / 60);
            const seconds = totalSeconds % 60;
            return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
        });

        const wipDataReady = computed(() => {
            return Object.keys(wipBinStatus.value).length > 0 &&
                Object.keys(wipBinCapacities.value).length > 0;
        });

        const currentSkuProductionCounts = computed(() => {
            const sku = activeSku.value;
            if (!sku || sku === 'N/A') {
                return {};
            }

            const counts = productionCounts.value;

            // Extract production data for the active SKU
            const skuData = counts?.[sku];

            if (!skuData) {
                return {};
            }

            // Filter by active process areas only
            const result = {};
            Object.keys(skuData).forEach(processAreaId => {
                if (isProcessAreaVisibleForActiveSku(processAreaId)) {
                    result[processAreaId] = skuData[processAreaId];
                }
            });
            return result;
        });

        // Calculate combined production for machine groups
        const groupedProductionCounts = computed(() => {
            const groups = {};
            const prodCounts = currentSkuProductionCounts.value;
            const groupsData = machineGroups.value;

            Object.entries(groupsData).forEach(([groupKey, groupInfo]) => {
                const {groupId, processArea, machines} = groupInfo;

                let totalCount = 0;
                let unit = 'parts';
                let mode = 'discrete';
                const machineCounts = {};

                machines.forEach(machineName => {
                    const machineData = prodCounts[processArea]?.[machineName];
                    if (machineData) {
                        totalCount += machineData.count || 0;
                        unit = machineData.unit || unit;
                        mode = machineData.mode || mode;
                        machineCounts[machineName] = machineData.count || 0;
                    }
                });

                groups[groupKey] = {
                    groupId,
                    processArea,
                    machines,
                    totalCount,
                    unit,
                    mode,
                    machineCounts
                };
            });

            return groups;
        });

        // Temporarily disabled chart functionality
        /* function createChart(processArea, machine, sensor, data) {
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
        } */        // Temporarily disabled chart updates
        /* watch(sensorData, (newData) => {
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
        }, { deep: true }); */

        onMounted(() => {
            // Start session timer
            setInterval(() => {
                sessionTime.value++;
                vcppsDuration.value++;
                nowTick.value = Date.now();
            }, 1000);

            // Initialize URL parameters
            const params = getUrlParams();
            const previousVcppsId = vcppsId.value;

            userId.value = params.userId;
            companyId.value = params.companyId;
            vcppsId.value = params.vcppsId;
            simulationSMID.value = params.simulationSMID;

            // Clear AMBP data if vcppsId changed
            if (previousVcppsId !== 'N/A' && previousVcppsId !== params.vcppsId) {
                clearAmbpData();
            }

            const startDashboardSession = () => {
                if (dashboardInitStarted.value) return;
                dashboardInitStarted.value = true;

                // Initial data requests
                sendMessage(TOPICS.GET_LOGO, { userId: userId.value });
                sendMessage(TOPICS.GET_VCPPS_STATES, {
                    userId: userId.value,
                    vcppsId: vcppsId.value
                });

                // Set up refresh interval for vcpps states
                setInterval(() => {
                    sendMessage(TOPICS.GET_VCPPS_STATES, {
                        userId: userId.value,
                        vcppsId: vcppsId.value
                    });
                }, CONFIG.REFRESH_INTERVAL);

                // Set up message handling
                uibuilder.onChange('msg', handleMessage);

                // Set up heartbeat to maintain session
                setInterval(() => {
                    sendMessage(TOPICS.SESSION_HEARTBEAT, {
                        userId: userId.value,
                        vcppsId: vcppsId.value,
                        timestamp: new Date().toISOString()
                    });
                }, CONFIG.HEARTBEAT_INTERVAL);

                // Initialize Tabulator table (delay to ensure DOM is ready)
                setTimeout(() => {
                    initMachineTable();
                }, 1000);
            };

            // Avoid sending before uibuilder has a connected client id.
            try { uibuilder.start(); } catch (e) { console.warn('uibuilder.start failed or already started', e); }
            uibuilder.onChange('ioConnected', (connected) => {
                if (connected) startDashboardSession();
            });
            // Fallback in case ioConnected event is missed.
            setTimeout(() => startDashboardSession(), 1200);
        });

        // Watch for vcppsId changes and clear AMBP data accordingly
        watch(vcppsId, (newVcppsId, oldVcppsId) => {
            if (oldVcppsId && oldVcppsId !== newVcppsId) {
                console.log(`vCPPS ID changed from ${oldVcppsId} to ${newVcppsId} - clearing AMBP data`);
                clearAmbpData();
            }
        });

        // Tooltip functions
        const showTooltip = (event, content) => {
            const tooltip = document.getElementById('tooltip');
            if (tooltip) {
                tooltip.textContent = content;
                tooltip.style.display = 'block';
                
                // Position tooltip near mouse
                const rect = event.target.getBoundingClientRect();
                tooltip.style.left = (rect.right + 10) + 'px';
                tooltip.style.top = (rect.top - 10) + 'px';
                
                // Adjust if tooltip goes off screen
                const tooltipRect = tooltip.getBoundingClientRect();
                if (tooltipRect.right > window.innerWidth) {
                    tooltip.style.left = (rect.left - tooltipRect.width - 10) + 'px';
                }
                if (tooltipRect.top < 0) {
                    tooltip.style.top = '10px';
                }
            }
        };

        const hideTooltip = () => {
            const tooltip = document.getElementById('tooltip');
            if (tooltip) {
                tooltip.style.display = 'none';
            }
        };

        // Generate AMBP tooltip content based on sensor type and analysis
        const getAmbpTooltip = (sensorName, sensor) => {
            if (!sensor || !sensor.analysis) {
                return 'No analysis data available';
            }

            const analysis = sensor.analysis;
            let tooltip = '';

            // Determine AMBP type from sensor name
            if (sensorName.includes('MTTF')) {
                tooltip = generateMttfTooltip(sensorName, sensor);
            } else if (sensorName.includes('Flow_Rate')) {
                tooltip = generateFlowTooltip(sensorName, sensor);
            } else if (sensorName.includes('Energy')) {
                tooltip = generateEnergyTooltip(sensorName, sensor);
            } else if (sensorName.includes('Defects')) {
                tooltip = generateQualityTooltip(sensorName, sensor);
            } else if (sensorName.includes('Supply_Delay')) {
                tooltip = generateSupplyTooltip(sensorName, sensor);
            } else {
                tooltip = 'Unknown AMBP type';
            }

            return tooltip;
        };

        // Generate MTTF tooltip
        const generateMttfTooltip = (sensorName, sensor) => {
            const analysis = sensor.analysis;
            let tooltip = `🔧 MTTF (Mean Time To Failure)\n`;
            tooltip += `Current Value: ${sensor.currentValue} ${sensor.unit}\n\n`;

            if (sensorName.includes('Machine_MTTF')) {
                tooltip += `📊 System-Level Analysis:\n`;
                tooltip += `• Calculation: ${analysis.calculationMethod || 'N/A'}\n`;
                tooltip += `• Data Source: ${analysis.dataSource || 'N/A'}\n`;
                tooltip += `• Confidence: ${analysis.confidence || 'N/A'}\n`;
                
                if (analysis.componentAggregation) {
                    tooltip += `• Components: ${analysis.componentAggregation.componentCount} total\n`;
                    tooltip += `• Sensor Avg: ${analysis.componentAggregation.sensorAverage} cycles\n`;
                    tooltip += `• Actuator Avg: ${analysis.componentAggregation.actuatorAverage} cycles\n`;
                }
                
                if (analysis.systemReliabilityFactor) {
                    tooltip += `• System Reliability: ${(parseFloat(analysis.systemReliabilityFactor) * 100).toFixed(0)}%\n`;
                }
                
                if (analysis.systemAvailability) {
                    tooltip += `• System Availability: ${analysis.systemAvailability}%\n`;
                }
                
                if (analysis.trendInterpretation) {
                    tooltip += `• Trend: ${analysis.trendInterpretation}\n`;
                }
            } else {
                tooltip += `📊 Component-Level Analysis:\n`;
                tooltip += `• Component: ${analysis.componentType || 'N/A'}\n`;
                tooltip += `• Category: ${analysis.componentCategory || 'N/A'}\n`;
                tooltip += `• Reliability Factor: ${analysis.componentMultiplier ? (analysis.componentMultiplier * 100).toFixed(0) : 'N/A'}%\n`;
                
                if (analysis.mttfDetails) {
                    tooltip += `• Distribution: ${analysis.mttfDetails.distributionUsed || 'N/A'}\n`;
                    tooltip += `• Failure Mode: ${analysis.mttfDetails.failureMode || 'N/A'}\n`;
                    if (analysis.mttfDetails.weibullShape) {
                        tooltip += `• Weibull β: ${analysis.mttfDetails.weibullShape.toFixed(2)}\n`;
                        tooltip += `• Weibull η: ${analysis.mttfDetails.weibullScale.toFixed(0)} cycles\n`;
                    }
                }
            }

            return tooltip;
        };

        // Generate Flow Rate tooltip
        const generateFlowTooltip = (sensorName, sensor) => {
            const analysis = sensor.analysis;
            let tooltip = `🌊 Liquid Flow Rate\n`;
            tooltip += `Current Value: ${sensor.currentValue} ${sensor.unit}\n\n`;

            tooltip += `📊 Flow Analysis:\n`;
            tooltip += `• Data Source: ${analysis.dataSource || 'N/A'}\n`;
            tooltip += `• Confidence: ${analysis.confidence || 'N/A'}\n`;

            if (analysis.flowDetails) {
                tooltip += `• Distribution: ${analysis.flowDetails.distribution || 'N/A'}\n`;
                tooltip += `• Interpretation: ${analysis.flowDetails.interpretation || 'N/A'}\n`;
                
                if (analysis.flowDetails.mean) {
                    tooltip += `• Mean Flow: ${analysis.flowDetails.mean.toFixed(1)} L/min\n`;
                }
                if (analysis.flowDetails.stdDev) {
                    tooltip += `• Std Dev: ${analysis.flowDetails.stdDev.toFixed(1)} L/min\n`;
                }
                if (analysis.flowDetails.valveEffect) {
                    tooltip += `• Valve Effect: ${analysis.flowDetails.valveEffect}\n`;
                }
            }

            return tooltip;
        };

        // Generate Energy tooltip
        const generateEnergyTooltip = (sensorName, sensor) => {
            const analysis = sensor.analysis;
            let tooltip = `⚡ Energy Consumption\n`;
            tooltip += `Current Value: ${sensor.currentValue} ${sensor.unit}\n\n`;

            tooltip += `📊 Energy Analysis:\n`;
            tooltip += `• Data Source: ${analysis.dataSource || 'N/A'}\n`;
            tooltip += `• Confidence: ${analysis.confidence || 'N/A'}\n`;

            if (analysis.energyDetails) {
                tooltip += `• Distribution: ${analysis.energyDetails.distribution || 'N/A'}\n`;
                tooltip += `• Interpretation: ${analysis.energyDetails.interpretation || 'N/A'}\n`;
                
                if (analysis.energyDetails.mean) {
                    tooltip += `• Mean Power: ${analysis.energyDetails.mean.toFixed(1)} kW\n`;
                }
                if (analysis.energyDetails.stdDev) {
                    tooltip += `• Std Dev: ${analysis.energyDetails.stdDev.toFixed(1)} kW\n`;
                }
                if (analysis.energyDetails.motorEfficiency) {
                    tooltip += `• Motor Efficiency: ${analysis.energyDetails.motorEfficiency}\n`;
                }
                if (analysis.energyDetails.decayRate) {
                    tooltip += `• Decay Rate: ${analysis.energyDetails.decayRate}\n`;
                }
            }

            return tooltip;
        };

        // Generate Quality tooltip
        const generateQualityTooltip = (sensorName, sensor) => {
            const analysis = sensor.analysis;
            let tooltip = `🔍 Quality Control (Defects)\n`;
            tooltip += `Current Value: ${sensor.currentValue} ${sensor.unit}\n\n`;

            tooltip += `📊 Quality Analysis:\n`;
            tooltip += `• Data Source: ${analysis.dataSource || 'N/A'}\n`;
            tooltip += `• Confidence: ${analysis.confidence || 'N/A'}\n`;

            if (analysis.qualityDetails) {
                tooltip += `• Distribution: ${analysis.qualityDetails.distribution || 'N/A'}\n`;
                tooltip += `• Interpretation: ${analysis.qualityDetails.interpretation || 'N/A'}\n`;
                
                // Handle insufficient data case
                if (analysis.qualityDetails.dataSource === 'insufficient_data') {
                    tooltip += `• Status: ✅ PERFECT QUALITY\n`;
                    tooltip += `• Data Points: ${analysis.qualityDetails.totalDataPoints || 'N/A'}\n`;
                    tooltip += `• Message: ${analysis.qualityDetails.message || 'No defects detected'}\n`;
                } else if (analysis.qualityDetails.distribution === 'actual') {
                    // Actual defect data case
                    tooltip += `• Total Defects: ${analysis.qualityDetails.defectCount || 'N/A'}\n`;
                    tooltip += `• Data Points: ${analysis.qualityDetails.totalDataPoints || 'N/A'}\n`;
                    tooltip += `• Defect Rate: ${analysis.qualityDetails.defectRate ? analysis.qualityDetails.defectRate.toFixed(4) : 'N/A'}\n`;
                    if (analysis.qualityDetails.lastDefectSku) {
                        tooltip += `• Last Defect SKU: ${analysis.qualityDetails.lastDefectSku}\n`;
                    }
                } else {
                    // Statistical fallback case
                    if (analysis.qualityDetails.defectRate) {
                        tooltip += `• Defect Rate: ${analysis.qualityDetails.defectRate}\n`;
                    }
                    if (analysis.qualityDetails.trials) {
                        tooltip += `• Trials: ${analysis.qualityDetails.trials}\n`;
                    }
                    if (analysis.qualityDetails.probability) {
                        tooltip += `• Probability: ${(analysis.qualityDetails.probability * 100).toFixed(2)}%\n`;
                    }
                }
            }

            return tooltip;
        };

        // Generate Supply Chain tooltip
        const generateSupplyTooltip = (sensorName, sensor) => {
            const analysis = sensor.analysis;
            let tooltip = `📦 Supply Chain Delay\n`;
            tooltip += `Current Value: ${sensor.currentValue} ${sensor.unit}\n\n`;

            tooltip += `📊 Supply Analysis:\n`;
            tooltip += `• Data Source: ${analysis.dataSource || 'N/A'}\n`;
            tooltip += `• Confidence: ${analysis.confidence || 'N/A'}\n`;

            if (analysis.supplyDetails) {
                tooltip += `• Distribution: ${analysis.supplyDetails.distribution || 'N/A'}\n`;
                tooltip += `• Interpretation: ${analysis.supplyDetails.interpretation || 'N/A'}\n`;
                
                // Handle insufficient data case
                if (analysis.supplyDetails.dataSource === 'insufficient_data' || analysis.supplyDetails.dataSource === 'invalid_timing') {
                    tooltip += `• Status: ⚠️ INSUFFICIENT DATA\n`;
                    tooltip += `• Data Points: ${analysis.supplyDetails.dataPoints || 'N/A'}\n`;
                    tooltip += `• Message: ${analysis.supplyDetails.message || 'No material flow detected'}\n`;
                } else {
                    // Normal data case
                    if (analysis.supplyDetails.mean) {
                        tooltip += `• Mean Volume: ${analysis.supplyDetails.mean.toFixed(1)} kg\n`;
                    }
                    if (analysis.supplyDetails.stdDev) {
                        tooltip += `• Std Dev: ${analysis.supplyDetails.stdDev.toFixed(1)} kg\n`;
                    }
                    if (analysis.supplyDetails.arrivalRate) {
                        tooltip += `• Arrival Rate: ${analysis.supplyDetails.arrivalRate.toFixed(4)} arrivals/min\n`;
                    }
                    if (analysis.supplyDetails.averageInterArrivalTime) {
                        tooltip += `• Avg Inter-arrival: ${analysis.supplyDetails.averageInterArrivalTime.toFixed(1)} min\n`;
                    }
                    if (analysis.supplyDetails.dataPoints) {
                        tooltip += `• Inter-arrival Data Points: ${analysis.supplyDetails.dataPoints}\n`;
                    }
                    if (analysis.supplyDetails.totalDataPoints) {
                        tooltip += `• Total History Points: ${analysis.supplyDetails.totalDataPoints}\n`;
                    }
                    if (analysis.supplyDetails.bottleneckEffect) {
                        tooltip += `• Bottleneck Effect: ${analysis.supplyDetails.bottleneckEffect}\n`;
                    }
                }
            }

            return tooltip;
        };

        // Helper function to calculate machine states based on available data
        const calculateMachineStates = () => {
            const machineStates = {};
            const now = new Date();

            // Normalize actuatorStates keys to PA IDs on-the-fly to avoid message order issues
            const src = actuatorStates.value || {};
            const normalizedById = {};
            Object.keys(src).forEach(rawKey => {
                const id = normalizeProcessAreaKey(rawKey);
                if (!isProcessAreaVisibleForActiveSku(id)) return;
                normalizedById[id] = { ...(normalizedById[id] || {}), ...(src[rawKey] || {}) };
            });

            Object.keys(normalizedById).forEach(processAreaId => {
                if (!machineStates[processAreaId]) machineStates[processAreaId] = {};
                const machinesObj = normalizedById[processAreaId] || {};
                Object.keys(machinesObj).forEach(machineName => {
                    const machineState = calculateSingleMachineState(processAreaId, machineName, now);
                    machineStates[processAreaId][machineName] = machineState;
                });
            });

            return machineStates;
        };

        // Calculate state for a single machine
        const calculateSingleMachineState = (processArea, machineName, timestamp) => {
            // Get machine data from different sources
            const { idToName } = getProcessAreaMaps();
            const paNameFallback = idToName[processArea] || processArea;
            const actuatorData = (actuatorStates.value?.[processArea]?.[machineName])
                || (actuatorStates.value?.[paNameFallback]?.[machineName]);
            const productionData = (productionCounts.value?.[processArea]?.[machineName])
                || (productionCounts.value?.[paNameFallback]?.[machineName]);
            const machineSensorData = (sensorData.value?.[processArea]?.[machineName])
                || (sensorData.value?.[paNameFallback]?.[machineName]);
            const machineDefectData = (defectData.value?.[processArea]?.[machineName])
                || (defectData.value?.[paNameFallback]?.[machineName]);
            
            // Check if machine is powered (any actuator is ON)
            const isPowered = actuatorData && Object.values(actuatorData).some(actuator => {
                if (typeof actuator.currentValue === 'boolean') return actuator.currentValue;
                if (typeof actuator.currentValue === 'string') return actuator.currentValue.toLowerCase() === 'true';
                if (typeof actuator.currentValue === 'number') return actuator.currentValue > 0;
                return false;
            });
            
            // Check production activity
            const productionActivity = analyzeProductionActivity(productionData);
            
            // Check WIP bin status
            const wipStatus = analyzeWIPStatus(processArea, machineName);
            
            // Check quality status
            const qualityStatus = analyzeQualityStatus(machineDefectData);
            
            // Determine machine state based on all factors
            let state = determineMachineState({
                isPowered,
                productionActivity,
                wipStatus,
                qualityStatus,
                processArea,
                machineName
            });
            
            // Add metadata
            state.timestamp = timestamp;
            state.lastUpdated = timestamp.toISOString();
            state.dataSources = {
                actuatorData: !!actuatorData,
                productionData: !!productionData,
                sensorData: !!machineSensorData,
                defectData: !!machineDefectData,
                wipData: !!wipBinStatus.value
            };
            
            return state;
        };

        // Analyze production activity
        const analyzeProductionActivity = (productionData) => {
            if (!productionData) return { hasProduction: false, totalProduction: 0, recentActivity: false };
            
            let totalProduction = 0;
            let hasRecentActivity = false;
            
            // Sum production across all SKUs
            Object.keys(productionData).forEach(skuName => {
                const skuData = productionData[skuName];
                if (skuData && typeof skuData.currentValue === 'number') {
                    totalProduction += skuData.currentValue;
                }
                
                // Check for recent activity (last 3 data points, which is ~15 seconds with 5-second intervals)
                if (skuData && skuData.history && skuData.history.length > 1) {
                    const recentEntries = skuData.history.slice(0, 3); // Last 3 entries
                    const hasIncrease = recentEntries.some((entry, index) => {
                        if (index === 0) return false;
                        return entry.value > recentEntries[index - 1].value;
                    });
                    if (hasIncrease) hasRecentActivity = true;
                }
            });
            
            return {
                hasProduction: totalProduction > 0,
                totalProduction: totalProduction,
                recentActivity: hasRecentActivity
            };
        };

        // Analyze WIP bin status for this machine
        const analyzeWIPStatus = (processArea, machineName) => {
            if (!wipBinStatus.value) return { inputAvailable: true, outputAvailable: true };
            
            // Dynamically determine input and output WIP bins from machine configuration
            let inputBin = null;
            let outputBin = null;
            
            const vcppsData = window.lastVcppsData;
            if (vcppsData?.data?.processAreas) {
                // Find the machine in the configuration
                const allProcessAreas = Object.values(vcppsData.data.processAreas).flat();
                const processAreaConfig = allProcessAreas.find(pa => 
                    pa.id === processArea || pa.name === processArea
                );
                
                if (processAreaConfig) {
                    const machineConfig = processAreaConfig.machineries?.find(m => m.name === machineName);
                    
                    if (machineConfig) {
                        // Get input source
                        const inputSource = machineConfig.inputSources?.[0];
                        if (inputSource?.type === 'wipBin') {
                            inputBin = wipBinStatus.value[inputSource.name];
                        }
                        
                        // Get output destination
                        const outputDest = machineConfig.outputDestinations?.[0];
                        if (outputDest?.type === 'wipBin') {
                            outputBin = wipBinStatus.value[outputDest.name];
                        }
                    }
                }
            }
            
            return {
                inputAvailable: !inputBin || (inputBin.currentValue > 0),
                outputAvailable: !outputBin || (outputBin.currentValue < (outputBin.capacity || 100)),
                inputBin: inputBin,
                outputBin: outputBin
            };
        };

        // Analyze quality status
        const analyzeQualityStatus = (defectData) => {
            if (!defectData) return { hasDefects: false, defectCount: 0, qualityIssue: false };
            
            const defectCount = defectData.count?.currentValue || 0;
            const hasDefects = defectCount > 0;
            
            // Consider it a quality issue if defects > 5% of production
            // Note: We'll calculate production data in the calling function
            const defectRate = 0; // Will be calculated in determineMachineState
            const qualityIssue = false; // Will be calculated in determineMachineState
            
            return {
                hasDefects: hasDefects,
                defectCount: defectCount,
                defectRate: defectRate,
                qualityIssue: qualityIssue
            };
        };

        // Determine final machine state
        const determineMachineState = ({ isPowered, productionActivity, wipStatus, qualityStatus, processArea, machineName }) => {
            // Calculate defect rate based on production data
            const productionData = productionCounts.value?.[processArea]?.[machineName];
            let totalProduction = 0;
            if (productionData) {
                Object.values(productionData).forEach(skuData => {
                    if (skuData && typeof skuData.currentValue === 'number') {
                        totalProduction += skuData.currentValue;
                    }
                });
            }
            
            const defectRate = totalProduction > 0 ? (qualityStatus.defectCount / totalProduction) * 100 : 0;
            const qualityIssue = defectRate > 5; // 5% threshold
            
            // Machine is not powered
            if (!isPowered) {
                return {
                    state: 'MAINTENANCE',
                    display: '🔧 MAINTENANCE',
                    description: 'Machine is powered off or under maintenance',
                    severity: 'warning',
                    color: '#ff9500'
                };
            }
            
            // Quality issue detected
            if (qualityIssue) {
                return {
                    state: 'QUALITY_ISSUE',
                    display: '⚠️ QUALITY ISSUE',
                    description: `Machine producing defects (${defectRate.toFixed(1)}% defect rate)`,
                    severity: 'error',
                    color: '#ff3b30',
                    details: {
                        defectCount: qualityStatus.defectCount,
                        defectRate: defectRate
                    }
                };
            }
            
            // No production activity
            if (!productionActivity.hasProduction) {
                // Check if starved (no input material)
                if (!wipStatus.inputAvailable) {
                    return {
                        state: 'STARVED',
                        display: '🔴 STARVED',
                        description: 'Machine waiting for input material',
                        severity: 'error',
                        color: '#ff3b30',
                        details: {
                            inputBin: wipStatus.inputBin?.currentValue || 0,
                            inputCapacity: wipStatus.inputBin?.capacity || 0
                        }
                    };
                }
                
                // Machine is idle
                return {
                    state: 'IDLE',
                    display: '🟡 IDLE',
                    description: 'Machine is ready but no parts available',
                    severity: 'info',
                    color: '#ffcc00'
                };
            }
            
            // Machine is processing
            if (productionActivity.recentActivity) {
                // Check if blocked (output full)
                if (!wipStatus.outputAvailable) {
                    return {
                        state: 'BLOCKED',
                        display: '🔴 BLOCKED',
                        description: 'Machine cannot output - downstream full',
                        severity: 'error',
                        color: '#ff3b30',
                        details: {
                            outputBin: wipStatus.outputBin?.currentValue || 0,
                            outputCapacity: wipStatus.outputBin?.capacity || 0
                        }
                    };
                }
                
                // Check if optimal (good throughput, no issues)
                const isOptimal = productionActivity.totalProduction > 10 && !qualityStatus.hasDefects;
                if (isOptimal) {
                    return {
                        state: 'OPTIMAL',
                        display: '🟢 OPTIMAL',
                        description: 'Machine operating at optimal efficiency',
                        severity: 'success',
                        color: '#34c759',
                        details: {}
                    };
                }
                
                // Normal processing
                return {
                    state: 'PROCESSING',
                    display: '🟢 PROCESSING',
                    description: productionActivity.recentActivity ? 
                        'Machine is actively processing parts' : 
                        'Machine has processed parts but no recent activity',
                    severity: 'success',
                    color: '#34c759',
                    details: {
                        recentActivity: productionActivity.recentActivity
                    }
                };
            }
            
            // Fallback - processing but no recent activity
            return {
                state: 'PROCESSING',
                display: '🟢 PROCESSING',
                description: 'Machine has processed parts but no recent activity',
                severity: 'success',
                color: '#34c759',
                details: {}
            };
        };

        // Computed property for machine states
        const machineStates = computed(() => {
            // Start with machine states from the node (filtered by active SKU and contains sensor/actuator data)
            const nodeStates = machineStatesFromNode.value || {};
            
            // Enhance with calculated states (status, production analytics)
            const calculatedStates = calculateMachineStates();
            
            // Merge the data - node data provides structure and basic info, calculated data provides dynamic status
            const mergedStates = {};
            
            // First, add all states from the node
            Object.keys(nodeStates).forEach(processArea => {
                mergedStates[processArea] = {};
                Object.keys(nodeStates[processArea]).forEach(machineName => {
                    const nodeData = nodeStates[processArea][machineName];
                    const calculatedData = calculatedStates[processArea]?.[machineName] || {};
                    
                    // Merge node data with calculated state information
                    mergedStates[processArea][machineName] = {
                        ...nodeData, // Base machine info from configuration
                        ...calculatedData, // Dynamic status and state info
                        // Preserve sensor and actuator data from node
                        sensors: nodeData.sensors || {},
                        actuators: nodeData.actuators || {},
                        // Use calculated state/status if available, otherwise default
                        state: calculatedData.state || nodeData.status || 'running',
                        display: calculatedData.display || 'Running',
                        lastUpdated: calculatedData.lastUpdated || new Date().toISOString()
                    };
                });
            });
            
            // Also include any calculated states that might not be in the node data
            Object.keys(calculatedStates).forEach(processArea => {
                if (!mergedStates[processArea]) mergedStates[processArea] = {};
                Object.keys(calculatedStates[processArea]).forEach(machineName => {
                    if (!mergedStates[processArea][machineName]) {
                        mergedStates[processArea][machineName] = calculatedStates[processArea][machineName];
                    }
                });
            });
            
            return mergedStates;
        });

        // Enhanced sensor data with proper ID and name structure
        const enhancedSensorData = computed(() => {
            // Use sensor data directly from "Format States for Dashboard" node
            // This already has the correct "ID: Name" format and proper structure
            return sensorData.value || {};
        });

        // Helper to get process area display name from ID
        const getProcessAreaName = (processId) => {
            // Try to get the name from machine states first
            const machines = machineStatesFromNode.value?.[processId];
            if (machines) {
                const firstMachine = Object.values(machines)[0];
                if (firstMachine?.processAreaName) {
                    return firstMachine.processAreaName;
                }
            }
            
            // Try from process areas config
            const { idToName } = getProcessAreaMaps();
            return idToName[processId] || processId;
        };

        // Process areas for config lookup: prefer active SKU slice of processAreas
        const getProcessAreasForMachineLookup = () => {
            const raw = window.lastVcppsData?.data?.processAreas;
            if (!raw) return [];
            if (Array.isArray(raw)) return raw;
            const sku = activeSku.value;
            if (sku && sku !== 'N/A' && Array.isArray(raw[sku])) return raw[sku];
            return getAllProcessAreasArray();
        };

        const findMachineryMeta = (processAreaId, machineNameKey) => {
            if (machineNameKey == null || machineNameKey === '') return null;
            const key = String(machineNameKey);
            const areas = getProcessAreasForMachineLookup();
            const pa = areas.find(p => {
                if (!p) return false;
                const id = p.id != null ? String(p.id) : '';
                const name = p.name != null ? String(p.name) : '';
                const probe = processAreaId != null ? String(processAreaId) : '';
                return id === probe || name === probe;
            });
            if (!pa) return null;
            const list = pa.machineries || pa.machinaries || [];
            return list.find(m => m && String(m.name) === key) || null;
        };

        const stripParentPrefix = (childId, parentId) => {
            if (childId == null || childId === '') return '';
            const child = String(childId).trim();
            if (!parentId) return child;
            const parent = String(parentId).trim();
            if (parent && child.toUpperCase().startsWith(parent.toUpperCase())) {
                const rest = child.slice(parent.length);
                return rest || child;
            }
            return child;
        };

        const formatComponentDisplayName = (component, parentId) => {
            if (!component) return '';
            const name = component.name != null ? String(component.name) : '';
            const shortId = stripParentPrefix(component.id, parentId) || (component.id != null ? String(component.id) : '');
            if (shortId && name) return `${shortId} — ${name}`;
            return shortId || name;
        };

        const findComponentMeta = (processAreaId, machineNameKey, componentKey) => {
            const m = findMachineryMeta(processAreaId, machineNameKey);
            if (!m || componentKey == null) return null;
            const ref = String(componentKey);
            const sensors = m.sensors || [];
            const actuators = m.actuators || [];
            return sensors.find(s => s && (String(s.name) === ref || String(s.id) === ref))
                || actuators.find(a => a && (String(a.name) === ref || String(a.id) === ref))
                || null;
        };

        const formatComponentStateLabel = (processAreaId, machineNameKey, componentKey) => {
            const m = findMachineryMeta(processAreaId, machineNameKey);
            const comp = findComponentMeta(processAreaId, machineNameKey, componentKey);
            if (comp) return formatComponentDisplayName(comp, m?.id);
            if (m?.id) return stripParentPrefix(componentKey, m.id) || String(componentKey);
            return String(componentKey);
        };

        /** Dashboard labels: short id + name within process area context */
        const formatMachineDisplay = (processAreaId, machineNameKey) => {
            const m = findMachineryMeta(processAreaId, machineNameKey);
            if (!m) return String(machineNameKey);
            const name = m.name != null ? String(m.name) : '';
            const shortId = stripParentPrefix(m.id, processAreaId);
            if (shortId && name && shortId !== name) return `${shortId} — ${name}`;
            return shortId || name || (m.id != null ? String(m.id) : String(machineNameKey));
        };

        const formatMachineNamesList = (processAreaId, names) => {
            if (!names || !Array.isArray(names)) return '';
            return names.map(n => formatMachineDisplay(processAreaId, n)).join(', ');
        };

        /** Process area line: "P1 : process1" when id and name differ (same idea as machines) */
        const formatProcessAreaDisplay = (processIdOrName) => {
            if (processIdOrName == null || processIdOrName === '') return '';
            const probe = String(processIdOrName);
            const areas = getProcessAreasForMachineLookup();
            const pa = areas.find(p => {
                if (!p) return false;
                const id = p.id != null ? String(p.id) : '';
                const name = p.name != null ? String(p.name) : '';
                return id === probe || name === probe;
            });
            if (pa) {
                const id = pa.id != null ? String(pa.id) : '';
                const name = pa.name != null ? String(pa.name) : '';
                if (id && name && id !== name) return `${id} : ${name}`;
                return id || name || probe;
            }
            const { idToName, nameToId } = getProcessAreaMaps();
            if (idToName[probe]) {
                const name = idToName[probe];
                return name !== probe ? `${probe} : ${name}` : probe;
            }
            const idFromName = nameToId[probe];
            if (idFromName && idFromName !== probe) return `${idFromName} : ${probe}`;
            return probe;
        };

        // Get overall system status
        const systemStatus = computed(() => {
            const states = machineStates.value;
            let totalMachines = 0;
            let optimalCount = 0;
            let processingCount = 0;
            let idleCount = 0;
            let errorCount = 0;
            
            Object.values(states).forEach(processArea => {
                Object.values(processArea).forEach(machineState => {
                    totalMachines++;
                    switch (machineState.state) {
                        case 'OPTIMAL':
                            optimalCount++;
                            break;
                        case 'PROCESSING':
                            processingCount++;
                            break;
                        case 'IDLE':
                            idleCount++;
                            break;
                        case 'STARVED':
                        case 'BLOCKED':
                        case 'QUALITY_ISSUE':
                        case 'MAINTENANCE':
                            errorCount++;
                            break;
                    }
                });
            });
            
            return {
                totalMachines,
                optimalCount,
                processingCount,
                idleCount,
                errorCount,
                overallStatus: errorCount > 0 ? 'warning' : optimalCount > processingCount ? 'optimal' : 'normal'
            };
        });

        // Function to flatten machine data for Tabulator
        // Fully dynamic - works with any SKU configuration, process areas, and machines
        const getMachineTableData = () => {
            const data = [];
            const vcppsData = window.lastVcppsData;
            
            if (!vcppsData?.data?.processAreas) return data;
            
            // Iterate through all SKUs dynamically (SKU1, SKU2, etc.)
            Object.keys(vcppsData.data.processAreas).forEach(sku => {
                const processAreas = vcppsData.data.processAreas[sku];
                
                processAreas.forEach(processArea => {
                    processArea.machineries?.forEach(machine => {
                        // Get machine state info
                        const stateInfo = machineStates.value?.[processArea.id]?.[machine.name] || {};

                        const prodCount = productionCounts.value?.[sku]?.[processArea.id]?.[machine.name]?.count || 0;
                        const prodUnit = productionCounts.value?.[sku]?.[processArea.id]?.[machine.name]?.unit || 'units';

                        const defectCount = defectStatus.value?.[sku]?.[processArea.id]?.[machine.name]?.count || 0;

                        const qualityRate = prodCount > 0 ? (((prodCount - defectCount) / prodCount) * 100).toFixed(1) : '100.0';

                        const wipInputBin = machine.inputSources?.[0];
                        const wipOutputBin = machine.outputDestinations?.[0];

                        const inputStatus = wipInputBin?.type === 'wipBin' ?
                            (wipBinStatus.value[wipInputBin.name]?.currentValue || 'N/A') : 'Direct';
                        const outputStatus = wipOutputBin?.type === 'wipBin' ?
                            (wipBinStatus.value[wipOutputBin.name]?.currentValue || 'N/A') : 'Direct';

                        const actuatorData = actuatorStates.value?.[processArea.id]?.[machine.name];
                        const hasActiveActuators = actuatorData && Object.values(actuatorData).some(act => {
                            const val = act.currentValue;
                            if (typeof val === 'boolean') return val;
                            if (typeof val === 'number') return val > 0;
                            if (typeof val === 'string') return ['true', '1', 'on'].includes(val.toLowerCase());
                            return false;
                        });

                        const isGrouped = machine.isGrouped || false;
                        const groupWith = machine.groupWith || '';
                        const groupBatchSize = machine.batchSize || 1;

                        const machineDisplay = formatMachineDisplay(processArea.id, machine.name);
                        let groupWithDisplay = groupWith;
                        if (isGrouped && groupWith) {
                            const partner = processArea.machineries?.find(x => x.name === groupWith);
                            if (partner) {
                                groupWithDisplay = formatMachineDisplay(processArea.id, partner.name);
                            }
                        }

                        let batchProgress = null;
                        if (isGrouped && groupBatchSize > 1) {
                            const batchState = window.lastVcppsData?.machineryGroups?.[processArea.id]?.[machine.name];
                            if (batchState) {
                                const collected = batchState.items?.length || 0;
                                const status = batchState.status || 'collecting';
                                batchProgress = {
                                    collected: collected,
                                    total: groupBatchSize,
                                    percentage: (collected / groupBatchSize * 100).toFixed(0),
                                    status: status
                                };
                            }
                        }

                        const processAreaDisplay = (processArea.id != null && String(processArea.id) !== String(processArea.name))
                            ? `${processArea.id} : ${processArea.name}`
                            : (processArea.name != null ? String(processArea.name) : String(processArea.id || ''));

                        data.push({
                            sku: sku,
                            skuDisplay: processArea.skuDisplayName || sku,
                            processArea: processArea.name,
                            processAreaDisplay,
                            processId: processArea.id,
                            machineName: machine.name,
                            machineDisplay,
                            capacity: machine.capacity,
                            batchSize: machine.batchSize || 1,
                            state: stateInfo.display || 'Unknown',
                            stateSeverity: stateInfo.severity || 'normal',
                            stateColor: stateInfo.color || '#999',
                            productionCount: prodCount,
                            productionUnit: prodUnit,
                            defectCount: defectCount,
                            qualityRate: qualityRate,
                            inputWIP: inputStatus,
                            outputWIP: outputStatus,
                            powered: hasActiveActuators ? 'Yes' : 'No',
                            sensorCount: machine.sensors?.length || 0,
                            actuatorCount: machine.actuators?.length || 0,
                            isGrouped: isGrouped,
                            groupWith: groupWith,
                            groupWithDisplay,
                            batchProgress: batchProgress
                        });
                    });
                });
            });
            
            return data;
        };

        // Initialize Tabulator
        const initMachineTable = () => {
            if (typeof Tabulator === 'undefined') {
                console.warn('Tabulator not loaded yet');
                return;
            }

            const tableData = getMachineTableData();
            
            machineTable = new Tabulator("#machine-table", {
                data: tableData,
                reactiveData: true,
                layout: "fitDataStretch",
                height: "400px",
                columns: [
                    {title: "SKU", field: "skuDisplay", width: 110, headerFilter: true},
                    {title: "Process Area", field: "processAreaDisplay", width: 150, headerFilter: true},
                    { title: "Machine", field: "machineDisplay", width: 160, headerFilter: true },
                    {
                        title: "State", field: "state", width: 140,
                        formatter: function (cell) {
                            const data = cell.getData();
                            return `<span style="color: ${data.stateColor}; font-weight: bold;">${cell.getValue()}</span>`;
                        },
                        headerFilter: true
                    },
                    {
                        title: "Powered", field: "powered", width: 90, hozAlign: "center",
                        formatter: function (cell) {
                            const val = cell.getValue();
                            return val === 'Yes' ? '<span style="color: #34c759;">✓ Yes</span>' : '<span style="color: #999;">No</span>';
                        }
                    },
                    {title: "Production", field: "productionCount", width: 110, sorter: "number", hozAlign: "right"},
                    {
                        title: "Defects", field: "defectCount", width: 90, sorter: "number", hozAlign: "right",
                        formatter: function (cell) {
                            const val = cell.getValue();
                            return val > 0 ? `<span style="color: red; font-weight: bold;">${val}</span>` : val;
                        }
                    },
                    {
                        title: "Quality %", field: "qualityRate", width: 100, sorter: "number", hozAlign: "right",
                        formatter: function (cell) {
                            const val = parseFloat(cell.getValue());
                            const color = val >= 95 ? '#34c759' : val >= 85 ? '#ff9500' : '#ff3b30';
                            return `<span style="color: ${color}; font-weight: bold;">${val}%</span>`;
                        }
                    },
                    {title: "Input WIP", field: "inputWIP", width: 90, hozAlign: "right"},
                    {title: "Output WIP", field: "outputWIP", width: 100, hozAlign: "right"},
                    {
                        title: "Grouped", field: "isGrouped", width: 110, hozAlign: "center",
                        formatter: function (cell) {
                            const data = cell.getData();
                            if (data.isGrouped && data.groupWith) {
                                const gw = data.groupWithDisplay || data.groupWith;
                                return `<span style="color: #007aff; font-weight: bold; font-size: 11px;" title="Grouped with ${gw}">✓ ${gw}</span>`;
                            }
                            return '<span style="color: #999;">-</span>';
                        },
                        headerFilter: true
                    },
                    {
                        title: "Batch Progress", field: "batchProgress", width: 140, hozAlign: "center",
                        formatter: function (cell) {
                            const progress = cell.getValue();
                            if (!progress) return '<span style="color: #999;">-</span>';

                            const percentage = parseInt(progress.percentage);
                            const color = percentage === 100 ? '#34c759' : percentage >= 75 ? '#ff9500' : '#007aff';
                            const statusIcon = progress.status === 'processed_this_cycle' ? '✓' : '⏳';

                            return `<div style="display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 4px 0;">
                                <div style="color: ${color}; font-weight: bold; font-size: 11px;">
                                    ${statusIcon} ${progress.collected}/${progress.total}
                                </div>
                                <div style="width: 90%; height: 6px; background: #e0e0e0; border-radius: 3px; overflow: hidden;">
                                    <div style="width: ${percentage}%; height: 100%; background: ${color}; transition: width 0.3s;"></div>
                                </div>
                            </div>`;
                        }
                    },
                    {title: "Capacity", field: "capacity", width: 85, sorter: "number", hozAlign: "right"}
                ],
                initialSort: [
                    {column: "processAreaDisplay", dir: "asc"},
                    {column: "machineDisplay", dir: "asc"}
                ]
            });
        };

        // Update table data when machine states change
        watch([machineStates, productionCounts, defectStatus, wipBinStatus, activeSku], () => {
            if (machineTable) {
                const newData = getMachineTableData();
                machineTable.setData(newData);
            }
        }, { deep: true });

        const materialFlowData = computed(() => {
            const vcppsData = window.lastVcppsData;
            if (!(vcppsData && vcppsData.data && vcppsData.data.processAreas)) return [];

            const sku = activeSku.value;
            const plcRules = vcppsData.plcLogic || vcppsData.data.logicRules || [];
            const processAreasBySku = vcppsData.data.processAreas || {};
            let processAreas = processAreasBySku[sku];

            // Accept many shapes:
            // - processAreas[sku] is array
            // - processAreas[sku] is object of PA entries
            // - processAreas itself is array
            // - processAreas is object keyed by PA ids/names
            if (!Array.isArray(processAreas) && processAreas && typeof processAreas === 'object') {
                processAreas = Object.values(processAreas);
            }
            if (!Array.isArray(processAreas) && Array.isArray(processAreasBySku)) {
                processAreas = processAreasBySku;
            }
            if (!Array.isArray(processAreas)) {
                const firstArrayKey = Object.keys(processAreasBySku).find((k) => Array.isArray(processAreasBySku[k]));
                if (firstArrayKey) {
                    processAreas = processAreasBySku[firstArrayKey];
                } else if (processAreasBySku && typeof processAreasBySku === 'object') {
                    const values = Object.values(processAreasBySku);
                    // If object values look like PA objects, use them as list
                    if (values.length > 0 && values.every((v) => v && typeof v === 'object' && !Array.isArray(v))) {
                        processAreas = values;
                    } else {
                        processAreas = [];
                    }
                } else {
                    processAreas = [];
                }
            }
            if (!Array.isArray(processAreas) || processAreas.length === 0) {
                console.warn('[MATERIAL_FLOW] No process areas for active SKU', {
                    activeSku: sku,
                    processAreasType: Array.isArray(processAreasBySku) ? 'array' : typeof processAreasBySku,
                    processAreasKeys: processAreasBySku && typeof processAreasBySku === 'object' ? Object.keys(processAreasBySku).slice(0, 8) : [],
                });
                return [];
            }

            const flowNodes = [];
            let totalRuleCount = 0;
            processAreas.forEach((pa, paIdx) => {
                if (!pa || typeof pa !== 'object') return;
                const paRuleCount = Array.isArray(plcRules)
                    ? plcRules.filter((rule) => {
                        const condMatch = (rule.conditions || []).some((c) => c.processArea === pa.id || c.processArea === pa.name);
                        const actMatch = (rule.actions || []).some((a) => a.processArea === pa.id || a.processArea === pa.name);
                        return condMatch || actMatch;
                    }).length
                    : 0;
                totalRuleCount += paRuleCount;

                (pa.machineries || []).forEach((machine) => {
                    const inputSources = machine.inputSources || [];
                    const outputDestinations = machine.outputDestinations || [];

                    if (paIdx === 0) {
                        inputSources.forEach((input) => {
                            if (input.type === 'external' && !flowNodes.find((n) => n.name === 'External')) {
                                flowNodes.push({ type: 'external', name: 'External', icon: '📦', status: 'active', value: undefined });
                            } else if (input.type === 'wipBin' && !flowNodes.find((n) => n.name === input.name)) {
                                const binData = wipBinStatus.value[input.name];
                                const currentValue = (binData && binData.currentValue) || 0;
                                const capacity = (binData && binData.capacity) || 0;
                                const status = currentValue === 0 ? 'empty' : currentValue >= capacity ? 'full' : 'normal';
                                flowNodes.push({ type: 'wipBin', name: input.name, icon: '🗄️', status, value: currentValue, capacity });
                            }
                        });
                    }

                    const machineState = machineStates.value && machineStates.value[pa.id] && machineStates.value[pa.id][machine.name];
                    const isProcessing = machineState && machineState.status === 'PROCESSING';
                    const machineFlowLabel = (machine.id != null && String(machine.id) !== String(machine.name))
                        ? `${machine.id} : ${machine.name}`
                        : (machine.name != null ? String(machine.name) : String(machine.id || ''));
                    flowNodes.push({
                        type: 'machine',
                        name: machineFlowLabel,
                        icon: '⚙️',
                        status: isProcessing ? 'processing' : 'idle',
                        value: (((productionCounts.value || {})[sku] || {})[pa.id] || {})[machine.name]?.count || 0,
                        capacity: machine.capacity,
                    });

                    // Show only terminal outputs from last process area so flow is linear and readable
                    if (paIdx === processAreas.length - 1) {
                        outputDestinations.forEach((output) => {
                            if (output.type === 'wipBin' && !flowNodes.find((n) => n.name === output.name)) {
                                const binData = wipBinStatus.value[output.name];
                                const currentValue = (binData && binData.currentValue) || 0;
                                const capacity = (binData && binData.capacity) || 0;
                                const status = currentValue === 0 ? 'empty' : currentValue >= capacity ? 'full' : 'normal';
                                flowNodes.push({ type: 'wipBin', name: output.name, icon: '🗄️', status, value: currentValue, capacity });
                            } else if (output.type === 'external' && !flowNodes.find((n) => n.name === 'Finished Product')) {
                                flowNodes.push({
                                    type: 'output',
                                    name: 'Finished Product',
                                    icon: '✅',
                                    status: 'active',
                                    value: ((skuProduction.value || {})[sku] || {}).total || 0,
                                });
                            }
                        });
                    }
                });
            });

            return flowNodes.length > 0
                ? [{
                    processArea: `SKU ${sku || 'N/A'} Flow`,
                    processAreaId: sku || 'active-sku',
                    nodes: flowNodes,
                    ruleCount: totalRuleCount,
                }]
                : [];
        });

        return {
            userId,
            companyId,
            vcppsId,
            simulationSMID,
            sessionTime, formattedSessionTime, formattedVcppsDuration,
            wipDataReady,
            currentSkuProductionCounts,
            logo,
            elapsedSimulationDays,
            simulationDayIndex,
            plannedProductionDays,
            dailyProductionHistoryRecent,
            simulationSpeedMultiplier,
            actualTime,
            skuSwitchingMode,
            status,
            aiControl,
            vcppsDuration,
            lastUpdated,
            simulationTime,
            sensorData,
            enhancedSensorData,
            actuatorStates, 
            productionCounts,
            wipBinStatus,
            wipBinCapacities, // Add capacity data
            executionLogs, activeSku,
            skuProduction,
            defectStatus,
            defectData,
            formatNumber,
            formatActuatorValue,
            calculateQualityRate,
            getQualityRateClass,
            getWipPercentage,
            getWipStatusClass,
            getWipIcon,
            getWipStatusText,
            getTotalProduction,
            getTotalDefects,
            formatSimulationTimeReadable,
            getOverallQualityRate,
            getOverallQualityClass,
            getActiveMachinesCount,
            getSkuTotalTarget,
            getSkuDailyTarget,
            getSkuRemaining,
            getSkuPercentOfTarget,

            // AMBP data
            ambpConfigs,
            ambpStatus,
            behaviorProfiles,
            statisticalData,
            showAmbpSection,
            hasConfiguredAmbp,
            hasRuntimeBehaviorProfiles,
            getAmbpAspectDetails,

            // Tooltip functions
            showTooltip,
            hideTooltip,
            getAmbpTooltip,

            // Machine states
            machineStates,
            systemStatus,
            
            // Helper functions
            getProcessAreaName,
            formatProcessAreaDisplay,
            formatMachineDisplay,
            formatMachineNamesList,
            formatComponentStateLabel,
            
            // Tabulator
            initMachineTable,

            // Material Flow
            materialFlowData,

            // Machine Groups
            groupedProductionCounts
        };
    }
});

app.mount('#app');
