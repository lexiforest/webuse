import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { migrateExecutionData } from "../src/lib/server/migrate-data";
import { downloadExecutionFile, executionDataDirectory, listExecutionFiles } from "../src/lib/server/execution-files";
import { store } from "../src/lib/server/store";
import { acceptSamples } from "../src/lib/server/samples";
import { runtime } from "../src/lib/server/runtime";
import { POST } from "../src/routes/api/execution-samples";

const root = mkdtempSync(join(tmpdir(), "webuse-data-"));
const db = new DatabaseSync(join(root, "old.sqlite"));
const projectPath = (name: string) => join(root, name);
try {
  db.exec(`CREATE TABLE projects(id INTEGER PRIMARY KEY, workspace_path TEXT);
    CREATE TABLE executions(id INTEGER PRIMARY KEY, project_id INTEGER, metadata TEXT);
    CREATE TABLE data_items(id INTEGER PRIMARY KEY, job_id INTEGER, item TEXT, created_at INTEGER);
    CREATE TABLE execution_samples(id INTEGER PRIMARY KEY, execution_id INTEGER, sample_id TEXT, spider TEXT, item TEXT, created_at INTEGER, UNIQUE(execution_id,sample_id));
    INSERT INTO projects VALUES(1,'one'),(2,'two'); INSERT INTO executions VALUES(1,1,'{}'),(2,2,'{}');`);
  mkdirSync(projectPath("one")); mkdirSync(projectPath("two"));
  const work = join(root, "work"); mkdirSync(join(work,"1"), { recursive: true });
  const legacy = join(work,"1","items.jsonl"); writeFileSync(legacy, '{"raw":true}\ninvalid raw line\n');
  writeFileSync(join(work,"1","metrics.json"),'{"count":120}');
  db.prepare("INSERT INTO execution_samples(execution_id,sample_id,spider,item,created_at) VALUES(1,'existing','books','{}',0)").run();
  writeFileSync(join(work,"1","checkpoint.json"), '{"ready":true}');
  db.prepare("UPDATE executions SET metadata=? WHERE id=1").run(JSON.stringify({ monitoring: { count: 120 }, itemCount: 120, keep: true }));
  for (let id=1;id<=120;id++) db.prepare("INSERT INTO data_items VALUES(?,?,?,?)").run(id,1,JSON.stringify({id}),id);
  db.prepare("INSERT INTO data_items VALUES(121,2,?,121)").run('{"other":true}');
  writeFileSync(join(projectPath("two"),"data"), "blocked");
  assert.throws(() => migrateExecutionData(db, projectPath, work));
  assert.equal(db.prepare("SELECT count(*) n FROM data_items").get()!.n,121);
  assert.equal(db.prepare("SELECT count(*) n FROM execution_samples").get()!.n,1);
  assert.ok(existsSync(legacy));
  const exported = join(projectPath("one"),"data/1/.webuse-migration/records.jsonl");
  const original = readFileSync(exported,"utf8");
  writeFileSync(exported,"conflict");
  assert.throws(() => migrateExecutionData(db, projectPath, work), /conflicts/);
  writeFileSync(exported,original); rmSync(join(projectPath("two"),"data"));
  migrateExecutionData(db, projectPath, work);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='data_items'").get(),undefined);
  assert.equal(db.prepare("SELECT count(*) n FROM execution_samples WHERE execution_id=1").get()!.n,100);
  assert.equal(readFileSync(exported,"utf8").trim().split("\n").length,120);
  assert.equal(readFileSync(join(projectPath("one"),"data/1/.webuse-migration/output.jsonl"),"utf8"),'{"raw":true}\ninvalid raw line\n');
  assert.deepEqual(JSON.parse(String(db.prepare("SELECT metadata FROM executions WHERE id=1").get()!.metadata)),{keep:true});
  assert.equal(existsSync(legacy),false);
  assert.equal(existsSync(join(work,"1","metrics.json")),false);
  assert.equal(readFileSync(join(projectPath("one"),"data/1/.webuse-migration/metrics.json"),"utf8"),'{"count":120}');
  assert.equal(JSON.parse(readFileSync(join(work,"1","checkpoint.json"),"utf8")).execution_id,"1");
  migrateExecutionData(db,projectPath,work);
  // Resume cleanup after a crash immediately following the database commit.
  writeFileSync(legacy, "preserved");
  const copy = join(root,"verified-copy"); writeFileSync(copy,"preserved");
  db.exec("CREATE TABLE data_migration_cleanup(source TEXT PRIMARY KEY, destination TEXT, digest TEXT)");
  db.prepare("INSERT INTO data_migration_cleanup VALUES(?,?,?)").run(legacy,copy,createHash("sha256").update("preserved").digest("hex"));
  migrateExecutionData(db,projectPath,work);
  assert.equal(existsSync(legacy),false);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='data_migration_cleanup'").get(),undefined);
  const dir = executionDataDirectory(projectPath("one"),1);
  writeFileSync(join(dir,"large.bin"),Buffer.alloc(2*1024*1024,42));
  writeFileSync(join(dir,"empty"),"");
  symlinkSync(join(root,"old.sqlite"),join(dir,"external"));
  assert.ok(!listExecutionFiles(dir).files.some(file=>file.path==="external"));
  assert.throws(()=>downloadExecutionFile(dir,"../old.sqlite"));
  assert.throws(()=>downloadExecutionFile(dir,"external"));
  const download=downloadExecutionFile(dir,"large.bin");
  assert.equal(download.headers.get("content-length"),String(2*1024*1024));
  assert.equal((await download.arrayBuffer()).byteLength,2*1024*1024);
  assert.equal(await downloadExecutionFile(dir,"empty").text(),"");

  const project=store.createProject({name:"Data preview test"});
  const job=store.createJob(project.id)!;
  const request = async (body: unknown, token="secret") => POST({request:new Request(`http://localhost/api/execution-samples?execution_id=${job.id}`,{method:"POST",headers:{authorization:`Bearer ${token}`},body:typeof body==="string"?body:JSON.stringify(body)})} as never);
  runtime.previewTokens.set(job.id,"secret");
  const sample={id:"first",spider:"books",item:{title:"one"}};
  assert.equal((await request({samples:[sample]},"wrong")).status,401);
  assert.equal((await request({samples:[sample]})).status,200);
  assert.equal((await (await request({samples:[sample]})).json()).accepted,0);
  assert.equal((await request({samples:Array(11).fill(sample)})).status,400);
  assert.equal((await request("x".repeat(1048577))).status,413);
  assert.equal((await request({samples:[{...sample,id:"big",item:{value:"x".repeat(65536)}}]})).status,200);
  assert.equal(store.countSamples(job.id),1);
  for(let i=0;i<120;i++) acceptSamples(job.id,[{id:`sample-${i}`,spider:"books",item:{i}}]);
  assert.equal(store.countSamples(job.id),100);
  assert.equal((await (await request({samples:[{...sample,id:"last"}]})).json()).full,true);
  const live = store.createJob(project.id)!;
  runtime.previewTokens.set(live.id,"secret");
  const server = createServer(async (req,res) => {
    try {
      const chunks: Buffer[]=[];
      for await (const chunk of req) chunks.push(chunk);
      const response=await POST({request:new Request(`http://localhost${req.url}`,{method:"POST",headers:{authorization:req.headers.authorization||""},body:Buffer.concat(chunks)})} as never);
      res.writeHead(response.status); res.end(await response.text());
    } catch { res.writeHead(500); res.end(); }
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  try {
    const address=server.address() as {port:number};
    writeFileSync(join(project.workspacePath,"webuse.yaml"),"spiders:\n  live: live.py\n");
    writeFileSync(join(project.workspacePath,"live.py"),`from webuse import Spider
from webuse.http import Response
from pydantic import BaseModel
class Item(BaseModel):
    real: bool
class Client:
    def request(self, method, url, **kwargs):
        return Response(url=url, status_code=200, content=b"ok")
class Live(Spider):
    item_model = Item
    pipelines = [{"type": "jsonl"}]
    start_urls = ["https://fixture.invalid/"]
    def parse(self, response):
        return {"real": True}
    def run(self, **options):
        return super().run(client=Client(), **options)
`);
    const child=spawn(resolve("../.venv/bin/python"),["-m","webuse.cli","crawl",project.workspacePath],{env:{...process.env,WEBUSE_EXECUTION_ID:String(live.id),WEBUSE_PREVIEW_URL:`http://127.0.0.1:${address.port}/api/execution-samples?execution_id=${live.id}`,WEBUSE_PREVIEW_TOKEN:"secret"},stdio:"pipe"});
    let errors=""; child.stderr.on("data",data=>errors+=data);
    const result=await new Promise<number|null>((resolve,reject)=>{child.on("error",reject);child.on("close",resolve);});
    assert.equal(result,0,errors);
    assert.deepEqual(store.listSamples(live.id)[0]?.item,{real:true},"The CLI automatically posts final previews over HTTP");
    assert.deepEqual(JSON.parse(readFileSync(join(project.workspacePath,`data/${live.id}/items.jsonl`),"utf8")),{real:true});
  } finally { await new Promise<void>(resolve=>server.close(()=>resolve())); runtime.previewTokens.delete(live.id); }
  runtime.previewTokens.delete(job.id);
  store.deleteProject(project.id);
  console.log("Execution data passed: verified migration, rollback/retry, conflict protection, bounded samples, authentication, file isolation and streaming.");
} finally { db.close(); rmSync(root,{recursive:true,force:true}); }
