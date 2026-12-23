import assert from 'node:assert/strict';
import { SolarPhysicsTwin, CompressorPhysicsTwin } from './physicsTwins.js';
import { PjmCalibratedTwin } from './pjmTwin.js';

function solarAt(scenario,steps=65){const t=new SolarPhysicsTwin();t.setScenario(scenario);for(let i=0;i<steps;i++)t.step();return t.latest}
const clear=solarAt('clear'),cloud=solarAt('cloud'),hot=solarAt('temp'),loss=solarAt('loss');
assert.ok(clear.channels['AC power']>0);
assert.ok(cloud.channels['Irradiance']<clear.channels['Irradiance']);
assert.ok(cloud.channels['AC power']<clear.channels['AC power']);
assert.ok(hot.channels['Cell temperature']>clear.channels['Cell temperature']);
assert.ok(hot.channels['DC power']<clear.channels['DC power']);
assert.ok(loss.channels['AC power']<clear.channels['AC power']);
assert.ok(clear.channels['AC power']<=1316.9);
const plant2=new SolarPhysicsTwin();plant2.setPlant(2);assert.equal(plant2.step().plant,2);assert.ok(plant2.spec.acRatedKw<1316.9);

function metroAt(scenario,steps=45){const t=new CompressorPhysicsTwin();t.setScenario(scenario);const rows=[];for(let i=0;i<steps;i++)rows.push(t.step());return rows}
const normal=metroAt('normal'),leak=metroAt('leak'),heat=metroAt('heat'),fault=metroAt('fault');
assert.ok(normal.some(r=>r.channels.COMP===1)&&normal.some(r=>r.channels.COMP===0));
assert.ok(normal.every(r=>r.channels.Reservoirs>=0&&r.channels.Reservoirs<=10.2));
assert.ok(leak.at(-1).channels['Leak flow']>normal.at(-1).channels['Leak flow']);
assert.ok(heat.at(-1).channels.Oil_temperature>normal.at(-1).channels.Oil_temperature);
assert.ok(Math.max(...fault.map(r=>r.channels.Flowmeter))<Math.max(...normal.map(r=>r.channels.Flowmeter)));
const grid=new PjmCalibratedTwin();const point=grid.step();assert.ok(point.grid_frequency_hz>=57&&point.grid_frequency_hz<=63);assert.ok(Number.isFinite(point.power_imbalance_mw));assert.ok(point.max_frequency_deviation_hz>=0);
console.log('PJM, solar, and compressor physics checks passed');
