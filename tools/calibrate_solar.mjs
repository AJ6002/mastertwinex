import fs from 'node:fs';
const root=new URL('../data/raw/',import.meta.url);
const read=(name)=>{const lines=fs.readFileSync(new URL(name,root),'utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/);const cols=lines.shift().split(',');return {cols,rows:lines.map(line=>line.split(','))}};
const num=(row,cols,name)=>Number(row[cols.indexOf(name)]);
const quantile=(a,q)=>{const b=[...a].sort((x,y)=>x-y);return b[Math.floor((b.length-1)*q)]};
function key(s){const match=/^(\d{1,2})-(\d{1,2})-(\d{4}) (\d{1,2}:\d{2})/.exec(s);if(match)return `${match[3]}-${match[2].padStart(2,'0')}-${match[1].padStart(2,'0')} ${match[4].padStart(5,'0')}`;const iso=/^(\d{4}-\d\d-\d\d) (\d\d:\d\d)/.exec(s);return iso?`${iso[1]} ${iso[2]}`:null}
const plants={};
for(const plant of [1,2]){
  const w=read(`Plant_${plant}_Weather_Sensor_Data.csv`),g=read(`Plant_${plant}_Generation_Data.csv`),weather=new Map();
  for(const row of w.rows){const time=plant===1?key(row[0]):(()=>{const d=row[0].split(' ')[0].split('-'),h=row[0].split(' ')[1];return `${d[2].length===2?'20'+d[2]:d[2]}-${d[0].padStart(2,'0')}-${d[1].padStart(2,'0')} ${h.padStart(5,'0')}`})();if(time)weather.set(time,{irr:num(row,w.cols,'IRRADIATION'),amb:num(row,w.cols,'AMBIENT_TEMPERATURE'),mod:num(row,w.cols,'MODULE_TEMPERATURE')})}
  const thermal=[];for(const x of weather.values())if(x.irr>.2&&Number.isFinite(x.mod-x.amb))thermal.push(x);
  const beta=thermal.reduce((s,x)=>s+x.irr*1000*(x.mod-x.amb),0)/thermal.reduce((s,x)=>s+(x.irr*1000)**2,0);
  const heatTransfer=0.9*(1-.18)/beta;
  const pairs=[];const dc=[],ac=[],ratios=[];for(const row of g.rows){const x=weather.get(key(row[0]));if(!x||x.irr<.15)continue;const dcRaw=num(row,g.cols,'DC_POWER'),acKw=num(row,g.cols,'AC_POWER');if(!Number.isFinite(dcRaw)||!Number.isFinite(acKw))continue;dc.push(dcRaw);ac.push(acKw);if(acKw>100&&dcRaw>100)ratios.push(dcRaw/acKw);pairs.push({x,dcRaw,acKw})}
  const dcScale=quantile(ratios,.5)>5?10:1;
  const eff=quantile(pairs.filter(p=>p.acKw>100).map(p=>p.acKw/(p.dcRaw/dcScale)).filter(x=>x>.5&&x<1.1),.5);
  const training=pairs.slice(0,Math.floor(pairs.length*.8));const modelInput=p=>p.x.irr*(1-.004*(p.x.mod-25));const dcRated=training.reduce((s,p)=>s+modelInput(p)*(p.dcRaw/dcScale),0)/training.reduce((s,p)=>s+modelInput(p)**2,0);
  const acRated=quantile(ac,.995);
  const holdout=pairs.slice(Math.floor(pairs.length*.8));const errors=holdout.map(p=>{const prediction=Math.min(acRated,Math.max(0,dcRated*p.x.irr*(1-.004*(p.x.mod-25))*eff));return p.acKw-prediction});const mae=errors.reduce((s,e)=>s+Math.abs(e),0)/errors.length;const mean=holdout.reduce((s,p)=>s+p.acKw,0)/holdout.length;const ss=holdout.reduce((s,p)=>s+(p.acKw-mean)**2,0);const r2=1-errors.reduce((s,e)=>s+e*e,0)/ss;
  const result={plant,source_rows:{weather:w.rows.length,generation:g.rows.length,joined:pairs.length},dc_scale_correction:dcScale,dc_rated_kw:Number(dcRated.toFixed(2)),ac_rated_kw:Number(acRated.toFixed(2)),heat_transfer_w_m2_k:Number(heatTransfer.toFixed(2)),inverter_efficiency:Number(eff.toFixed(4)),irradiation_interpreted_as_kw_m2:true,holdout_daylight:{rows:holdout.length,mae_kw:Number(mae.toFixed(2)),r2:Number(r2.toFixed(4))}};
  plants[plant]=result;
}
fs.writeFileSync(new URL('../models/solar_calibration.json',import.meta.url),JSON.stringify({schema:'mastertwinex.solar_calibration.v1',source:'Kaggle Solar Power Generation Data public mirror',plants},null,2)+'\n');
console.log(JSON.stringify(plants,null,2));
