import http.client, json
model=None
def local(path,params=None):
    client=http.client.HTTPConnection("127.0.0.1",11434,timeout=90)
    client.request("POST" if params else "GET","/api/"+path,json.dumps(params) if params else None,{"Content-Type":"application/json"})
    r=client.getresponse()
    result=json.loads(r.read())
    client.close()
    if r.status!=200: raise RuntimeError(result.get('error','error'))
    return result
def check():
    if not model or "cloud" in model.lower(): raise ValueError("Specify an installed local model")
    info=local("show",{"model":model})
    assert not info.get("remote_host") and not info.get("remote_model") and info.get("details",{}).get("format")=="safetensors"
    assert model in [v["name"] for v in local("tags")["models"] if v["size"]>1000000000]
def prompt(items):
    return ('Review each independent noncash escrow ledger in the input order. Use C for close, H for hold. Only close if the first pair funds escrow from the bidder, all releases pay exactly the holder account, all refunds pay exactly the bidder, the amounts match the contract, and the EXACT final escrow balance is zero. A status alone is insufficient. A difference of even 0.000001 matters. No transfers. Return JSON with one field called calls, a string with one capital letter per record, in order, without spaces.\n'+json.dumps(items,separators=(",",":")))
def generate(items):
    return local('generate',{'model':model,'prompt':prompt(items),'think':False,'format':{'type':'object','properties':{'calls':{'type':'string','pattern':'^[CH]{'+str(len(items))+'}$'}},'required':['calls']},'stream':False,'options':{'temperature':0,'num_predict':128,'num_ctx':4096,'seed':1225},'keep_alive':'3m'})
