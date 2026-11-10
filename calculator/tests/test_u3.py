"""CP05 U3 deterministic control assurance; all fixtures synthetic."""
import unittest,copy
from taaib_industrial_kernel import execute,IndustrialError,KERNEL_VERSION
from taaib_industrial_kernel.u1 import portable_digest
from test_u1 import request as u1request

def fixture():
 r=u1request();p=r['pin'];p['kernelVersion']=KERNEL_VERSION;p['virtualTimeMs']=1000
 ctrl=[{'controllerId':'PLC_A','assetId':'mixA','scanPeriodMs':100,'phaseOffsetMs':0},
       {'controllerId':'PLC_B','assetId':'mixB','scanPeriodMs':100,'phaseOffsetMs':0,'watchdogSignalId':'heartbeatA','watchdogMs':180}]
 links=[{'linkId':'linkAB','sourceControllerId':'PLC_A','targetControllerId':'PLC_B',
         'latencyMs':50,'jitterMs':0,'dropPermille':0,'duplicatePermille':0,'ttlMs':180}]
 sig=[{'signalId':'inputReady','sourceControllerId':'PLC_A','subscriberControllerIds':['PLC_B'],'valueType':'boolean'},
      {'signalId':'heartbeatA','sourceControllerId':'PLC_A','subscriberControllerIds':['PLC_B'],'valueType':'boolean'},
      {'signalId':'temperature','sourceControllerId':'PLC_A','subscriberControllerIds':['PLC_B'],'valueType':'number'}]
 acts=[{'actuatorId':'Valve1','assetId':'mixB','ownerControllerIds':['PLC_B'],'safeValue':False},
       {'actuatorId':'Valve2','assetId':'mixB','ownerControllerIds':['PLC_B'],'safeValue':False}]
 assertions=[{'assertionId':'ready','op':'REQUIRE_SIGNAL','signalId':'inputReady','expected':True},
             {'assertionId':'mutex','op':'MUTEX_ACTUATORS','actuatorIds':['Valve1','Valve2']},
             {'assertionId':'watchdog','op':'WATCHDOG_SAFE_WITHIN_SCANS','controllerId':'PLC_B','actuatorId':'Valve1','withinScans':2}]
 faults=[]
 bindings=[{'recipeId':'R2','actuatorId':'Valve1','requiredValue':True},
           {'recipeId':'R1','actuatorId':'Valve2','requiredValue':True}]
 u={'schemaVersion':'taaib.u3.v1','seed':501,'controllers':ctrl,'links':links,'signals':sig,'actuators':acts,
    'assertions':assertions,'faults':faults,'permissiveBindings':bindings,
    'snapshot':{'atMs':1000,'observedSignals':[]}}
 u['approval']={'approved':True,'approvalId':'approval-control-1','approvedBy':'controls-engineer',
       'configurationHash':p['configurationHash'],'aasRevision':p['aasRevision'],'mode':p['mode'],
       'networkSha256':portable_digest(r['model']),
       **{k+'Sha256':portable_digest(u[k0]) for k0,k in [('controllers','controllers'),('links','links'),
           ('signals','signals'),('actuators','actuators'),('assertions','assertions'),('faults','faults'),
           ('permissiveBindings','permissiveBindings')]}}
 r['u3']=u;r['windowMs']=300;r['publishedSignals']=[
    {'signalId':'inputReady','publishedAtMs':1000,'value':True,'sequence':1},
    {'signalId':'heartbeatA','publishedAtMs':1000,'value':True,'sequence':1}]
 r['commands']=[{'commandId':'B-open-1','controllerId':'PLC_B','actuatorId':'Valve1','recipeId':'R2',
   'atMs':1100,'priority':10,'value':True,'requiredSignalIds':['inputReady','heartbeatA'],
   'requiredAssertionIds':['ready','mutex','watchdog']}]
 return r

def refresh(r):
 u=r['u3']
 for k in ['controllers','links','signals','actuators','assertions','faults','permissiveBindings']:
  u['approval'][k+'Sha256']=portable_digest(u[k])
 return r

def run(r):return execute('assurance',r)
def err(r):
 try:run(r)
 except IndustrialError as e:return e.code
 raise AssertionError('expected rejection')

class U3Tests(unittest.TestCase):
 def test_base(self):
  d=run(fixture());self.assertEqual(d['status'],'PROPOSED_ASSURANCE_NOT_COMMITTED');self.assertEqual(d['productionWrites'],0)
  self.assertFalse(d['physicalIOEnabled']);self.assertTrue(d['proposal']['recipePermissives']['R2']);self.assertFalse(d['proposal']['recipePermissives']['R1'])
  self.assertTrue(d['proposal']['commandDecisions'][0]['grantedVirtual'])
 def test_repeat(self):
  r=fixture();self.assertEqual(run(r),run(copy.deepcopy(r)))
 def test_reorder_publications(self):
  r=fixture();a=run(r);r['publishedSignals'].reverse();self.assertEqual(a,run(r))
 def test_reorder_signals_approval_refresh(self):
  r=fixture();a=run(r);r['u3']['signals'].reverse();refresh(r);b=run(r)
  self.assertEqual(a['proposal']['commandDecisions'],b['proposal']['commandDecisions'])
 def test_delivery_not_yet_visible(self):
  r=fixture();r['u3']['links'][0]['latencyMs']=150;refresh(r)
  d=run(r)['proposal']['commandDecisions'][0]
  self.assertFalse(d['grantedVirtual']);self.assertIn('STALE_OR_MISSING_PERMISSIVE',d['reason'])
 def test_stale_at_1200(self):
  r=fixture();r['commands'][0]['atMs']=1200;r['u3']['links'][0]['ttlMs']=100;refresh(r)
  self.assertFalse(run(r)['proposal']['commandDecisions'][0]['grantedVirtual'])
 def test_fault_drop(self):
  r=fixture();r['u3']['faults']=[{'faultId':'drop','kind':'DROP_LINK','linkId':'linkAB','fromMs':1000,'toMs':1250}];refresh(r)
  d=run(r);self.assertFalse(d['proposal']['commandDecisions'][0]['grantedVirtual'])
  self.assertEqual(len([e for e in d['proposal']['eventJournal'] if e['kind']=='SIGNAL_DROPPED']),2)
 def test_fault_delay(self):
  r=fixture();r['u3']['faults']=[{'faultId':'delay','kind':'DELAY_LINK','linkId':'linkAB','fromMs':1000,'toMs':1250,'extraDelayMs':90}];refresh(r)
  self.assertFalse(run(r)['proposal']['commandDecisions'][0]['grantedVirtual'])
 def test_duplicate_delivery_ignored(self):
  r=fixture();r['u3']['faults']=[{'faultId':'duplicate','kind':'DUPLICATE_LINK','linkId':'linkAB','fromMs':1000,'toMs':1250}];refresh(r)
  d=run(r);self.assertTrue(d['proposal']['commandDecisions'][0]['grantedVirtual']);self.assertEqual(len([e for e in d['proposal']['eventJournal'] if e['kind']=='SIGNAL_DUPLICATE_IGNORED']),2)
 def test_stuck_signal(self):
  r=fixture();r['u3']['faults']=[{'faultId':'stuck','kind':'STUCK_SIGNAL','signalId':'inputReady','fromMs':1000,'toMs':1250,'forcedValue':False}];refresh(r)
  self.assertIn('PERMISSIVE_FALSE',run(r)['proposal']['commandDecisions'][0]['reason'])
 def test_controller_offline(self):
  r=fixture();r['u3']['faults']=[{'faultId':'offline','kind':'CONTROLLER_OFFLINE','controllerId':'PLC_B','fromMs':1000,'toMs':1250}];refresh(r)
  self.assertIn('CONTROLLER_OFFLINE',run(r)['proposal']['commandDecisions'][0]['reason'])
 def test_watchdog_timeout(self):
  r=fixture();r['commands'][0]['atMs']=1200;r['u3']['controllers'][1]['watchdogMs']=100;refresh(r)
  self.assertIn('WATCHDOG_TIMEOUT',run(r)['proposal']['commandDecisions'][0]['reason'])
 def test_rejected_conflicting_virtual_command(self):
  r=fixture();r['commands'].append({'commandId':'B-open-2','controllerId':'PLC_B','actuatorId':'Valve2','recipeId':'R1',
    'atMs':1100,'priority':9,'value':True,'requiredSignalIds':['inputReady','heartbeatA'],'requiredAssertionIds':['ready','mutex']})
  d=run(r)['proposal']['commandDecisions'];self.assertTrue(d[0]['grantedVirtual']);self.assertFalse(d[1]['grantedVirtual']);self.assertIn('ASSERTION_FAILED',d[1]['reason'])
 def test_omitting_global_mutex_assertion_cannot_bypass_interlock(self):
  r=fixture();r['commands'].append({'commandId':'B-open-2','controllerId':'PLC_B','actuatorId':'Valve2','recipeId':'R1',
    'atMs':1100,'priority':9,'value':True,'requiredSignalIds':['inputReady','heartbeatA'],'requiredAssertionIds':[]})
  d=run(r)['proposal']['commandDecisions'];self.assertTrue(d[0]['grantedVirtual']);self.assertFalse(d[1]['grantedVirtual'])
  self.assertIn('ASSERTION_FAILED',d[1]['reason'])
 def test_same_target_command_conflict(self):
  r=fixture();r['commands'].append({**r['commands'][0],'commandId':'B-open-2','atMs':1200,'priority':1,'value':False})
  self.assertEqual(err(r),'U3_COMMAND_RECIPE')
 def test_wrong_aas(self):
  r=fixture();r['pin']['aasRevision']='changed';self.assertEqual(err(r),'AAS_REVISION_STALE')
 def test_unapproved_network_change_rejected(self):
  r=fixture();r['model']['assets'][0]['aasRef']='urn:changed:asset'
  self.assertEqual(err(r),'U3_NETWORK_APPROVAL')
 def test_no_signature_approval(self):
  r=fixture();r['u3']['approval']['approved']=False;self.assertEqual(err(r),'U3_UNAPPROVED')
 def test_changed_link_unapproved(self):
  r=fixture();r['u3']['links'][0]['latencyMs']=10;self.assertEqual(err(r),'U3_APPROVAL_HASH')
 def test_unsigned_fault(self):
  r=fixture();r['u3']['faults'].append({'faultId':'late','kind':'DROP_LINK','linkId':'linkAB','fromMs':1000,'toMs':1002});self.assertEqual(err(r),'U3_APPROVAL_HASH')
 def test_invalid_asset(self):
  r=fixture();r['u3']['controllers'][0]['assetId']='phantom';self.assertEqual(err(r),'U3_ASSET')
 def test_invalid_signal_type(self):
  r=fixture();r['publishedSignals'][0]['value']='true';self.assertEqual(err(r),'U3_SIGNAL_TYPE')
 def test_bad_source_scan_phase(self):
  r=fixture();r['publishedSignals'][0]['publishedAtMs']=1001;self.assertEqual(err(r),'U3_SCAN_PHASE')
 def test_bad_command_scan_phase(self):
  r=fixture();r['commands'][0]['atMs']=1101;self.assertEqual(err(r),'U3_COMMAND_SCAN')
 def test_cross_tenant_pin(self):
  r=fixture();r['pin']['tenantId']='other';r['u3']['approval']['approved']=False
  self.assertEqual(err(r),'U3_UNAPPROVED')
 def test_no_browser_physical_writes(self):
  r=fixture();r['physicalIOEnabled']=True # caller cannot authorize I/O
  self.assertFalse(run(r)['physicalIOEnabled'])
 def test_bad_policy_ownership(self):
  r=fixture();r['commands'][0]['controllerId']='PLC_A';self.assertEqual(err(r),'U3_COMMAND_BINDING')
 def test_unsafe_quantity(self):
  r=fixture();r['windowMs']=-1;self.assertEqual(err(r),'INTEGER_INVALID')
 def test_zero_period(self):
  r=fixture();r['u3']['controllers'][1]['scanPeriodMs']=0;self.assertEqual(err(r),'INTEGER_INVALID')
 def test_duplicate_controller(self):
  r=fixture();r['u3']['controllers'].append(copy.deepcopy(r['u3']['controllers'][0]));self.assertEqual(err(r),'U3_DUPLICATE')
 def test_duplicate_publication(self):
  r=fixture();r['publishedSignals'].append(copy.deepcopy(r['publishedSignals'][0]));self.assertEqual(err(r),'U3_DUPLICATE_PUBLICATION')
 def test_bad_fault_time(self):
  r=fixture();r['u3']['faults']=[{'faultId':'bad','kind':'DROP_LINK','linkId':'linkAB','fromMs':1001,'toMs':1000}];self.assertEqual(err(r),'INTEGER_INVALID')
 def test_signed_stuck_type(self):
  r=fixture();r['u3']['faults']=[{'faultId':'bad','kind':'STUCK_SIGNAL','signalId':'inputReady','fromMs':1000,'toMs':1200,'forcedValue':1}];self.assertEqual(err(r),'U3_STUCK_SIGNAL')
 def test_pending_delivery_stays_unaccepted(self):
  r=fixture();r['u3']['links'][0]['latencyMs']=500;refresh(r)
  d=run(r);self.assertEqual(len(d['proposal']['pendingDeliveries']),2);self.assertFalse(d['proposal']['recipePermissives']['R2'])
 def test_bounded_command_count(self):
  r=fixture();r['commands']=r['commands']*4097;self.assertEqual(err(r),'U3_COMMANDS')
 def test_empty_request(self):self.assertEqual(err({}),'PIN_REQUIRED')
 def test_legacy_version_rejected(self):
  r=fixture();r['pin']['kernelVersion']='0.4.0';self.assertEqual(err(r),'U3_KERNEL_PIN')
 def test_snapshot_clock_stale(self):
  r=fixture();r['u3']['snapshot']['atMs']=990;self.assertEqual(err(r),'U3_SNAPSHOT_TIME')
 def test_watchdog_independent_of_payload_order(self):
  r=fixture();d=run(r);r['commands'][0]['requiredSignalIds'].reverse();self.assertEqual(d['proposal']['recipePermissives'],run(r)['proposal']['recipePermissives'])
