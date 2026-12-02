const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const population=require('../static/historyallaround/atlas/population.js');
const data=JSON.parse(fs.readFileSync('static/historyallaround/atlas/population.json'));

function delayedPopulation(initiallyFailed=false){
  const values={textContent:'',innerHTML:''},retry={hidden:false},events=new EventTarget(),errors=[];
  const strip={setAttribute(){},querySelector(selector){return selector==='.population-values'?values:retry}};
  const page={body:{dataset:initiallyFailed?{atlasLoad:'failed'}:{}},createElement(){return strip},querySelector(){return{after(){}}}};
  const browser={addEventListener:events.addEventListener.bind(events)};
  let respond,requests=0,signal;
  const context=vm.createContext({window:browser,document:page,state:{year:2024},AbortController,
    fmt:String,esc:String,fetch(_url,options){requests++;signal=options?.signal;return new Promise(resolve=>{respond=()=>resolve({ok:true,json:async()=>data})})}});
  vm.runInContext(fs.readFileSync('static/historyallaround/atlas/population.js','utf8'),context);
  const render=browser.PopulationTimeline.render;
  browser.PopulationTimeline.render=(...args)=>{try{return render(...args)}catch(error){errors.push(error)}};
  return{page,context,values,retry,events,errors,get requests(){return requests},get signal(){return signal},
    hide(persisted=false){events.dispatchEvent(Object.assign(new Event('pagehide'),{persisted}))},
    async complete(){respond();await new Promise(setImmediate)}};
}

test('a delayed population response cannot render after atlas initialization fails',async()=>{
  const page=delayedPopulation();
  assert.equal(page.requests,1);
  page.page.body.dataset.atlasLoad='failed';
  delete page.context.esc;delete page.context.fmt;
  await page.complete();
  assert.deepEqual(page.errors,[],'Late responses must not use unavailable atlas helpers');
  assert.equal(page.values.innerHTML,'','The failure view must not be replaced by a late response');
});

test('leaving a page aborts its population request and ignores a response already in flight',async()=>{
  const page=delayedPopulation();
  page.hide();
  assert(page.signal.aborted,'Navigation cancels the pending request');
  delete page.context.esc;delete page.context.fmt;
  await page.complete();
  assert.deepEqual(page.errors,[]);
  assert.equal(page.values.innerHTML,'','An obsolete page cannot receive a population update');
});

test('an initially failed atlas defers population rendering until its initialization recovers',async()=>{
  const page=delayedPopulation(true);
  await page.complete();
  assert.deepEqual(page.errors,[]);
  assert.equal(page.values.innerHTML,'');
  delete page.page.body.dataset.atlasLoad;
  page.context.window.PopulationTimeline.render(2024);
  assert.match(page.values.innerHTML,/8\.16 billion/);
});

test('a page kept in the back-forward cache can still finish its population readout',async()=>{
  const page=delayedPopulation();
  page.hide(true);
  assert.equal(page.signal.aborted,false);
  await page.complete();
  assert.deepEqual(page.errors,[]);
  assert.match(page.values.innerHTML,/8\.16 billion/);
  page.hide();assert(page.signal.aborted,'A later real navigation still cancels the request');
});

test('population data preserves historical observations and explicitly marks projections through 2026',()=>{
  assert.equal(data.entity,'World');
  assert.equal(data.rows[0][0],-10000);assert.equal(data.rows.at(-1)[0],2026);
  assert(data.rows.every((r,i)=>r[1]>0&&(!i||r[0]>data.rows[i-1][0])));
  assert.equal(population.at(data.rows,2023).value,8091734933);
  assert.equal(population.at(data.rows,2023).projected,false);
  assert.equal(population.at(data.rows,2026).value,8300678396);
  assert.equal(population.at(data.rows,2026).projected,true);
  assert(data.rows.every(([year,,flag])=>flag===Number(year>=2024)));
});
test('population interpolates between samples without extrapolating or exposing year zero',()=>{
  const rows=[[-100,100,0],[0,200,0],[100,300,0],[200,500,1]];
  assert.deepEqual(population.at(rows,50),{value:250,projected:false,interpolated:true});
  assert.deepEqual(population.at(rows,-50),{value:150,projected:false,interpolated:true});
  assert.equal(population.at(rows,150).projected,true);
  for(const y of [-101,201,0,NaN,Infinity])assert.equal(population.at(rows,y),null);
  assert.equal(population.at([],50),null);
  assert.match(population.format(4501152,-10000),/4\.5 million/);
  assert.match(population.format(8300678396,2026),/8\.3 billion/);
});
test('timeline endpoint stays 2026 even when the browser clock is in another year',()=>{
  const html=fs.readFileSync('static/historyallaround/atlas/index.html','utf8');
  const declaration=html.match(/^const NOW=.*$/m)[0];
  const segments=[/^const SEG=.*$/m,/^const HISTORY_SEG=.*$/m,/^let dinosaurTimeline=.*$/m].map(re=>html.match(re)[0]).join('\n');
  const yearAt=html.match(/^function yearAt\(.*$/m)[0];
  for(const fakeYear of [2020,2026,2035]){
    const context=vm.createContext({Date:class{getFullYear(){return fakeYear;}}});
    vm.runInContext(declaration+'\n'+segments+'\n'+yearAt+'\nglobalThis.result=[NOW,yearAt(1)];',context);
    assert.deepEqual(Array.from(context.result),[2026,2026]);
  }
});
