import {spawn} from 'node:child_process';
import net from 'node:net';
import assert from 'node:assert/strict';
const broker=net.createServer(socket=>{socket.on('error',()=>{});socket.on('data',buf=>{if(buf[0]===0x10)socket.write(Buffer.from([0x20,0x02,0,0]));if(buf[0]===0x30)broker.published=true})});
await new Promise(resolve=>broker.listen(5195,'127.0.0.1',resolve));
const child=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:'5193',TCP_PORT:'5194',MQTT_PORT:'5195',HOST:'127.0.0.1'},stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 await sleep(500);
 const solarState=await(await fetch('http://127.0.0.1:5193/api/physics/solar')).json();assert.ok(solarState.channels['AC power']>=0);const injected=await fetch('http://127.0.0.1:5193/api/physics/solar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scenario:'cloud'})});assert.equal(injected.status,200);const solarOutput=await fetch('http://127.0.0.1:5193/api/output/solar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({active:true,protocol:'REST API',parameter:'AC power',scenario:'cloud'})});assert.equal(solarOutput.status,200);const solarEvent=await(await fetch('http://127.0.0.1:5193/api/telemetry/solar')).json();assert.equal(solarEvent.scenario,'cloud');assert.equal(solarEvent.value,solarEvent.channels['AC power']);
 async function activate(protocol){const r=await fetch('http://127.0.0.1:5193/api/output/pjm',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({active:true,protocol,parameter:'Load',unit:'MW',values:[100,120,140],scenario:'Peak demand',scenarioIndex:1})});assert.equal(r.status,200);}
 await activate('REST API');let r=await fetch('http://127.0.0.1:5193/api/telemetry/pjm');let payload=await r.json();assert.equal(payload.instrument,'pjm');assert.equal(payload.source,'measured replay');assert.equal(payload.value,117);
 await activate('TCP/IP');const tcp=await new Promise((resolve,reject)=>{const s=net.connect(5194,'127.0.0.1');s.on('error',reject);s.on('data',d=>{if(d.toString().includes('"instrument":"pjm"')){s.destroy();resolve(d.toString())}})});assert.match(tcp,/"instrument":"pjm"/);
 await activate('WebSocket');const ws=new WebSocket('ws://127.0.0.1:5193/ws/pjm');const message=await new Promise((resolve,reject)=>{ws.onmessage=e=>resolve(JSON.parse(e.data));ws.onerror=reject});assert.equal(message.instrument,'pjm');ws.close();
 await activate('MQTT');await sleep(2200);assert.equal(broker.published,true);
 console.log('REST, TCP, WebSocket, and MQTT telemetry passed');
}finally{child.kill();broker.close()}
