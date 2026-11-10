"""CP02 canonical industrial contracts. Pure deterministic computation; never persists production."""
from __future__ import annotations
import hashlib, json, math, re
from decimal import Decimal, InvalidOperation
from typing import Any

KERNEL_VERSION = '0.7.0'
COMPAT_KERNEL_VERSIONS = ('0.2.0', '0.3.0', '0.4.0', '0.5.0', '0.6.0', '0.7.0')
SCHEMA_VERSION = 'taaib.network.v1'
IDENT = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$')
UNITS = {'kg': ('mass','1'), 'g': ('mass','0.001'), 't': ('mass','1000'),
         'L': ('volume','1'), 'm3': ('volume','1000'), 'mL': ('volume','0.001'),
         'pcs': ('count','1'), 'kWh': ('energy','1'), 'MWh': ('energy','1000'),
         's': ('time','1'), 'min': ('time','60'), 'h': ('time','3600')}
class IndustrialError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message); self.code=code
    def __reduce__(self):
        # ProcessPoolExecutor transports industrial validation failures across
        # process boundaries; preserve code and message when unpickling.
        return (IndustrialError,(self.code,str(self)))

def require(ok: bool, code: str, msg: str):
    if not ok: raise IndustrialError(code,msg)

def ident(x: Any, field: str) -> str:
    require(isinstance(x,str) and bool(IDENT.fullmatch(x)), 'IDENTIFIER_INVALID', f'Invalid {field}')
    return x

def number(x: Any, field: str, zero=True) -> Decimal:
    require(not isinstance(x,(bool,list,dict)) and isinstance(x,(int,float,str,Decimal)), 'NUMBER_INVALID',f'Numeric {field} required')
    try: n=Decimal(str(x))
    except InvalidOperation: raise IndustrialError('NUMBER_INVALID',f'Invalid {field}') from None
    require(n.is_finite() and n>=0 and (zero or n>0), 'NUMBER_INVALID',f'Finite nonnegative {field} required')
    return n

def positive_int(x,field,min_value=0,max_value=100000000):
    require(type(x) is int and min_value<=x<=max_value,'INTEGER_INVALID',f'Invalid {field}')
    return x

def canonical(obj: Any) -> str:
    return json.dumps(obj,sort_keys=True,ensure_ascii=False,separators=(',',':'),allow_nan=False)

def digest(obj: Any) -> str:
    return hashlib.sha256(canonical(obj).encode()).hexdigest()

def unit_dim(unit):
    require(unit in UNITS,'UNKNOWN_UNIT',f'Unknown unit {unit}')
    return UNITS[unit][0]

def base(q, unit):
    return number(q,'quantity')*Decimal(UNITS[unit][1])

def validate_pin(pin: dict) -> dict:
    require(isinstance(pin,dict),'PIN_REQUIRED','Run pin required')
    for field in ('tenantId','vcppsId','runId','epoch','aasRevision','configurationHash','kernelVersion','idempotencyKey','correlationId'):
        ident(pin.get(field),field)
    require(bool(re.fullmatch('[0-9a-f]{64}',pin['configurationHash'])),'HASH_INVALID','Config SHA256 required')
    positive_int(pin.get('step'),'step',0,2**53-1)
    number(pin.get('virtualTimeMs'),'virtual time')
    require(pin.get('mode')=='ADVANCED_HYBRID','LEGACY_NOT_OFFLOADED','Legacy execution is owned by existing Node-RED only')
    require(pin['kernelVersion'] in COMPAT_KERNEL_VERSIONS,'KERNEL_VERSION_MISMATCH','Only supported pinned kernel versions accepted')
    return pin

def validate_network(model: dict, pin: dict):
    require(isinstance(model,dict) and model.get('schemaVersion')==SCHEMA_VERSION,'NETWORK_SCHEMA','Unsupported model schema')
    require(model.get('mode')==pin['mode'],'MODE_MISMATCH','Model and run strategy mismatch')
    require(model.get('aasRevision')==pin['aasRevision'],'AAS_REVISION_STALE','AAS revision differs from pinned run')
    ident(model.get('configurationId'),'configuration ID')
    for arr, limit in [('assets',25000),('streams',100000),('recipes',50000),('groups',25000)]:
        require(isinstance(model.get(arr),list) and len(model[arr])<=limit,'NETWORK_SHAPE',f'Invalid {arr}')
    ids={}; result={}
    for kind,key in [('assets','id'),('streams','id'),('recipes','id'),('groups','groupId')]:
        data={}
        for item in model[kind]:
            require(isinstance(item,dict),'NETWORK_SHAPE',f'Invalid {kind} item')
            k=ident(item.get(key),key)
            require(k not in data,'DUPLICATE_ID',f'Duplicate {kind} {k}')
            data[k]=item
        result[kind]=data
    for asset in result['assets'].values(): ident(asset.get('aasRef'),'AAS asset binding')
    for s in result['streams'].values():
        ident(s.get('materialId'),'materialId')
        require(s.get('dimension')==unit_dim(s.get('unit')),'DIMENSION_MISMATCH','Stream dimension does not match UOM')
        require(s.get('kind') in ('input','output','recycle','wip','scrap','utility'),'STREAM_KIND','Unknown stream kind')
    for group in result['groups'].values():
        require(group.get('policy') in ('legacy-batch','serial','parallel','alternative','shared-exclusive','all-member','quorum'),'GROUP_POLICY','Unknown resource group policy')
        members=group.get('memberAssetIds')
        require(isinstance(members,list) and len(members)>0 and len(set(members))==len(members) and all(a in result['assets'] for a in members),'GROUP_MEMBER','Unknown/duplicate group members')
        number(group.get('capacity'),'group capacity'); ident(group.get('capacityUnit'),'group capacity UOM')
        if group['policy']=='legacy-batch': positive_int(group.get('batchSize'),'batch size',1)
    for recipe in result['recipes'].values():
        require(recipe.get('assetId') in result['assets'],'RECIPE_BINDING','Recipe uses unapproved AAS asset')
        require(not recipe.get('groupId') or recipe['groupId'] in result['groups'],'RECIPE_GROUP','Unknown shared group')
        require(recipe.get('mode') in ('continuous','discrete','hybrid'),'RECIPE_MODE','Explicit industrial mode required')
        ports=set()
        for direction in ('inputs','outputs'):
            arr=recipe.get(direction)
            require(isinstance(arr,list),'RECIPE_PORTS','Required ports array missing')
            for p in arr:
                k=ident(p.get('portId'),'portId')
                require(k not in ports,'PORT_DUPLICATE','Port names must be unique');ports.add(k)
                require(p.get('streamId') in result['streams'],'STREAM_UNKNOWN','Recipe references unknown stream')
                require(p.get('unit')==result['streams'][p['streamId']]['unit'],'PORT_UNIT','Port must match stream unit (no implicit conversion)')
                amount=number(p.get('ratio'),'port ratio')
                if direction=='inputs': require(type(p.get('required')) is bool,'INPUT_FLAG','Required/optional flag missing')
                if recipe['mode']=='discrete' and p['unit']=='pcs': require(amount==amount.to_integral_value(),'FRACTIONAL_ITEM','Discrete count ratio must be integer')
    return result

def json_safe_number(n: Decimal) -> float:
    require(n.is_finite() and n>=0,'NONFINITE','Invalid output')
    return float(n)
