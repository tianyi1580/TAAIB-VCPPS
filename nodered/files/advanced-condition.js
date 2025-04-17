module.exports = function(RED) {
    function AdvancedConditionNode(config) {
        RED.nodes.createNode(this, config);
        const node = this;

        node.on('input', function(msg) {
            const logicRules = msg.payload.logicRules || [];
            const sensorStates = msg.payload.sensorStates || {};

            logicRules.forEach(rule => {
                let conditionsMet = true;
                rule.conditions.forEach(condition => {
                    const sensorValue = sensorStates[rule.processArea]?.[rule.machinery]?.[condition.sensor] || 0;
                    const conditionValue = parseFloat(condition.value);

                    // Advanced condition handling
                    if (condition.mode === 'time-delayed') {
                        const duration = condition.duration || 5000; // Default 5 seconds
                        if (!msg.timers) msg.timers = {};
                        if (!msg.timers[condition.sensor]) msg.timers[condition.sensor] = { start: 0, met: false };

                        const timer = msg.timers[condition.sensor];
                        const currentTime = Date.now();

                        if (evaluateCondition(sensorValue, condition.operator, conditionValue)) {
                            if (timer.start === 0) timer.start = currentTime;
                            if (currentTime - timer.start >= duration) {
                                timer.met = true;
                            }
                        } else {
                            timer.start = 0;
                            timer.met = false;
                        }

                        conditionsMet = conditionsMet && timer.met;
                    } else if (condition.mode === 'fuzzy') {
                        // Simplified fuzzy logic: threshold with hysteresis
                        const hysteresis = condition.hysteresis || 0.1;
                        const upperThreshold = conditionValue * (1 + hysteresis);
                        const lowerThreshold = conditionValue * (1 - hysteresis);

                        if (condition.operator === '>') {
                            conditionsMet = conditionsMet && (sensorValue > upperThreshold || (sensorValue > lowerThreshold && condition.lastMet));
                            condition.lastMet = sensorValue > lowerThreshold;
                        }
                        // Add other operators as needed
                    } else {
                        // Standard condition evaluation
                        conditionsMet = conditionsMet && evaluateCondition(sensorValue, condition.operator, conditionValue);
                    }
                });

                rule.conditionsMet = conditionsMet;
            });

            msg.payload.logicRules = logicRules;
            node.send(msg);
        });

        function evaluateCondition(sensorValue, operator, conditionValue) {
            switch (operator) {
                case '==': return sensorValue == conditionValue;
                case '>': return sensorValue > conditionValue;
                case '<': return sensorValue < conditionValue;
                case '>=': return sensorValue >= conditionValue;
                case '<=': return sensorValue <= conditionValue;
                default: return false;
            }
        }
    }

    RED.nodes.registerType("advanced-condition", AdvancedConditionNode);
};
