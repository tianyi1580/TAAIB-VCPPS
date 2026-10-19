'use strict';
/**
 * Rule safety helpers for Smart-Manufacturing packs (contract section 3a, rules S1/S2).
 * Generic, used by the fill scripts (grain, tire line) and by the tests.
 *
 *   checkRuleSafety(pack)            -> [{ sku, rule, kind, msg }]   (empty = safe)
 *   makeIndependentRuleSensor(s, r)  -> sensor becomes time-based sinusoidal over its own from..to
 *   hysteresisThresholds(from, to)   -> { on: from + 20 % range, off: from + 10 % range }
 *   applyRuleSafety(pack, opts)      -> rewrites rule sensors / thresholds of a pack in place, returns a change log
 *
 * S1: a rule's condition sensor must not depend (linked, directly or through other rules) on an actuator
 *     the same rule drives -> self-holding circuit without a start contact, the machine never starts.
 * S2: thresholds must be reachable inside the sensor's real band (for linked sensors: the actuator band
 *     mapped through the link function), ON threshold above OFF threshold.
 */
const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const round3 = (x) => Math.round(x * 1000) / 1000;

function areaIndex(pack, sku) {
  const out = {};
  (pack.processAreas?.[sku] || []).forEach((pa) => { out[pa.id] = pa; });
  return out;
}
const findMachine = (pa, name) => (pa?.machineries || []).find((m) => String(m.name).trim() === String(name).trim());
// id first, name only as fallback (names are not unique, e.g. Grain 2 'Moisture/Humidity Sensors' x3)
const findById = (list, ref) => (list || []).find((x) => x.id === ref) || (list || []).find((x) => x.name === ref);

/** Value band a sensor can actually reach. */
function sensorBand(sensor, machine) {
  const from = num(sensor.from); const to = num(sensor.to, 100);
  switch (sensor.behaviorType) {
    case 'constant': { const v = num(sensor.constantValue, from); return [v, v]; }
    case 'time-based': { const tp = sensor.timeParams || {}; return [num(tp.min, from), num(tp.max, to)]; }
    case 'linked': {
      const a = findById(machine?.actuators, sensor.linkedActuator);
      if (!a) return [from, to];
      const af = num(a.from); const at = num(a.to, 1);
      const lp = sensor.linkParams || {};
      const f = (x) => {
        switch (sensor.linkFunction) {
          case 'inverse': return to - x;
          case 'percentage': return to ? (x / to) * 100 : 0;
          case 'linear': return x * num(lp.multiplier, 1) + num(lp.offset, 0);
          default: return x; // direct: S = A, no scaling, no clamping
        }
      };
      const v = [f(af), f(at)];
      return [Math.min(...v), Math.max(...v)];
    }
    default: return [from, to];
  }
}

function checkRuleSafety(pack) {
  const issues = [];
  for (const sku of Object.keys(pack.processAreas || {})) {
    const areas = areaIndex(pack, sku);
    const rules = (pack.plcLogic || []).filter((r) => !r.sku || r.sku === sku);
    // actuator key -> set of actuator keys its rules' condition sensors are linked to
    const key = (pa, m, a) => `${pa}|${m}|${a}`;
    const deps = {};
    const resolve = (c) => { const pa = areas[c.processArea]; const m = findMachine(pa, c.machine); return { pa, m }; };
    rules.forEach((r) => {
      (r.actions || []).forEach((act) => {
        const { m: am } = resolve(act); const a = findById(am?.actuators, act.actuator);
        if (!a) { issues.push({ sku, rule: r.id, kind: 'ref', msg: `actuator ${act.actuator} not found on ${act.processArea}/${act.machine}` }); return; }
        const k = key(act.processArea, am.name, a.id || a.name);
        deps[k] = deps[k] || new Set();
        (r.conditions || []).forEach((c) => {
          const { m } = resolve(c); const s = findById(m?.sensors, c.sensor);
          if (s && s.behaviorType === 'linked' && s.linkedActuator) {
            const la = findById(m.actuators, s.linkedActuator);
            if (la) deps[k].add(key(c.processArea, m.name, la.id || la.name));
          }
        });
      });
    });
    const reaches = (from, target, seen = new Set()) => {
      if (from === target) return true;
      if (seen.has(from)) return false; seen.add(from);
      return [...(deps[from] || [])].some((n) => reaches(n, target, seen));
    };
    rules.forEach((r) => {
      (r.conditions || []).forEach((c) => {
        const { m } = resolve(c); const s = findById(m?.sensors, c.sensor);
        if (!s) { issues.push({ sku, rule: r.id, kind: 'ref', msg: `sensor ${c.sensor} not found on ${c.processArea}/${c.machine}` }); return; }
        // S1
        if (s.behaviorType === 'linked' && s.linkedActuator) {
          const la = findById(m.actuators, s.linkedActuator);
          const lk = la && key(c.processArea, m.name, la.id || la.name);
          (r.actions || []).forEach((act) => {
            const { m: am } = resolve(act); const a = findById(am?.actuators, act.actuator); if (!a || !lk) return;
            const ak = key(act.processArea, am.name, a.id || a.name);
            if (reaches(lk, ak)) issues.push({ sku, rule: r.id, kind: 'S1', msg: `${c.processArea}/${m.name}: sensor ${s.id || s.name} is linked to ${la.id || la.name} and the rule drives ${a.id || a.name} (self-loop)` });
          });
        }
        // S2
        const [lo, hi] = sensorBand(s, m); const v = num(c.value);
        const cmp = c.comparison;
        const ok = (cmp === 'gt' || cmp === 'gte') ? (cmp === 'gt' ? v < hi : v <= hi) && v >= lo
          : (cmp === 'lt' || cmp === 'lte') ? (cmp === 'lt' ? v > lo : v >= lo) && v <= hi
            : (v >= lo && v <= hi);
        if (!ok) issues.push({ sku, rule: r.id, kind: 'S2', msg: `${c.processArea}/${m.name}: ${s.id || s.name} ${cmp} ${v} not reachable in band [${lo}, ${hi}]` });
      });
    });
    // ON above OFF for each (sensor, actuator) pair
    const pairs = {};
    rules.forEach((r) => {
      if ((r.conditions || []).length !== 1) return;
      const c = r.conditions[0];
      (r.actions || []).forEach((act) => {
        const k = `${c.processArea}|${c.machine}|${c.sensor}->${act.processArea}|${act.machine}|${act.actuator}`;
        pairs[k] = pairs[k] || {};
        const on = String(act.command) === 'true';
        if (on && /^gt/.test(c.comparison)) pairs[k].on = num(c.value);
        if (!on && /^lt/.test(c.comparison)) pairs[k].off = num(c.value);
      });
    });
    Object.entries(pairs).forEach(([k, p]) => {
      if (p.on !== undefined && p.off !== undefined && !(p.on > p.off)) issues.push({ sku, rule: k, kind: 'S2', msg: `ON threshold ${p.on} not above OFF threshold ${p.off}` });
    });
  }
  return issues;
}

function makeIndependentRuleSensor(sensor, rate = 1) {
  const from = num(sensor.from); const to = num(sensor.to, 100);
  sensor.behaviorType = 'time-based';
  sensor.linkedActuator = '';
  sensor.linkFunction = 'direct';
  sensor.linkParams = { multiplier: 1, offset: 0 };
  sensor.timePattern = 'sinusoidal';
  sensor.timeParams = { rate, min: from, max: to };
  sensor.constantValue = null;
  return sensor;
}

function hysteresisThresholds(from, to) {
  const range = num(to) - num(from);
  return { on: round3(num(from) + 0.2 * range), off: round3(num(from) + 0.1 * range) };
}

/**
 * Rewrites every rule of the pack so it follows S1/S2:
 *  - the condition sensor becomes an independent time-based sinusoidal signal with ONE common rate
 *    (series chains: synchronized ON phases, see contract S1 note);
 *  - "true" actions get `gt from+20 %`, "false" actions get `lt from+10 %` (hysteresis band 10-20 %);
 *  - sensor / actuator references become ids (unique), processArea stays the id, machine the trimmed name.
 */
function applyRuleSafety(pack, { rate = 1 } = {}) {
  const log = [];
  for (const sku of Object.keys(pack.processAreas || {})) {
    const areas = areaIndex(pack, sku);
    (pack.plcLogic || []).filter((r) => r.sku === sku).forEach((r) => {
      (r.conditions || []).forEach((c) => {
        const pa = areas[c.processArea]; const m = findMachine(pa, c.machine); const s = findById(m?.sensors, c.sensor);
        if (!s) return;
        const before = `${s.behaviorType}${s.linkedActuator ? `->${s.linkedActuator}` : ''} ${c.comparison} ${c.value}`;
        makeIndependentRuleSensor(s, rate);
        const th = hysteresisThresholds(s.from, s.to);
        const on = (r.actions || []).some((a) => String(a.command) === 'true');
        c.comparison = on ? 'gt' : 'lt';
        c.value = on ? th.on : th.off;
        c.sensor = s.id || s.name;
        c.machine = String(m.name).trim();
        (r.actions || []).forEach((act) => {
          const am = findMachine(areas[act.processArea], act.machine); const a = findById(am?.actuators, act.actuator);
          if (a) { act.actuator = a.id || a.name; act.machine = String(am.name).trim(); }
        });
        r.comment = `${m.name}: ${on ? 'enable' : 'disable'} when ${s.name} ${on ? '>' : '<'} ${c.value} (${on ? '20' : '10'} % of range)`;
        log.push(`${sku} ${c.processArea}/${m.name} ${s.id}: ${before} -> time-based sinusoidal ${c.comparison} ${c.value}`);
      });
    });
  }
  return log;
}

module.exports = { checkRuleSafety, makeIndependentRuleSensor, hysteresisThresholds, applyRuleSafety, sensorBand };
