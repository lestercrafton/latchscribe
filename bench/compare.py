"""Paired policy measurements on generated JSON Lines. Run once the Blood gate is built."""
import sys
import json
import pathlib
import statistics
import subprocess
import time
import platform
import random
from collections import Counter

root = pathlib.Path(__file__).resolve().parent
gates = {"python": [sys.executable, "-I", "-B", str(root / "policy.py")],
         "python_batch": [sys.executable, "-I", "-B", "-c",
             "import sys,runpy;validate=runpy.run_path(sys.argv[1])['validate'];"
             "sys.stdout.writelines(validate(line)+'\\n' for line in sys.stdin.buffer)",str(root / "policy.py")],
         "blood": [str(root / "gate/gate")]}
rng = random.Random(1225)
edges = [0, 1, 2, 3, 100, 10**6, 2**64 - 2, 2**64 - 1]
states = ["new"]*8 + ["active", "cancelled", "completed", "uncertain", "unknown"]
rows = []
for i in range(100000):
    row = dict(approved=rng.choice([True,False]), conflict=rng.randrange(5)==0,
               state=rng.choice(states), cost=rng.choice(edges), spent=rng.choice(edges),
               limit=rng.choice(edges))
    rows.append(json.dumps(row,separators=(",",":")).encode()+b"\n")
batch = b"".join(rows)

def run(kind, payload):
    start = time.perf_counter_ns()
    out = subprocess.run(gates[kind], input=payload, capture_output=True, timeout=90, check=True)
    elapsed = (time.perf_counter_ns()-start)/1e6
    return out.stdout,round(elapsed,2)

def measure():
    left = run("python",batch)[0].splitlines()
    paired = run("python_batch",batch)[0].splitlines()
    if paired!=left:
        raise ValueError("buffered Python diverged")
    right = run("blood",batch)[0].splitlines()
    if len(left)!=len(rows) or len(right)!=len(rows):
        raise ValueError("incomplete policy output")
    differences = [i for i,(a,b) in enumerate(zip(left,right)) if a!=b]
    times = {k:[] for k in gates}
    for index in range(6):
        for kind in (list(gates) if index%2==0 else list(reversed(gates))):
            output,ms = run(kind,batch)
            if output.splitlines() != (right if kind=="blood" else left):
                raise ValueError("nondeterministic result")
            times[kind].append(ms)
    # Standard Python compilation accepts both examples. We never invoke these functions.
    compile("def needs_io():\n    print('example')", "stdio.py", "exec")
    compile("def consume(permit):\n    return permit.cost", "linear.py", "exec")
    result = dict(seed=1225,rows=len(rows),distinct_rows=len(set(rows)),mismatches=len(differences),
                  differences_first_ten=differences[:10],python_outcomes=dict(Counter(x.decode() for x in left)),
                  python=platform.python_version(),host=platform.system()+" "+platform.machine(),
                  blood=subprocess.check_output(["blood","--version"],text=True).strip().split(" (")[0],
                  batch_ms=times,median_ms={k:round(statistics.median(v),2) for k,v in times.items()},
                  method="Six timed batches after one warmup per process type. Alternating order. Python flushes each line in the service. Python_batch buffers output for these bounded inputs. Blood flushes each read group. Includes process startup, JSON lines and pipes. Excludes generation, external services and storage.",
                  python_compile_examples_accepted=2)
    print(json.dumps(result,indent=2))
    if differences:
        raise SystemExit(1)

if __name__=="__main__":
    measure()
