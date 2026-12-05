'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const [sourceArg, outputArg] = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const source = path.resolve(sourceArg || process.cwd());
if (!fs.existsSync(path.join(source,'database/tests/tv2-fixtures.js'))) throw Error('Pass the n01sport project folder.');
const output = path.resolve(outputArg || path.join(source,'outputs','tv2-results',new Date().toISOString().replace(/[:.]/g,'-')));
fs.mkdirSync(output,{recursive:true});
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(),'n01sport-auto-'));
for (const name of ['src','database','public']) fs.cpSync(path.join(source,name),path.join(sandbox,name),{recursive:true});
const dotenv = require(path.join(source,'node_modules/dotenv'));
const parsed = fs.existsSync(path.join(source,'.env')) ? dotenv.parse(fs.readFileSync(path.join(source,'.env'))) : {};
const env = {...process.env,NODE_PATH:path.join(source,'node_modules'),NODE_ENV:'test',TV2_SANDBOX_ENABLED:'true',TV2_TEST_ROOT:sandbox,TV2_REPORT_DIR:output};
env.TV2_REAL_TIME=process.argv.includes('--real-time')?'true':'false';
for (const name of ['DB_HOST','DB_PORT','DB_USER','DB_PASSWORD']) if (env[name] === undefined && parsed[name] !== undefined) env[name]=parsed[name];
delete env.DB_NAME;
function run(args,log) {
  const r = spawnSync(process.execPath,args,{cwd:sandbox,env,encoding:'utf8',timeout:env.TV2_REAL_TIME==='true'?1200000:180000});
  fs.writeFileSync(path.join(output,log),r.stdout || '');
  fs.writeFileSync(path.join(output,log+'.stderr.txt'),r.stderr || '');
  if(r.error) throw r.error;
  // Exit 1 is the suite's normal signal for assertion failures, not a setup crash.
  if(log==='suite.log' && [0,1,2].includes(r.status) && fs.existsSync(path.join(output,'report.json'))) {
    const report=JSON.parse(fs.readFileSync(path.join(output,'report.json'),'utf8'));
    if(report.results?.length===require('./catalog.json').length) {
      console.log('Results: '+JSON.stringify(report.counts));
      if(r.status!==0)process.exitCode=r.status;
      return;
    }
  }
  if(r.status!==0) {
    const coverage=require('./coverage.json');
    const blocked=coverage.cases.map(c=>({...c,status:!c.ready?'BLOCKED_FEATURE':c.implemented?'BLOCKED':'NOT_IMPLEMENTED'}));
    fs.writeFileSync(path.join(output,'blocked.json'),JSON.stringify({stage:log,reason:'Setup or execution failed; see console. No passing result claimed.',cases:blocked},null,2));
    console.error((r.stderr||'').slice(-1200));
    throw Error('Failed: '+log+'; inspect result folder '+output+'.');
  }
}
run(['database/tests/tv2-fixtures.js','--create'],'fixture.log');
const manifest = JSON.parse(fs.readFileSync(path.join(sandbox,'outputs/n01sport-tv2-detail/db-manifest.json')));
if(!/^n01sport_test_[a-f0-9]{10}$/.test(manifest.database)) throw Error('Refusing non-test database.');
env.DB_NAME=manifest.database;
fs.copyFileSync(path.join(sandbox,'outputs/n01sport-tv2-detail/db-manifest.json'),path.join(output,'manifest.json'));
console.log('Test database: '+manifest.database+' (new schema; retained for inspection)');
if(env.TV2_REAL_TIME==='true')console.log('Real-time mode: waits 15 minutes during CANCEL-011; allow up to 20 minutes for this run.');
run([path.join(__dirname,'suite.cjs')],'suite.log');
console.log('Report: '+path.join(output,'report.html'));
console.log('Temporary source copy: '+sandbox);
