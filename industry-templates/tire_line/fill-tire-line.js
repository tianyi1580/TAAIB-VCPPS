#!/usr/bin/env node
'use strict';
/**
 * Tire line (101010) FILLED pack -> rule-safe FILLED json + xlsx (contract section 3a).
 *   node industry-templates/tire_line/fill-tire-line.js
 * Input:  Smart_Manufacturing_Tire_Line_101010.json (catalog, flows, capacities, BP as authored)
 * Output: the same json (rewritten in place, idempotent) + Smart_Manufacturing_Tire_Line_101010.xlsx
 *
 * Why (fix/v6): the authored pack produced nothing.
 *  - Tire Builder: rule sensor "Ply Tension" (100-150) was linked `direct` to Bead Clamp (0-1), the actuator
 *    the same rules drive -> self-loop (S1) and `gte 120` unreachable (S2, sensor reads 0..1).
 *    The machine never started, so Curing Press / Inspection starved -> 0 tyres.
 *  - Midpoint thresholds without hysteresis (gte mid / lt mid) toggled every few cycles.
 * Now every rule sensor is an independent time-based sinusoidal signal (one common rate, synchronized ON
 * phases in the series chain), ON `gt` 20 % of range, OFF `lt` 10 % of range, references by id.
 * Monitoring sensors that no rule uses (e.g. Drum Position linked to Bead Clamp) stay as authored.
 * Capacities kept: Curing Press 60/h is the real bottleneck (= 1440/day target).
 */
const fs = require('fs');
const path = require('path');
const { loadXlsx, applyRuntimeDefaults, packToWorkbook } = require('../_shared/sm-pack-workbook');
const { applyRuleSafety, checkRuleSafety } = require('../_shared/rule-safety');

const DIR = __dirname;
const IN_JSON = path.join(DIR, 'Smart_Manufacturing_Tire_Line_101010.json');
const OUT_JSON = IN_JSON;
const OUT_XLSX = path.join(DIR, 'Smart_Manufacturing_Tire_Line_101010.xlsx');
const COMMON_SENSOR_RATE = 1;

const XLSX = loadXlsx();
const pack = JSON.parse(fs.readFileSync(IN_JSON, 'utf8'));
const log = applyRuleSafety(pack, { rate: COMMON_SENSOR_RATE });
// keep mbpConfig (BaSyx copy) in sync with the sensor arrays
Object.values(pack.processAreas || {}).flat().forEach((pa) => (pa.machineries || []).forEach((m) => {
  if (!m.mbpConfig || !m.mbpConfig.sensors) return;
  (m.sensors || []).forEach((s) => {
    const e = m.mbpConfig.sensors[s.id || s.name]; if (!e) return;
    Object.assign(e, { behaviorType: s.behaviorType, linkParams: s.linkParams, timeParams: s.timeParams });
  });
}));
const note = 'fix/v6 rule safety: rule sensors independent time-based sinusoidal (common rate 1), ON gt 20 % / OFF lt 10 % of range, ids; Tire Builder Ply Tension no longer linked to Bead Clamp (self-loop).';
pack.dropped = (pack.dropped || []).filter((d) => !/^fix\/v6 rule safety/.test(d)).concat(note);
applyRuntimeDefaults(pack, { productionUnit: 'units' });
const issues = checkRuleSafety(pack);
if (issues.length) { console.error('rule safety violations:', issues.slice(0, 10)); process.exit(1); }
fs.writeFileSync(OUT_JSON, JSON.stringify(pack, null, 2));
const readme = [
  ['Smart Manufacturing pack for PLC Logic Import/Export'],
  ['Simulation', 'Tire Line 101010'],
  ['Import', 'PLC Logic -> Import xlsx/json on the Tire Line plant'],
  ['Rules', 'Per machine: rule sensor > 20 % of range -> actuator true, < 10 % -> false (independent time-based sensor, no self-loop)'],
  ['Capacity', 'Compound Mixer 120/h, Tire Builder 80/h, Curing Press 60/h (bottleneck = 1440/day), Inspection 100/h'],
];
XLSX.writeFile(packToWorkbook(XLSX, pack, readme), OUT_XLSX);
log.forEach((l) => console.log('  ', l));
console.log('rules', pack.plcLogic.length, '- rule safety OK. Wrote', path.basename(OUT_JSON), path.basename(OUT_XLSX));
