// Open stand-in, deliberately narrow. Your test adapter should read the service's own state.
import {DatabaseSync} from "node:sqlite";
export async function createMarket() {
  const sql=new DatabaseSync(":memory:");
  sql.exec("CREATE TABLE jobs(id INTEGER PRIMARY KEY,handle TEXT,slot INTEGER,minutes INTEGER, active INTEGER, tag TEXT)");
  const insert=sql.prepare("INSERT INTO jobs(handle,slot,minutes,active,tag) VALUES(?,?,?,1,?)");
  const conflict=sql.prepare("SELECT id FROM jobs WHERE active=1 AND slot=?");
  const remove=sql.prepare("UPDATE jobs SET active=0 WHERE id=? AND handle=? AND active=1");
  const list=sql.prepare("SELECT * FROM jobs ORDER BY id");
  return {
    reset(){sql.exec("DELETE FROM jobs");},
    async book({handle,slot,minutes,tag=null}){
      if(conflict.get(slot))return {status:409,id:null};
      return {status:200,id:insert.run(handle,slot,minutes,tag).lastInsertRowid};
    },
    async cancel(handle,id){return remove.run(id,handle).changes?200:409;},
    async observe(){return list.all().map(x=>({...x,active:!!x.active}));},
    close(){sql.close();}
  };
}
