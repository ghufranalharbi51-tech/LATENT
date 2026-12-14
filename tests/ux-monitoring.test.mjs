import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readUxMonitoring} from '../shared/ux-monitoring.ts';
import {handleUxMonitoring} from '../worker/ux-monitoring-api.ts';
const baseline = {windowDays:30,accounts:2,events:5,repeatedErrors:1,hesitation:1,guidance:3,contrast:1,unclassifiedAccessibility:1};
test('monitoring response allows only bounded aggregate fields',()=>{
  assert.deepEqual(readUxMonitoring({...baseline,privateText:'not returned'}),baseline);
  for(const invalid of [{...baseline,events:-1},{...baseline,windowDays:7},{...baseline,guidance:4},{...baseline,accounts:6},{...baseline,contrast:'1'}]) assert.equal(readUxMonitoring(invalid),undefined);
  assert.deepEqual(readUxMonitoring({windowDays:30,accounts:0,events:0,repeatedErrors:0,hesitation:0,guidance:0,contrast:0,unclassifiedAccessibility:0}),{windowDays:30,accounts:0,events:0,repeatedErrors:0,hesitation:0,guidance:0,contrast:0,unclassifiedAccessibility:0});
});
test('monitoring rejects non-simulation, cross-origin and unsupported operations',async()=>{
  const url='https://latent.example/api/ux-monitoring';
  const env={operationalSimulation:true,operationalDataset:'phase4_development'};
  assert.equal((await handleUxMonitoring(new Request(url),{})).status,404);
  assert.equal((await handleUxMonitoring(new Request(url),env)).status,403);
  assert.equal((await handleUxMonitoring(new Request(url,{method:'POST'}),env)).status,405);
  assert.equal((await handleUxMonitoring(new Request(url+'?account=x',{headers:{'sec-fetch-site':'same-origin'}}),env)).status,400);
});
