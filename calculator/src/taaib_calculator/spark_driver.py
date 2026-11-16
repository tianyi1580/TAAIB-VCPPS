"""spark-submit entrypoint for an EXISTING Spark cluster.

This driver is distributed as part of the one Python Calculator wheel. It runs
only independent complete scenario trials on Spark workers. No live WIP, PLC,
AAS, Mongo or physical-I/O APIs are reachable through this interface.
"""
from __future__ import annotations
import json,sys,os
from pathlib import Path
from taaib_industrial_kernel import KERNEL_VERSION
from taaib_industrial_kernel.u5 import plan,run_trial,summarize

def main(argv=None):
    args=list(argv or sys.argv[1:])
    if len(args)!=2:raise SystemExit('Usage: spark_driver INPUT.json OUTPUT.json')
    source,target=map(Path,args)
    if not (source.is_file() and source.stat().st_size<=4*1024*1024):raise SystemExit('Invalid bounded input')
    req=json.loads(source.read_text());p=plan(req)
    if KERNEL_VERSION!='0.7.0':raise SystemExit('Incompatible U5 protocol kernel')
    from pyspark import SparkContext
    sc=SparkContext.getOrCreate()
    # Each task executes one WHOLE, immutable scenario trial. Dependent PLC
    # scans are not distributed. Worker wheel is supplied by --py-files.
    def execute_unit(pair):
        from taaib_industrial_kernel import KERNEL_VERSION as worker_version
        from taaib_industrial_kernel.u5 import run_trial as worker_run
        if worker_version!=KERNEL_VERSION:raise RuntimeError('Worker kernel mismatch')
        return worker_run(req,pair[0],pair[1])
    try:
        results=sc.parallelize(p['trials'],min(len(p['trials']),16)).map(execute_unit).collect()
        final=summarize(req,results)
    finally:sc.stop()
    target.write_text(json.dumps(final,sort_keys=True,separators=(',',':'),allow_nan=False))
    os.chmod(target,0o600)
if __name__=='__main__':main()
