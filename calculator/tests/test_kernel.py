import copy,hashlib,json,unittest
from fixtures import make_fixture
from taaib_industrial_kernel import execute, KERNEL_VERSION, IndustrialError
from taaib_industrial_kernel.contracts import digest

class KernelTests(unittest.TestCase):
    def assertErr(self,code,fn):
        with self.assertRaises(IndustrialError) as ctx:fn()
        self.assertEqual(ctx.exception.code,code)
    def test_five_starters(self):
        for name in ['CCPP','tire','grain','dairy','wastewater']:
            with self.subTest(name=name):
                response=execute('calculate',make_fixture(name))
                self.assertEqual(response['status'],'PROPOSED_NOT_COMMITTED')
                self.assertEqual(response['productionWrites'],0)
                self.assertEqual([e['kind'] for e in response['proposal']['ledger']['entries']][:3],['consume','consume','produce'])
                self.assertIn(response['proposal']['ledger']['entries'][3]['kind'],('produce','scrap'))
                self.assertEqual(response['proposal']['capacity']['claims'][0]['used'],5)
                self.assertEqual(next(iter(response['proposal']['evidence']['balances'].values()))['ledgerNet'],0)
    def test_energy_is_dimensioned_separately(self):
        f=make_fixture('energy',use_energy=True)
        self.assertIn('energy',execute('calculate',f)['proposal']['evidence']['balances'])
    def test_deterministic_proposal(self):
        f=make_fixture();self.assertEqual(digest(execute('calculate',f)),digest(execute('calculate',copy.deepcopy(f))))
    def test_legacy_never_offloaded(self):
        f=make_fixture();f['pin']['mode']='LEGACY_CYCLIC';self.assertErr('LEGACY_NOT_OFFLOADED',lambda:execute('calculate',f))
    def test_wrong_kernel_rejected(self):
        f=make_fixture();f['pin']['kernelVersion']='0.0';self.assertErr('KERNEL_VERSION_MISMATCH',lambda:execute('calculate',f))
    def test_stale_aas_rejected(self):
        f=make_fixture();f['pin']['aasRevision']='outdated';self.assertErr('AAS_REVISION_STALE',lambda:execute('calculate',f))
    def test_required_input_unavailable_blocks(self):
        f=make_fixture();f['state']['inventory']['reinforcement']=0
        res=execute('calculate',f);self.assertEqual(res['proposal']['ledger']['entries'],[])
        self.assertEqual(res['decisionSummary'][0]['status'],'BLOCKED')
    def test_demand_limited_by_feed(self):
        f=make_fixture();f['state']['inventory']['reinforcement']=20
        self.assertEqual(execute('calculate',f)['decisionSummary'][0]['units'],1)
    def test_demand_limited_by_group(self):
        f=make_fixture();f['state']['groupReserved']['g1']=7
        self.assertEqual(execute('calculate',f)['decisionSummary'][0]['units'],1)
    def test_derate_limits_capacity(self):
        f=make_fixture();f['state']['groupDerate']['g1']=.25
        self.assertEqual(execute('calculate',f)['decisionSummary'][0]['units'],2)
    def test_output_destination_full_blocks(self):
        f=make_fixture();f['state']['outputCapacity']['tire_sku']=0
        self.assertEqual(execute('calculate',f)['decisionSummary'][0]['status'],'BLOCKED')
    def test_bad_mass_creation_rejected(self):
        f=make_fixture();f['model']['recipes'][0]['outputs'][0]['ratio']=100
        self.assertErr('MATERIAL_BALANCE',lambda:execute('calculate',f))
    def test_mismatch_units_rejected(self):
        f=make_fixture();f['model']['recipes'][0]['inputs'][0]['unit']='L'
        self.assertErr('PORT_UNIT',lambda:execute('calculate',f))
    def test_no_negatives(self):
        f=make_fixture();f['operations'][0]['demandUnits']=-1
        self.assertErr('NUMBER_INVALID',lambda:execute('calculate',f))
    def test_nan_rejected(self):
        f=make_fixture();f['state']['inventory']['rubber']=float('nan')
        self.assertErr('NUMBER_INVALID',lambda:execute('calculate',f))
    def test_discrete_integer_no_fractional(self):
        f=make_fixture(mode='discrete');f['operations'][0]['demandUnits']=2.3
        self.assertEqual(execute('calculate',f)['decisionSummary'][0]['units'],2)
    def test_discrete_count_fractional_bom_denied(self):
        f=make_fixture(mode='discrete',use_energy=False)
        for s in f['model']['streams']:s.update(unit='pcs',dimension='count')
        for dirn in ['inputs','outputs']:
            for p in f['model']['recipes'][0][dirn]:p['unit']='pcs'
        f['model']['recipes'][0]['inputs'][0]['ratio']=3.4
        self.assertErr('FRACTIONAL_ITEM',lambda:execute('calculate',f))
    def test_shared_capacity_no_double_claim(self):
        f=make_fixture()
        f['model']['recipes'].append(copy.deepcopy(f['model']['recipes'][0]));f['model']['recipes'][1]['id']='recipeB'
        f['operations'].append({'recipeId':'recipeB','demandUnits':6})
        # Shared group 8; priority A uses 5, B gets 3, never >8.
        out=execute('calculate',f)
        self.assertEqual(sum(x['used'] for x in out['proposal']['capacity']['claims']),8)
        self.assertEqual(out['decisionSummary'][1]['units'],3)
    def test_inherited_asset_binding_required(self):
        f=make_fixture();f['model']['recipes'][0]['assetId']='phantom'
        self.assertErr('RECIPE_BINDING',lambda:execute('calculate',f))
    def test_optional_feed_not_silently_consumed(self):
        f=make_fixture();f['model']['recipes'][0]['inputs'][1]['required']=False
        self.assertErr('MATERIAL_BALANCE',lambda:execute('calculate',f))
    def test_zero_time_rejected(self):
        f=make_fixture();f['windowMs']=0
        self.assertErr('NUMBER_INVALID',lambda:execute('calculate',f))
    def test_balanced_mass_property_grid(self):
        for a in range(1,100):
            f=make_fixture();f['model']['recipes'][0]['inputs'][0]['ratio']=a
            f['model']['recipes'][0]['inputs'][1]['ratio']=100-a
            f['model']['recipes'][0]['outputs'][0]['ratio']=a
            f['model']['recipes'][0]['outputs'][1]['ratio']=100-a
            self.assertEqual(execute('calculate',f)['status'],'PROPOSED_NOT_COMMITTED')
    def test_unbalanced_property_grid(self):
        for a in range(1,100):
            f=make_fixture();f['model']['recipes'][0]['outputs'][0]['ratio']+=a
            self.assertErr('MATERIAL_BALANCE',lambda:execute('calculate',f))
    def test_virtual_event_order(self):
        f=make_fixture();req={'pin':f['pin'],'windowMs':1000,'events':[{'eventId':'z','atMs':12020,'kind':'FLOW'}, {'eventId':'a','atMs':12020,'kind':'STOP'}]}
        self.assertEqual([x['kind'] for x in execute('events',req)['events']],['STOP','FLOW'])
    def test_overlap_resource_denied(self):
        f=make_fixture();req={'pin':f['pin'],'windowMs':1000,'events':[{'eventId':'a','atMs':12020,'kind':'RESERVE','resourceId':'g1'},{'eventId':'b','atMs':12030,'kind':'RESERVE','resourceId':'g1'}]}
        self.assertErr('RESOURCE_CONFLICT',lambda:execute('events',req))
    def test_stale_signal_blocks_virtual_command(self):
        f=make_fixture();req={'pin':f['pin'],'signals':[{'signalId':'p','controllerId':'PLC-A','value':True,'deliveredAtMs':100,'ttlMs':10}],
            'commands':[{'commandId':'cmd','actuatorId':'v','value':True,'requiredSignals':['p']}]}
        r=execute('assurance',req);self.assertFalse(r['commands'][0]['grantedVirtual']);self.assertFalse(r['physicalIOEnabled'])
    def test_command_conflict_no_physical_io(self):
        f=make_fixture();req={'pin':f['pin'],'signals':[],'commands':[{'commandId':'a','actuatorId':'v','value':1,'priority':5}, {'commandId':'b','actuatorId':'v','value':0,'priority':1}]}
        r=execute('assurance',req);self.assertEqual([x['grantedVirtual'] for x in r['commands']],[True,False])
    def observations(self,quality='GOOD'):
        return [{'timestampMs':i*1000,'modeled':i+1,'observed':2*(i+1)+3,'quality':quality} for i in range(30)]
    def test_forward_holdout_calibration(self):
        req={'datasets':[{'signalId':'rate','observations':self.observations(),'maxHoldoutMae':0.01}]}
        r=execute('calibration',req)
        self.assertEqual(r['modelCards'][0]['validation'],'VALIDATED_WITHIN_ENVELOPE')
        self.assertLess(r['modelCards'][0]['holdout']['mae'],0.001)
        self.assertLess(r['modelCards'][0]['sourceScope']['trainEndMs'],r['modelCards'][0]['sourceScope']['holdoutStartMs'])
    def test_synthetic_never_certified(self):
        req={'datasets':[{'signalId':'rate','observations':self.observations('SYNTHETIC')}]}
        self.assertEqual(execute('calibration',req)['modelCards'][0]['validation'],'NOT_INDEPENDENTLY_VALIDATED')
    def test_non_identifiable_rejected(self):
        rows=self.observations()
        for r in rows:r['modeled']=1
        self.assertErr('CAL_NOT_IDENTIFIABLE',lambda:execute('calibration',{'datasets':[{'signalId':'x','observations':rows}]}))
    def test_scenario_forks_immutable(self):
        f=make_fixture();orig=digest(f)
        branches=[{'branchId':'base','demandOverrides':{}},{'branchId':'low','demandOverrides':{'recipeA':1}},
                {'branchId':'high','demandOverrides':{'recipeA':6}}]
        r=execute('scenario',{'baseline':f,'branches':branches})
        self.assertEqual(len(r['branches']),3);self.assertEqual(digest(f),orig)
        self.assertEqual(r['branches'][0]['decisions'][0]['units'],5)
        self.assertEqual(r['branches'][1]['decisions'][0]['units'],1)
        self.assertEqual(r['branches'][2]['decisions'][0]['units'],6)
    def test_scenario_invalid_scope_rejected(self):
        f=make_fixture()
        self.assertErr('SCENARIO_RECIPE_UNKNOWN',lambda:execute('scenario',{'baseline':f,'branches':[{'branchId':'x','demandOverrides':{'unknown':2}}]}))

if __name__=='__main__':unittest.main()
