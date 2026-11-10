"""TAAIB Industrial Kernel v0.7.0 — proposal-only modules; no production writers."""
from .contracts import KERNEL_VERSION, IndustrialError
from .streams import calculate
from .u1 import calculate_u1
from .events import evaluate as evaluate_events
from .controls import evaluate as evaluate_controls
from .calibration import fit as calibrate
from .scenarios import run as scenarios
from .u2 import evaluate as evaluate_u2
from .u3 import evaluate as evaluate_u3
from .u4 import evaluate as evaluate_u4
from .u5 import run as run_u5,run_trial as run_u5_trial

def execute(kind, payload):
    if kind=='calculate':
        if isinstance(payload,dict) and 'u1' in payload:
            if payload.get('pin',{}).get('kernelVersion')not in ('0.3.0','0.4.0','0.5.0','0.6.0','0.7.0'):raise IndustrialError('U1_KERNEL_VERSION','CP03 requires pinned 0.3.0 kernel')
            return calculate_u1(payload)
        return calculate(payload)
    if kind=='events':return evaluate_events(payload)
    if kind=='hybrid':return evaluate_u2(payload)
    if kind=='assurance':return evaluate_u3(payload) if isinstance(payload,dict) and 'u3' in payload else evaluate_controls(payload)
    if kind=='calibration':return evaluate_u4(payload) if isinstance(payload,dict) and 'schemaVersion' in payload else calibrate(payload)
    if kind=='scenario':return run_u5(payload) if isinstance(payload,dict) and payload.get('schemaVersion')=='taaib.u5.v1' else scenarios(payload)
    if kind=='scenario_trial':return run_u5_trial(payload['request'],payload['branchId'],payload['trialIndex'])
    if kind=='cp121':
        from .u121 import execute as cp121_execute
        return cp121_execute(payload)
    raise IndustrialError('WORKLOAD_UNSUPPORTED','Unsupported versioned kernel operation')
