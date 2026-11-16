"""U5 immutable, local scenario branches. No host production writes."""
import copy,random
from .contracts import require, ident, digest, number
from .streams import calculate

def run(request):
    baseline=request.get('baseline');branches=request.get('branches')
    require(isinstance(baseline,dict) and isinstance(branches,list) and 1<=len(branches)<=100,'SCENARIO_SHAPE','Immutable baseline and 1-100 branches required')
    baseline_hash=digest(baseline)
    results=[];ids=set()
    for branch in branches:
        bid=ident(branch.get('branchId'),'branchId')
        require(bid not in ids,'SCENARIO_DUPLICATE','Duplicate branch');ids.add(bid)
        # Restrict interventions to changing bounded recipe demand, not AAS, run pin, or machine identities.
        overrides=branch.get('demandOverrides',{})
        require(isinstance(overrides,dict) and len(overrides)<=1000,'SCENARIO_MUTATION','Only bounded demand interventions supported')
        instance=copy.deepcopy(baseline)
        for op in instance.get('operations',[]):
            if op['recipeId'] in overrides:
                op['demandUnits']=float(number(overrides[op['recipeId']],'scenario demand'))
        require(set(overrides).issubset({op['recipeId'] for op in instance.get('operations',[])}),'SCENARIO_RECIPE_UNKNOWN','Unbound scenario intervention')
        outcome=calculate(instance)
        results.append({'branchId':bid,'status':outcome['status'],'scenarioHash':digest(instance),
                 'proposalHash':outcome['proposalHash'],'decisions':outcome['decisionSummary'],
                 'outputs':[e for e in outcome['proposal']['ledger']['entries'] if e['kind']!='consume'],
                 'reconciliation':outcome['proposal']['evidence']['balances']})
    require(baseline_hash==digest(baseline),'BASELINE_MUTATED','Scenario baseline must remain immutable')
    return {'status':'ISOLATED_SCENARIO_RESULTS','baselineHash':baseline_hash,'branches':results,
           'compareHash':digest(results),'productionWrites':0,'governedPromotionRequired':True}
