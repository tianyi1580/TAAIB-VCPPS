import copy, unittest, math
from taaib_industrial_kernel import execute, IndustrialError
from taaib_industrial_kernel.u121 import SCHEMA
P={'tenantId':'tenantA','vcppsId':'plantA','runId':'r1','epoch':'epochA','aasRevision':'rev1',
   'configurationHash':'a'*64,'kernelVersion':'0.7.0','idempotencyKey':'step1','correlationId':'corr1',
   'step':1,'virtualTimeMs':1000,'mode':'ADVANCED_HYBRID'}
def req(op,**fields):return {'schemaVersion':SCHEMA,'operation':op,'pin':copy.deepcopy(P),**fields}
def scope(op,**fields):return {'schemaVersion':SCHEMA,'operation':op,'scope':{'tenantId':'tenantA','vcppsId':'plantA'},'aasRevision':'rev1',**fields}
class CP121Extensions(unittest.TestCase):
 def assert_code(self,code,fn):
  with self.assertRaises(IndustrialError) as caught:fn()
  self.assertEqual(code,caught.exception.code)
 def audit(self):
  return req('plant_ledger_audit',accounts=[{'id':'A','unit':'kg','opening':100,'closing':60},{'id':'B','unit':'kg','opening':0,'closing':40}],
    entries=[{'id':'c1','accountId':'A','unit':'kg','kind':'CONSUMED','quantity':40,'sourceRef':'approvedPLC'},
             {'id':'c2','accountId':'B','unit':'kg','kind':'GENERATED','quantity':40,'sourceRef':'approvedPLC'}],
    resources=[{'id':'press','availableCapacity':10,'claims':[{'claimId':'c1','quantity':3,'operationId':'op1'},
                                                               {'claimId':'c2','quantity':5,'operationId':'op2'}]}])
 def test_ledger_both_accounts(self):
  r=execute('cp121',self.audit());self.assertEqual(r['accounts'][0]['closing'],60);self.assertEqual(r['productionWrites'],0)
 def test_double_ledger_effect(self):
  p=self.audit();p['entries'][1]['id']='c1';self.assert_code('CP121_DUPLICATE_EFFECT',lambda:execute('cp121',p))
 def test_finite_quantity(self):
  p=self.audit();p['entries'][0]['quantity']=math.inf;self.assert_code('NUMBER_INVALID',lambda:execute('cp121',p))
 def test_missing_mass(self):
  p=self.audit();p['entries'][0]['quantity']=120;self.assert_code('CP121_NEGATIVE_INVENTORY',lambda:execute('cp121',p))
 def test_cross_account_material_creation_rejected(self):
  p=self.audit();p['accounts'][1]['closing']=80;p['entries'][1]['quantity']=80
  self.assert_code('CP121_NETWORK_CONSERVATION',lambda:execute('cp121',p))
 def test_cross_account_hidden_material_loss_rejected(self):
  p=self.audit();p['accounts'][1]['closing']=20;p['entries'][1]['quantity']=20
  self.assert_code('CP121_NETWORK_CONSERVATION',lambda:execute('cp121',p))
 def test_cross_account_declared_loss_reconciles(self):
  p=self.audit();p['accounts'][0]['closing']=40
  p['entries'].append({'id':'loss1','accountId':'A','unit':'kg','kind':'LOSS','quantity':20,'sourceRef':'approvedLoss'})
  p['accounts'][1]['closing']=20;p['entries'][1]['quantity']=20
  x=execute('cp121',p);self.assertEqual(x['conservation'][0]['residualBase'],0)
 def test_no_double_capacity_claim(self):
  p=self.audit();p['resources'][0]['claims'][1]['claimId']='c1';self.assert_code('CP121_DOUBLE_CLAIM',lambda:execute('cp121',p))
 def test_capacity_exceeded(self):
  p=self.audit();p['resources'][0]['claims'][1]['quantity']=9;self.assert_code('CP121_CAPACITY',lambda:execute('cp121',p))
 def test_unit_mismatch(self):
  p=self.audit();p['entries'][0]['unit']='L';self.assert_code('CP121_UNIT',lambda:execute('cp121',p))
 def lots(self):
  return req('lot_genealogy',openingLots=[{'id':'raw','unit':'kg','quantity':100}],events=[
      {'id':'split','sequence':1,'inputs':[{'lotId':'raw','quantity':100,'unit':'kg'}],
       'outputs':[{'lotId':'product','quantity':95,'unit':'kg'},{'lotId':'scrap','quantity':5,'unit':'kg'}],
       'losses':{},'sourceRef':'plantSignal'}])
 def test_lot_split(self):
  x=execute('cp121',self.lots());self.assertEqual(len(x['lots']),3);self.assertEqual(x['productionWrites'],0)
 def test_lot_mass_creation(self):
  p=self.lots();p['events'][0]['outputs'][0]['quantity']=110;self.assert_code('CP121_CONSERVATION',lambda:execute('cp121',p))
 def test_lot_reuse(self):
  p=self.lots();p['events'][0]['inputs'].append(p['events'][0]['inputs'][0]);self.assert_code('CP121_DOUBLE_USE',lambda:execute('cp121',p))
 def test_lot_identity_reuse(self):
  p=self.lots();p['events'][0]['outputs'][0]['lotId']='raw';self.assert_code('CP121_LOT',lambda:execute('cp121',p))
 def test_lot_missing_source(self):
  p=self.lots();p['events'][0]['sourceRef']=None;self.assert_code('IDENTIFIER_INVALID',lambda:execute('cp121',p))
 def assure(self):
  return req('temporal_assurance',scans=[{'scan':n,'aasRevision':'rev1','configHash':'a'*64,'signals':{'trip':n==2,'safe':n>=4,'gateA':n==1,'gateB':False},'signalAgeMs':{'trip':0}} for n in range(1,6)],
    rules=[{'id':'watch','kind':'WITHIN_N_SCANS','signal':'trip','targetSignal':'safe','maxScans':2,'sourceRef':'approvedRule'},
           {'id':'exclusive','kind':'NEVER_BOTH','signal':'gateA','targetSignal':'gateB','sourceRef':'approvedRule'}])
 def test_assurance_pass(self):
  x=execute('cp121',self.assure());self.assertTrue(all(r['outcome']=='NO_VIOLATION_OBSERVED' for r in x['results']))
 def test_assurance_violation(self):
  p=self.assure();p['scans'][3]['signals']['safe']=False;p['scans'][4]['signals']['safe']=False
  self.assertEqual(execute('cp121',p)['results'][0]['outcome'],'VIOLATION')
 def test_assurance_unobserved(self):
  p=self.assure();p['scans']=p['scans'][:3];self.assertEqual(execute('cp121',p)['results'][0]['outcome'],'UNTESTED')
 def test_assurance_missing_scan(self):
  p=self.assure();p['scans'].pop(2);self.assertEqual(execute('cp121',p)['results'][0]['outcome'],'UNTESTED')
 def test_assurance_invalid_aas(self):
  p=self.assure();p['scans'][0]['aasRevision']='changed';self.assert_code('CP121_REVISION',lambda:execute('cp121',p))
 def nonlinear(self):
  knots=[0,1,2,3,4];pts=[]
  for i in range(40):
   x=(i%5);pts.append({'timestampMs':i*1000+1000,'modeled':x,'observed':2*x+1,'quality':'GOOD'})
  return scope('nonlinear_calibration',sourceManifest={'tenantId':'tenantA','vcppsId':'plantA','aasRevision':'rev1','sourceRef':'historicalTimescale','quality':'MEASURED'},
      samples=pts,knots=knots,lowerBound=0,upperBound=12,trainEndMs=24000,tuneEndMs=31000,maxHoldoutMAE=1)
 def test_piecewise_calibration(self):
  r=execute('cp121',self.nonlinear());self.assertEqual(r['productionWrites'],0);self.assertLess(r['modelCard']['holdout']['mae'],1e-7)
 def test_piecewise_synthetic_uncertified(self):
  p=self.nonlinear();p['sourceManifest']['quality']='SYNTHETIC';self.assertEqual(execute('cp121',p)['modelCard']['credibility'],'NOT_INDEPENDENTLY_VALIDATED')
 def test_piecewise_unidentifiable(self):
  p=self.nonlinear();p['samples']=[dict(r,modeled=0) for r in p['samples']];self.assert_code('CP121_UNIDENTIFIABLE',lambda:execute('cp121',p))
 def test_piecewise_out_of_bounds(self):
  p=self.nonlinear();p['upperBound']=3;self.assert_code('CP121_BOUNDS',lambda:execute('cp121',p))
 def test_piecewise_leakage(self):
  p=self.nonlinear();p['tuneEndMs']=p['trainEndMs'];self.assert_code('CP121_SPLIT',lambda:execute('cp121',p))
 def risk(self):
  return scope('risk_summary',sourceManifest={'tenantId':'tenantA','vcppsId':'plantA','aasRevision':'rev1','sourceRef':'approvedScenario'},
      branches=[{'id':'planA','unit':'USD','riskThreshold':100,'trials':[{'trialId':f't{i}','status':'COMPLETE','value':90+10*i} for i in range(5)]}])
 def test_risk_distribution(self):
  r=execute('cp121',self.risk());self.assertEqual(r['scenarios'][0]['p50'],110);self.assertEqual(r['erpWrites'],0)
 def test_risk_partial_trial(self):
  p=self.risk();p['branches'][0]['trials'][1]['status']='PENDING';self.assert_code('CP121_TRIALS',lambda:execute('cp121',p))
 def test_risk_cross_tenant(self):
  p=self.risk();p['sourceManifest']['tenantId']='other';self.assert_code('CP121_SCOPE',lambda:execute('cp121',p))
 def test_risk_duplicate(self):
  p=self.risk();p['branches'][0]['trials'][1]['trialId']='t0';self.assert_code('CP121_TRIALS',lambda:execute('cp121',p))
 def test_risk_bounded(self):
  p=self.risk();p['branches'][0]['trials']*=100;self.assert_code('CP121_BOUNDS',lambda:execute('cp121',p))
if __name__=='__main__':unittest.main()
